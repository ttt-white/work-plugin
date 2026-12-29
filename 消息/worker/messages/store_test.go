package messages

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBotMigrationUTF16Titles(t *testing.T) {
	if got := botShortText("a😀bc", 4); got != "a😀…" {
		t.Fatal(got)
	}
	if got := botShortText("a😀bc", 3); got != "a…" {
		t.Fatal(got)
	}
	for _, n := range []int{22, 23, 24} {
		prefix := strings.Repeat("字", n)
		want := prefix
		if n == 22 {
			want += "😀"
		}
		if got := botFollowName("", prefix+"😀后续"); got != want {
			t.Fatalf("%q, want %q", got, want)
		}
	}
}

func TestBotMigrationNoticesReopenExistingStore(t *testing.T) {
	ctx := t.Context()
	root := t.TempDir()
	makeApp := func() *AppService {
		app := &AppService{Projects: &ProjectStore{File: filepath.Join(root, "projects.json")}, Models: ModelCatalog{}, host: emptyHost{}}
		t.Cleanup(app.bots.close)
		return app
	}
	first := makeApp()
	now := time.Date(2026, 12, 29, 10, 0, 0, 0, time.Local)
	if err := TickBotNotices(ctx, first, now); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "messages")); !os.IsNotExist(err) {
		t.Fatal("unused message store created", err)
	}
	b := NewBotService(first)
	prefs, err := b.BotPreferences(ctx)
	if err != nil {
		t.Fatal(err)
	}
	prefs.Proactive = true
	if _, err = b.SaveBotPreferences(ctx, prefs); err != nil {
		t.Fatal(err)
	}
	first.bots.close()
	next := makeApp()
	for range 2 {
		if err = TickBotNotices(ctx, next, now); err != nil {
			t.Fatal(err)
		}
	}
	in, err := NewBotService(next).ReadBotInbox(ctx, false, 0)
	if err != nil || len(in.Entries) != 1 || !strings.HasPrefix(in.Entries[0].Body, "每日简报") {
		t.Fatal(in, err)
	}
	// A partial JSON value must not enable a background action or keep
	// previously saved conversations from opening.
	if _, err = next.bots.db.Execute(ctx, "UPDATE bot_settings SET data=? WHERE key='prefs'", []byte(`{"revision":3,"proactive":true,"ai":true,"resumeSince":123,"openIn":0}`)); err != nil {
		t.Fatal(err)
	}
	next.bots.close()
	last := makeApp()
	b = NewBotService(last)
	if err = TickBotNotices(ctx, last, now.AddDate(0, 0, 1)); err != nil {
		t.Fatal(err)
	}
	in, err = b.ReadBotInbox(ctx, false, 0)
	p := in.Preferences
	if err != nil || len(in.Entries) != 1 || !p.NeedsReset || !p.ReviewPlans || p.Proactive || p.AI || p.StallMode == "resume" {
		t.Fatal(in, err)
	}
	if _, err = b.ListConversations(ctx, ""); err != nil {
		t.Fatal(err)
	}
	if _, err = b.SaveBotPreferences(ctx, BotPreferences{}); err == nil {
		t.Fatal("reset requires viewing the recovery settings")
	}
	p, err = b.SaveBotPreferences(ctx, p)
	if err != nil || p.Revision != 1 || p.NeedsReset {
		t.Fatal(p, err)
	}
	if saved, err := b.BotPreferences(ctx); err != nil || saved != p {
		t.Fatal(saved, err)
	}
}

func TestBotMigrationExpiredCollection(t *testing.T) {
	ctx := t.Context()
	app := &AppService{Projects: &ProjectStore{File: filepath.Join(t.TempDir(), "projects.json")}, Models: ModelCatalog{}, host: emptyHost{}}
	defer app.bots.close()
	b := NewBotService(app)
	if err := b.CreateBotCard(ctx, "dm_work", "expired_collect", BotCardSpec{Kind: "collect", Title: "复核"}); err != nil {
		t.Fatal(err)
	}
	// Move only the fixture's deadline into the past, without a wall clock wait.
	if _, err := app.bots.db.Execute(ctx, "UPDATE bot_cards SET data=?", []byte(`{"revision":1,"state":"open","spec":{"kind":"collect","title":"复核","deadline":1000,"allowText":true}}`)); err != nil {
		t.Fatal(err)
	}
	page, err := b.ReadBotInbox(ctx, false, 0)
	if err != nil || len(page.Entries) != 1 || page.Entries[0].Status != "past_due" {
		t.Fatal(page, err)
	}
	req := BotCardRequest{TopicID: "dm_work", Seq: page.Entries[0].Seq, Revision: 1, RequestID: "too_late", Action: "answer", Answer: BotAnswer{Person: "我", Text: "晚到"}}
	if err = b.RespondToCard(ctx, req); err == nil || !strings.Contains(err.Error(), "截止") {
		t.Fatal(err)
	}
	req.RequestID = "close_collect"
	req.Action = "close"
	if err = b.RespondToCard(ctx, req); err != nil {
		t.Fatal(err)
	}
	if page, err = b.ReadBotInbox(ctx, false, 0); err != nil || page.Entries[0].Status != "closed" {
		t.Fatal(page, err)
	}
}

