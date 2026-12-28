// Work integration source. It is compiled in the trusted application, never
// delivered to the sandbox. Only the host can resolve a review or a file path.
package backend

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"github.com/egoist/mygo"
	"net/url"
	"slices"
	"strings"
	"time"
)

const apiCapability = "testing:api"

var apiPanelMethods = []string{"testing.reports.list", "testing.runs.get", "testing.runs.stop"}
var apiPageMethods = append(slices.Clone(apiPanelMethods),
	"testing.reports.diagnose", "testing.reports.recordings", "testing.assets.list", "testing.assets.versions", "testing.assets.group", "testing.assets.save", "testing.assets.environment", "testing.assets.dataset", "testing.assets.suite", "testing.assets.shared", "testing.assets.delete", "testing.assets.import", "testing.assets.login",
	"testing.api.export", "testing.api.document", "testing.api.import", "testing.api.secret", "testing.api.file", "testing.api.debug", "testing.api.coverage", "testing.api.sources", "testing.api.flow", "testing.api.saveFlow", "testing.api.sites",
	"testing.runs.preview", "testing.runs.start", "testing.replay.list", "testing.replay.image", "testing.jobs.get", "testing.jobs.cancel", "testing.runtime.status", "testing.runtime.ensure", "testing.runtime.progress", "testing.runtime.cancel", "testing.models.select", "testing.payload.append", "testing.payload.drop")

func apiMethodsFor(surface string, i PluginInstall) []string {
	if i.Current.Manifest.Execution != "sandboxed-ui" || !i.has(apiCapability) || i.has(desktopTestCapability) {
		return nil
	}
	switch surface {
	case "panels":
		return apiPanelMethods
	case "leftSidebar":
		return apiPageMethods
	}
	return nil
}

type apiOwner struct {
	key, hash, instance, scope, frame string
	window                            int
	revision, epoch                   uint64
	project                           pluginScope
}
type apiReview struct {
	owner        apiOwner
	packet       apiPacket
	ticket, form string
	expires      time.Time
}
type apiHost struct {
	selectExport func(context.Context, string) (string, error)
	pipe         *apiPipe
	reviews      map[string]apiReview
	buffers      map[string]*apiBuffer
	owners       map[string]apiOwner
	// A batch can survive a closed page. Keep its scope until the grant ends.
	scopes map[string]apiOwner
}

func newAPIHost(root string) *apiHost {
	return &apiHost{selectExport: chooseAPIExport, pipe: newAPIPipe(root), reviews: map[string]apiReview{}, buffers: map[string]*apiBuffer{}, owners: map[string]apiOwner{}, scopes: map[string]apiOwner{}}
}
func apiDigest(input any) string {
	raw, _ := json.Marshal(input)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}
