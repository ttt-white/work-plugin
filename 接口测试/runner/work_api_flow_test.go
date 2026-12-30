package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Only the browser capture is a fixture. Saving, resolving, scheduling, binding,
// HTTP calls, assertions and replay are the running Test service implementation.
func TestWorkAPIOrderFlow(t *testing.T) {
	var mu sync.Mutex
	var hits []string
	recovered := false
	sequence := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "POST" && r.URL.Path == "/orders" {
			sequence++
			label := "B"
			if strings.Contains(string(data), "alpha") {
				label = "A"
			}
			hits = append(hits, "create-"+label)
			w.WriteHeader(201)
			if !recovered && label == "A" {
				fmt.Fprint(w, "{\"data\":{}}")
				return
			}
			fmt.Fprintf(w, "{\"data\":{\"id\":\"order-private-%s-%d\"}}", label, sequence)
			return
		}
		hits = append(hits, r.URL.Path)
		fmt.Fprint(w, "{\"data\":{\"state\":\"paid\"}}")
	}))
	defer srv.Close()
	s := newWorkServer(t.TempDir(), t.TempDir(), 2)
	defer s.close()
	p := workPacket{Scope: strings.Repeat("c", 64), Kind: "api", Frame: rand.Text()}
	v, err := s.session(p)
	if err != nil {
		t.Fatal(err)
	}
	call := func(method string, a workArgs, approved bool) any {
		_, a.Revision = v.apiAssetSnapshot()
		p.Method = method
		p.Approved = approved
		data, err := v.dispatch(context.Background(), p, a)
		if err != nil {
			t.Fatalf("%s: %v", method, err)
		}
		return data
	}
	source := call("testing.assets.save", workArgs{Case: TestCase{Name: "订单", Mode: "script", URL: srv.URL, Script: "await page.title()", Data: "[{\"name\":\"alpha\"},{\"name\":\"beta\"}]"}}, true).(TestCase)
	state := v.w.Library()
	rows, err := state.expandRows([]TestCase{source}, launchOptions{Browser: "headless"})
	if err != nil || len(rows) != 2 {
		t.Fatal(err)
	}
	capture := Run{ID: "browser-rows", Browser: "headless", Started: 1, Status: "passed"}
	calls := []ObservedCall{{Method: "POST", Path: "/orders", Status: 201, Body: true}, {Method: "GET", Path: "/orders/{param1}", Status: 200}}
	for _, exec := range rows {
		capture.Cases = append(capture.Cases, CaseResult{ID: exec.ID, BaseID: source.ID, Mode: "script", Name: exec.Case.Name, Status: "passed", Origin: srv.URL, SourceOrigin: srv.URL, Capture: &APIFlowCapture{Version: state.flowVersion(source, "headless"), Count: 2, Calls: calls}})
	}
	saveTestRun(t, v.w, capture)
	v.w.invalidateSummaries()
	sources := call("testing.api.sources", workArgs{}, false).([]APIFlowSource)
	if len(sources) != 2 {
		t.Fatalf("got %d sources", len(sources))
	}
	var refs []APIFlowRef
	for i, item := range sources {
		ref := item.Ref
		refs = append(refs, ref)
		f := call("testing.api.flow", workArgs{Flow: APIFlow{Ref: ref}}, false).(APIFlow)
		f.Steps[0].Request.Body = "{\"item\":\"" + []string{"alpha", "beta"}[i] + "\"}"
		f.Steps[0].Request.Extracts = []APIExtraction{{Name: "orderId", Path: "data.id"}}
		f.Steps[1].Request.Params[0].Value = "{{flow.orderId}}"
		f.Steps[1].Request.Assertions = append(f.Steps[1].Request.Assertions, APIAssertion{Kind: "equals", Path: "data.state", Value: "paid"})
		call("testing.api.saveFlow", workArgs{Flow: f}, true)
	}
	launch := func(refs []APIFlowRef) Run {
		preview := call("testing.runs.preview", workArgs{Request: LaunchRequest{Browser: "api", Workers: 2, Flows: refs}}, false).(workMap)
		if preview["writes"] != len(refs) {
			t.Fatalf("writes: %v", preview["writes"])
		}
		a := workArgs{PreviewID: preview["previewId"].(string), RequestID: rand.Text()}
		if call("testing.runs.start", a, false).(workMap)["approval"] == nil {
			t.Fatal("no review")
		}
		id := call("testing.runs.start", a, true).(workMap)["runId"].(string)
		return waitAPIRun(t, v.w, id)
	}
	first := launch(refs)
	if first.Status != "failed" || len(first.Cases) != 4 || first.Cases[0].FailureKind != "变量提取" || first.Cases[1].Status != "skipped" || first.Cases[1].Started != 0 || first.Cases[1].API != nil || first.Cases[3].Status != "passed" {
		t.Fatalf("unexpected flow status %+v", first.Cases)
	}
	for _, r := range first.Cases {
		evidence := call("testing.replay.list", workArgs{RunID: first.ID, RowID: r.ID}, false)
		data, _ := json.Marshal(evidence)
		if strings.Contains(string(data), "order-private-") || strings.Contains(string(data), "paid") {
			t.Fatal("business value leaked into replay")
		}
	}
	mu.Lock()
	if len(hits) != 3 || slices.ContainsFunc(hits, func(v string) bool { return strings.HasPrefix(v, "/orders/order-private-A-") }) || !slices.ContainsFunc(hits, func(v string) bool { return strings.HasPrefix(v, "/orders/order-private-B-") }) {
		t.Errorf("unexpected calls %v", hits)
	}
	recovered = true
	mu.Unlock()
	second := launch(refs[:1])
	if second.Status != "passed" {
		t.Fatal(second.Status)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(hits) != 5 || hits[3] != "create-A" || hits[4] != "/orders/order-private-A-3" {
		t.Fatalf("reused order on retry %v", hits)
	}
}

