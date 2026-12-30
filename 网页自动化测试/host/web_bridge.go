package backend

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const trialCapability = "testing:trial"

var trialMethods = []string{
	"testing.trial.status", "testing.assets.list", "testing.assets.save", "testing.models.select",
	"testing.reports.list", "testing.runs.preview", "testing.runs.start", "testing.runs.get", "testing.runs.stop",
	"testing.replay.list", "testing.replay.image", "testing.replay.openVideo", "testing.drafts.generated", "testing.drafts.importSelection",
	"testing.runtime.status", "testing.runtime.ensure", "testing.runtime.progress", "testing.runtime.cancel",
}

func trialMethodsFor(surface string, i PluginInstall) []string {
	if !i.has(trialCapability) || i.has(desktopTestCapability) || i.Current.Manifest.Execution != "sandboxed-ui" {
		return nil
	}
	if surface == "panels" {
		return []string{"testing.trial.status", "testing.runs.get", "testing.runs.stop"}
	}
	if surface != "leftSidebar" {
		return nil
	}
	if !i.has("chat:read") {
		return slices.DeleteFunc(slices.Clone(trialMethods), func(m string) bool { return m == "testing.drafts.importSelection" })
	}
	return slices.Clone(trialMethods)
}

func webCapability(i PluginInstall) string {
	if i.has("testing:web") {
		return "testing:web"
	}
	return trialCapability
}

const webTestingCapability = "testing:web"

var webMethods = []string{
	"testing.assets.list", "testing.assets.save", "testing.assets.versions", "testing.assets.group", "testing.assets.move", "testing.assets.dataset", "testing.assets.shared", "testing.assets.environment", "testing.assets.suite", "testing.assets.delete", "testing.assets.login", "testing.assets.import", "testing.assets.settings",
	"testing.schedule.set", "testing.models.select", "testing.models.remove", "testing.capture.start", "testing.capture.finish", "testing.jobs.get", "testing.jobs.cancel",
	"testing.reports.list", "testing.reports.diagnose", "testing.reports.quality", "testing.runs.preview", "testing.runs.start", "testing.runs.get", "testing.runs.stop",
	"testing.replay.list", "testing.replay.image", "testing.replay.openVideo", "testing.visual.image", "testing.visual.approve", "testing.drafts.generated", "testing.drafts.importSelection",
	"testing.runtime.status", "testing.runtime.ensure", "testing.runtime.progress", "testing.runtime.cancel",
}

func webMethodsFor(surface string, i PluginInstall) []string {
	if !i.has(webTestingCapability) {
		return trialMethodsFor(surface, i)
	}
	if !i.has(webTestingCapability) || i.has(desktopTestCapability) || i.Current.Manifest.Execution != "sandboxed-ui" {
		return nil
	}
	if surface == "panels" {
		return []string{"testing.reports.list", "testing.runs.get", "testing.runs.stop"}
	}
	if surface != "leftSidebar" {
		return nil
	}
	if !i.has("chat:read") {
		return slices.DeleteFunc(slices.Clone(webMethods), func(m string) bool { return m == "testing.drafts.importSelection" })
	}
	return slices.Clone(webMethods)
}

type webOwner struct {
	key, hash, area, entry, frame, scope, kind string
	project                                    pluginScope
	version                                    uint64
}

func webScope(key string, i PluginInstall, project pluginScope) string {
	src := i.Current.Source
	src.Commit = ""
	data, _ := json.Marshal([]any{project.identity, project.path, key, src})
	return webDigest(data)
}
func (s *PluginService) webOwnerLocked(instance string, f pluginFrame, i PluginInstall) (webOwner, error) {
	if s.webTests == nil || s.closed || f.react || f.storageField != "" || !isPanelSurface(f.surface) || !i.featureEnabled(f.surface, f.entry) || s.scope(f.scope.window) != f.scope || !i.granted(f.scope, webCapability(i)) {
		return webOwner{}, errors.New("请在插件详情中统一授权网页自动化测试")
	}
	return webOwner{f.key, f.hash, f.surface, f.entry, instance, webScope(f.key, i, f.scope), strings.TrimPrefix(webCapability(i), "testing:"), f.scope, s.revisions[f.key]}, nil
}
func (s *PluginService) webValidLocked(o webOwner) bool {
	f, ok := s.frames[o.frame]
	if !ok || s.closed || f.key != o.key || f.hash != o.hash || f.scope != o.project {
		return false
	}
	i, err := s.currentLocked(o.key, o.hash, true)
	if err != nil {
		return false
	}
	current, e := s.webOwnerLocked(o.frame, f, i)
	return e == nil && current == o
}

