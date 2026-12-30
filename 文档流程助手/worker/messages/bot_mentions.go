package messages

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
	"work-messages/internal/sqlite"
)

// Start uses the same UTF-16 offsets as HTMLTextAreaElement.selectionStart.
// Label is the visible text after @, not an instruction or a context payload.
type BotMention struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	Label string `json:"label"`
	Start int    `json:"start"`
}

// BotSessionExcerpt is transient. Only a selected preview from the local
// session catalogue is submitted. ProjectPath is only a registration key.
// No log path is accepted and no path or excerpt enters message_mentions.
type BotSessionExcerpt struct {
	ProjectPath string                  `json:"projectPath"`
	ID          string                  `json:"id"`
	Agent       string                  `json:"agent"`
	Title       string                  `json:"title"`
	Messages    []SessionMessagePreview `json:"messages"`
}

func (s BotSessionExcerpt) valid() bool {
	if !slices.Contains([]string{"pi", "claude", "codex", "antigravity"}, s.Agent) ||
		!strings.HasPrefix(s.ID, s.Agent+":") && !strings.HasPrefix(s.ID, "live:") || strings.HasSuffix(s.ID, ":") || strings.ContainsAny(s.ID, "\x00\r\n") ||
		strings.TrimSpace(s.Title) == "" || strings.ContainsAny(s.Title, "\x00\r\n") || utf8.RuneCountInString(s.Title) > 160 || len(s.Messages) == 0 || len(s.Messages) > 4 {
		return false
	}
	for _, msg := range s.Messages {
		if msg.Role != "user" && msg.Role != "assistant" || strings.TrimSpace(msg.Text) == "" || strings.ContainsRune(msg.Text, 0) || utf8.RuneCountInString(msg.Text) > 220 {
			return false
		}
	}
	return true
}

type botReference struct {
	Kind, Label string
	Status      string   `json:",omitempty"`
	Details     []string `json:",omitempty"`
}

var errBotMention = errors.New("提及的内容已变化或不可用，请删除后重新选择")

// Only a selection the user can see in this message may bring another
// conversation into the prompt. Plain text, past messages and model output
// are never interpreted as requests to fetch additional data.
func (b *BotService) resolveBotMentions(ctx context.Context, db *sqlite.DB, post BotPost, profiles []BotProfile) ([]botReference, error) {
	if len(post.Sessions) > len(post.Mentions) {
		return nil, errBotMention
	}
	if len(post.Mentions) == 0 {
		return nil, nil
	}
	if len(post.Mentions) > workerLimit {
		return nil, fmt.Errorf("一条消息最多提及 %d 项内容", workerLimit)
	}
	if len(post.Sessions) > 3 {
		return nil, errors.New("一条消息最多引用 3 个不同的对话")
	}
	sessions := make(map[string]BotSessionExcerpt, len(post.Sessions))
	var registered []string
	if len(post.Sessions) != 0 {
		projects := b.app.Projects
		projects.Mu.Lock()
		registered = slices.Clone(projects.Paths)
		projects.Mu.Unlock()
	}
	for _, s := range post.Sessions {
		if s.ProjectPath == "" || !slices.Contains(registered, s.ProjectPath) {
			return nil, errors.New("提及对话的项目不在 Work 中，请移除该引用后重试")
		}
		if _, exists := sessions[s.ID]; exists || !s.valid() {
			return nil, errBotMention
		}
		sessions[s.ID] = s
	}
	used := 0
	text := utf16.Encode([]rune(post.Body))
	end := 0
	seen := map[[2]string]bool{}
	var refs []botReference
	for _, m := range post.Mentions {
		if m.Start < end || m.Start >= len(text) || len(m.Label) > 768 || m.ID == "" || len(m.ID) > 512 {
			return nil, errBotMention
		}
		token := utf16.Encode([]rune("@" + m.Label))
		end = m.Start + len(token)
		if end > len(text) || !slices.Equal(text[m.Start:end], token) {
			return nil, errBotMention
		}
		ref := botReference{Kind: m.Kind, Label: m.Label}
		switch m.Kind {
		case "profile":
			profile, err := findBot(profiles, m.ID)
			if err != nil || profile.Name != m.Label {
				return nil, errBotMention
			}
		case "item":
			t, err := botTopic(ctx, db, m.ID)
			if err != nil || t.Conversation.Kind != "topic" || t.Plan == nil || m.Label != "事项「"+t.Conversation.Title+"」" {
				return nil, errBotMention
			}
			ref.Status = t.Conversation.Status
			ref.Details = []string{workerText(t.Plan.Goal, 1024)}
			for _, step := range t.Plan.Steps {
				ref.Details = append(ref.Details, workerText(step.Profile.Name+" · "+step.Prompt, 192))
			}
		case "conversation":
			session, ok := sessions[m.ID]
			if !ok || m.Label != "对话「"+session.Title+"」" {
				return nil, errBotMention
			}
			if !seen[[2]string{m.Kind, m.ID}] {
				used++
			}
			for _, message := range session.Messages {
				ref.Details = append(ref.Details, message.Role+" · "+message.Text)
			}
		default:
			return nil, errBotMention
		}
		key := [2]string{m.Kind, m.ID}
		if !seen[key] {
			refs = append(refs, ref)
			seen[key] = true
		}
	}
	if used != len(sessions) {
		return nil, errBotMention
	}
	return refs, nil
}

// A question about the selected model can be answered from Work's actual
// profile, including before a provider is available. Do not guess its identity.
func botModelReply(post BotPost, current BotProfile, profiles []BotProfile) string {
	if len(post.Mentions) > 1 {
		return ""
	}
	q := post.Body
	if len(post.Mentions) == 1 {
		m := post.Mentions[0]
		if m.Kind != "profile" || m.Start != 0 {
			return ""
		}
		p, err := findBot(profiles, m.ID)
		if err != nil {
			return ""
		}
		current = p
	}
	q = strings.TrimPrefix(q, "@"+current.Name)
	switch strings.Trim(strings.TrimSpace(q), "，,。？?！! ") {
	case "你是什么模型", "你用的什么模型", "你用的是什么模型", "你现在是什么模型", "你使用的是什么模型", "当前模型是什么":
		if current.Agent == "" || current.Model == "" {
			return "还没有配置可用模型。请先在设置中配置本机智能体，再点右上角的「编辑助手」选择模型。"
		}
		agent := map[string]string{"pi": "Pi", "claude": "Claude Code", "codex": "Codex", "antigravity": "Antigravity"}[current.Agent]
		if agent == "" {
			agent = current.Agent
		}
		reply := fmt.Sprintf("%s 当前在 %s 中配置的模型是 %s。", current.Name, agent, current.Model)
		if current.Effort != "" && current.Effort != "default" {
			reply += "推理强度为 " + current.Effort + "。"
		}
		return reply
	}
	return ""
}
