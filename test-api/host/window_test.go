package backend

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The production Work iframe and trusted renderer talk to this host through
// an isolated test process in lieu of the OS webview's MyGo transport.
func TestAPIWorkWindow(t *testing.T) {
	if os.Getenv("API_WORK_WINDOW") != "1" {
		t.Skip("requires the staged renderer")
	}
	s, r, ref := apiWorkFixture(t)
	scope := s.scope(3)
	apiTestPermission(t, s, ref, true)
	_, tr, e := r.Verify(s.versions)
	if e != nil {
		t.Fatal(e)
	}
	item, e := r.Manifest.FindAsset("leftSidebar", "api")
	if e != nil {
		t.Fatal(e)
	}
	doc, e := tr.Asset(item)
	if e != nil {
		t.Fatal(e)
	}
	reportFile := filepath.Join(t.TempDir(), "report.json")
	var dialogs int
	s.apiTests.selectExport = func(_ context.Context, name string) (string, error) {
		if name != "接口测试报告" {
			t.Errorf("wrong export type %s", name)
			return "", errPluginChanged
		}
		dialogs++
		if dialogs == 1 {
			return "", nil
		}
		return reportFile, nil
	}
	var requests atomic.Int32
	orders := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || !slices.Contains([]string{"/orders/1001", "/orders/1002"}, r.URL.Path) {
			t.Error("unexpected local operation")
			w.WriteHeader(400)
			return
		}
		requests.Add(1)
		w.Header().Set("Content-Type", "application/json")
		state := "paid"
		if strings.HasSuffix(r.URL.Path, "1002") {
			state = "refunded"
		}
		w.Write([]byte("{\"code\":0,\"data\":{\"state\":\"" + state + "\"}}"))
	}))
	defer orders.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 65*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", filepath.Join("tests", "browser", "support", "api-window.mjs"))
	cmd.Dir = "../.."
	cmd.Stderr = os.Stderr
	input, e := cmd.StdinPipe()
	if e != nil {
		t.Fatal(e)
	}
	defer input.Close()
	output, e := cmd.StdoutPipe()
	if e != nil {
		t.Fatal(e)
	}
	if e = cmd.Start(); e != nil {
		t.Fatal(e)
	}
	enc := json.NewEncoder(input)
	if e = enc.Encode(map[string]any{"release": r, "html": doc, "base": orders.URL}); e != nil {
		t.Fatal(e)
	}
	type req struct {
		Op, Instance, Method, Raw, Ticket string
		Approved                          bool
	}
	var frame string
	var approvals, denied int
	invoke := func(q req) (any, error) {
		if q.Op == "methods" && frame == "" {
			frame = q.Instance
			s.mu.Lock()
			defer s.mu.Unlock()
			return s.methodsLocked(3, ref, "leftSidebar", "api", frame)
		}
		if frame == "" || q.Instance != frame {
			return nil, errPluginChanged
		}
		switch q.Op {
		case "hide", "detach":
			s.mu.Lock()
			s.invalidateDesktopLocked(frame, s.frames[frame])
			s.mu.Unlock()
			return nil, nil
		case "count":
			return requests.Load(), nil
		case "call":
			allowed := []string{"testing.assets.list", "testing.assets.save", "testing.api.debug", "testing.jobs.get", "testing.jobs.cancel", "testing.runs.preview", "testing.runs.start", "testing.runs.get", "testing.reports.list", "testing.reports.diagnose", "testing.api.export", "testing.replay.list", "testing.api.coverage", "testing.api.document", "testing.payload.append", "testing.payload.drop"}
			if !slices.Contains(allowed, q.Method) {
				return nil, errors.New("not in API fixture")
			}
			if q.Method == "testing.api.debug" || q.Method == "testing.assets.save" {
				var c struct {
					Case  struct{ URL, Mode string }
					Debug struct{ Case struct{ URL, Mode string } }
				}
				if json.Unmarshal([]byte(q.Raw), &c) != nil {
					return nil, errPluginChanged
				}
				if q.Method == "testing.api.debug" {
					c.Case = c.Debug.Case
				}
				if c.Case.URL != orders.URL+"/orders/{id}" || c.Case.Mode != "api" {
					return nil, errPluginChanged
				}
			}
			if q.Method == "testing.api.document" && !strings.Contains(q.Raw, "payloadId") {
				return nil, errPluginChanged
			}
			if q.Method == "testing.payload.append" && !strings.Contains(q.Raw, "testing.api.document") {
				return nil, errPluginChanged
			}
			v, e := s.host(ctx, scope, ref.Key, ref.Hash, "leftSidebar", frame, q.Method, []byte(q.Raw), nil)
			if e != nil {
				return nil, e
			}
			b, e := json.Marshal(v)
			return string(b), e
		case "resolve":
			s.mu.Lock()
			review := s.apiTests.reviews[frame]
			s.mu.Unlock()
			if review.form != "" || !slices.Contains([]string{"testing.api.debug", "testing.assets.save", "testing.runs.start"}, review.packet.Method) {
				return nil, errPluginChanged
			}
			if q.Approved {
				approvals++
			} else {
				denied++
			}
			if approvals > 3 {
				return nil, errPluginChanged
			}
			return s.resolveAPIReview(ctx, 3, frame, q.Ticket, "", q.Approved)
		}
		return nil, errPluginChanged
	}
	lines := bufio.NewScanner(output)
	lines.Buffer(nil, 256<<10)
	for lines.Scan() {
		var q req
		if json.Unmarshal(lines.Bytes(), &q) != nil {
			t.Fatal("renderer fixture message")
		}
		v, e := invoke(q)
		answer := map[string]any{"result": v}
		if e != nil {
			answer["error"] = e.Error()
		}
		if e = enc.Encode(answer); e != nil {
			t.Fatal(e)
		}
	}
	if e = lines.Err(); e != nil {
		t.Fatal(e)
	}
	if e = cmd.Wait(); e != nil {
		t.Fatal(e)
	}
	report, err := os.ReadFile(reportFile)
	if err != nil || dialogs != 2 || !json.Valid(report) || !strings.Contains(string(report), "work.testing/report/1") || !strings.Contains(string(report), "data.state") {
		t.Fatal("report file not saved", err)
	}
	for _, private := range []string{"127.0.0.1", "refunded", "paid", "orders/", "查询订单"} {
		if strings.Contains(string(report), private) {
			t.Fatal("unexpected private report field")
		}
	}
	if requests.Load() != 3 || approvals != 3 || denied != 1 {
		t.Fatalf("HTTP %d, confirmed %d, declined %d", requests.Load(), approvals, denied)
	}
	t.Log("Work iframe, trusted dialog, Go review, native sidecar and HTTP service passed")
}