type webReview struct {
	Title  string `json:"title"`
	Detail string `json:"detail"`
	Form   string `json:"form"`
}
type webTicket struct {
	owner   webOwner
	packet  webEnvelope
	form    string
	expires time.Time
}

func (s *PluginService) webDispatch(ctx context.Context, o webOwner, p webEnvelope) (any, error) {
	p.Kind = o.kind
	valid := func() bool { s.mu.Lock(); defer s.mu.Unlock(); return ctx.Err() == nil && s.webValidLocked(o) }
	raw, err := s.webTests.request(ctx, p, valid)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if ctx.Err() != nil || !s.webValidLocked(o) {
		return nil, errPluginChanged
	}
	var value struct {
		Approval *webReview `json:"approval"`
	}
	if json.Unmarshal(raw, &value) == nil && value.Approval != nil {
		if p.Approved || o.area != "leftSidebar" || (value.Approval.Form == "model" && p.Method != "testing.models.select") || (value.Approval.Form == "login" && p.Method != "testing.assets.login") || !slices.Contains([]string{"", "model", "login", "offline", "download"}, value.Approval.Form) {
			return nil, errPluginChanged
		}
		// One outstanding one-use review per frame. Neither the request body nor
		// ticket is ever sent to the opaque-origin sandbox.
		for k, v := range s.webReviews {
			if v.owner.frame == o.frame || time.Now().After(v.expires) {
				delete(s.webReviews, k)
			}
		}
		id := rand.Text()
		form := value.Approval.Form
		if form == "offline" || form == "download" {
			if p.Method != "testing.runtime.ensure" {
				return nil, errPluginChanged
			}
			p.provision = form
			form = ""
			value.Approval.Form = ""
		}
		s.webReviews[id] = webTicket{o, p, form, time.Now().Add(3 * time.Minute)}
		return map[string]any{"webTicket": id, "review": value.Approval}, nil
	}
	if p.Method == "testing.replay.openVideo" {
		var link string
		var options struct{ OffsetMS int64 }
		if json.Unmarshal(raw, &link) != nil || json.Unmarshal(p.Params, &options) != nil {
			return nil, errPluginChanged
		}
		u, err := url.Parse(link)
		if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.Port() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || !strings.Contains(u.Path, "/video/") {
			return nil, errors.New("录屏附件无效")
		}
		return map[string]any{"webMedia": link, "offsetMs": min(max(options.OffsetMS, 0), int64(24*time.Hour/time.Millisecond))}, nil
	}
	if o.kind == "trial" {
		if p.Method == "testing.assets.list" {
			// Return only the fields consumed by the test assistant. Secrets, endpoint
			// addresses and all unrelated project settings stay in the Work service.
			var library struct {
				Revision  string          `json:"revision"`
				Selected  string          `json:"selected"`
				Cases     json.RawMessage `json:"cases"`
				Providers []struct {
					ID     string `json:"id"`
					Models []struct {
						ID string `json:"id"`
					} `json:"models"`
				} `json:"providers"`
			}
			if json.Unmarshal(raw, &library) != nil || library.Revision == "" {
				return nil, errPluginChanged
			}
			return library, nil
		}
		if p.Method == "testing.models.select" {
			return true, nil
		}

	}
	if p.Method == "testing.assets.list" {
		var data map[string]json.RawMessage
		if json.Unmarshal(raw, &data) != nil {
			return nil, errPluginChanged
		}
		delete(data, "flowSites")
		var providers []map[string]json.RawMessage
		if json.Unmarshal(data["providers"], &providers) == nil {
			for _, provider := range providers {
				delete(provider, "keyName")
				delete(provider, "baseURL")
				delete(provider, "icon")
			}
			data["providers"], _ = json.Marshal(providers)
		}
		var schedules []json.RawMessage
		_ = json.Unmarshal(data["timed"], &schedules)
		// Preview keys belong to the service. Timed settings may be displayed,
		// but the iframe must never receive a reusable native preview key.
		var rows []map[string]json.RawMessage
		if json.Unmarshal(data["timed"], &rows) == nil {
			for _, row := range rows {
				delete(row, "previewKey")
			}
			data["timed"], _ = json.Marshal(rows)
		}
		if len(schedules) == 0 {
			delete(s.webTimed, o.scope)
			_ = os.Remove(s.webScheduleFile(o))
		}
		return data, nil
	}
	if p.Method == "testing.schedule.set" && p.Approved {
		var opts struct{ Enabled bool }
		if json.Unmarshal(p.Params, &opts) == nil && opts.Enabled {
			if err := s.registerWebScheduleLocked(o); err != nil {
				return nil, err
			}
		}
	}
	var event string
	switch p.Method {
	case "testing.runs.start", "testing.runs.stop":
		event = "testing.runs.changed"
	case "testing.assets.versions", "testing.assets.backup":
	default:
		if strings.HasPrefix(p.Method, "testing.assets.") || strings.HasPrefix(p.Method, "testing.models.") || p.Method == "testing.schedule.set" {
			event = "testing.assets.changed"
		}
	}
	if event != "" {
		for id, f := range s.frames {
			if id != o.frame && f.key == o.key && f.hash == o.hash && f.scope.path == o.project.path && f.scope.identity == o.project.identity && isPanelSurface(f.surface) {
				s.sendFrameLocked(id, event, struct{}{})
			}
		}
	}
	return raw, nil
}

