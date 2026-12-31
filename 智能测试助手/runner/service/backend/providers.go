package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"example.com/test/e2e"
)

const chat = "openai-chat"
const responses = "openai-responses"

var supportedFamilies = func() map[string]bool {
	var rules []struct{ Family string }
	if err := json.Unmarshal(e2e.Families, &rules); err != nil {
		panic(err)
	}
	allowed := make(map[string]bool, len(rules))
	for _, rule := range rules {
		allowed[rule.Family] = true
	}
	return allowed
}()

type EnvInfo struct {
	Name     string `json:"name"`
	Family   string `json:"family"`
	BaseURL  string `json:"baseURL"`
	Protocol string `json:"protocol"`
	Ready    bool   `json:"ready"`
	Message  string `json:"message"`
}
type Check struct {
	Name     string `json:"name"`
	Passed   bool   `json:"passed"`
	Message  string `json:"message"`
	Duration int64  `json:"duration"`
}

// Internal only. Credentials are never a field of a bound result or saved JSON.
type connection struct{ BaseURL, Protocol, Name, Family, Key string }

func baseURL(raw string) (string, error) {
	raw = strings.TrimRight(strings.TrimSpace(raw), "/")
	if err := httpURL(raw); err != nil {
		return "", err
	}
	if strings.ContainsAny(raw, "?#") || strings.HasSuffix(raw, "/chat/completions") || strings.HasSuffix(raw, "/responses") || strings.HasSuffix(raw, "/models") {
		return "", errors.New("Base URL 请只填接口根地址，去掉查询参数和具体接口路径")
	}
	return raw, nil
}
func validateModel(protocol string, m Model) error {
	if protocol != chat && protocol != responses {
		return errors.New("请选择 OpenAI 兼容或 Responses 协议")
	}
	if m.ID == "" || !supportedFamilies[m.Family] {
		return errors.New("请填写模型 ID 并选择支持的 Midscene 模型类型")
	}
	if protocol == responses && m.Family != "gpt-5" && m.Family != "gpt-6" {
		return errors.New("Responses 需要 gpt-5 或 gpt-6 类型的模型")
	}
	return nil
}
func (p Provider) account() string {
	// Keep a stored key tied to its endpoint, even when a config is edited on disk.
	return fmt.Sprintf("provider.%s.%x", p.ID, sha256.Sum256([]byte(p.BaseURL)))
}
func (w *Workbench) credential(p Provider, typed string) (string, error) {
	if k := strings.TrimSpace(typed); k != "" {
		return k, nil
	}
	saved, ok := w.Library().provider(p.ID)
	if !ok {
		return "", errors.New("请填写 API 密钥")
	}
	if saved.BaseURL != p.BaseURL {
		return "", errors.New("Base URL 已改变，请重新输入此地址的 API 密钥")
	}
	value, err := w.store.Get(saved.account())
	if err != nil || len(value) == 0 {
		return "", errors.New("无法从" + credentialStore + "读取密钥，请授权访问或重新输入")
	}
	return string(value), nil
}
func (w *Workbench) SaveProvider(p Provider, key string) (Provider, error) {
	p.Name = strings.TrimSpace(p.Name)
	p.KeyName = strings.TrimSpace(p.KeyName)
	key = strings.TrimSpace(key)
	if p.Name == "" || len(p.Models) == 0 {
		return Provider{}, errors.New("请填写供应商名称并添加至少一个模型")
	}
	if len(p.Icon) > 400000 {
		return Provider{}, errors.New("图标文件过大")
	}
	var err error
	if p.BaseURL, err = baseURL(p.BaseURL); err != nil {
		return Provider{}, err
	}
	seen := map[string]bool{}
	for i := range p.Models {
		m := &p.Models[i]
		m.ID = strings.TrimSpace(m.ID)
		if err := validateModel(p.Protocol, *m); err != nil {
			return Provider{}, err
		}
		if seen[m.ID] {
			return Provider{}, errors.New("同一供应商的模型 ID 不能重复")
		}
		seen[m.ID] = true
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	next.Providers = slices.Clone(next.Providers)
	prev, existing := next.provider(p.ID)
	if p.ID != "" && !existing {
		return Provider{}, errors.New("供应商已删除")
	}
	if key == "" && (!existing || prev.BaseURL != p.BaseURL) {
		return Provider{}, errors.New("请提供当前 Base URL 对应的 API 密钥")
	}
	if existing {
		for i, other := range next.Providers {
			if p.ID == other.ID {
				next.Providers[i] = p
			}
		}
	} else {
		p.ID = rand.Text()
		next.Providers = append(next.Providers, p)
	}
	next.ensureSelection()
	if key != "" {
		if err = w.store.Set(p.account(), []byte(key)); err != nil {
			return Provider{}, errors.New("密钥保存失败，请检查" + credentialStore + "权限与密钥长度")
		}
	}
	if err = w.save(next); err != nil {
		if !existing || prev.BaseURL != p.BaseURL {
			_ = w.store.Delete(p.account())
		}
		return Provider{}, err
	}
	if existing && prev.BaseURL != p.BaseURL {
		if err := w.store.Delete(prev.account()); err != nil {
			return p, errors.New("已保存新地址，请在" + credentialStore + "中清理旧地址的密钥")
		}
	}
	return p, nil
}
func (w *Workbench) DeleteProvider(id string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	p, ok := next.provider(id)
	if !ok {
		return errors.New("供应商已不存在")
	}
	next.Providers = slices.DeleteFunc(slices.Clone(next.Providers), func(v Provider) bool { return v.ID == id })
	next.ensureSelection()
	prev := w.state
	if err := w.save(next); err != nil {
		return err
	}
	if err := w.store.Delete(p.account()); err != nil {
		_ = w.save(prev)
		return errors.New("无法删除" + credentialStore + "中的密钥，请授权后重试")
	}
	return nil
}

func (w *Workbench) envConnection(env cliEnvironment) (connection, error) {
	var c connection
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	lease, err := w.runtimeLease(false)
	if err != nil {
		return c, err
	}
	defer lease.Close()
	p, err := w.runnerPaths(ctx, true, false, "", false)
	if err != nil {
		return c, err
	}
	cmd := p.command(ctx, append(env.apply(os.Environ()), "WB_PRIVATE_CONFIG=1"), "e2e/environment.mjs")
	cmd.Dir = w.root
	data, err := cmd.Output()
	if err != nil || json.Unmarshal(data, &c) != nil {
		return c, errors.New("无法加载环境配置，请检查项目路径、Node.js 及 pnpm install")
	}
	c.BaseURL, err = baseURL(c.BaseURL)
	if err != nil {
		return c, err
	}
	if err = validateModel(c.Protocol, Model{ID: c.Name, Family: c.Family}); err != nil {
		return c, fmt.Errorf("请检查 .env.local 中的 MIDSCENE_MODEL_FAMILY 和 MIDSCENE_MODEL_PROTOCOL。%w", err)
	}
	if c.Key == "" {
		return c, errors.New("请在 .env.local 填写 MIDSCENE_MODEL_API_KEY，或选择自定义供应商")
	}
	return c, nil
}
func (w *Workbench) Environment() EnvInfo {
	c, err := w.envConnection(nil)
	info := EnvInfo{Name: c.Name, Family: c.Family, Protocol: c.Protocol, BaseURL: c.BaseURL, Ready: err == nil}
	if err != nil {
		info.Message = err.Error()
	}
	return info
}
func (w *Workbench) resolve(ref string) (connection, error) {
	if ref == "env" {
		return w.envConnection(nil)
	}
	p, m, err := w.Library().model(ref)
	if err != nil {
		return connection{}, err
	}
	return w.connect(p, "", m)
}
func (w *Workbench) connect(p Provider, key string, m Model) (connection, error) {
	if err := validateModel(p.Protocol, m); err != nil {
		return connection{}, err
	}
	var err error
	p.BaseURL, err = baseURL(p.BaseURL)
	if err != nil {
		return connection{}, err
	}
	key, err = w.credential(p, key)
	if err != nil {
		return connection{}, err
	}
	return connection{p.BaseURL, p.Protocol, m.ID, m.Family, key}, nil
}

// Discard ambient model/diagnostic settings so a different provider or a
// debug logger cannot win over the chosen model.
func (c connection) env() []string {
	env := slices.DeleteFunc(os.Environ(), func(kv string) bool {
		k := envKey(kv)
		return strings.HasPrefix(k, "MIDSCENE_") || strings.HasPrefix(k, "OPENAI_") || k == "DEBUG" || k == "PWDEBUG" || strings.HasPrefix(k, "WB_")
	})
	if c.Name == "" {
		return env
	}
	return append(env, "MIDSCENE_MODEL_NAME="+c.Name, "MIDSCENE_MODEL_API_KEY="+c.Key, "MIDSCENE_MODEL_BASE_URL="+c.BaseURL,
		"MIDSCENE_MODEL_FAMILY="+c.Family, "MIDSCENE_MODEL_PROTOCOL="+c.Protocol, "MIDSCENE_MODEL_RETRY_COUNT=0",
		"MIDSCENE_PREFERRED_LANGUAGE=Chinese", "MIDSCENE_REPORT_QUIET=true")
}

func request(ctx context.Context, endpoint, key string, body any, out any) error {
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		method = http.MethodPost
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, reader)
	if err != nil {
		return errors.New("接口地址无效")
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return errors.New("连接失败，请检查地址、网络和超时设置")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		switch res.StatusCode {
		case 401, 403:
			return fmt.Errorf("HTTP %d，密钥无效或无权限", res.StatusCode)
		case 429:
			return errors.New("HTTP 429，请检查额度或稍后重试")
		}
		return fmt.Errorf("HTTP %d，请检查接口路径、模型 ID 及协议", res.StatusCode)
	}
	if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(out) != nil {
		return errors.New("接口未返回可解析的 JSON")
	}
	return nil
}
func (w *Workbench) FetchModels(ctx context.Context, p Provider, key string) ([]string, error) {
	var err error
	p.BaseURL, err = baseURL(p.BaseURL)
	if err != nil {
		return nil, err
	}
	key, err = w.credential(p, key)
	if err != nil {
		return nil, err
	}
	var result struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err = request(ctx, p.BaseURL+"/models", key, nil, &result); err != nil {
		return nil, err
	}
	ids := []string{}
	for _, m := range result.Data {
		if m.ID != "" && !strings.Contains(m.ID, key) {
			ids = append(ids, m.ID)
		}
	}
	if len(ids) == 0 {
		return nil, errors.New("供应商未返回模型列表，请手动输入模型 ID")
	}
	slices.Sort(ids)
	return slices.Compact(ids), nil
}
func (w *Workbench) DetectProtocol(ctx context.Context, p Provider, key string, modelID string) ([]Check, error) {
	var err error
	p.BaseURL, err = baseURL(p.BaseURL)
	if err != nil {
		return nil, err
	}
	key, err = w.credential(p, key)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(modelID) == "" {
		return nil, errors.New("请先选择检测模型")
	}
	checks := []Check{}
	for _, protocol := range []string{chat, responses} {
		start := time.Now()
		endpoint := "/chat/completions"
		payload := map[string]any{"model": modelID, "stream": false}
		if protocol == chat {
			payload["messages"] = []map[string]string{{"role": "user", "content": "Reply OK"}}
		} else {
			endpoint = "/responses"
			payload["input"] = "Reply OK"
		}
		var result struct {
			Choices []struct{ Message struct{ Content string } }
			Output  []struct{ Type string }
		}
		err := request(ctx, p.BaseURL+endpoint, key, payload, &result)
		ok := protocol == chat && len(result.Choices) > 0 && result.Choices[0].Message.Content != ""
		if protocol == responses {
			for _, item := range result.Output {
				if item.Type == "message" {
					ok = true
				}
			}
		}
		c := Check{Name: protocol, Passed: ok && err == nil, Duration: time.Since(start).Milliseconds()}
		if err != nil {
			c.Message = err.Error()
		} else if !ok {
			c.Message = "响应结构与协议不匹配"
		}
		checks = append(checks, c)
	}
	return checks, nil
}

