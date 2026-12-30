package desk

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	bolt "go.etcd.io/bbolt"
)

func makeTask(source string, d Draft, test bool, when int64) Task {
	return Task{ID: newID(), Source: source, Created: when, Draft: d, Revision: 1, Test: test, Sync: "local"}
}

func record(p *bolt.Bucket, msg Message, key, mode string) ([]Task, error) {
	history := p.Bucket(seen)
	if key != "" && history.Get([]byte(key)) != nil {
		return nil, nil
	}
	if key != "" {
		if e := history.Put([]byte(key), fmt.Appendf(nil, "%016x", time.Now().UnixMilli())); e != nil {
			return nil, e
		}
	}
	msg.ID = newID()
	msg.Details = readDetails(msg.Body)
	drafts, reason := extract(msg.Body, msg.Details, mode, time.UnixMilli(msg.Time))
	msg.Reason = reason
	if e := put(p.Bucket(inbox), []byte(msg.ID), msg); e != nil {
		return nil, e
	}
	unread := 0
	if !msg.Read {
		unread = 1
	}
	if e := changeCounts(p, 1, unread); e != nil {
		return nil, e
	}
	tasks := []Task{}
	for _, d := range drafts {
		t := makeTask(msg.ID, d, msg.Test, msg.Time)
		if e := put(p.Bucket(jobs), []byte(t.ID), t); e != nil {
			return nil, e
		}
		tasks = append(tasks, t)
	}
	return tasks, nil
}