func (s *PluginService) apiOwnerLocked(instance string, frame pluginFrame, i PluginInstall) (apiOwner, error) {
	if s.closed || s.apiTests == nil || s.apiTests.pipe == nil || frame.scope.identity == "" || frame.react || frame.storageField != "" || len(apiMethodsFor(frame.surface, i)) == 0 || !i.featureEnabled(frame.surface, frame.entry) || s.scope(frame.scope.window) != frame.scope {
		return apiOwner{}, errPluginChanged
	}
	if !i.granted(frame.scope, apiCapability) {
		return apiOwner{}, errors.New("请在 Work 插件详情中为当前项目授权接口测试，然后重新加载")
	}
	source := i.Current.Source
	source.Commit = ""
	key := apiDigest([]any{frame.scope.identity, frame.scope.path, frame.key, source})
	return apiOwner{frame.key, frame.hash, instance, key, apiDigest([]any{instance, frame.hash, frame.desktopEpoch}), frame.scope.window, s.revisions[frame.key], frame.desktopEpoch, frame.scope}, nil
}
func (s *PluginService) apiCurrentLocked(o apiOwner) bool {
	f, ok := s.frames[o.instance]
	if !ok || s.closed || f.key != o.key || f.hash != o.hash || f.desktopEpoch != o.epoch || s.revisions[o.key] != o.revision {
		return false
	}
	i, err := s.currentLocked(o.key, o.hash, true)
	if err != nil {
		return false
	}
	current, err := s.apiOwnerLocked(o.instance, f, i)
	return err == nil && current == o
}
func (s *PluginService) apiValid(o apiOwner) func() bool {
	return func() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.apiCurrentLocked(o) }
}
func (s *PluginService) detachAPILocked(instance string) {
	h := s.apiTests
	if h == nil {
		return
	}
	delete(h.reviews, instance)
	delete(h.buffers, instance)
	if o, ok := h.owners[instance]; ok {
		delete(h.owners, instance)
		go h.pipe.invalidate(apiPacket{Scope: o.scope, Frame: o.frame, Kind: "api", Method: "internal.detach"})
	}
}
func (s *PluginService) revokeAPILocked(key string) {
	h := s.apiTests
	if h == nil {
		return
	}
	for id, owner := range h.owners {
		if owner.key == key {
			delete(h.reviews, id)
			delete(h.buffers, id)
		}
	}
	install, ok := s.db.Installed[key]
	for scope, o := range h.scopes {
		if o.key != key {
			continue
		}
		if ok && install.Enabled && install.Current.Manifest.Hash == o.hash && install.granted(o.project, apiCapability) {
			continue
		}
		delete(h.scopes, scope)
		go h.pipe.invalidate(apiPacket{Scope: scope, Frame: o.frame, Kind: "api", Method: "internal.revoke"})
	}
}
func (s *PluginService) callAPI(ctx context.Context, o apiOwner, method string, raw json.RawMessage) (any, error) {
	if len(raw) == 0 {
		raw = json.RawMessage("{}")
	}
	s.mu.Lock()
	if ctx.Err() != nil || !s.apiCurrentLocked(o) {
		s.mu.Unlock()
		return nil, errAPIReview
	}
	h := s.apiTests
	h.owners[o.instance] = o
	h.scopes[o.scope] = o
	for id, entry := range h.reviews {
		if time.Now().After(entry.expires) {
			delete(h.reviews, id)
		}
	}
	for id, entry := range h.buffers {
		if time.Now().After(entry.expires) {
			delete(h.buffers, id)
		}
	}
	switch method {
	case "testing.payload.append":
		defer s.mu.Unlock()
		return h.appendPayload(o.instance, raw)
	case "testing.payload.drop":
		defer s.mu.Unlock()
		var arg struct{ ID string }
		b := h.buffers[o.instance]
		if b != nil && json.Unmarshal(raw, &arg) == nil && arg.ID == b.id {
			delete(h.buffers, o.instance)
		}
		return true, nil
	}
	data, err := h.resolvePayload(o.instance, method, raw)
	s.mu.Unlock()
	if err != nil {
		return nil, err
	}
	if method == "testing.api.export" {
		return s.exportAPIJSON(ctx, o, data)
	}
	packet := apiPacket{Scope: o.scope, Frame: o.frame, Method: method, Kind: "api", Params: data}
	var approval struct{ Title, Detail, Form, PreviewKey string }
	if method == "testing.api.file" {
		var a struct{ Origin string }
		if json.Unmarshal(data, &a) != nil {
			return nil, errAPIReview
		}
		u, e := url.Parse(a.Origin)
		if e != nil || u.User != nil || u.Host == "" || u.Scheme != "http" && u.Scheme != "https" || a.Origin != u.Scheme+"://"+u.Host {
			return nil, errors.New("请先选择有效的上传站点")
		}
		approval.Title = "为接口选择文件"
		approval.Detail = "文件将仅授权给以下站点。选定后，发送请求前仍需确认。\n" + a.Origin
		approval.Form = "file"
	} else {
		result, e := h.pipe.call(ctx, packet, s.apiValid(o))
		if e != nil {
			return nil, e
		}
		var envelope struct{ Approval json.RawMessage }
		if json.Unmarshal(result, &envelope) != nil || len(envelope.Approval) == 0 {
			return result, nil
		}
		if json.Unmarshal(envelope.Approval, &approval) != nil || approval.Title == "" {
			return nil, errAPIReview
		}
		if method == "testing.api.debug" {
			if approval.PreviewKey == "" {
				return nil, errors.New("请更新接口测试运行组件后再调试")
			}
			var fields map[string]json.RawMessage
			var debug map[string]json.RawMessage
			if json.Unmarshal(data, &fields) != nil || json.Unmarshal(fields["debug"], &debug) != nil {
				return nil, errAPIReview
			}
			debug["previewKey"], _ = json.Marshal(approval.PreviewKey)
			fields["debug"], _ = json.Marshal(debug)
			packet.Params, _ = json.Marshal(fields)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.apiCurrentLocked(o) || ctx.Err() != nil {
		return nil, errAPIReview
	}
	if _, ok := h.reviews[o.instance]; ok {
		return nil, errors.New("请先完成已打开的 Work 审阅")
	}
	r := apiReview{o, packet, rand.Text(), approval.Form, time.Now().Add(3 * time.Minute)}
	h.reviews[o.instance] = r
	return map[string]any{"apiReview": true, "ticket": r.ticket, "title": approval.Title, "detail": approval.Detail, "form": approval.Form}, nil
}

// ResolveAPIReview is bound to the trusted Work renderer and deliberately
// absent from apiMethodsFor. The renderer submits only the choice and private
// data. The exact method, request and scope are those stored before review.
func (s *PluginService) ResolveAPIReview(ctx context.Context, instance, ticket, value string, approved bool) (string, error) {
	id, e := s.caller(ctx)
	if e != nil {
		return "", e
	}
	return s.resolveAPIReview(ctx, id, instance, ticket, value, approved)
}
func (s *PluginService) resolveAPIReview(ctx context.Context, id int, instance, ticket, value string, approved bool) (string, error) {
	s.mu.Lock()
	h := s.apiTests
	if h == nil {
		s.mu.Unlock()
		return "", errAPIReview
	}
	r, ok := h.reviews[instance]
	if !ok || id != r.owner.window || ticket != r.ticket || !s.apiCurrentLocked(r.owner) {
		s.mu.Unlock()
		return "", errAPIReview
	}
	delete(h.reviews, instance)
	s.mu.Unlock()
	if !approved {
		return "", errors.New("已取消 Work 审阅")
	}
	if time.Now().After(r.expires) || len(value) > 65536 {
		return "", errAPIReview
	}
	switch r.form {
	case "file":
		paths, e := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: "选择上传文件", Parent: mygo.CallerWindow(ctx), Multiple: false})
		if e != nil || len(paths) != 1 {
			return "", errors.New("已取消选择文件")
		}
		r.packet.File = paths[0]
	case "secret", "login", "model":
		if strings.TrimSpace(value) == "" {
			return "", errors.New("请补充认证信息")
		}
		r.packet.Private = value
	case "":
		if value != "" {
			return "", errAPIReview
		}
	default:
		return "", errAPIReview
	}
	r.packet.Approved = true
	data, err := h.pipe.call(ctx, r.packet, s.apiValid(r.owner))
	if err != nil {
		return "", err
	}
	if ctx.Err() != nil || !s.apiValid(r.owner)() {
		return "", errAPIReview
	}
	return string(data), nil
}