// Called exclusively by FrameCall in the trusted renderer. The private method
// is absent from both availableMethods and the sandbox dispatch table.
func (s *PluginService) resolveWebReview(ctx context.Context, scope pluginScope, ref PluginRef, instance, surface, raw string) (any, error) {
	var answer struct {
		Ticket  string
		Allow   bool
		Private json.RawMessage
	}
	if len(raw) > 65536 || json.Unmarshal([]byte(raw), &answer) != nil || surface != "leftSidebar" {
		return nil, errPluginChanged
	}
	s.mu.Lock()
	v, ok := s.webReviews[answer.Ticket]
	if !ok || v.owner.project != scope || v.owner.key != ref.Key || v.owner.hash != ref.Hash || v.owner.frame != instance || !s.webValidLocked(v.owner) {
		s.mu.Unlock()
		return nil, errPluginChanged
	}
	delete(s.webReviews, answer.Ticket)
	s.mu.Unlock()
	if !answer.Allow {
		return nil, errors.New("已取消本次审阅")
	}
	if time.Now().After(v.expires) {
		return nil, errPluginExpired
	}
	p := v.packet
	p.Approved = true
	if v.form != "" {
		if len(answer.Private) == 0 || answer.Private[0] != '{' {
			return nil, errors.New("请补齐 Work 审阅表单")
		}
		p.Private = string(answer.Private)
	} else if len(answer.Private) > 0 {
		return nil, errPluginChanged
	}
	return s.webDispatch(ctx, v.owner, p)
}
func (s *PluginService) webDetachLocked(id string) {
	if s.webTests == nil || s.closed {
		return
	}
	for ticket, v := range s.webReviews {
		if v.owner.frame == id {
			delete(s.webReviews, ticket)
		}
	}
	if o, ok := s.webOwners[id]; ok {
		delete(s.webOwners, id)
		s.wg.Go(func() {
			_, _ = s.webTests.call(s.ctx, webEnvelope{Kind: o.kind, Scope: o.scope, Frame: id, Method: "internal.detach"}, func() bool { return true }, false)
		})
	}
}
func (s *PluginService) webRevokeLocked(key string) {
	if s.webTests == nil || s.closed {
		return
	}
	i, exists := s.db.Installed[key]
	for scope, o := range s.webProjects {
		if o.key != key {
			continue
		}
		if exists && i.Enabled && i.Current.Manifest.Hash == o.hash && i.granted(o.project, webCapability(i)) {
			continue
		}
		delete(s.webTimed, scope)
		if !exists || !i.granted(o.project, webCapability(i)) {
			_ = os.Remove(s.webScheduleFile(o))
		}
		delete(s.webProjects, scope)
		s.wg.Go(func() {
			_, _ = s.webTests.call(s.ctx, webEnvelope{Kind: o.kind, Scope: scope, Frame: o.frame, Method: "internal.revoke"}, func() bool { return true }, false)
		})
	}
	for k, ticket := range s.webReviews {
		if ticket.owner.key == key {
			delete(s.webReviews, k)
		}
	}
}

