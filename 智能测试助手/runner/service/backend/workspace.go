package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"example.com/test/e2e"
	"github.com/egoist/mygo"
)

type TestCase struct {
	DatasetID string      `json:"datasetID,omitempty"`
	Tags      string      `json:"tags,omitempty"`
	Owner     string      `json:"owner,omitempty"`
	Priority  string      `json:"priority,omitempty"`
	API       *APIRequest `json:"api,omitempty"`
	Data      string      `json:"data,omitempty"`
	ID        string      `json:"id"`
	Name      string      `json:"name"`
	URL       string      `json:"url"`
	Steps     string      `json:"steps"`
	Expected  string      `json:"expected"`
	Mode      string      `json:"mode"`
	Script    string      `json:"script"`
	EgoScript string      `json:"egoScript"`
	YAML      string      `json:"yaml"`
	HasLogin  bool        `json:"hasLogin,omitempty"`
	ProjectID string      `json:"projectID,omitempty"`
}

type Model struct {
	ID     string `json:"id"`
	Family string `json:"family"`
}

type Provider struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	BaseURL  string  `json:"baseURL"`
	Protocol string  `json:"protocol"`
	KeyName  string  `json:"keyName"`
	Icon     string  `json:"icon"`
	Models   []Model `json:"models"`
}

type Workspace struct {
	ScreenshotPolicy string `json:"screenshotPolicy"`
	ReplanningLimit *int64                `json:"replanningLimit,omitempty"`
	LegacyPlanning  bool                  `json:"legacyPlanning,omitempty"` // desktop capability, never stored
	MonthlyTokens   int64                 `json:"monthlyTokens,omitempty"`
	Datasets        []Dataset             `json:"datasets,omitempty"`
	Catalogs        []APICatalog          `json:"catalogs,omitempty"`
	Sources         map[string]SourceRule `json:"sources,omitempty"`
	FlowSites       []APIFlowSites        `json:"flowSites,omitempty"`
	Timed           []TimedSuite          `json:"timed,omitempty"`
	Versions        []CaseRevision        `json:"versions,omitempty"`
	SharedSteps     []SharedStep          `json:"sharedSteps,omitempty"`
	Video           string                `json:"video,omitempty"`
	Suites          []Suite               `json:"suites,omitempty"`
	Environments    []SiteEnvironment     `json:"environments,omitempty"`
	Agent           AgentSettings         `json:"agent,omitempty"`
	Drafts          []Draft               `json:"drafts,omitempty"`
	Projects        []Project             `json:"projects"`
	Cases           []TestCase            `json:"cases"`
	Providers       []Provider            `json:"providers"`
	Selected        string                `json:"selected"`
}

type keyStore interface {
	Get(string) ([]byte, error)
	Set(string, []byte, ...mygo.SecretOptions) error
	Delete(string) error
}

type Workbench struct {
	work *workSession // only present in the isolated Work runner
	source       sourceService
	installer    runtimeInstaller
	boardEpoch   string
	boardVersion uint64        // runMu protects task and scheduler changes
	timedNotices []TimedNotice // guarded by runMu
	apiDebug     sync.Map      // desktop debug request ID -> context.CancelFunc
	runIndex     historyIndex
	visualMu     sync.Mutex
	videoMu      sync.Mutex
	root, home   string
	store        keyStore
	mu           sync.Mutex
	state        Workspace
	generation   uint64 // incremented on workspace writes, guarded by mu
	replayMu     sync.Mutex
	runMu        sync.Mutex
	tasks        []*task
	slots        scheduler
	requests     sync.Mutex
	revision     atomic.Uint64
	searchIndex  searchCache
	clients      atomic.Int64
	auditMu      sync.Mutex
	audit        []AuditEntry
	last         *Run
	closing      bool
	media        *http.Server
	mediaBase    string
}