func (w *Workbench) CheckModel(ctx context.Context, p Provider, key string, m Model) ([]Check, error) {
	c, err := w.connect(p, key, m)
	if err != nil {
		return nil, err
	}
	return w.verify(ctx, c)
}
func (w *Workbench) checkEnvironment(ctx context.Context, env cliEnvironment) ([]Check, error) {
	c, err := w.envConnection(env)
	if err != nil {
		return nil, err
	}
	return w.verify(ctx, c)
}
func (w *Workbench) verify(ctx context.Context, c connection) ([]Check, error) {
	ctx, cancel := context.WithTimeout(ctx, 50*time.Second)
	defer cancel()
	tmp, err := os.MkdirTemp(w.home, ".verify-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmp)
	lease, err := w.runtimeLease(false)
	if err != nil {
		return nil, err
	}
	defer lease.Close()
	p, err := w.runnerPaths(ctx, false, true, "", false)
	if err != nil {
		return nil, err
	}
	cmd := p.command(ctx, append(c.env(), "MIDSCENE_RUN_DIR="+tmp, "MIDSCENE_MODEL_TIMEOUT=35000"), filepath.Join(w.root, "e2e", "verify.mjs"))
	cmd.Dir = tmp
	data, err := cmd.Output()
	if ctx.Err() != nil {
		return nil, errors.New("测试模型已超时或取消")
	}
	var checks []Check
	if err != nil || json.Unmarshal(data, &checks) != nil || len(checks) == 0 {
		return nil, errors.New("无法验证模型，请检查模型类型、协议与 Midscene 依赖")
	}
	for i := range checks {
		checks[i].Message = strings.ReplaceAll(checks[i].Message, c.Key, "[已隐藏]")
	}
	return checks, nil
}