// Remember only a hash of the already-approved plugin, scope and menu. The
// runner owns the actual schedule, preview, duplicate check and local times.
func (s *PluginService) webScheduleFile(o webOwner) string {
	key := webDigest([]byte(o.scope + "\x00" + o.hash + "\x00" + o.entry))
	return filepath.Join(filepath.Dir(s.webTests.home), "scheduled", key)
}
func (s *PluginService) registerWebScheduleLocked(o webOwner) error {
	path := s.webScheduleFile(o)
	if os.MkdirAll(filepath.Dir(path), 0700) != nil || writeAppSettings(path, []byte("{}")) != nil {
		return errors.New("定时设置已提交，但 Work 无法保存关联，请检查存储权限，重新确认此套件")
	}
	s.webTimed[o.scope] = o
	return nil
}
func (s *PluginService) webScheduleValidLocked(o webOwner) bool {
	if s.closed || s.webTests == nil {
		return false
	}
	i, ok := s.db.Installed[o.key]
	if !ok || !i.Enabled || len(i.Current.Manifest.Problems) > 0 || i.Current.Manifest.Hash != o.hash || !i.featureEnabled("leftSidebar", o.entry) || !i.granted(o.project, webCapability(i)) {
		return false
	}
	p := s.app.Projects
	p.Mu.Lock()
	listed := p.remotePath == "" && slices.Contains(p.Paths, o.project.path)
	p.Mu.Unlock()
	if !listed {
		return false
	}
	identity, err := automationIdentity(o.project.path, o.project.path)
	if err != nil || identity != o.project.identity {
		return false
	}
	info, err := os.Lstat(s.webScheduleFile(o))
	return err == nil && info.Mode().IsRegular()
}
func (s *PluginService) webScheduleTargetsLocked() []webOwner {
	if s.closed || s.webTests == nil || !s.loaded {
		return nil
	}
	// Rebuild from current grants, so neither a stale window nor the absence of
	// a cached iframe can keep or duplicate a timer. No regular plugin is opened.
	targets := map[string]webOwner{}
	for key, i := range s.db.Installed {
		if !i.Enabled || !i.authorized(webTestingCapability) || i.Current.Manifest.Execution != "sandboxed-ui" {
			continue
		}
		for _, root := range s.linkedProjectsLocked(i, false) {
			project := pluginScope{path: root.Path, identity: root.ID}
			scope := webScope(key, i, project)
			for _, item := range i.Current.Manifest.Items {
				if item.Kind != "panels" || item.LeftSidebarTitle == "" {
					continue
				}
				o := webOwner{kind: "web", key: key, hash: i.Current.Manifest.Hash, area: "leftSidebar", entry: item.ID, frame: "work-schedule-v1", scope: scope, project: project, version: s.revisions[key]}
				if s.webScheduleValidLocked(o) {
					targets[scope] = o
					s.webProjects[scope] = o
					break
				}
			}
		}
	}
	s.webTimed = targets
	result := make([]webOwner, 0, len(targets))
	for _, o := range targets {
		result = append(result, o)
	}
	return result
}
func (s *PluginService) webCheckSchedules() {
	s.mu.Lock()
	active := s.webScheduleTargetsLocked()
	s.mu.Unlock()
	for _, o := range active {
		valid := func() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.webScheduleValidLocked(o) }
		if !valid() {
			continue
		}
		_, err := s.webTests.call(s.ctx, webEnvelope{Kind: o.kind, Scope: o.scope, Frame: o.frame, Method: "internal.tick"}, valid, true)
		if err != nil {
			continue
		}
		s.mu.Lock()
		for id, f := range s.frames {
			if f.key == o.key && f.hash == o.hash && f.scope.path == o.project.path && f.scope.identity == o.project.identity && isPanelSurface(f.surface) {
				s.sendFrameLocked(id, "testing.assets.changed", struct{}{})
			}
		}
		s.mu.Unlock()
	}
}
func (s *PluginService) webClock() {
	timer := time.NewTicker(20 * time.Second)
	defer timer.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-timer.C:
			s.webCheckSchedules()
		}
	}
}