func newWorkbench(root, home string, store keyStore) (*Workbench, error) {
	if err := os.MkdirAll(filepath.Join(home, "runs"), 0700); err != nil {
		return nil, err
	}
	w := &Workbench{root: root, home: home, store: store, boardEpoch: rand.Text()}
	data, err := os.ReadFile(w.path())
	switch {
	case errors.Is(err, os.ErrNotExist):
		w.state = Workspace{Providers: []Provider{}, Selected: "env"}
		err = json.Unmarshal(e2e.Examples, &w.state.Cases)
	case err == nil:
		err = json.Unmarshal(data, &w.state)
		// Migrate untouched examples from libraries saved before the native ego editor.
		var defaults []TestCase
		if err == nil {
			err = json.Unmarshal(e2e.Examples, &defaults)
		}
		for i, row := range w.state.Cases {
			for _, example := range defaults {
				if row.ID == example.ID && row.URL == example.URL && row.EgoScript == "" && row.Script == example.Script {
					w.state.Cases[i].EgoScript = example.EgoScript
				}
			}
		}
	}
	if err != nil {
		return nil, fmt.Errorf("无法读取工作台数据 %s，请检查原文件：%w", w.path(), err)
	}
	if w.state.Projects == nil {
		w.state.Projects = []Project{{ID: "default", Name: "默认项目"}}
		for i := range w.state.Cases {
			w.state.Cases[i].ProjectID = "default"
		}
	}
	for i := range w.state.Cases {
		if w.state.Cases[i].Mode == "" {
			w.state.Cases[i].Mode = "ai"
		}
		w.state.Cases[i].normalizeAPI()
	}
	w.slots.limit = w.state.Agent.limit()
	w.revision.Store(1)
	return w, nil
}
func (w *Workbench) path() string { return filepath.Join(w.home, "workspace.json") }

func writeAtomic(path string, data []byte) error {
	f, err := privateTempFile(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}
func writeJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(path, data)
}
func (w *Workbench) save(next Workspace) error {
	w.captureChanges(&next)
	next.pruneFlowSites()
	if err := writeJSON(w.path(), next); err != nil {
		return fmt.Errorf("保存失败：%w", err)
	}
	w.state = next
	w.generation++
	w.revision.Add(1)
	return nil
}

// Writes replace the affected slice. Readers can safely use their snapshot.
func (w *Workbench) Library() Workspace { w.mu.Lock(); defer w.mu.Unlock(); return w.state }

func httpURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
		return errors.New("请填写不含账号密码的完整 HTTP 或 HTTPS 网址")
	}
	return nil
}
func (c *TestCase) normalizeMetadata() error {
	c.Owner = strings.TrimSpace(c.Owner)
	tags := tagsOf(c.Tags)
	seen := map[string]bool{}
	result := tags[:0]
	for _, tag := range tags {
		if !seen[tag] {
			seen[tag] = true
			result = append(result, tag)
		}
	}
	c.Tags = strings.Join(result, ",")
	if len(c.Tags) > 512 || len(c.Owner) > 128 || !slices.Contains([]string{"", "P0", "P1", "P2", "P3"}, c.Priority) {
		return errors.New("请检查标签、负责人和优先级")
	}

	return nil
}
func (c *TestCase) validate() error {
	if err := c.normalizeMetadata(); err != nil {
		return err
	}
	if _, err := dataRows(c.Data); err != nil {
		return err
	}
	c.Name = strings.TrimSpace(c.Name)
	c.URL = strings.TrimSpace(c.URL)
	c.Steps = strings.TrimSpace(c.Steps)
	c.Expected = strings.TrimSpace(c.Expected)
	if c.Mode == "" {
		c.Mode = "ai"
	}
	if c.Mode == "api" {
		c.normalizeAPI()
		if c.Name == "" {
			return errors.New("请填写用例名称")
		}
		_, err := c.prepareAPI(false)
		return err
	}
	c.API = nil
	if c.Mode == "yaml" {
		if strings.TrimSpace(c.YAML) == "" && c.Steps == "" && c.Expected == "" {
			return errors.New("请填写 YAML 脚本")
		}
		return nil
	}
	if c.Mode != "ai" && c.Mode != "script" {
		return errors.New("请选择 AI、脚本、YAML 或接口测试模式")
	}
	if c.Mode == "script" {
		if c.Name == "" || (strings.TrimSpace(c.Script) == "" && strings.TrimSpace(c.EgoScript) == "") {
			return errors.New("请填写用例名称和浏览器脚本")
		}
		return httpURL(c.URL)
	}
	if c.Name == "" || c.Steps == "" || c.Expected == "" {
		return errors.New("请填写用例名称、操作步骤和预期结果")
	}
	return httpURL(c.URL)
}
func (w *Workbench) SaveCase(c TestCase) (TestCase, error) {
	return w.saveCase(c, nil)
}

