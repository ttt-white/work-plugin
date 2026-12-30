package desk

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestGroupDirectoryCursor(t *testing.T) {
	h := setup(t)
	h.connect(t)
	h.mode(t, "pages-many")
	ids := map[string]bool{}
	cursor := ""
	for i, n := range []int{2, 0, 199, 200, 200, 200, 200, 200, 7} {
		page, err := h.FindTargets(t.Context(), account, "group", "", cursor)
		requireOK(t, err)
		if len(page.Items) != n || page.Warning != "" || page.More != (i < 8) || page.More != (page.NextCursor != "") {
			t.Fatalf("page %d, items %d more=%v warning=%v", i, len(page.Items), page.More, page.Warning)
		}
		for _, row := range page.Items {
			ids[row.ID] = true
		}
		if i == 0 && page.NextCursor != "opaque+page=/2" {
			t.Fatal("non-opaque cursor")
		}
		cursor = page.NextCursor
	}
	if len(ids) != 1207 || !ids["team-1207"] || !ids["team-201"] {
		t.Fatal(len(ids))
	}
	if strings.Count(h.log(), "+my-groups") != 9 || strings.Contains(h.log(), "+chat-search") {
		t.Fatal("unexpected commands")
	}
	page, err := h.FindTargets(t.Context(), account, "group", "外部", "")
	requireOK(t, err)
	if page.NextCursor != "search+/=" || !page.More || len(page.Items) != 1 || page.Items[0].Name != "外部补查一" {
		t.Fatal(page)
	}
	page, err = h.FindTargets(t.Context(), account, "group", "外部", page.NextCursor)
	requireOK(t, err)
	if page.More || page.NextCursor != "" || len(page.Items) != 1 || page.Items[0].Name != "外部补查二" {
		t.Fatal(page)
	}
}

func TestGroupDirectoryIncomplete(t *testing.T) {
	h := setup(t)
	h.connect(t)
	h.mode(t, "pages-fail")
	first, err := h.FindTargets(t.Context(), account, "group", "", "")
	requireOK(t, err)
	if _, err = h.FindTargets(t.Context(), account, "group", "", first.NextCursor); err == nil || !strings.Contains(err.Error(), "网络") {
		t.Fatal(err)
	}
	h.mode(t, "pages-recovered")
	page, err := h.FindTargets(t.Context(), account, "group", "", first.NextCursor)
	requireOK(t, err)
	if len(page.Items) != 0 || !page.More || page.NextCursor == "" {
		t.Fatal(page)
	}
	h.mode(t, "pages-failed-result")
	page, err = h.FindTargets(t.Context(), account, "group", "", "")
	requireOK(t, err)
	if len(page.Items) != 1 || !page.More || page.Warning == "" || strings.Contains(page.Warning, "private-error") {
		t.Fatal(page)
	}
	h.mode(t, "pages-search-fail")
	page, err = h.FindTargets(t.Context(), account, "group", "外部", "search+/=")
	requireOK(t, err)
	if len(page.Items) != 1 || !page.More || page.Warning == "" || page.Items[0].ID != "extra-part" {
		t.Fatal(page)
	}
	h.mode(t, "pages-repeated")
	page, err = h.FindTargets(t.Context(), account, "group", "", "cursor-a")
	requireOK(t, err)
	if !page.More || page.NextCursor != "" {
		t.Fatal("must not follow a repeated cursor")
	}
	for _, cursor := range []string{"\x00", "hello\nthere", strings.Repeat("c", 4097)} {
		if _, err = h.FindTargets(t.Context(), account, "group", "", cursor); !errors.Is(err, errStale) {
			t.Fatal("bad cursor accepted")
		}
	}
	if _, err = h.FindTargets(t.Context(), account, "sender", "", "wrong"); !errors.Is(err, errStale) {
		t.Fatal("contact accepted a group cursor")
	}
	requireOK(t, h.Choose(second))
	if _, err = h.FindTargets(t.Context(), account, "group", "", first.NextCursor); !errors.Is(err, errStale) {
		t.Fatal("stale account accepted")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = h.FindTargets(ctx, second, "group", "", ""); err == nil {
		t.Fatal("cancelled call accepted")
	}
}

func TestGroupPageEvidence(t *testing.T) {
	for _, raw := range []string{
		"{}",
		"{\"complete\":true}",
		"{\"hasMore\":false}",
		"{\"hasMore\":false,\"complete\":false}",
		"{\"hasMore\":false,\"complete\":true,\"partial\":true}",
		"{\"hasMore\":false,\"complete\":true,\"truncated\":true}",
		"{\"hasMore\":false,\"complete\":true,\"failedCount\":1}",
		"{\"hasMore\":false,\"complete\":true,\"failures\":[{}]}",
	} {
		var page Results
		page.groupPage(object(decode([]byte(raw))), "")
		if !page.More || page.NextCursor != "" {
			t.Error("incomplete page incorrectly reported as complete", raw)
		}
	}
}