func TestWorkAPIPrivateCredentials(t *testing.T) {
	const key = "memory-only-fixture-value"
	var calls atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer "+key {
			t.Error("missing synthetic bearer")
			w.WriteHeader(401)
			return
		}
		w.Header().Set("Authorization", key)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, "{\"state\":\"paid\",\"echo\":%q}", key)
	}))
	defer srv.Close()
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("wrong site") }))
	defer other.Close()
	s := newWorkServer(t.TempDir(), t.TempDir(), 2)
	store := memoryKeys{}
	s.secrets = func(_ string) keyStore { return store }
	defer s.close()
	p := workPacket{Scope: strings.Repeat("a", 64), Kind: "api", Frame: rand.Text(), Method: "testing.api.secret"}
	v, err := s.session(p)
	if err != nil {
		t.Fatal(err)
	}
	ref := APISecretRef{Origin: srv.URL, Auth: "bearer"}
	in := workArgs{Action: "save", Secret: ref}
	review, err := v.dispatch(t.Context(), p, in)
	if err != nil || review == nil || len(store) != 0 {
		t.Fatal(err)
	}
	p.Approved = true
	p.Private = key
	if _, err = v.dispatch(t.Context(), p, in); err != nil {
		t.Fatal(err)
	}
	c := TestCase{Mode: "api", URL: srv.URL + "/orders/1", Name: "认证", API: &APIRequest{Method: "GET", TimeoutMS: 2000, Auth: "bearer", Assertions: []APIAssertion{{Kind: "status", Value: "200"}}}}
	for _, debug := range []bool{true, false} {
		r := v.w.requestAPI(t.Context(), c, debug)
		if r.Error != "" || r.Stats.Status != 200 {
			t.Fatal(r.FailureKind)
		}
		raw, _ := json.Marshal(r)
		if strings.Contains(string(raw), key) || !debug && (r.Body != "" || r.Headers != "") {
			t.Fatal("credential or debug body escaped")
		}
	}
	p.Scope = strings.Repeat("b", 64)
	second, err := s.session(p)
	if err != nil {
		t.Fatal(err)
	}
	if r := second.w.requestAPI(t.Context(), c, true); r.FailureKind != "接口认证" {
		t.Fatal("shared project credentials")
	}
	c.URL = other.URL + "/orders/1"
	if r := v.w.requestAPI(t.Context(), c, true); r.FailureKind != "接口认证" {
		t.Fatal("shared site credentials")
	}
	if calls.Load() != 2 {
		t.Fatal(calls.Load())
	}
	b, _ := json.Marshal(v.w.Library())
	if strings.Contains(string(b), key) {
		t.Fatal("key persisted in library")
	}
}

func TestWorkAPIRecordingReview(t *testing.T) {
	w := newTestApp(t)
	v := &workSession{kind: "api", w: w}
	p := workPacket{Method: "testing.reports.recordings"}
	r := Run{ID: "api-records", Started: time.Now().Add(-45 * 24 * time.Hour).UnixMilli(), Status: "failed", Cases: []CaseResult{{ID: "passed", Status: "passed", Video: "webm"}, {ID: "failed", Status: "failed", Video: "webm"}}}
	dir := saveTestRun(t, w, r)
	passed, failed := filepath.Join(dir, "case-0.webm"), filepath.Join(dir, "case-1.webm")
	for _, path := range []string{passed, failed} {
		if err := os.WriteFile(path, []byte("local-fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	result, err := v.apiRecordingCleanup(p, workArgs{Action: "preview"})
	if err != nil {
		t.Fatal(err)
	}
	preview := result.(workMap)
	usage := preview["usage"].(VideoUsage)
	if usage.Eligible != 1 {
		t.Fatal(usage)
	}
	a := workArgs{Action: "remove", ID: preview["before"].(string), Key: usage.PreviewKey}
	if _, e := v.apiRecordingCleanup(p, a); e != nil || !fileExists(passed) {
		t.Fatal("cleaned before approval", e)
	}
	p.Approved = true
	stale := a
	stale.Key = "wrong"
	if _, e := v.apiRecordingCleanup(p, stale); e == nil || !fileExists(passed) {
		t.Fatal("changed preview")
	}
	if _, e := v.apiRecordingCleanup(p, a); e != nil || fileExists(passed) || !fileExists(failed) || !fileExists(filepath.Join(dir, "result.json")) {
		t.Fatal("wrong cleanup", e)
	}
}
