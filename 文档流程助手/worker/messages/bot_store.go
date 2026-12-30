package messages

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"work-messages/internal/orchestration"
	"work-messages/internal/sqlite"
)

// Only invalidate caches across windows. Data is read from a local page.

const workBot = "work"
const botLimit = 9

var errBotScope = errors.New("工作区或分支已变化，请重新选择并确认")
var errBotStale = errors.New("计划已经更改或确认，请重新打开话题")

// Never acquire an orchestration/automation lock from a message transaction.
type botStore struct {
	mu           sync.Mutex
	actions      sync.Mutex
	db           *sqlite.DB
	closed       bool
	resumeSince  atomic.Int64 // nonzero only while retrying failed read-only work is enabled
	events       chan struct{}
	sending      map[string]*botReplyRecorder
	timePreviews map[string]botTimePreview // protected by actions
}
type BotService struct{ app *AppService }

func NewBotService(app *AppService) *BotService { return &BotService{app} }

type BotProfile struct {
	LimitCalls bool     `json:"limitCalls,omitempty"`
	Delegates  []string `json:"delegates,omitempty"`
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Avatar     string   `json:"avatar"`
	Role       string   `json:"role"`
	Agent      string   `json:"agent"`
	Model      string   `json:"model"`
	Effort     string   `json:"effort"`
	Disabled   bool     `json:"disabled"`
	Revision   int      `json:"revision"`
}
type BotScope struct {
	ProjectPath   string `json:"projectPath"`
	WorkspacePath string `json:"workspacePath"`
	Branch        string `json:"branch"`
	Identity      string `json:"identity"`
}
type BotConversation struct {
	ID        string   `json:"id"`
	Kind      string   `json:"kind"`
	ProfileID string   `json:"profileId"`
	Title     string   `json:"title"`
	Scope     BotScope `json:"scope"`
	Preview   string   `json:"preview"`
	Status    string   `json:"status"`
	UpdatedAt int64    `json:"updatedAt"`
	Unread    int      `json:"unread"`
}
type BotInbox struct {
	ReviewPlans   bool              `json:"reviewPlans,omitempty"`
	Profiles      []BotProfile      `json:"profiles"`
	Conversations []BotConversation `json:"conversations"`
}
type BotMessage struct {
	Context   *BotMessageContext `json:"context,omitempty"`
	Card      *BotCard           `json:"card,omitempty"`
	Seq       int64              `json:"seq"`
	Role      string             `json:"role"`
	Body      string             `json:"body"`
	Link      string             `json:"link"`
	CreatedAt int64              `json:"createdAt"`
	Mentions  []BotMention       `json:"mentions,omitempty"`
	Quote     *BotQuote          `json:"quote,omitempty"`
	Activity  *BotReplyActivity  `json:"activity,omitempty"`
}
type BotQuote struct {
	Author    string       `json:"author,omitempty"`
	Seq       int64        `json:"seq"`
	Body      string       `json:"body"`
	CreatedAt int64        `json:"createdAt"`
	Mentions  []BotMention `json:"mentions,omitempty"`
}
type BotTopic struct {
	ScheduleDismissed bool              `json:"scheduleDismissed,omitempty"`
	FollowUps         []BotFollowUp     `json:"followUps,omitempty"`
	Conversation      BotConversation   `json:"conversation"`
	Messages          []BotMessage      `json:"messages"`
	Plan              *BotPlan          `json:"plan,omitempty"`
	Tasks             []BotTaskBinding  `json:"tasks"`
	MoreTasks         bool              `json:"moreTasks,omitempty"`
	Schedule          *BotSchedule      `json:"schedule,omitempty"`
	Replying          *BotReplyActivity `json:"replying,omitempty"`
	More              bool              `json:"more"`
}

func (b *BotService) local(ctx context.Context) error { return ctx.Err() }

