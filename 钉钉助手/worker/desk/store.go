package desk

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	bolt "go.etcd.io/bbolt"
)

// A separate bucket per profile keeps conversation and task IDs local to the
// organization that produced them. A message, derived tasks and replay marker
// are committed together, even if the application exits during a burst.
var meta = []byte("settings")
var inbox = []byte("messages")
var jobs = []byte("tasks")
var seen = []byte("seen")
var rulesKey = []byte("rules")
var prefsKey = []byte("preferences")
var countsKey = []byte("messageCounts")

type Service struct {
	sheetProgress SheetProgress
	sheetCancel   context.CancelFunc
	mu            sync.Mutex
	db            *bolt.DB
	ctx           context.Context
	cancel        context.CancelFunc
	wg            sync.WaitGroup
	notify        func()
	alert         func(int)
	cli           string
	warning       string
	refresh       uint64
	profiles      []Account
	active        string
	previous      string
	running       *session
	streams       []Stream
	stopping      bool
	closing       bool
	loggingIn     bool
	writing       int
	remoteMu      sync.RWMutex
}

// The Worker service sets the database path, CLI and lifecycle callbacks.
// Panel requests cannot select a different file or executable.
func Open(path, cli string, changed func(), alert func(int)) (*Service, func(), error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, nil, err
	}
	db, err := bolt.Open(path, 0600, &bolt.Options{Timeout: time.Second})
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &Service{db: db, ctx: ctx, cancel: cancel, notify: changed, alert: alert, cli: cli, active: local}
	err = db.Update(func(tx *bolt.Tx) error {
		b, e := tx.CreateBucketIfNotExists(meta)
		if e != nil {
			return e
		}
		s.active = first(string(b.Get([]byte("active"))), local)
		if tx.Bucket([]byte(demo)) != nil {
			if err := tx.DeleteBucket([]byte(demo)); err != nil {
				return err
			}
		}
		return tx.ForEach(func(k []byte, p *bolt.Bucket) error {
			if p.Bucket(jobs) == nil {
				return nil
			}
			var stale []Task
			if e := each(p.Bucket(jobs), func(t Task) error {
				if t.Sync == "pending" {
					t.Sync = "uncertain"
					t.Problem = "上次同步被中断，请先核对钉钉记录。"
					t.Revision++
					stale = append(stale, t)
				}
				return nil
			}); e != nil {
				return e
			}
			for _, t := range stale {
				if e := put(p.Bucket(jobs), []byte(t.ID), t); e != nil {
					return e
				}
			}
			return prune(p)
		})
	})
	if err != nil {
		cancel()
		db.Close()
		return nil, nil, err
	}
	if err = s.update(s.active, func(*bolt.Bucket) error { return nil }); err != nil {
		cancel()
		db.Close()
		return nil, nil, err
	}
	return s, func() {
		s.mu.Lock()
		if s.closing {
			s.mu.Unlock()
			return
		}
		s.closing = true
		cancel()
		s.mu.Unlock()
		s.wg.Wait()
		_ = db.Close()
	}, nil
}
func (s *Service) changed() {
	if s.notify != nil && s.ctx.Err() == nil {
		s.notify()
	}
}

