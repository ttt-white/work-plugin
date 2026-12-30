package desk

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

func groupRule() Rule {
	return Rule{Name: "指定群聊", Kind: "group", Mode: "smart", Enabled: true,
		Groups: []Target{{ID: "group-1", Name: "客户反馈群"}, {ID: "group-2", Name: "研发协作群"}}}
}

func TestGroupRuleEditAndPersistence(t *testing.T) {
	h := setup(t)
	h.connect(t)
	r := Rule{Name: "历史单群", Kind: "group", Mode: "smart", Enabled: true, Target: "group-1", Label: "客户反馈群"}
	requireOK(t, h.SaveRule(account, r))
	original := h.view(t).Rules[1]
	if original.Target != "group-1" || original.Label != "客户反馈群" || len(original.Groups) != 0 {
		t.Fatal(original)
	}
	edit := original
	edit.Groups = append(groupRule().Groups, Target{ID: " group-1 ", Name: "重复群名", Detail: "不应保存"})
	edit.Groups[0].Detail = "16 人"
	requireOK(t, h.SaveRule(account, edit))
	h.shutdown()
	h = reopen(t, h.dir)
	h.connect(t)
	got := h.view(t).Rules[1]
	if got.ID != original.ID || got.Target != "" || got.Label != "" || !slices.Equal(got.Groups, groupRule().Groups) {
		t.Fatalf("multi selection not stored: %+v", got)
	}
	dup := Rule{Name: "冲突", Kind: "group", Mode: "inbox", Enabled: true, Target: "group-2", Label: "研发协作群"}
	if e := h.SaveRule(account, dup); e == nil || !strings.Contains(e.Error(), "研发协作群") {
		t.Fatal("missing conflict", e)
	}
	if h.SaveRule(second, got) == nil || len(h.view(t).Rules) != 2 {
		t.Fatal("wrong profile or non-atomic save")
	}
	got.Groups = got.Groups[1:]
	requireOK(t, h.SaveRule(account, got))
	last := h.view(t).Rules[1]
	if last.ID != original.ID || last.Target != "group-2" || last.Label != "研发协作群" || len(last.Groups) != 0 {
		t.Fatal(last)
	}
	requireOK(t, h.DeleteRule(account, last.ID))
	if h.SaveRule(account, got) == nil || len(h.view(t).Rules) != 1 {
		t.Fatal("stale group update")
	}
}

func TestMultiGroupListenerFanout(t *testing.T) {
	h := setup(t)
	h.connect(t)
	requireOK(t, h.DeleteRule(account, h.view(t).Rules[0].ID))
	r := groupRule()
	r.Mode = "inbox"
	requireOK(t, h.SaveRule(account, r))
	r.Name = "订单优先"
	r.Keywords = "订单"
	r.Mode = "smart"
	requireOK(t, h.SaveRule(account, r))
	requireOK(t, h.Start(account))
	v := h.wait(t, func(v Snapshot) bool {
		return len(v.Streams) == 2 && len(v.Messages) == 4 && len(v.Tasks) == 2 && v.Streams[0].Skipped == 2 && v.Streams[1].Skipped == 2
	})
	requireOK(t, h.Stop(t.Context(), account))
	if strings.Count(h.log(), "+listen-im") != 2 || strings.Contains(h.log(), "all-group") {
		t.Fatal(h.log())
	}
	for i, group := range groupRule().Groups {
		stream := v.Streams[i]
		if stream.Scope != "group:"+group.ID || stream.Received != 2 || !strings.Contains(h.log(), group.ID) {
			t.Fatal(stream, h.log())
		}
		matched := map[string]bool{}
		for _, m := range v.Messages {
			if m.Chat == group.ID {
				if m.Origin != group.Name {
					t.Fatal(m)
				}
				matched[m.Rule] = true
			}
		}
		if !matched["订单优先"] || !matched["指定群聊"] {
			t.Fatal("same message IDs in distinct groups must both survive", v.Messages)
		}
	}
	requireOK(t, h.Start(account))
	h.wait(t, func(v Snapshot) bool {
		return len(v.Tasks) == 2 && len(v.Messages) == 4 && v.Streams[0].Skipped == 4 && v.Streams[1].Skipped == 4
	})
	requireOK(t, h.Stop(t.Context(), account))
}

func TestMultiGroupValidation(t *testing.T) {
	for _, target := range []Target{{ID: "", Name: "群"}, {ID: "g", Name: " "}, {ID: "-x", Name: "群"}, {ID: "a\nb", Name: "群"}, {ID: "g", Name: "a\x00b"}, {ID: strings.Repeat("x", 513), Name: "群"}} {
		rule := groupRule()
		rule.Groups = append(rule.Groups, target)
		if rule.normalize() == nil {
			t.Fatal(target)
		}
	}
	r := groupRule()
	for i := len(r.Groups); i < maxStreams; i++ {
		r.Groups = append(r.Groups, Target{ID: fmt.Sprintf("group-%d", i+1), Name: "群"})
	}
	other := Rule{Name: "@我", Kind: "at-me", Mode: "smart", Enabled: true}
	if _, _, err := planListeners([]Rule{r, other}); err == nil {
		t.Fatal("did not check total subscriptions")
	}
	other.Enabled = false
	if _, sources, err := planListeners([]Rule{r, other}); err != nil || len(sources) != maxStreams {
		t.Fatal(len(sources), err)
	}
	r.Groups = append(r.Groups, Target{ID: "extra", Name: "群"})
	if r.normalize() == nil {
		t.Fatal("did not check group count")
	}
	h := setup(t)
	h.connect(t)
	r.Groups = r.Groups[:maxStreams]
	if h.SaveRule(account, r) == nil || len(h.view(t).Rules) != 1 {
		t.Fatal("failed save should leave rules intact")
	}
	r.Enabled = false
	requireOK(t, h.SaveRule(account, r))
	r = h.view(t).Rules[1]
	r.Enabled = true
	if h.SaveRule(account, r) == nil || h.view(t).Rules[1].Enabled {
		t.Fatal("could enable too many sources")
	}
}