func (s *botStore) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	if s.db != nil {
		_ = s.db.Close()
		s.db = nil
	}
}
func (s *botStore) open(file string) (*sqlite.DB, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || file == "" {
		return nil, errors.New("消息服务不可用")
	}
	if s.db != nil {
		return s.db, nil
	}
	dir := filepath.Dir(file)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "messages.db")
	if info, err := os.Lstat(path); err == nil && !info.Mode().IsRegular() {
		return nil, errors.New("消息数据库必须为普通文件")
	}
	ctx := context.Background()
	db, err := sqlite.Open(ctx, path, sqlite.OpenOptions{})
	if err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		db.Close()
		return nil, err
	}
	_, err = db.Transaction(ctx, []sqlite.Statement{
		{SQL: `CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, data BLOB NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_hidden(kind TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(kind,id))`},
		{SQL: `CREATE TABLE IF NOT EXISTS topics(id TEXT PRIMARY KEY, scope TEXT NOT NULL, data BLOB NOT NULL, plan BLOB, status TEXT NOT NULL DEFAULT '', read_seq INTEGER NOT NULL DEFAULT 0)`},
		{SQL: `CREATE INDEX IF NOT EXISTS topics_scope ON topics(scope)`},
		{SQL: `CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL REFERENCES topics(id), receipt TEXT UNIQUE NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, link TEXT NOT NULL, created INTEGER NOT NULL)`},
		{SQL: `CREATE INDEX IF NOT EXISTS messages_topic ON messages(topic,seq)`},
		{SQL: `CREATE TABLE IF NOT EXISTS message_mentions(receipt TEXT PRIMARY KEY REFERENCES messages(receipt) ON DELETE CASCADE, data BLOB NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS message_activity(receipt TEXT PRIMARY KEY REFERENCES messages(receipt) ON DELETE CASCADE, data BLOB NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS message_context(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE, parent INTEGER NOT NULL DEFAULT 0, data BLOB NOT NULL)`},
		{SQL: `CREATE INDEX IF NOT EXISTS message_parent ON message_context(parent) WHERE parent>0`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_waiting_reports(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE,topic TEXT NOT NULL)`},
		{SQL: `CREATE INDEX IF NOT EXISTS bot_waiting_topic ON bot_waiting_reports(topic,seq)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_cards(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE, state TEXT NOT NULL, data BLOB NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_archive(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_snoozes(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE, until_ms INTEGER NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_settings(key TEXT PRIMARY KEY, data BLOB NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_usage(day TEXT PRIMARY KEY,count INTEGER NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_summaries(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE, body TEXT NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_notes(id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS merged_reads(seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bindings(run TEXT PRIMARY KEY, topic TEXT NOT NULL REFERENCES topics(id), scheduled INTEGER NOT NULL, revision INTEGER NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_foreground(run TEXT PRIMARY KEY REFERENCES bindings(run) ON DELETE CASCADE, topic TEXT NOT NULL, priority INTEGER NOT NULL, status TEXT NOT NULL)`},
		{SQL: `CREATE INDEX IF NOT EXISTS bot_foreground_topic ON bot_foreground(topic,priority)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_routine_dismissals(topic TEXT PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE, revision INTEGER NOT NULL)`},
		{SQL: `CREATE TABLE IF NOT EXISTS bot_follow_runs(occurrence TEXT PRIMARY KEY,run TEXT UNIQUE NOT NULL,topic TEXT NOT NULL,posted INTEGER NOT NULL DEFAULT 0)`},
		{SQL: `CREATE INDEX IF NOT EXISTS bot_follow_topic ON bot_follow_runs(topic)`},
		{SQL: `CREATE TABLE IF NOT EXISTS plan_submissions(id TEXT PRIMARY KEY, fingerprint BLOB NOT NULL, topic TEXT NOT NULL REFERENCES topics(id))`},
	})
	if err == nil {
		err = db.TransactionFunc(ctx, mergeBotDirectMessages)
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	prefs, err := botPreferences(ctx, db)
	if err != nil {
		db.Close()
		return nil, err
	}
	s.resumeSince.Store(prefs.ResumeSince)
	s.db = db
	return db, nil
}
func (b *BotService) database(ctx context.Context) (*sqlite.DB, error) {
	if err := b.local(ctx); err != nil {
		return nil, err
	}
	return b.app.bots.open(b.app.Projects.File)
}
func (s BotScope) key() string { return s.Identity + "/" + s.Branch }
func (b *BotService) resolve(ctx context.Context, scope BotScope) (BotScope, automationTarget, error) {
	if err := b.local(ctx); err != nil {
		return scope, automationTarget{}, err
	}
	return b.app.resolveBotScope(ctx, scope)
}

// A plan, never the inbox, is bound to a verified local checkout.
func (b *BotService) PlanWorkspace(ctx context.Context, scope BotScope) (BotScope, error) {
	resolved, _, err := b.resolve(ctx, scope)
	return resolved, err
}

// Used by the scheduler as well as desktop requests. No native window calls
// are needed when revalidating a confirmed binding under the scheduler lock.
func (s *AppService) resolveBotScope(ctx context.Context, scope BotScope) (BotScope, automationTarget, error) {
	var out BotScope
	err := s.host.Call(ctx, "execution.scope", scope, &out)
	return out, automationTarget{project: out.ProjectPath, path: out.WorkspacePath, identity: out.Identity}, err
}

func (s *botStore) signal() {
	s.mu.Lock()
	defer s.mu.Unlock()
	select {
	case s.events <- struct{}{}:
	default:
	}
}
func (p BotProfile) worker() WorkerTask {
	return WorkerTask{Agent: p.Agent, Model: p.Model, Effort: p.Effort, Surface: "chat", Title: p.Name}
}
func (b *BotService) ListBots(ctx context.Context) ([]BotProfile, error) {
	db, err := b.database(ctx)
	if err != nil {
		return nil, err
	}
	work := BotProfile{ID: workBot, Name: "Work Bot", Avatar: "🤖", Role: "负责回答问题、规划任务、选择助手和汇总交付结果。"}
	catalog := b.app.Models
	catalog.mu.RLock()
	for _, m := range catalog.Models {
		if orchestration.Agent(m.Agent) && (work.Agent == "" || m.Agent == work.Agent && m.Default) {
			work.Agent, work.Model = m.Agent, m.Value
		}
	}
	catalog.mu.RUnlock()
	hidden, err := db.Query(ctx, "SELECT 1 FROM bot_hidden WHERE kind='profile' AND id=?", workBot)
	if err != nil {
		return nil, err
	}
	rows, err := db.Query(ctx, "SELECT data FROM profiles WHERE id NOT IN (SELECT id FROM bot_hidden WHERE kind='profile') ORDER BY rowid")
	if err != nil {
		return nil, err
	}
	out := []BotProfile{}
	if len(hidden.Values) == 0 {
		out = append(out, work)
	}
	for _, row := range rows.Values {
		var v BotProfile
		if err = json.Unmarshal(row[0].([]byte), &v); err != nil {
			return nil, err
		}
		if v.ID == workBot {
			out[0] = v
		} else {
			out = append(out, v)
		}
	}
	return out, nil
}
func (b *BotService) SaveBot(ctx context.Context, profile BotProfile) (BotProfile, error) {
	db, err := b.database(ctx)
	if err != nil {
		return profile, err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	profiles, err := b.ListBots(ctx)
	if err != nil {
		return profile, err
	}
	profile.Name, profile.Role, profile.Avatar = strings.TrimSpace(profile.Name), strings.TrimSpace(profile.Role), strings.TrimSpace(profile.Avatar)
	if profile.ID == workBot {
		profile.Name = "Work Bot"
		profile.Disabled = false
	}
	if profile.Name == "" || len(profile.Name) > 160 || len(profile.Avatar) > 64 || profile.Role == "" || len(profile.Role) > 8192 || strings.ContainsAny(profile.Name+profile.Avatar, "\r\n\x00") || strings.ContainsRune(profile.Role, 0) {
		return profile, errors.New("请填写有效的助手名称、头像和职责")
	}
	valid := profile.ID == "" && profile.Revision == 0
	for _, v := range profiles {
		if v.ID == profile.ID {
			valid = v.Revision == profile.Revision
		} else if strings.EqualFold(v.Name, profile.Name) {
			return profile, errors.New("助手名称已存在")
		}
	}
	if !valid {
		return profile, errors.New("助手已被其他窗口修改，请刷新重试")
	}
	if err = profile.validateDelegates(profiles); err != nil {
		return profile, err
	}
	if !profile.Disabled {
		task := profile.worker()
		if err = b.app.resolveWorkerTask(ctx, &task); err != nil {
			return profile, err
		}
		profile.Model = task.Model
	}
	if profile.ID == "" {
		profile.ID = "bot_" + rand.Text()
	}
	profile.Revision++
	data, err := json.Marshal(profile)
	if err != nil {
		return profile, err
	}
	_, err = db.Execute(ctx, "INSERT OR REPLACE INTO profiles(id,data) VALUES(?,?)", profile.ID, data)
	if err == nil {
		b.app.bots.signal()
	}
	return profile, err
}
func botDM(profile BotProfile) BotConversation {
	return BotConversation{ID: "dm_" + profile.ID, Title: profile.Name, Kind: "dm", ProfileID: profile.ID}
}
func saveBotTopic(tx *sqlite.Tx, c BotConversation, plan *BotPlan) error {
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	var raw any
	if plan != nil {
		v, e := json.Marshal(plan)
		if e != nil {
			return e
		}
		raw = v
	}
	_, err = tx.Execute("INSERT OR IGNORE INTO topics(id,scope,data,plan,status) VALUES(?,?,?,?,?)", c.ID, c.Scope.key(), data, raw, c.Status)
	return err
}
func addBotMessage(tx *sqlite.Tx, topic, receipt, role, body, link string, at int64) error {
	_, err := tx.Execute("INSERT OR IGNORE INTO messages(topic,receipt,role,body,link,created) VALUES(?,?,?,?,?,?)", topic, receipt, role, body, link, at)
	return err
}
func (b *BotService) ListConversations(ctx context.Context, search string) (BotInbox, error) {
	out := BotInbox{Conversations: []BotConversation{}}
	db, err := b.database(ctx)
	if err != nil {
		return out, err
	}
	prefs, err := botPreferences(ctx, db)
	if err != nil {
		return out, err
	}
	out.ReviewPlans = prefs.ReviewPlans
	out.Profiles, err = b.ListBots(ctx)
	if err != nil {
		return out, err
	}
	search = strings.ToLower(strings.TrimSpace(search))
	rows, err := db.Query(ctx, `SELECT t.data,t.status,coalesce(substr(m.body,1,140),''),coalesce(m.created,0),
    (SELECT count(*) FROM messages u WHERE u.topic=t.id AND u.seq>t.read_seq AND u.role<>'user' AND u.seq NOT IN (SELECT seq FROM merged_reads)),
    CASE WHEN ?='' OR EXISTS (SELECT 1 FROM messages x WHERE x.topic=t.id AND instr(lower(x.body),?)>0) THEN 1 ELSE 0 END,m.role,
    CASE WHEN t.plan IS NULL AND t.status='' AND m.receipt=t.id||'/source' THEN source.data END
    FROM topics t LEFT JOIN messages m ON m.seq=(SELECT max(seq) FROM messages WHERE topic=t.id)
    LEFT JOIN message_context source ON source.seq=CASE WHEN substr(t.id,1,7)='thread_' THEN cast(substr(t.id,8) AS INTEGER) END
    WHERE t.id NOT IN (SELECT id FROM bot_hidden WHERE kind='topic') ORDER BY m.seq DESC`, search, search)
	if err != nil {
		return out, err
	}
	dms := map[string]BotConversation{}
	for _, row := range rows.Values {
		// Older versions allowed a navigation receipt to become an empty thread.
		// Keep its history addressable, but omit it from the conversation catalogue.
		if raw, ok := row[7].([]byte); ok {
			var meta BotMessageContext
			if err = json.Unmarshal(raw, &meta); err != nil {
				return out, err
			}
			if meta.Status == "item_reference" {
				continue
			}
		}
		var c BotConversation
		if err = json.Unmarshal(row[0].([]byte), &c); err != nil {
			return out, err
		}
		if !slices.ContainsFunc(out.Profiles, func(p BotProfile) bool { return p.ID == c.ProfileID }) {
			continue
		}
		c.Status = row[1].(string)
		c.Preview = row[2].(string)
		if row[6] == "report" {
			c.Preview = strings.Join(strings.Fields(strings.ReplaceAll(c.Preview, "**", "")), " ")
		}
		c.UpdatedAt = row[3].(int64)
		c.Unread = int(row[4].(int64))
		if c.Kind == "dm" {
			for _, p := range out.Profiles {
				if p.ID == c.ProfileID {
					c.Title = p.Name
				}
			}
		}
		if row[5].(int64) == 0 && !strings.Contains(strings.ToLower(c.Title), search) {
			continue
		}
		if c.Kind == "dm" {
			dms[c.ProfileID] = c
		} else {
			out.Conversations = append(out.Conversations, c)
		}
	}
	direct := []BotConversation{}
	for _, p := range out.Profiles {
		if c, ok := dms[p.ID]; ok {
			direct = append(direct, c)
		} else if !p.Disabled && strings.Contains(strings.ToLower(p.Name), search) {
			direct = append(direct, botDM(p))
		}
	}
	out.Conversations = append(direct, out.Conversations...)
	return out, nil
}
func botTopic(ctx context.Context, db *sqlite.DB, id string) (BotTopic, error) {
	rows, err := db.Query(ctx, "SELECT data,plan,status FROM topics WHERE id=?", id)
	if err != nil {
		return BotTopic{}, err
	}
	return decodeBotTopic(rows)
}
func decodeBotTopic(rows sqlite.Rows) (BotTopic, error) {
	t := BotTopic{Messages: []BotMessage{}, Tasks: []BotTaskBinding{}}
	if len(rows.Values) == 0 {
		return t, errors.New("未找到当前话题")
	}
	row := rows.Values[0]
	if err := json.Unmarshal(row[0].([]byte), &t.Conversation); err != nil {
		return t, err
	}
	if raw, ok := row[1].([]byte); ok {
		if err := json.Unmarshal(raw, &t.Plan); err != nil {
			return t, err
		}
	}
	t.Conversation.Status = row[2].(string)
	return t, nil
}
func (b *BotService) ReadTopic(ctx context.Context, id string, before int64) (BotTopic, error) {
	db, err := b.database(ctx)
	if err != nil {
		return BotTopic{}, err
	}
	t, err := botTopic(ctx, db, id)
	if err != nil {
		return t, err
	}
	if t.Plan != nil && before == 0 {
		window := workspaceWindowID(ctx)
		t, err = b.readActiveTopic(ctx, db, id, window)
		if err != nil {
			return t, err
		}
		// Automation can enter orchestration while holding its own lock.
		// Do not query it inside the orchestration snapshot.
		t.Schedule, err = b.scheduleFor(id)
		if err == nil {
			t.FollowUps, err = b.readFollowUps(ctx, db, t.Conversation)
			if err == nil && t.Plan != nil && t.Plan.ScheduleRequested && t.Schedule == nil {
				var rows sqlite.Rows
				rows, err = db.Query(ctx, "SELECT 1 FROM bot_routine_dismissals WHERE topic=? AND revision=?", id, t.Plan.Revision)
				t.ScheduleDismissed = len(rows.Values) > 0
			}
		}
	} else {
		t, err = readBotTopicPage(ctx, db, id, before)
	}
	if err == nil && before == 0 {
		t.Replying = b.app.bots.replySnapshot(id)
	}
	return t, err
}

// Commits project status and report/approval messages while holding this
// same lock. Read the topic and its tasks before allowing another revision.
func (b *BotService) readActiveTopic(ctx context.Context, db *sqlite.DB, id string, window int) (BotTopic, error) {
	t, e := readBotTopicPage(ctx, db, id, 0)
	if e != nil {
		return t, e
	}
	var page BotTaskPage
	e = b.app.host.Call(ctx, "execution.topicTasks", map[string]any{"topic": id}, &page)
	t.Tasks, t.MoreTasks = page.Tasks, page.More
	return t, e
}

func readBotTopicPage(ctx context.Context, db *sqlite.DB, id string, before int64) (BotTopic, error) {
	var t BotTopic
	err := db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		rows, err := tx.Query("SELECT data,plan,status FROM topics WHERE id=?", id)
		if err != nil {
			return err
		}
		t, err = decodeBotTopic(rows)
		if err != nil {
			return err
		}
		// Quotes follow the original request receipt, even when a delivery or
		// an approval arrived between the question and its reply. The parent
		// may be on an older page. Never quote a different conversation.
		rows, err = tx.Query(`SELECT m.seq,m.role,m.body,m.link,m.created,x.data,q.seq,substr(q.body,1,240),q.created,y.data,a.data,mc.data,bc.data,coalesce(q.role,''),qc.data
			FROM (SELECT * FROM messages WHERE topic=? AND (?=0 OR seq<?) ORDER BY seq DESC LIMIT 101) m
			LEFT JOIN message_mentions x ON x.receipt=m.receipt
			LEFT JOIN message_activity a ON a.receipt=m.receipt
			LEFT JOIN message_context mc ON mc.seq=m.seq
            LEFT JOIN bot_cards bc ON bc.seq=m.seq
            LEFT JOIN messages q ON q.topic=m.topic AND q.seq=coalesce(nullif(mc.parent,0), (SELECT seq FROM messages WHERE role='user' AND receipt=CASE
				WHEN substr(m.receipt,-6)='/reply' THEN substr(m.receipt,1,length(m.receipt)-6)
				WHEN m.role='report' THEN m.topic||'_goal' END))
            LEFT JOIN message_context qc ON qc.seq=q.seq
			LEFT JOIN message_mentions y ON y.receipt=q.receipt
			ORDER BY m.seq`, id, before, before)
		if err != nil {
			return err
		}
		if len(rows.Values) > 100 {
			t.More = true
			rows.Values = rows.Values[1:]
		}
		for _, row := range rows.Values {
			msg := BotMessage{Seq: row[0].(int64), Role: row[1].(string), Body: row[2].(string), Link: row[3].(string), CreatedAt: row[4].(int64)}
			if raw, ok := row[5].([]byte); ok {
				if err := json.Unmarshal(raw, &msg.Mentions); err != nil {
					return err
				}
			}
			if seq, ok := row[6].(int64); ok {
				msg.Quote = &BotQuote{Seq: seq, Body: row[7].(string), CreatedAt: row[8].(int64)}
				if raw, ok := row[9].([]byte); ok {
					if err := json.Unmarshal(raw, &msg.Quote.Mentions); err != nil {
						return err
					}
				}
			}
			if raw, ok := row[10].([]byte); ok {
				if err := json.Unmarshal(raw, &msg.Activity); err != nil {
					return err
				}
			}
			if raw, ok := row[11].([]byte); ok {
				if err := json.Unmarshal(raw, &msg.Context); err != nil {
					return err
				}
			}
			if raw, ok := row[12].([]byte); ok {
				if err := json.Unmarshal(raw, &msg.Card); err != nil {
					return err
				}
			}
			if msg.Quote != nil && row[13] != "user" {
				msg.Quote.Author = "交付结果"
				if raw, ok := row[14].([]byte); ok {
					var author BotMessageContext
					if err := json.Unmarshal(raw, &author); err != nil {
						return err
					}
					if author.Name != "" {
						msg.Quote.Author = author.Name
					}
				}
			}
			t.Messages = append(t.Messages, msg)
		}
		return nil
	})
	return t, err
}
func (b *BotService) MarkRead(ctx context.Context, id string, through int64) error {
	db, err := b.database(ctx)
	if err != nil {
		return err
	}
	changed := false
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		result, err := tx.Execute("UPDATE topics SET read_seq=? WHERE id=? AND read_seq<? AND EXISTS(SELECT 1 FROM messages WHERE topic=? AND seq=?)", through, id, through, id, through)
		if err != nil || result.Changes == 0 {
			return err
		}
		changed = true
		_, err = tx.Execute("DELETE FROM merged_reads WHERE seq<=? AND EXISTS (SELECT 1 FROM messages WHERE topic=? AND seq=merged_reads.seq)", through, id)
		return err
	})
	if err == nil && changed {
		b.app.bots.signal()
	}
	return err
}

// Neither the unread badge nor the reminder timer should initialize a new
// message database for somebody who hasn't used Work Bot.
func (s *botStore) existing(file string) (*sqlite.DB, error) {
	if file == "" {
		return nil, nil
	}
	if _, err := os.Lstat(filepath.Join(filepath.Dir(file), "messages.db")); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	return s.open(file)
}

func (b *BotService) Unread(ctx context.Context) (int, error) {
	if err := b.local(ctx); err != nil {
		return 0, err
	}
	db, err := b.app.bots.existing(b.app.Projects.File)
	if err != nil || db == nil {
		return 0, err
	}
	rows, err := db.Query(ctx, `SELECT count(*) FROM topics t
    JOIN messages m ON m.topic=t.id AND m.seq>t.read_seq AND m.role<>'user' AND m.seq NOT IN (SELECT seq FROM merged_reads)
    LEFT JOIN message_context source ON source.seq=CASE WHEN substr(t.id,1,7)='thread_' THEN cast(substr(t.id,8) AS INTEGER) END
    WHERE t.id NOT IN (SELECT id FROM bot_hidden WHERE kind='topic')
    AND json_extract(CAST(t.data AS TEXT),'$.profileId') NOT IN (SELECT id FROM bot_hidden WHERE kind='profile')
    AND NOT (t.plan IS NULL AND t.status='' AND m.receipt=t.id||'/source'
      AND coalesce(json_extract(CAST(source.data AS TEXT),'$.status'),'')='item_reference')`)
	if err != nil {
		return 0, err
	}
	return int(rows.Values[0][0].(int64)), nil
}

// Only previously loaded cards, asks and result questions can change in
// place. An old page refresh never needs to transfer entire report bodies.
type BotMessageState struct {
	Seq     int64              `json:"seq"`
	Card    *BotCard           `json:"card,omitempty"`
	Context *BotMessageContext `json:"context,omitempty"`
}

func (b *BotService) ReadMessageStates(ctx context.Context, id string, seqs []int64) ([]BotMessageState, error) {
	db, err := b.database(ctx)
	if err != nil {
		return nil, err
	}
	out := []BotMessageState{}
	if len(seqs) == 0 {
		return out, nil
	}
	if len(seqs) > 64 {
		return nil, errors.New("一次最多刷新 64 条消息")
	}
	args := []any{id}
	for _, seq := range seqs {
		args = append(args, seq)
	}
	rows, err := db.Query(ctx, `SELECT m.seq,c.data,x.data FROM messages m LEFT JOIN bot_cards c ON c.seq=m.seq LEFT JOIN message_context x ON x.seq=m.seq WHERE m.topic=? AND m.seq IN (`+strings.Repeat("?,", len(seqs)-1)+"?)", args...)
	if err != nil {
		return nil, err
	}
	for _, row := range rows.Values {
		state := BotMessageState{Seq: row[0].(int64)}
		if data, ok := row[1].([]byte); ok {
			if err = json.Unmarshal(data, &state.Card); err != nil {
				return nil, err
			}
		}
		if data, ok := row[2].([]byte); ok {
			if err = json.Unmarshal(data, &state.Context); err != nil {
				return nil, err
			}
		}
		out = append(out, state)
	}
	return out, nil
}
