package messages

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"work-messages/internal/sqlite"
)

type BotStep struct {
	Target     *BotScope  `json:"target,omitempty"`
	ProfileID  string     `json:"profileId"`
	Prompt     string     `json:"prompt"`
	DependsOn  []int      `json:"dependsOn"`
	Permission string     `json:"permission"`
	Profile    BotProfile `json:"profile"`
	Web        bool       `json:"web"`
}
type BotPlan struct {
	TopicID           string     `json:"topicId"`
	Revision          int        `json:"revision"`
	Goal              string     `json:"goal"`
	Steps             []BotStep  `json:"steps"`
	Coordinator       BotProfile `json:"coordinator"`
	ScheduleRequested bool       `json:"scheduleRequested"`
}
type BotPost struct {
	ReplyTo   int64               `json:"replyTo,omitempty"`
	Scope     BotScope            `json:"scope"`
	ProfileID string              `json:"profileId"`
	TopicID   string              `json:"topicId"`
	Body      string              `json:"body"`
	RequestID string              `json:"requestId"`
	Mentions  []BotMention        `json:"mentions,omitempty"`
	Sessions  []BotSessionExcerpt `json:"sessions,omitempty"`
}

// Source is minted by the service and is not part of OrchestrationRequest.
type BotRunSource struct {
	Private   json.RawMessage `json:"private,omitempty"`
	OriginSeq int64           `json:"originSeq,omitempty"`
	Members   []string        `json:"members,omitempty"`
	FollowID  string          `json:"followId,omitempty"`
	OnceAt    int64           `json:"onceAt,omitempty"`
	Targets   []BotScope      `json:"targets,omitempty"`
	TopicID   string          `json:"topicId"`
	Scope     BotScope        `json:"scope"`
	Revision  int             `json:"revision"`
	Scheduled bool            `json:"scheduled"`
	Web       []bool          `json:"web"`
}

func sameBotSource(a, b *BotRunSource) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.OriginSeq == b.OriginSeq && a.FollowID == b.FollowID && a.OnceAt == b.OnceAt && slices.Equal(a.Members, b.Members) && a.TopicID == b.TopicID && a.Scheduled == b.Scheduled && a.Revision == b.Revision && a.Scope == b.Scope && slices.Equal(a.Web, b.Web) && slices.Equal(a.Targets, b.Targets)
}

// A checkout is bound by the user in the plan editor. It never comes from
// a model response or the portable automation workflow JSON.
func (src BotRunSource) taskScope(i int) BotScope {
	if i >= 0 && i < len(src.Targets) {
		return src.Targets[i]
	}
	return src.Scope
}

