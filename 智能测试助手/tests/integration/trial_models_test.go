package backend

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
	"ttjl/work/internal/plugins"
)

func TestTrialModelSelection(t *testing.T) {
	s := pluginTestService(t)
	const window = 3
	r := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("TRIAL_PACKAGE")})
	ref := pluginTestRef(s, window, r.Manifest.Key)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.grantLocked(window, ref, trialCapability, true); err != nil {
		t.Fatal(err)
	}
	const frame = "selection-test"
	if _, err := s.methodsLocked(window, ref, "leftSidebar", "trial", frame); err != nil {
		t.Fatal(err)
	}
	owner, err := s.webOwnerLocked(frame, s.frames[frame], s.db.Installed[ref.Key])
	if err != nil {
		t.Fatal(err)
	}
	const name = "work/codex/gpt-5"
	setModels := func(m ...Model) { s.app.Models.mu.Lock(); s.app.Models.Models = m; s.app.Models.mu.Unlock() }
	install := s.db.Installed[ref.Key]
	available := availableMethods("leftSidebar", install)
	if !slices.Contains(available, pluginModelList) || slices.Contains(available, pluginModelBegin) || slices.Contains(available, pluginModelGenerate) || slices.Contains(availableMethods("panels", install), pluginModelList) {
		t.Fatal("unexpected trial model capabilities")
	}
	row := Model{Agent: "codex", Value: "gpt-5", Efforts: []string{"low", "high"}}
	setModels(row, Model{Agent: "codex", Value: "gpt-5-text", TextOnly: true}, Model{Agent: "pi", Value: "local/deepseek#effort=high"})
	choices := s.trialChoicesLocked(owner)
	if len(choices) != 2 || choices[1].ID != "work/pi/local/deepseek%23effort=high" {
		t.Fatal("incorrect catalog", choices)
	}
	if choice, err := s.trialChoiceLocked(owner, name+"#effort=high"); err != nil || choice.effort != "high" || choice.Model != row.Value {
		t.Fatal("missing effort", err)
	}
	for _, level := range []string{"", "default", "max", "high#effort=low"} {
		if _, err := s.trialChoiceLocked(owner, name+"#effort="+level); err == nil {
			t.Fatal("invalid effort", level)
		}
	}
	const flash = "minimax-cn/MiniMax-M3.1-Flash"
	setModels(
		Model{Agent: "pi", Value: flash, Efforts: []string{"high", "xhigh", "max"}},
		Model{Agent: "pi", Value: "minimax-cn/MiniMax-M4"},
		Model{Agent: "pi", Value: "minimax-cn/MiniMax-M4-text", TextOnly: true},
		Model{Agent: "pi", Value: "minimax-cn/MiniMax-M2.7"},
		Model{Agent: "pi", Value: "other/not-minimax-m3"},
		Model{Agent: "pi", Value: "other/minimax-m30"},
		Model{Agent: "claude", Value: "MiniMax-M3"},
	)
	choices = s.trialChoicesLocked(owner)
	if len(choices) != 2 || choices[0].Model != flash || choices[1].Model != "minimax-cn/MiniMax-M4" || choices[1].family != "qwen3-vl" {
		t.Fatal("unexpected MiniMax trial catalog", choices)
	}
	if choice, err := s.trialChoiceLocked(owner, "work/pi/"+flash+"#effort=xhigh"); err != nil || choice.effort != "xhigh" || choice.family != "qwen3-vl" || choice.Model != flash {
		t.Fatal("MiniMax model or reasoning level changed", choice, err)
	}
	setModels(row)
	if _, err = s.trialConfigLocked(owner, name); err != nil {
		t.Fatal(err)
	}
	encode := func(v any) json.RawMessage {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	inventory := func(url string) json.RawMessage {
		return encode(Frame{"revision": "1", "selected": "p:" + name, "providers": []Frame{{"id": "p", "baseURL": url, "models": []Frame{{"id": name}}}}})
	}
	preview := encode(Frame{"previewId": "1", "plan": Frame{"model": name}})
	start := webEnvelope{Params: encode(Frame{"previewId": "1"})}
	if err = s.trialRememberLocked(owner, preview, inventory("http://127.0.0.1:0"+trialPath)); err == nil {
		t.Fatal("expired route accepted")
	}
	if _, err = s.trialStartLocked(owner, start); err == nil {
		t.Fatal("missing preview accepted")
	}
	if err = s.trialRememberLocked(owner, preview, inventory("https://example.invalid/v1")); err != nil {
		t.Fatal(err)
	}
	if lease, err := s.trialStartLocked(owner, start); err != nil || lease != nil {
		t.Fatal("manual model incorrectly routed")
	}
	remember := func() {
		if err := s.trialRememberLocked(owner, preview, inventory(s.trialRelay.url)); err != nil {
			t.Fatal(err)
		}
	}
	remember()
	setModels()
	if _, err = s.trialStartLocked(owner, start); err != errTrialModel {
		t.Fatal("unavailable model accepted")
	}
	setModels(row)
	remember()
	lease, err := s.trialStartLocked(owner, start)
	if err != nil || lease == nil {
		t.Fatal("live model not activated", err)
	}
	lease.run = "run"
	if _, err = s.trialStartLocked(owner, start); err == nil {
		t.Fatal("preview reused")
	}
	s.trialFinishLocked(owner, webEnvelope{Method: "testing.runs.get"}, encode(Frame{"runId": "run", "status": "passed"}))
	if lease.ctx.Err() == nil {
		t.Fatal("model still active after run completion")
	}
	remember()
	lease, err = s.trialStartLocked(owner, start)
	if err != nil || lease == nil {
		t.Fatal(err)
	}
	s.webDetachLocked(frame)
	if lease.ctx.Err() == nil {
		t.Fatal("model still active after detach")
	}
}