func TestBotMigrationInboxPanel(t *testing.T) {
	ctx := t.Context()
	root := t.TempDir()
	open := func() *BotService {
		app := &AppService{Projects: &ProjectStore{File: filepath.Join(root, "projects.json")}, Models: ModelCatalog{}, host: emptyHost{}}
		t.Cleanup(app.bots.close)
		return NewBotService(app)
	}
	b := open()
	const topic = "dm_work"
	due := time.Now().Add(24 * time.Hour).UnixMilli()
	for i, title := range []string{"排期复核", "设计复核"} {
		if err := b.CreateBotCard(ctx, topic, []string{"date_card", "design_card"}[i], BotCardSpec{Kind: "collect", Title: title, Deadline: due}); err != nil {
			t.Fatal(err)
		}
	}
	index := func() []BotInboxEntry {
		t.Helper()
		page, err := b.ReadBotInboxIndex(ctx)
		if err != nil || len(page.Entries) != 2 {
			t.Fatalf("index: %+v / %v", page, err)
		}
		return page.Entries
	}
	a := index()[1]
	if a.Card != nil || !a.Pending || a.Title != "排期复核" || a.Status != "open" || a.Deadline != due || a.Kind != "collect" {
		t.Fatal(a)
	}
	until := time.Now().Add(time.Hour).UnixMilli()
	if b.SnoozeBotEntry(ctx, "other", a.Seq, until) == nil || b.SnoozeBotEntry(ctx, topic, a.Seq, 1) == nil || b.ArchiveBotEntry(ctx, "other", a.Seq, true) == nil {
		t.Fatal("invalid snooze or archive was accepted")
	}
	if _, err := b.ReadBotInboxEntry(ctx, "other", a.Seq); err == nil {
		t.Fatal("entry belongs to another thread")
	}
	snooze := func(at int64) {
		t.Helper()
		if err := b.SnoozeBotEntry(ctx, topic, a.Seq, at); err != nil {
			t.Fatal(err)
		}
	}
	snooze(until)
	b.app.bots.close()
	b = open()
	rows := index()
	if rows[1].SnoozedUntil != until || rows[0].SnoozedUntil != 0 {
		t.Fatal(rows)
	}
	v, err := b.ReadBotInboxEntry(ctx, topic, a.Seq)
	if err != nil || v.SnoozedUntil != until || v.Card == nil || v.Card.Spec.Deadline != due || v.Card.Revision != 1 {
		t.Fatal(v, err)
	}
	snooze(0)
	if index()[1].SnoozedUntil != 0 {
		t.Fatal("show now")
	}
	snooze(until)
	if _, err = b.app.bots.db.Execute(ctx, "UPDATE bot_snoozes SET until_ms=1"); err != nil {
		t.Fatal(err)
	}
	if got := index()[1]; got.SnoozedUntil != 0 || !got.Pending {
		t.Fatal("expired snooze", got)
	}
	snooze(until)
	if err = b.ArchiveBotEntry(ctx, topic, a.Seq, true); err != nil {
		t.Fatal(err)
	}
	if got := index()[1]; !got.Archived || got.SnoozedUntil != 0 || b.SnoozeBotEntry(ctx, topic, a.Seq, until) == nil {
		t.Fatal("archived snooze", got)
	}
	if err = b.ArchiveBotEntry(ctx, topic, a.Seq, false); err != nil {
		t.Fatal(err)
	}
	if got := index()[1]; got.Archived || got.SnoozedUntil != 0 {
		t.Fatal("restored", got)
	}
	snooze(until)
	if err = b.RespondToCard(ctx, BotCardRequest{TopicID: topic, Seq: a.Seq, Revision: 1, Action: "close", RequestID: "close_date_card"}); err != nil {
		t.Fatal(err)
	}
	if got := index()[1]; got.Status != "closed" || got.Pending || got.SnoozedUntil != 0 || b.SnoozeBotEntry(ctx, topic, a.Seq, until) == nil {
		t.Fatal("closed", got)
	}
}

func TestBotMigrationInboxIndexAcrossPages(t *testing.T) {
	ctx := t.Context()
	app := &AppService{Projects: &ProjectStore{File: filepath.Join(t.TempDir(), "projects.json")}, Models: ModelCatalog{}, host: emptyHost{}}
	defer app.bots.close()
	b := NewBotService(app)
	if err := b.CreateBotCard(ctx, "dm_work", "initial_card", BotCardSpec{Kind: "follow", Title: "早期事项"}); err != nil {
		t.Fatal(err)
	}
	body := strings.Repeat("检查", 140)
	if _, err := app.bots.db.Execute(ctx, `WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<300)
 INSERT INTO messages(topic,receipt,role,body,link,created) SELECT 'dm_work','archive'||x,'notice',?,'',x FROM n`, body); err != nil {
		t.Fatal(err)
	}
	page, err := b.ReadBotInbox(ctx, false, 0)
	if err != nil || !page.More || len(page.Entries) != 50 || page.Entries[0].Body != body {
		t.Fatal(len(page.Entries), err)
	}
	index, err := b.ReadBotInboxIndex(ctx)
	if err != nil || len(index.Entries) != 301 || index.More {
		t.Fatal(len(index.Entries), err)
	}
	for i, row := range index.Entries {
		if row.Seq != int64(301-i) || row.Card != nil || row.Pending != (i == 300) || len([]rune(row.Body)) > 160 {
			t.Fatal(i, row)
		}
	}
	old, err := b.ReadBotInboxEntry(ctx, "dm_work", index.Entries[300].Seq)
	if err != nil || old.Card == nil || old.Title != "早期事项" {
		t.Fatal(old, err)
	}
}
