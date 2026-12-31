package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo"
)

// APIStats is safe to persist. The response body and headers only exist on
// the explicit desktop debug path, outside reports, task snapshots and logs.
type APIStats struct {
	// An optional in-memory lookup key for this run only. Never serialized
	// into reports, history, bindings or the AI error summary.
	sourceCode string
	Method     string `json:"method"`
	URL        string `json:"url"`
	Status     int    `json:"status"`
	Elapsed    int64  `json:"elapsed"`
	Bytes      int64  `json:"bytes"`
}
type APIResponse struct {
	Stats       APIStats   `json:"stats"`
	Checks      []APICheck `json:"checks"`
	Headers     string     `json:"headers"`
	Body        string     `json:"body"`
	Error       string     `json:"error"`
	FailureKind string     `json:"failureKind"`
}
type APISecretRef struct {
	ProjectID  string `json:"projectID"`
	Origin     string `json:"origin"`
	Auth       string `json:"auth"`
	AuthHeader string `json:"authHeader"`
}
type APIDebugInput struct {
	DataRow       int          `json:"dataRow,omitempty"`
	Flow          *APIFlowLink `json:"flow,omitempty"`
	ID            string       `json:"id"`
	Case          TestCase     `json:"case"`
	EnvironmentID string       `json:"environmentID"`
	PreviewKey    string       `json:"previewKey"`
}
type APITarget struct {
	URL        string `json:"url"`
	Method     string `json:"method"`
	Write      bool   `json:"write"`
	PreviewKey string `json:"previewKey"`
}

func (w *Workbench) apiSecretKey(ref APISecretRef) (string, error) {
	origin, err := siteOrigin(ref.Origin)
	if err != nil {
		return "", err
	}
	header, err := (APIRequest{Auth: ref.Auth, AuthHeader: ref.AuthHeader}).authName()
	if err != nil || header == "" {
		return "", errors.New("请先选择有效的认证方式")
	}
	return "api." + digest([]string{w.home, ref.ProjectID, origin, ref.Auth, header}), nil
}
func (w *Workbench) apiSecret(ref APISecretRef, action, value string) (bool, error) {
	key, err := w.apiSecretKey(ref)
	if err != nil {
		return false, err
	}
	if ref.ProjectID != "" && w.Library().projectIndex(ref.ProjectID) < 0 {
		return false, errNoProject
	}
	switch action {
	case "status":
		data, e := w.store.Get(key)
		if errors.Is(e, mygo.ErrSecretNotFound) {
			return false, nil
		}
		if e != nil {
			return false, errors.New("无法读取本机" + credentialStore)
		}
		return len(data) > 0, nil
	case "save":
		value = strings.TrimSpace(value)
		if value == "" || !headerValueOK(value) || len(value) > mygo.MaxSecretSize {
			return false, fmt.Errorf("请填写有效的单行密钥，最多 %d 字节", mygo.MaxSecretSize)
		}
		if err = w.store.Set(key, []byte(value)); err != nil {
			return false, errors.New("无法保存接口密钥，请检查" + credentialStore + "权限")
		}
		return true, nil
	case "delete":
		if err = w.store.Delete(key); err != nil && !errors.Is(err, mygo.ErrSecretNotFound) {
			return false, errors.New("无法删除接口密钥")
		}
		return false, nil
	default:
		return false, errors.New("无效的密钥操作")
	}
}