// A local trial exercises the exact same parser and transaction as a live
// event. It never enters the cloud synchronization path.
func (s *Service) Collect(account, name, body string, trial bool) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return 0, e
	}
	body = strings.TrimSpace(body)
	name = first(name, "我")
	if len(body) == 0 || utf8.RuneCountInString(body) > 8000 || utf8.RuneCountInString(name) > 60 {
		return 0, errors.New("请填写消息内容，最多 8000 字")
	}
	msg := Message{Time: time.Now().UnixMilli(), Sender: name, Body: body, Origin: "手动收集", Person: "local:" + name, Read: true, Test: trial || account == demo}
	if trial {
		msg.Origin = "本地自测"
	}
	count := 0
	err := s.update(account, func(p *bolt.Bucket) error { tasks, e := record(p, msg, "", "smart"); count = len(tasks); return e })
	return count, err
}
func (s *Service) Demo(enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if enabled == (s.active == demo) {
		return nil
	}
	if s.running != nil || s.writing != 0 || s.loggingIn {
		return errBusy
	}
	if !enabled {
		return s.selectLocked(first(s.previous, local))
	}
	err := s.update(demo, func(p *bolt.Bucket) error {
		if p.Get([]byte("ready")) != nil {
			return nil
		}
		pref := Preferences{Days: 30}
		if e := put(p, prefsKey, pref); e != nil {
			return e
		}
		rules := []Rule{{ID: newID(), Name: "群里 @我的消息", Kind: "at-me", Mode: "smart", Enabled: true}, {ID: newID(), Name: "产品设计讨论", Kind: "group", Label: "产品设计组", Target: "demo-design", Mode: "smart", Enabled: true}, {ID: newID(), Name: "客户反馈", Kind: "group", Target: "demo-feedback", Label: "客户反馈群", Mode: "all", Enabled: true}}
		if e := put(p, rulesKey, rules); e != nil {
			return e
		}
		now := time.Now()
		start := midnight(now)
		samples := []struct {
			who, where, body string
			mins             int
		}{
			{"沈一舟", "技术协作群", "麻烦整理一下上周的接口变更清单，今天下班前发出来。", 1620},
			{"唐悦", "产品设计组", "新的品牌色已更新到设计库，大家按需取用。", 1410},
			{"周宁", "客户反馈群", "联系人：刘舟\n公司：云帆设计（示例）\n邮箱：zhou@example.com\n问题反馈：移动端导出月报时一直报错，请排查。\n截止时间：明天下班前\n优先级：较高", 181},
			{"许文博", "单聊", "周五上午十点前，麻烦确认一下演示环境和测试账号。", 119},
			{"陈默", "研发协作群", "发布窗口已经确认，辛苦大家了。", 65},
			{"林夏", "产品设计组", "麻烦明天下午三点前把首页改版的交互稿发给我，评审会上一起过一下。", 26},
			{"周宁", "单聊", "客户补充了复现步骤，我放在需求文档里了。", 18},
			{"顾言", "项目交付群", "紧急！请在今天 17:00 前确认新版上线清单，重点核对支付和退款流程。", 4},
		}
		for i, d := range samples {
			when := now.Add(-time.Duration(d.mins) * time.Minute)
			if i < 2 {
				when = start.Add(-time.Duration(8-i*2) * time.Hour)
			}
			r := rules[0]
			if d.where == "产品设计组" {
				r = rules[1]
			}
			if d.where == "客户反馈群" {
				r = rules[2]
			}
			if d.where == "单聊" {
				r.Name = "指定联系人"
			}
			tasks, e := record(p, Message{Sender: d.who, Person: "demo:" + d.who, Chat: d.where, Origin: d.where, Rule: r.Name, Body: d.body, Time: when.UnixMilli(), Read: i < 5, Test: true}, "", r.Mode)
			if e != nil {
				return e
			}
			if i == 0 && len(tasks) > 0 {
				t := tasks[0]
				t.Done = true
				if e = put(p.Bucket(jobs), []byte(t.ID), t); e != nil {
					return e
				}
			}
		}
		return p.Put([]byte("ready"), []byte("yes"))
	})
	if err != nil {
		return err
	}
	s.previous = s.active
	return s.selectLocked(demo)
}
func (s *Service) mutate(account string, fn func(*bolt.Bucket) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return e
	}
	return s.update(account, fn)
}
func (s *Service) Read(account, id string) error {
	return s.mutate(account, func(p *bolt.Bucket) error {
		b := p.Bucket(inbox)
		var messages []Message
		if id == "" {
			if e := each(b, func(m Message) error {
				if !m.Read {
					messages = append(messages, m)
				}
				return nil
			}); e != nil {
				return e
			}
		} else {
			var m Message
			if e := get(b, []byte(id), &m); e != nil {
				return e
			}
			if m.Read {
				return nil
			}
			messages = append(messages, m)
		}
		for _, m := range messages {
			m.Read = true
			if e := put(b, []byte(m.ID), m); e != nil {
				return e
			}
		}
		return changeCounts(p, 0, -len(messages))
	})
}
func (s *Service) RemoveMessage(account, id string) error {
	return s.mutate(account, func(p *bolt.Bucket) error {
		if id == "" {
			if e := p.DeleteBucket(inbox); e != nil {
				return e
			}
			if _, e := p.CreateBucket(inbox); e != nil {
				return e
			}
			return put(p, countsKey, counts{})
		}
		var m Message
		if e := get(p.Bucket(inbox), []byte(id), &m); e != nil {
			return e
		}
		if e := p.Bucket(inbox).Delete([]byte(id)); e != nil {
			return e
		}
		unread := 0
		if !m.Read {
			unread = -1
		}
		return changeCounts(p, -1, unread)
	})
}
func (s *Service) SaveTask(account, id, source string, revision int, d Draft) (string, error) {
	if e := d.validate(); e != nil {
		return "", e
	}
	err := s.mutate(account, func(p *bolt.Bucket) error {
		var t Task
		b := p.Bucket(jobs)
		if id == "" {
			test := account == demo
			if source != "" {
				var m Message
				if e := get(p.Bucket(inbox), []byte(source), &m); e != nil {
					return e
				}
				test = m.Test
			}
			t = makeTask(source, d, test, time.Now().UnixMilli())
			id = t.ID
		} else {
			if e := get(b, []byte(id), &t); e != nil {
				return e
			}
			if revision != t.Revision {
				return errStale
			}
			if t.Sync != "local" && t.Sync != "failed" {
				return errors.New("已关联或正在核对的任务请在钉钉中编辑")
			}
			t.Draft = d
			t.Revision++
			t.Problem = ""
			t.Sync = "local"
		}
		return put(b, []byte(id), t)
	})
	return id, err
}
func (s *Service) ChangeTask(account, id string, revision int, action string) error {
	return s.mutate(account, func(p *bolt.Bucket) error {
		b := p.Bucket(jobs)
		var t Task
		if e := get(b, []byte(id), &t); e != nil {
			return e
		}
		if revision != t.Revision || t.Sync == "pending" {
			return errStale
		}
		if action == "delete" {
			return b.Delete([]byte(id))
		}
		if t.Sync != "local" && t.Sync != "failed" {
			return errors.New("请先确认钉钉待办的状态")
		}
		switch action {
		case "done":
			t.Done = true
		case "reopen":
			t.Done = false
		default:
			return errors.New("不支持的操作")
		}
		t.Revision++
		return put(b, []byte(id), t)
	})
}

// DeleteTasks removes exactly the reviewed local records in one transaction.
// A changed or syncing record aborts the batch without deleting any task.
func (s *Service) DeleteTasks(account string, tasks []TaskRef) (int, error) {
	if len(tasks) == 0 || len(tasks) > 5000 {
		return 0, errors.New("请选择 1 至 5000 条待办")
	}
	err := s.mutate(account, func(p *bolt.Bucket) error {
		b := p.Bucket(jobs)
		seen := make(map[string]bool, len(tasks))
		for _, ref := range tasks {
			var task Task
			if ref.ID == "" || seen[ref.ID] {
				return errStale
			}
			seen[ref.ID] = true
			if err := get(b, []byte(ref.ID), &task); err != nil {
				return err
			}
			if task.Revision != ref.Revision || task.Sync == "pending" {
				return errStale
			}
		}
		for _, ref := range tasks {
			if err := b.Delete([]byte(ref.ID)); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return len(tasks), nil
}
