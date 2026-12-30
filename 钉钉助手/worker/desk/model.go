// Package desk implements the local-only message inbox, rule engine and personal
// DingTalk task bridge. All timestamps sent to the Work panel are Unix milliseconds.
package desk

import (
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

const local = "@local"
const demo = "@demo"
const maxRules = 12

// Each distinct dws subscription owns a long-running child process.
const maxStreams = 32

var errStale = errors.New("账号或记录已变化，请刷新后重试")
var errBusy = errors.New("请先停止监听并等待同步结束")

type Account struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Org     string `json:"org"`
	Status  string `json:"status"`
	Current bool   `json:"current"`
}

type Target struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Detail string `json:"detail"`
}

type Results struct {
	Items      []Target `json:"items"`
	More       bool     `json:"more"`
	NextCursor string   `json:"nextCursor,omitempty"`
	Warning    string   `json:"warning,omitempty"`
	Skipped    bool     `json:"skipped,omitempty"`
}

type Rule struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Kind     string   `json:"kind"`
	Target   string   `json:"target"`
	Label    string   `json:"label"`
	Groups   []Target `json:"groups,omitempty"`
	Keywords string   `json:"keywords"`
	Mode     string   `json:"mode"`
	Enabled  bool     `json:"enabled"`
}

type Preferences struct {
	Days     int  `json:"days"`
	AutoSync bool `json:"autoSync"`
	Notify   bool `json:"notify"`
}

type Message struct {
	ID      string   `json:"id"`
	Time    int64    `json:"time"`
	Sender  string   `json:"sender"`
	Person  string   `json:"person"`
	Chat    string   `json:"chat"`
	Origin  string   `json:"origin"`
	Rule    string   `json:"rule"`
	Body    string   `json:"body"`
	Details []Detail `json:"details"`
	Reason  string   `json:"reason"`
	Read    bool     `json:"read"`
	Test    bool     `json:"test"`
}

// Details belong to the source message. They are never
// duplicated in the task or sent to the personal todo API as metadata.
type Detail struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

type Draft struct {
	Title    string `json:"title"`
	Due      int64  `json:"due"`
	Priority int    `json:"priority"`
	Note     string `json:"note"`
}

type Task struct {
	Spreadsheet *SheetSource `json:"spreadsheet,omitempty"`
	ID          string       `json:"id"`
	Source      string       `json:"source"`
	Created     int64        `json:"created"`
	Revision    int          `json:"revision"`
	Draft       Draft        `json:"draft"`
	Done        bool         `json:"done"`
	Test        bool         `json:"test"`
	Remote      string       `json:"remote"`
	Sync        string       `json:"sync"`
	Problem     string       `json:"problem"`
}

type TaskRef struct {
	ID       string `json:"id"`
	Revision int    `json:"revision"`
}

type Stream struct {
	Scope    string `json:"scope"`
	State    string `json:"state"`
	Problem  string `json:"problem"`
	Received int    `json:"received"`
	Last     int64  `json:"last"`
	Skipped  int    `json:"skipped"`
}

type Snapshot struct {
	SheetProgress SheetProgress `json:"sheetProgress"`
	StreamLimit   int           `json:"streamLimit"`
	Profile       string        `json:"profile"`
	Accounts      []Account     `json:"accounts"`
	Cli           string        `json:"cli"`
	Warning       string        `json:"warning"`
	Prefs         Preferences   `json:"prefs"`
	Rules         []Rule        `json:"rules"`
	Messages      []Message     `json:"messages"`
	Tasks         []Task        `json:"tasks"`
	Streams       []Stream      `json:"streams"`
	Running       bool          `json:"running"`
	Stopping      bool          `json:"stopping"`
	More          bool          `json:"more"`
	Total         int           `json:"total"`
	Unread        int           `json:"unread"`
}