func (w *Workbench) apiDebugTarget(in APIDebugInput) (TestCase, APITarget, error) {
	row := in.Case
	var target APITarget
	row.URL = strings.TrimSpace(row.URL)
	s := w.Library()
	if err := s.datasetCurrent(row); err != nil {
		return row, target, err
	}
	if in.Flow != nil {
		if err := w.checkFlowDebug(s, *in.Flow, row); err != nil {
			return row, target, err
		}
	}
	if row.ProjectID != "" && s.projectIndex(row.ProjectID) < 0 {
		return row, target, errNoProject
	}
	if in.EnvironmentID != "" && in.EnvironmentID != "original" {
		env, err := s.environment(in.EnvironmentID)
		if err != nil {
			return row, target, err
		}
		i := slices.IndexFunc(env.Mappings, func(m SiteMapping) bool { return m.From == loginSite(row.URL) })
		if i < 0 {
			return row, target, errors.New("此环境未映射当前站点，请补充映射或选择用例原址")
		}
		row.URL, err = replaceOrigin(row.URL, env.Mappings[i].To)
		if err != nil {
			return row, target, err
		}
	}
	if row.API == nil {
		return row, target, errors.New("缺少接口配置")
	}
	if row.API.DataDriven {
		records, err := dataRows(row.Data)
		if err != nil || in.DataRow < 1 || in.DataRow > len(records) {
			return row, target, errors.New("请先选择有效的调试数据行")
		}
		row, err = bindAPI(row, "data", records[in.DataRow-1])
		if err != nil {
			return row, target, err
		}
	} else if _, err := bindAPI(row, "", nil); err != nil {
		return row, target, errors.New("调试不能使用动线运行变量，请填写具体参数或运行整条动线")
	}
	req, err := row.prepareAPI(true)
	if err != nil {
		return row, target, err
	}
	if e := w.checkUploads(row); e != nil {
		return row, target, e
	}
	target = APITarget{URL: req.URL.String(), Method: req.Method, Write: apiWrite(req.Method), PreviewKey: digest([]any{row, in.EnvironmentID, in.Flow})}
	return row, target, nil
}
func (w *Workbench) debugAPI(in APIDebugInput) (APIResponse, error) {
	row, target, err := w.apiDebugTarget(in)
	if err != nil {
		return APIResponse{}, err
	}
	if in.ID == "" || target.PreviewKey != in.PreviewKey {
		return APIResponse{}, errors.New("请求已变化，请重新确认发送")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if _, ok := w.apiDebug.LoadOrStore(in.ID, cancel); ok {
		return APIResponse{}, errors.New("该请求正在发送中")
	}
	defer w.apiDebug.Delete(in.ID)
	return w.requestAPI(ctx, row, true), nil
}
func (w *Workbench) stopDebugAPI(id string) {
	if cancel, ok := w.apiDebug.Load(id); ok {
		cancel.(context.CancelFunc)()
	}
}

// No redirect can silently move an authenticated request to a different
// origin. Fresh connections also avoid implicit transport retries on reuse.
var apiHTTPClient = &http.Client{
	Transport:     &http.Transport{Proxy: http.ProxyFromEnvironment, DisableKeepAlives: true, MaxResponseHeaderBytes: 256 << 10, TLSHandshakeTimeout: 10 * time.Second},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func apiSafeURL(raw string) string {
	base, _, _ := strings.Cut(raw, "?")
	origin := loginSite(base)
	if origin == "" {
		return ""
	}
	// Keep path templates, never substituted parameter or query values.
	_, hostPath, _ := strings.Cut(base, "://")
	_, path, ok := strings.Cut(hostPath, "/")
	if !ok {
		return origin
	}
	return origin + "/" + mask(path)
}

func (w *Workbench) requestAPI(parent context.Context, c TestCase, debug bool) APIResponse {
	return w.requestWithVariables(parent, c, debug, nil)
}
func (w *Workbench) requestWithVariables(parent context.Context, c TestCase, debug bool, vars map[string]any) APIResponse {
	out := APIResponse{Checks: []APICheck{}}
	fail := func(kind, msg string) APIResponse { out.FailureKind = kind; out.Error = msg; return out }
	req, err := c.prepareAPI(true)
	if err != nil {
		return fail("请求配置", err.Error())
	}
	if e := w.formBody(req, *c.API); e != nil {
		return fail("请求配置", e.Error())
	}
	out.Stats = APIStats{Method: req.Method, URL: apiSafeURL(c.URL)}
	header, _ := c.API.authName()
	var secret string
	if header != "" {
		key, e := w.apiSecretKey(APISecretRef{ProjectID: c.ProjectID, Origin: loginSite(c.URL), Auth: c.API.Auth, AuthHeader: c.API.AuthHeader})
		if e != nil {
			return fail("接口认证", e.Error())
		}
		val, e := w.store.Get(key)
		if e != nil || len(val) == 0 || !headerValueOK(string(val)) {
			return fail("接口认证", "未读到当前项目和目标站点的接口密钥，请在「认证」中设置并检查"+credentialStore+"权限")
		}
		secret = string(val)
		if c.API.Auth == "bearer" {
			req.Header.Set(header, "Bearer "+secret)
		} else {
			req.Header.Set(header, secret)
		}
	}
	limit := c.API.TimeoutMS
	if limit == 0 {
		limit = defaultAPITimeout
	}
	ctx, cancel := context.WithTimeout(parent, time.Duration(limit)*time.Millisecond)
	defer cancel()
	start := time.Now()
	networkError := func(err error) APIResponse {
		out.Stats.Elapsed = time.Since(start).Milliseconds()
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return fail("超时", fmt.Sprintf("请求超时，已达到 %d ms 上限", limit))
		}
		if parent.Err() != nil {
			return fail("已停止", "请求已停止")
		}
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			return fail("超时", "网络连接或读取超时，请检查目标站点和网络")
		}
		return fail("网络异常", "请求失败，请检查站点地址、网络和 TLS 证书")
	}
	res, err := apiHTTPClient.Do(req.WithContext(ctx))
	if err != nil {
		return networkError(err)
	}
	defer res.Body.Close()
	out.Stats.Status = res.StatusCode
	data, err := io.ReadAll(io.LimitReader(res.Body, apiResponseLimit+1))
	out.Stats.Elapsed = time.Since(start).Milliseconds()
	out.Stats.Bytes = int64(len(data))
	if err != nil {
		return networkError(err)
	}
	if len(data) > apiResponseLimit {
		return fail("响应过大", "响应超过 4 MB，已停止读取，未执行断言")
	}
	out.Checks, out.FailureKind = evaluateAPI(c.API.Assertions, data, out.Stats, res.Header)
	if c.API.CheckContract {
		check := checkContract(c.API.Contract, res.StatusCode, res.Header.Get("Content-Type"), data)
		out.Checks = append(out.Checks, check)
		if !check.Passed && out.FailureKind == "" {
			out.FailureKind = "接口契约"
		}
	}
	if out.FailureKind == "" {
		for _, check := range extractAPI(*c.API, data, secret, vars) {
			out.Checks = append(out.Checks, check)
			if !check.Passed {
				out.FailureKind = "变量提取"
			}
		}
	}
	if !debug && out.FailureKind != "" && c.ProjectID != "" && w.Library().sourceRule(c.ProjectID).Auto {
		out.Stats.sourceCode = sourceBusinessCode(data, secret)
	}
	for _, check := range out.Checks {
		if !check.Passed {
			out.Error = check.Error
			break
		}
	}
	if debug {
		clean := func(s string) string {
			if secret != "" {
				s = strings.ReplaceAll(s, secret, "[已隐藏]")
			}
			return s
		}
		var headers strings.Builder
		for _, name := range slices.Sorted(maps.Keys(res.Header)) {
			v := strings.Join(res.Header.Values(name), ", ")
			if sensitiveParam.MatchString(name) || strings.EqualFold(name, header) {
				v = "[已隐藏]"
			}
			fmt.Fprintf(&headers, "%s: %s\n", name, clean(v))
		}
		out.Headers = headers.String()
		if utf8.Valid(data) {
			out.Body = clean(string(data))
		} else {
			out.Body = "（二进制响应，未展示正文）"
		}
	}
	return out
}