func (w *Workbench) saveCase(c TestCase, change *LoginChange) (TestCase, error) {
	if c.Mode == "api" && c.API != nil && len(c.API.Extracts) > 0 {
		return TestCase{}, errors.New("响应提取仅适用于调用动线")
	}
	if c.Mode == "yaml" {
		if strings.TrimSpace(c.YAML) == "" || strings.TrimSpace(c.Name) == "" {
			return TestCase{}, errors.New("请填写用例名称和 YAML 脚本")
		}
		rows := []TestCase{c}
		if _, err := w.prepareYAML(rows); err != nil {
			return TestCase{}, err
		}
		c = rows[0]
	}
	if err := c.validate(); err != nil {
		return TestCase{}, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	if err := next.checkDataset(c); err != nil {
		return TestCase{}, err
	}
	if c.ProjectID != "" && next.projectIndex(c.ProjectID) < 0 {
		return TestCase{}, errNoProject
	}
	var prev TestCase
	i := 0
	if c.ID == "" {
		c.ID = rand.Text()
		next.Cases = append([]TestCase{{}}, next.Cases...)
	} else {
		i = slices.IndexFunc(next.Cases, func(row TestCase) bool { return row.ID == c.ID })
		if i < 0 {
			return TestCase{}, errors.New("用例已不存在")
		}
		prev = next.Cases[i]
		next.Cases = slices.Clone(next.Cases)
	}
	// The library owns this flag. A copy or a supplied flag cannot inherit a secret.
	c.HasLogin = prev.HasLogin
	if change != nil {
		c.HasLogin = !change.Remove
	}
	if c.Mode == "api" && c.HasLogin {
		return TestCase{}, errors.New("请先移除网站账号，再切换为接口测试")
	}
	next.Cases[i] = c
	if err := w.commitLogin(next, prev, c, change); err != nil {
		return TestCase{}, err
	}
	return c, nil
}
func (w *Workbench) DeleteCase(id string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	i := slices.IndexFunc(next.Cases, func(c TestCase) bool { return c.ID == id })
	if i < 0 {
		return nil
	}
	prev := next.Cases[i]
	next.Cases = slices.Delete(slices.Clone(next.Cases), i, i+1)
	if err := w.commitLogin(next, prev, TestCase{}, &LoginChange{Remove: true}); err != nil {
		return err
	}
	// Flow inputs belong to this case. Its immutable run reports are retained.
	_ = os.RemoveAll(filepath.Join(w.home, "api-flows", digest(prev.ID)))
	return nil
}

func (s Workspace) provider(id string) (Provider, bool) {
	for _, p := range s.Providers {
		if p.ID == id {
			return p, true
		}
	}
	return Provider{}, false
}

func (s Workspace) model(ref string) (Provider, Model, error) {
	var p Provider
	var m Model
	for _, provider := range s.Providers {
		for _, model := range provider.Models {
			if provider.ID+":"+model.ID == ref {
				return provider, model, nil
			}
			if model.ID == ref {
				if m.ID != "" {
					return Provider{}, Model{}, errors.New("存在同名模型，请使用 供应商ID:模型ID")
				}
				p = provider
				m = model
			}
		}
	}
	if m.ID == "" {
		return p, m, errors.New("找不到指定的模型，请重新选择")
	}
	return p, m, nil
}
func (w *Workbench) SelectModel(ref string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	if ref != "env" {
		p, m, err := next.model(ref)
		if err != nil {
			return err
		}
		ref = p.ID + ":" + m.ID
	}
	next.Selected = ref
	return w.save(next)
}

func (s *Workspace) ensureSelection() {
	if s.Selected != "env" {
		if _, _, err := s.model(s.Selected); err != nil {
			s.Selected = "env"
		}
	}
}
