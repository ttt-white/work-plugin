package desk

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	bolt "go.etcd.io/bbolt"
)

// Keep these tiny counters in the same transaction as the source messages so
// the badge doesn't depend on how many rows the user has loaded.
type counts struct{ Total, Unread int }

func changeCounts(p *bolt.Bucket, total, unread int) error {
	var c counts
	if err := get(p, countsKey, &c); err != nil {
		return err
	}
	c.Total += total
	c.Unread += unread
	if c.Total < 0 || c.Unread < 0 || c.Unread > c.Total {
		return recount(p)
	}
	return put(p, countsKey, c)
}
func recount(p *bolt.Bucket) error {
	var c counts
	type status struct {
		Read bool `json:"read"`
	}
	if e := each(p.Bucket(inbox), func(m status) error {
		c.Total++
		if !m.Read {
			c.Unread++
		}
		return nil
	}); e != nil {
		return e
	}
	return put(p, countsKey, c)
}

type Matches struct {
	Messages []Message `json:"messages"`
	More     bool      `json:"more"`
}

// Search the complete local archive on demand. Limit the number of matches
// sent to WebKit. A single pinned source remains reachable from other menus.
func (s *Service) History(ctx context.Context, account, query, focus, person string, limit int) (Matches, error) {
	out := Matches{Messages: []Message{}}
	s.mu.Lock()
	err := s.check(account)
	s.mu.Unlock()
	if err != nil {
		return out, err
	}
	query = strings.ToLower(strings.TrimSpace(query))
	if len(query) > 1024 || len(focus) > 1024 {
		return out, errors.New("搜索内容过长")
	}
	err = s.db.View(func(tx *bolt.Tx) error {
		p := tx.Bucket([]byte(account))
		if p == nil {
			return errStale
		}
		b := p.Bucket(inbox)
		c := b.Cursor()
		found := false
		for k, v := c.Last(); k != nil; k, v = c.Prev() {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			var m Message
			if err := json.Unmarshal(v, &m); err != nil {
				return err
			}
			if person != "" && m.Person != person {
				continue
			}
			if query != "" && !strings.Contains(strings.ToLower(strings.Join([]string{m.Sender, m.Origin, m.Rule, m.Body}, " ")), query) {
				continue
			}
			if len(out.Messages) >= max(limit, 1) {
				out.More = true
				break
			}
			out.Messages = append(out.Messages, m)
			found = found || m.ID == focus
		}
		if query == "" && focus != "" && !found && b.Get([]byte(focus)) != nil {
			var m Message
			if e := get(b, []byte(focus), &m); e != nil {
				return e
			}
			out.Messages = append(out.Messages, m)
		}
		return nil
	})
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return Matches{}, e
	}
	return out, err
}