func (p BotPlan) request(scope BotScope, scheduled bool) (OrchestrationRequest, *BotRunSource) {
	c := OrchestrationRequest{Goal: p.Goal, ProjectPath: scope.ProjectPath, WorkspacePath: scope.WorkspacePath, Mode: "graph", Concurrency: botLimit, RequestID: p.TopicID, Coordinator: p.Coordinator.worker()}
	source := &BotRunSource{TopicID: p.TopicID, Scope: scope, Revision: p.Revision, Scheduled: scheduled}
	for i, step := range p.Steps {
		w := step.Profile.worker()
		if step.Target != nil {
			if source.Targets == nil {
				source.Targets = make([]BotScope, len(p.Steps))
				for j := range source.Targets {
					source.Targets[j] = scope
				}
			}
			source.Targets[i] = *step.Target
			if !scheduled {
				w.WorkspacePath = step.Target.WorkspacePath
			}
		}
		w.DependsOn = slices.Clone(step.DependsOn)
		w.Prompt = step.Prompt + "\n\n你的角色为「" + step.Profile.Name + "」。职责如下。\n" + step.Profile.Role + "\n请独立完成任务并回传结果。能从现有信息判断时采用合理默认值，避免不必要的追问。不得超出授权范围。"
		if step.Web {
			w.Prompt += "\n必须实际使用当前已配置的联网搜索或抓取工具，列出可核实的来源链接。如果没有联网能力，请明确报告失败，不得凭记忆编造实时内容。"
		}
		if !scheduled {
			w.AllowEdits = step.Permission == "edit"
			w.NativeApproval = step.Permission == "ask"
		}
		c.Tasks = append(c.Tasks, w)
		source.Web = append(source.Web, step.Web)
		source.Members = append(source.Members, step.ProfileID)
	}
	return c, source
}
func findBot(profiles []BotProfile, id string) (BotProfile, error) {
	for _, p := range profiles {
		if p.ID == id && !p.Disabled {
			return p, nil
		}
	}
	return BotProfile{}, errors.New("助手已停用或不存在，请重新选择")
}
func (b *BotService) normalizePlan(ctx context.Context, p *BotPlan, owner string, scope BotScope) error {
	p.Goal = strings.TrimSpace(p.Goal)
	if p.Goal == "" || len(p.Goal) > 64<<10 || len(p.Steps) == 0 || len(p.Steps) > workerLimit {
		return errors.New("请填写目标并安排 1 至 16 个任务")
	}
	profiles, err := b.ListBots(ctx)
	if err != nil {
		return err
	}
	p.Coordinator, err = findBot(profiles, owner)
	if err != nil {
		return err
	}
	for i := range p.Steps {
		step := &p.Steps[i]
		if step.Target != nil {
			if step.Target.ProjectPath != scope.ProjectPath {
				return fmt.Errorf("第 %d 项只能选择当前项目的工作树", i+1)
			}
			destination, _, e := b.resolve(ctx, *step.Target)
			if e != nil {
				return fmt.Errorf("第 %d 项工作树不可用，请重新选择。%w", i+1, e)
			}
			step.Target = &destination
			if destination == scope {
				step.Target = nil
			}
		}
		step.Prompt = strings.TrimSpace(step.Prompt)
		if step.Prompt == "" || len(step.Prompt) > 32<<10 {
			return fmt.Errorf("第 %d 项任务内容无效", i+1)
		}
		step.Profile, err = findBot(profiles, step.ProfileID)
		if err != nil {
			return err
		}
		if !p.Coordinator.canCall(step.ProfileID) {
			return fmt.Errorf("%s 未获准调用 %s，请在助手设置中调整协作范围", p.Coordinator.Name, step.Profile.Name)
		}
		if step.Permission == "" {
			step.Permission = "read"
		}
		if !slices.Contains([]string{"read", "edit", "ask"}, step.Permission) {
			return errors.New("无效的任务权限")
		}
		step.DependsOn = append([]int{}, step.DependsOn...)
	}
	c, _ := p.request(scope, false)
	if err = validateGraph(c.Tasks); err != nil {
		return err
	}
	// Expose added edges in the editable preview. Do not silently upgrade or
	// drop a grant to make concurrent work on the same checkout possible.
	for i, t := range c.Tasks {
		if !t.needsExclusiveAccess() {
			continue
		}
		_, path := taskPaths(c, t)
		for j := range c.Tasks {
			_, other := taskPaths(c, c.Tasks[j])
			if path != other || i == j || c.dependsOn(i, j) || c.dependsOn(j, i) {
				continue
			}
			later, earlier := max(i, j), min(i, j)
			c.Tasks[later].DependsOn = append(c.Tasks[later].DependsOn, earlier)
		}
	}
	if err = b.app.prepareWorkerTasks(ctx, &c); err != nil {
		return err
	}
	for i, t := range c.Tasks {
		p.Steps[i].DependsOn = t.DependsOn
	}
	return nil
}

