package messages

import (
	"context"
	"encoding/json"
	"errors"
	"work-messages/internal/sqlite"
)

// Only failures before plan submission can replay the original text. Actual
// task attempts are retried through ControlTask or RetryFollowUp instead.
type BotMessageRetry struct {
	Agent   string `json:"agent"`
	Model   string `json:"model"`
	Attempt int    `json:"attempt"`
	Used    bool   `json:"used,omitempty"`
}
type botRetryTurn struct {
	seq      int64
	original []byte
	meta     BotMessageContext
	model    string
}

var errBotRetry = errors.New("这条消息已重试或已有后续请求，请重新发送")

func (b *BotService) RetryMessage(ctx context.Context, topic string, seq int64, model, request string) (string, error) {
	db, err := b.database(ctx)
	if err != nil {
		return "", err
	}
	t, err := botTopic(ctx, db, topic)
	if err != nil {
		return "", err
	}
	rows, err := db.Query(ctx, `SELECT x.data,u.body,a.data FROM messages m JOIN message_context x ON x.seq=m.seq JOIN messages u ON u.topic=m.topic AND u.receipt||'/reply'=m.receipt AND u.role='user' LEFT JOIN message_mentions a ON a.receipt=u.receipt WHERE m.topic=? AND m.seq=? AND m.role='error' AND m.link=''`, topic, seq)
	if err != nil {
		return "", err
	}
	if len(rows.Values) != 1 {
		return "", errBotRetry
	}
	data := rows.Values[0]
	retry := botRetryTurn{seq: seq, original: data[0].([]byte), model: model}
	if err = json.Unmarshal(retry.original, &retry.meta); err != nil {
		return "", err
	}
	if retry.meta.Retry == nil || retry.meta.Retry.Used || retry.meta.RunID != "" {
		return "", errBotRetry
	}
	post := BotPost{ProfileID: t.Conversation.ProfileID, TopicID: topic, ReplyTo: seq, RequestID: request, Body: data[1].(string)}
	if raw, ok := data[2].([]byte); ok {
		if err = json.Unmarshal(raw, &post.Mentions); err != nil {
			return "", err
		}
	}
	if retry.meta.Target != nil {
		post.Scope, err = b.PlanWorkspace(ctx, *retry.meta.Target)
		if err != nil {
			return "", err
		}
	}
	return b.sendMessage(ctx, post, nil, &retry)
}
func (a *botRetryTurn) speaker(ctx context.Context, s *AppService, profiles []BotProfile) (BotProfile, error) {
	p, err := findBot(profiles, a.meta.ProfileID)
	if err != nil {
		return p, err
	}
	if p.Agent != a.meta.Retry.Agent {
		return p, errors.New("助手已更换智能体，请重新发送消息")
	}
	if a.model == "" {
		a.model = a.meta.Retry.Model
	}
	if p.Model != a.model {
		p.Model, p.Effort = a.model, ""
	}
	task := p.worker()
	if err = s.resolveWorkerTask(ctx, &task); err != nil {
		return p, err
	}
	p.Model = task.Model
	return p, nil
}
func (a *botRetryTurn) consume(tx *sqlite.Tx, topic string, seq int64) error {
	a.meta.Retry.Used = true
	a.meta.Status = "retried"
	raw, err := json.Marshal(a.meta)
	if err != nil {
		return err
	}
	res, err := tx.Execute(`UPDATE message_context SET data=? WHERE seq=? AND data=? AND NOT EXISTS(SELECT 1 FROM messages WHERE topic=? AND role='user' AND seq>? AND seq<?)`, raw, a.seq, a.original, topic, a.seq, seq)
	if err == nil && res.Changes != 1 {
		return errBotRetry
	}
	return err
}