func newID() string { return fmt.Sprintf("%016x-%s", time.Now().UnixMicro(), rand.Text()[:12]) }
func limited(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}
func first(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}
func real(id string) bool { return id != "" && !strings.HasPrefix(id, "@") }
func (r Rule) scope() string {
	if r.Target == "" {
		return r.Kind
	}
	return r.Kind + ":" + r.Target
}

// Expand a multi-group rule into one subscription per group while retaining
// the rule ID, ordering and keyword policy.
func (r Rule) sources() []Rule {
	if r.Kind != "group" || len(r.Groups) == 0 {
		return []Rule{r}
	}
	groups := r.Groups
	r.Groups = nil
	out := make([]Rule, 0, len(groups))
	for _, g := range groups {
		r.Target, r.Label = g.ID, g.Name
		out = append(out, r)
	}
	return out
}
func validTarget(id, label string) bool {
	return id != "" && label != "" && len(id) <= 512 && len(label) <= 512 && !strings.HasPrefix(id, "-") && !strings.ContainsAny(id, "\x00\r\n\t ") && !strings.ContainsAny(label, "\x00\r\n")
}
func (r *Rule) normalize() error {
	r.Name = strings.TrimSpace(r.Name)
	r.Target = strings.TrimSpace(r.Target)
	r.Label = strings.TrimSpace(r.Label)
	r.Keywords = strings.TrimSpace(r.Keywords)
	if r.Name == "" || utf8.RuneCountInString(r.Name) > 48 || len(r.Keywords) > 600 || !slices.Contains([]string{"smart", "all", "inbox"}, r.Mode) {
		return errors.New("请检查规则名称、关键词和生成方式")
	}
	switch r.Kind {
	case "group":
		if len(r.Groups) == 0 {
			if !validTarget(r.Target, r.Label) {
				return errors.New("请选择至少一个有效群聊")
			}
			break
		}
		seen := make(map[string]bool)
		groups := []Target{}
		for _, t := range r.Groups {
			id, name := strings.TrimSpace(t.ID), strings.TrimSpace(t.Name)
			if !validTarget(id, name) {
				return errors.New("群聊名称或标识无效，请重新选择")
			}
			if seen[id] {
				continue
			}
			seen[id] = true
			groups = append(groups, Target{ID: id, Name: name})
			if len(groups) > maxStreams {
				return fmt.Errorf("每条规则最多选择 %d 个群聊", maxStreams)
			}
		}
		r.Target, r.Label, r.Groups = "", "", groups
		if len(groups) == 1 {
			r.Target, r.Label, r.Groups = groups[0].ID, groups[0].Name, nil
		}
	case "sender":
		r.Groups = nil
		if !validTarget(r.Target, r.Label) {
			return errors.New("请选择一个有效联系人")
		}
	case "at-me", "all-direct", "all-group":
		r.Groups = nil
		r.Target = ""
		r.Label = ""
	default:
		return errors.New("不支持的监听范围")
	}
	return nil
}
func (r Rule) accepts(text string) bool {
	words := strings.FieldsFunc(r.Keywords, func(c rune) bool { return strings.ContainsRune(",，\n、;；", c) })
	text = strings.ToLower(text)
	any := false
	for _, w := range words {
		if w = strings.TrimSpace(w); w != "" {
			any = true
			if strings.Contains(text, strings.ToLower(w)) {
				return true
			}
		}
	}
	return !any
}
func (d *Draft) validate() error {
	d.Title = strings.TrimSpace(d.Title)
	d.Note = strings.TrimSpace(d.Note)
	if d.Title == "" || strings.ContainsAny(d.Title, "\r\n\x00") || utf8.RuneCountInString(d.Title) > 180 || utf8.RuneCountInString(d.Note) > 4000 {
		return errors.New("请输入 1 至 180 字的单行标题，备注最多 4000 字")
	}
	if !slices.Contains([]int{10, 20, 30, 40}, d.Priority) || d.Due < 0 || d.Due > 32503680000000 {
		return errors.New("请检查优先级和截止时间")
	}
	return nil
}