// PreviewPlan stores a draft without dispatching. The desktop uses SubmitPlan
// for both inferred requests and manually configured tasks.
func (b *BotService) PreviewPlan(ctx context.Context, scope BotScope, owner string, p BotPlan) (BotPlan, error) {
	db, err := b.database(ctx)
	if err != nil {
		return p, err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	return b.savePlan(ctx, db, scope, owner, p, "", nil, "", true)
}

func (b *BotService) savePlan(ctx context.Context, db *sqlite.DB, scope BotScope, owner string, p BotPlan, receipt string, fingerprint []byte, origin string, review bool) (BotPlan, error) {
	var err error
	if scope != (BotScope{}) || receipt == "" {
		scope, err = b.PlanWorkspace(ctx, scope)
		if err != nil {
			return p, err
		}
	}
	fresh := p.TopicID == ""
	if !fresh {
		t, e := botTopic(ctx, db, p.TopicID)
		if e != nil {
			return p, e
		}
		if t.Plan == nil || t.Conversation.Status != "draft" || t.Plan.Revision != p.Revision || t.Conversation.ProfileID != owner {
			return p, errBotStale
		}
		if t.Conversation.Scope != scope && t.Conversation.Scope != (BotScope{}) {
			// Never transfer an earlier checkout's grants or worktree overrides.
			for _, step := range p.Steps {
				if step.Target != nil || step.Permission != "read" && step.Permission != "" {
					return p, errors.New("更换执行工作区时请使用只读权限并清除单项工作树")
				}
			}
		}
	} else {
		p.TopicID = "topic_" + rand.Text()
		p.Revision = 0
	}
	if err = b.normalizePlan(ctx, &p, owner, scope); err != nil {
		return p, err
	}
	dm := botDM(p.Coordinator)
	if fresh && origin != "" && origin != dm.ID {
		parent, e := botTopic(ctx, db, origin)
		if e != nil || parent.Conversation.Kind != "topic" || parent.Conversation.ProfileID != owner {
			return p, errBotStale
		}
	}
	p.Revision++
	topic := BotConversation{ID: p.TopicID, Scope: scope, ProfileID: owner, Kind: "topic", Title: workerText(strings.Join(strings.Fields(p.Goal), " "), 140), Status: "draft"}
	now := time.Now().UnixMilli()
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		if fresh {
			if e := saveBotTopic(tx, topic, &p); e != nil {
				return e
			}
			if e := addBotMessage(tx, p.TopicID, p.TopicID+"_goal", "user", p.Goal, "", now); e != nil {
				return e
			}
			// A custom task has no SendMessage turn. Put the link in its
			// originating thread atomically, without navigating to the topic.
			if origin != "" {
				if origin == dm.ID {
					if e := saveBotTopic(tx, dm, nil); e != nil {
						return e
					}
				}
				key := "custom/" + receipt
				if e := addBotMessage(tx, origin, key, "user", p.Goal, "", now); e != nil {
					return e
				}
				if e := addBotMessage(tx, origin, key+"/reply", "bot", p.receipt(), p.TopicID, now); e != nil {
					return e
				}
			}
		} else {
			data, _ := json.Marshal(topic)
			plan, _ := json.Marshal(p)
			res, e := tx.Execute("UPDATE topics SET data=?,plan=?,scope=? WHERE id=? AND status='draft'", data, plan, scope.key(), p.TopicID)
			if e != nil {
				return e
			}
			if res.Changes != 1 {
				return errBotStale
			}
		}
		if receipt != "" {
			if _, e := tx.Execute("INSERT INTO plan_submissions(id,fingerprint,topic) VALUES(?,?,?)", receipt, fingerprint, p.TopicID); e != nil {
				return e
			}
		}
		body := fmt.Sprintf("已安排 %d 项任务。", len(p.Steps))
		if review {
			body = fmt.Sprintf("已整理 %d 项建议，确认后才会执行。", len(p.Steps))
		}
		if scope == (BotScope{}) {
			body = "计划已保留。尚无可用的本机执行工作区，任务未启动。"
		}
		role := "bot"
		if receipt == "" || scope == (BotScope{}) {
			role = "proposal"
		}
		return addBotMessage(tx, p.TopicID, fmt.Sprintf("%s_plan_%d", p.TopicID, p.Revision), role, body, "", now)
	})
	if err == nil {
		b.app.bots.signal()
	}
	return p, err
}

type BotSubmission struct {
	TopicID string `json:"topicId"`
	RunID   string `json:"runId"`
	Problem string `json:"problem,omitempty"`
}

func (p BotPlan) receipt() string {
	return fmt.Sprintf("已安排 %d 项任务，进度和结果会回到派单话题。", len(p.Steps))
}

func (b *BotService) SubmitPlan(ctx context.Context, scope BotScope, owner string, plan BotPlan, requestID, origin string) (BotSubmission, error) {
	if scope.WorkspacePath == "" || origin == "" || plan.TopicID != "" && origin != plan.TopicID {
		return BotSubmission{}, errBotScope
	}
	return b.submitPlan(ctx, scope, owner, plan, requestID, origin, false)
}

// Persist and queue in one serialized action. Replays return the original
// topic and never run an edited, superseded, or interrupted request again.
func (b *BotService) submitPlan(ctx context.Context, scope BotScope, owner string, plan BotPlan, requestID, origin string, review bool) (BotSubmission, error) {
	var out BotSubmission
	db, err := b.database(ctx)
	if err != nil {
		return out, err
	}
	if !validAutomationID(requestID) {
		return out, errors.New("派单标识无效")
	}
	data, err := json.Marshal([]any{scope, owner, plan, origin})
	if err != nil {
		return out, err
	}
	digest := sha256.Sum256(data)
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	rows, err := db.Query(ctx, `SELECT s.topic,s.fingerprint,coalesce(b.run,'') FROM plan_submissions s LEFT JOIN bindings b ON b.topic=s.topic AND b.scheduled=0 WHERE s.id=? ORDER BY b.rowid LIMIT 1`, requestID)
	if err != nil {
		return out, err
	}
	if len(rows.Values) != 0 {
		row := rows.Values[0]
		if !slices.Equal(row[1].([]byte), digest[:]) {
			return out, errors.New("派单标识已使用")
		}
		return BotSubmission{TopicID: row[0].(string), RunID: row[2].(string)}, nil
	}
	// A model turn can outlive a settings change in another window. Honor
	// review at either end of the turn, under the same lock as saving
	// preferences. Explicit submissions from the editor have an origin.
	if origin == "" && !review {
		prefs, err := botPreferences(ctx, db)
		if err != nil {
			return out, err
		}
		review = prefs.ReviewPlans
	}
	p, err := b.savePlan(ctx, db, scope, owner, plan, requestID, digest[:], origin, review)
	if err != nil {
		return out, err
	}
	out.TopicID = p.TopicID
	if review || scope == (BotScope{}) {
		return out, nil
	}
	out.RunID, err = b.launchPlan(ctx, db, p.TopicID, p.Revision)
	if err != nil {
		out.Problem = "未能启动任务。" + err.Error()
		err = db.TransactionFunc(context.Background(), func(tx *sqlite.Tx) error {
			return addBotMessage(tx, p.TopicID, "blocked/"+requestID, "error", out.Problem, "", time.Now().UnixMilli())
		})
		b.app.bots.signal()
	}
	return out, err
}

