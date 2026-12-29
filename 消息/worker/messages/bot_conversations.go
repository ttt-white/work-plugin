package messages

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"work-messages/internal/sqlite"
)

// Deletion removes entries from the message catalogue. Historical deliveries
// and running workers keep their original records and execution identities.
func (b *BotService) DeleteBot(ctx context.Context, id string, revision int) error {
	db, err := b.database(ctx)
	if err != nil {
		return err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	profiles, err := b.ListBots(ctx)
	if err != nil {
		return err
	}
	index := slices.IndexFunc(profiles, func(p BotProfile) bool { return p.ID == id })
	if index < 0 || profiles[index].Revision != revision {
		return errors.New("助手已被修改或删除，请刷新重试")
	}
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		for _, profile := range profiles {
			if profile.ID != id && !slices.Contains(profile.Delegates, id) {
				continue
			}
			profile.Delegates = slices.DeleteFunc(profile.Delegates, func(v string) bool { return v == id })
			if profile.ID == id {
				profile.Disabled = true
			}
			profile.Revision++
			raw, e := json.Marshal(profile)
			if e != nil {
				return e
			}
			if _, e = tx.Execute("UPDATE profiles SET data=? WHERE id=?", raw, profile.ID); e != nil {
				return e
			}
		}
		_, e := tx.Execute("INSERT OR IGNORE INTO bot_hidden(kind,id) VALUES('profile',?)", id)
		return e
	})
	if err == nil {
		b.app.bots.signal()
	}
	return err
}

func (b *BotService) DeleteTopic(ctx context.Context, id string) error {
	db, err := b.database(ctx)
	if err != nil {
		return err
	}
	topic, err := botTopic(ctx, db, id)
	if err != nil {
		return err
	}
	if topic.Conversation.Kind != "topic" {
		return errors.New("请选择要删除的话题")
	}
	_, err = db.Execute(ctx, "INSERT OR IGNORE INTO bot_hidden(kind,id) VALUES('topic',?)", id)
	if err == nil {
		b.app.bots.signal()
	}
	return err
}

func (b *BotService) RenameTopic(ctx context.Context, id, title string) error {
	db, err := b.database(ctx)
	if err != nil {
		return err
	}
	title = strings.TrimSpace(title)
	if title == "" || len([]rune(title)) > 160 || strings.ContainsAny(title, "\r\n\x00") {
		return errors.New("请输入有效的话题名称，最多 160 字")
	}
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		rows, e := tx.Query("SELECT data,plan,status FROM topics WHERE id=?", id)
		if e != nil {
			return e
		}
		topic, e := decodeBotTopic(rows)
		if e != nil {
			return e
		}
		if topic.Conversation.Kind != "topic" {
			return errors.New("只能重命名话题")
		}
		topic.Conversation.Title = title
		raw, e := json.Marshal(topic.Conversation)
		if e != nil {
			return e
		}
		_, e = tx.Execute("UPDATE topics SET data=? WHERE id=?", raw, id)
		return e
	})
	if err == nil {
		b.app.bots.signal()
	}
	return err
}

// A message has one explicit workspace topic, shared across desktop windows.
// Creating or opening it never dispatches a worker or sends the quoted text.
func (b *BotService) OpenMessageTopic(ctx context.Context, source string, seq int64, scope BotScope) (BotTopic, error) {
	db, err := b.database(ctx)
	if err != nil {
		return BotTopic{}, err
	}
	origin, err := b.ReadTopic(ctx, source, 0)
	if err != nil {
		return BotTopic{}, err
	}
	if origin.Conversation.Kind == "topic" {
		return origin, nil
	}
	rows, err := db.Query(ctx, "SELECT m.body,m.role,x.data FROM messages m LEFT JOIN message_context x ON x.seq=m.seq WHERE m.topic=? AND m.seq=?", source, seq)
	if err != nil {
		return BotTopic{}, err
	}
	if len(rows.Values) != 1 {
		return BotTopic{}, errors.New("原消息已不存在")
	}
	if raw, ok := rows.Values[0][2].([]byte); ok {
		var meta BotMessageContext
		if err = json.Unmarshal(raw, &meta); err != nil {
			return BotTopic{}, err
		}
		if meta.Status == "item_reference" {
			return BotTopic{}, errors.New("引用提示无需创建话题，请打开引用的事项")
		}
	}
	if scope.WorkspacePath != "" {
		scope, err = b.PlanWorkspace(ctx, scope)
		if err != nil {
			return BotTopic{}, err
		}
	}
	id := fmt.Sprintf("thread_%d", seq)
	body, role := rows.Values[0][0].(string), rows.Values[0][1].(string)
	c := BotConversation{ID: id, Kind: "topic", ProfileID: origin.Conversation.ProfileID, Title: botShortText(body, 80), Scope: scope}
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		found, e := tx.Query("SELECT id FROM topics WHERE id=?", id)
		if e != nil {
			return e
		}
		if len(found.Values) == 0 {
			if e = saveBotTopic(tx, c, nil); e != nil {
				return e
			}
			if e = addBotMessage(tx, id, id+"/source", role, body, "", time.Now().UnixMilli()); e != nil {
				return e
			}
		}
		_, e = tx.Execute("DELETE FROM bot_hidden WHERE kind='topic' AND id=?", id)
		return e
	})
	if err != nil {
		return BotTopic{}, err
	}
	b.app.bots.signal()
	return b.ReadTopic(ctx, id, 0)
}