// A foreground CLI operation must finish or be cancelled before the database
// closes. Pin the account until readback has recorded the remote outcome.
func (s *Service) hold(ctx context.Context, account string) (context.Context, func(), error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.check(account); err != nil {
		return nil, nil, err
	}
	if s.loggingIn {
		return nil, nil, errors.New("正在等待钉钉登录")
	}
	active, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(s.ctx, cancel)
	s.writing++
	s.wg.Add(1)
	return active, func() {
		stop()
		cancel()
		s.mu.Lock()
		s.writing--
		s.mu.Unlock()
		s.wg.Done()
	}, nil
}
func (s *Service) check(account string) error {
	if s.closing || account != s.active {
		return errStale
	}
	return nil
}
func (s *Service) connected(account string) bool {
	return real(account) && s.cli != "" && slices.ContainsFunc(s.profiles, func(a Account) bool { return a.ID == account })
}
func (s *Service) update(account string, fn func(*bolt.Bucket) error) error {
	return s.db.Update(func(tx *bolt.Tx) error {
		p, e := tx.CreateBucketIfNotExists([]byte(account))
		if e != nil {
			return e
		}
		for _, k := range [][]byte{inbox, jobs, seen} {
			if _, e = p.CreateBucketIfNotExists(k); e != nil {
				return e
			}
		}
		if p.Get(prefsKey) == nil {
			if e = put(p, prefsKey, Preferences{Days: 30}); e != nil {
				return e
			}
		}
		if p.Get(countsKey) == nil {
			if e = recount(p); e != nil {
				return e
			}
		}
		if p.Get(rulesKey) == nil {
			if e = put(p, rulesKey, []Rule{{ID: newID(), Name: "群里 @我的消息", Kind: "at-me", Mode: "smart", Enabled: true}}); e != nil {
				return e
			}
		}
		return fn(p)
	})
}
func get(b *bolt.Bucket, k []byte, v any) error {
	data := b.Get(k)
	if len(data) == 0 {
		return errStale
	}
	return json.Unmarshal(data, v)
}
func put(b *bolt.Bucket, k []byte, v any) error {
	data, e := json.Marshal(v)
	if e != nil {
		return e
	}
	return b.Put(k, data)
}
func each[T any](b *bolt.Bucket, fn func(T) error) error {
	c := b.Cursor()
	for k, v := c.Last(); k != nil; k, v = c.Prev() {
		var t T
		if err := json.Unmarshal(v, &t); err != nil {
			return err
		}
		if err := fn(t); err != nil {
			return err
		}
	}
	return nil
}
func (s *Service) Snapshot(limit int) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	limit = max(200, limit)
	view := Snapshot{SheetProgress: s.sheetProgress, StreamLimit: maxStreams, Profile: s.active, Accounts: append([]Account{}, s.profiles...), Cli: s.cli, Warning: s.warning, Running: s.running != nil, Stopping: s.stopping, Streams: append([]Stream{}, s.streams...), Messages: []Message{}, Tasks: []Task{}}
	err := s.db.View(func(tx *bolt.Tx) error {
		p := tx.Bucket([]byte(s.active))
		if p == nil {
			return errStale
		}
		if e := get(p, prefsKey, &view.Prefs); e != nil {
			return e
		}
		if e := get(p, rulesKey, &view.Rules); e != nil {
			return e
		}
		var totals counts
		if e := get(p, countsKey, &totals); e != nil {
			return e
		}
		view.Total, view.Unread = totals.Total, totals.Unread
		links := map[string]bool{}
		if e := each(p.Bucket(jobs), func(t Task) error {
			view.Tasks = append(view.Tasks, t)
			if t.Source != "" {
				links[t.Source] = true
			}
			return nil
		}); e != nil {
			return e
		}
		b := p.Bucket(inbox)
		c := b.Cursor()
		for k, v := c.Last(); k != nil; k, v = c.Prev() {
			if len(view.Messages) >= limit {
				break
			}
			var m Message
			if e := json.Unmarshal(v, &m); e != nil {
				return e
			}
			view.Messages = append(view.Messages, m)
			delete(links, m.ID)
		}
		for id := range links {
			var m Message
			if b.Get([]byte(id)) != nil {
				if e := get(b, []byte(id), &m); e != nil {
					return e
				}
				view.Messages = append(view.Messages, m)
			}
		}
		view.More = len(view.Messages) < view.Total
		return nil
	})
	return view, err
}
func (s *Service) selectLocked(account string) error {
	if s.running != nil || s.writing != 0 || s.closing {
		return errBusy
	}
	err := s.update(account, func(p *bolt.Bucket) error {
		if account != demo {
			return p.Tx().Bucket(meta).Put([]byte("active"), []byte(account))
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.active = account
	s.sheetProgress = SheetProgress{}
	s.streams = nil
	return nil
}
func (s *Service) Choose(account string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.loggingIn {
		return errBusy
	}
	if !s.connected(account) && account != local {
		return errors.New("请先在 dws 登录这个账号")
	}
	return s.selectLocked(account)
}
func (s *Service) Preferences(account string, pref Preferences, confirmed bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return e
	}
	if !slices.Contains([]int{7, 30, 90, 0}, pref.Days) {
		return errors.New("设置值无效")
	}
	return s.update(account, func(p *bolt.Bucket) error {
		var old Preferences
		if err := get(p, prefsKey, &old); err != nil {
			return err
		}
		if pref.AutoSync && !old.AutoSync && (!confirmed || !s.connected(account)) {
			return errors.New("请登录并确认自动创建个人待办")
		}
		if err := put(p, prefsKey, pref); err != nil {
			return err
		}
		if old.Days != pref.Days {
			return prune(p)
		}
		return nil
	})
}
func (s *Service) SaveRule(account string, rule Rule) error {
	if err := rule.normalize(); err != nil {
		return err
	}
	return s.changeRules(account, func(all []Rule) ([]Rule, error) {
		scopes := map[string]bool{}
		for _, r := range rule.sources() {
			scopes[r.scope()] = true
		}
		for _, item := range all {
			if item.ID == rule.ID || !strings.EqualFold(item.Keywords, rule.Keywords) {
				continue
			}
			for _, src := range item.sources() {
				if scopes[src.scope()] {
					return nil, fmt.Errorf("「%s」已有相同关键词的规则，请编辑「%s」。", first(src.Label, item.Name), item.Name)
				}
			}
		}
		if rule.ID == "" {
			if len(all) >= maxRules {
				return nil, fmt.Errorf("最多保存 %d 条规则", maxRules)
			}
			rule.ID = newID()
			return append(all, rule), nil
		}
		i := slices.IndexFunc(all, func(r Rule) bool { return r.ID == rule.ID })
		if i < 0 {
			return nil, errStale
		}
		all[i] = rule
		return all, nil
	})
}
func (s *Service) DeleteRule(account, id string) error {
	return s.changeRules(account, func(all []Rule) ([]Rule, error) {
		i := slices.IndexFunc(all, func(r Rule) bool { return r.ID == id })
		if i < 0 {
			return nil, errStale
		}
		return slices.Delete(all, i, i+1), nil
	})
}
func (s *Service) changeRules(account string, change func([]Rule) ([]Rule, error)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return e
	}
	if s.running != nil {
		return errBusy
	}
	return s.update(account, func(p *bolt.Bucket) error {
		var all []Rule
		if e := get(p, rulesKey, &all); e != nil {
			return e
		}
		next, e := change(all)
		if e != nil {
			return e
		}
		if _, _, e = planListeners(next); e != nil {
			return e
		}
		return put(p, rulesKey, next)
	})
}

// Unlinked messages expire. Task sources are kept until the task is removed or
// the user explicitly clears the inbox. Replay markers are independent of text.
func prune(p *bolt.Bucket) error {
	var pref Preferences
	if e := get(p, prefsKey, &pref); e != nil {
		return e
	}
	keep := map[string]bool{}
	if e := each(p.Bucket(jobs), func(t Task) error { keep[t.Source] = true; return nil }); e != nil {
		return e
	}
	limit := time.Now().AddDate(0, 0, -pref.Days).UnixMilli()
	remove := []string{}
	b := p.Bucket(inbox)
	if pref.Days != 0 {
		if e := each(b, func(m Message) error {
			if m.Time < limit && !keep[m.ID] {
				remove = append(remove, m.ID)
			}
			return nil
		}); e != nil {
			return e
		}
	}
	for _, k := range remove {
		if e := b.Delete([]byte(k)); e != nil {
			return e
		}
	}
	c := p.Bucket(seen).Cursor()
	threshold := fmt.Sprintf("%016x", time.Now().AddDate(0, 0, -90).UnixMilli())
	for k, v := c.First(); k != nil; k, v = c.Next() {
		if string(v) < threshold {
			if e := c.Delete(); e != nil {
				return e
			}
		}
	}
	return recount(p)
}