func (b *BotService) ConfirmPlan(ctx context.Context, id string, revision int) (string, error) {
	db, err := b.database(ctx)
	if err != nil {
		return "", err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	return b.launchPlan(ctx, db, id, revision)
}

func (b *BotService) launchPlan(ctx context.Context, db *sqlite.DB, id string, revision int) (string, error) {
	t, err := botTopic(ctx, db, id)
	if err != nil {
		return "", err
	}
	if t.Plan == nil || t.Plan.Revision != revision {
		return "", errBotStale
	}
	rows, err := db.Query(ctx, "SELECT run FROM bindings WHERE topic=? AND scheduled=0 ORDER BY rowid LIMIT 1", id)
	if err != nil {
		return "", err
	}
	if len(rows.Values) > 0 {
		return rows.Values[0][0].(string), nil
	}
	if t.Conversation.Status != "draft" {
		return "", errBotStale
	}
	scope, _, err := b.resolve(ctx, t.Conversation.Scope)
	if err != nil {
		return "", err
	}
	profiles, err := b.ListBots(ctx)
	if err != nil {
		return "", err
	}
	coordinator, err := findBot(profiles, t.Conversation.ProfileID)
	if err != nil || !coordinator.same(t.Plan.Coordinator) {
		return "", errors.New("协调助手配置已变化，请编辑并重新提交计划")
	}
	for _, step := range t.Plan.Steps {
		profile, e := findBot(profiles, step.ProfileID)
		if e != nil || !profile.same(step.Profile) {
			return "", errors.New("助手配置已变化，请编辑并重新提交计划")
		}
	}
	c, source := t.Plan.request(scope, false)
	run, err := b.app.startOrchestration(ctx, c, source)
	if err != nil {
		return "", err
	}
	b.app.bots.signal()
	return run.ID, nil
}

// Declining a proposed draft never cancels running work. A stale card cannot
// reject a newer revision from another window.
func (b *BotService) DeclinePlan(ctx context.Context, id string, revision int) error {
	db, err := b.database(ctx)
	if err != nil {
		return err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		rows, e := tx.Query("SELECT data,plan,status FROM topics WHERE id=?", id)
		if e != nil {
			return e
		}
		t, e := decodeBotTopic(rows)
		if e != nil {
			return e
		}
		if t.Plan == nil || t.Plan.Revision != revision || t.Conversation.Status != "draft" {
			return errBotStale
		}
		if _, e = tx.Execute("UPDATE topics SET status='declined' WHERE id=?", id); e != nil {
			return e
		}
		return addBotMessage(tx, id, "declined/"+id, "user", "已拒绝这份建议，没有启动任务。", "", time.Now().UnixMilli())
	})
	if err == nil {
		b.app.bots.signal()
	}
	return err
}

// Follow-up details remain opaque private data to the host execution service.
func (s BotRunSource) MarshalJSON() ([]byte, error) {
	type wire BotRunSource
	v := wire(s)
	data, e := json.Marshal(map[string]any{"followId": s.FollowID, "onceAt": s.OnceAt})
	if e != nil {
		return nil, e
	}
	v.Private = data
	v.FollowID = ""
	v.OnceAt = 0
	return json.Marshal(v)
}
func (s *BotRunSource) UnmarshalJSON(data []byte) error {
	type wire BotRunSource
	var v wire
	if e := json.Unmarshal(data, &v); e != nil {
		return e
	}
	if len(v.Private) > 0 {
		var p struct {
			FollowID string
			OnceAt   int64
		}
		if e := json.Unmarshal(v.Private, &p); e != nil {
			return e
		}
		v.FollowID = p.FollowID
		v.OnceAt = p.OnceAt
	}
	*s = BotRunSource(v)
	return nil
}
