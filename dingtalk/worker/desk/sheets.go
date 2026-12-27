package desk

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	bolt "go.etcd.io/bbolt"
)

// Retain only issue fields and provenance in this profile. Never persist
// workbook bytes, download arguments, chat text or unrelated cells.
var sheetReportKey = []byte("sheetReport.visits.v2")
var sheetLinks = []byte("sheetTasks.v1")

type SheetOptions struct {
	Aliases string `json:"aliases"`
	Auto    bool   `json:"auto"`
}
type SheetProgress struct {
	Busy      bool   `json:"busy"`
	Phase     string `json:"phase"`
	Processed int    `json:"processed"`
	Total     int    `json:"total"`
	Error     string `json:"error"`
	Revision  string `json:"revision"`
}
type SheetSource struct {
	Current   string `json:"current,omitempty"`
	Proposed  string `json:"proposed,omitempty"`
	FileID    string `json:"fileId"`
	File      string `json:"file"`
	Sheet     string `json:"sheet"`
	Row       int    `json:"row"`
	Reference string `json:"reference"`
	Assignee  string `json:"assignee"`
	Status    string `json:"status"`
}
type SheetIssue struct {
	ID      string      `json:"id"`
	Source  SheetSource `json:"source"`
	Draft   Draft       `json:"draft"`
	Mine    bool        `json:"mine"`
	Reason  string      `json:"reason"`
	TaskID  string      `json:"taskId"`
	Deleted bool        `json:"deleted"`
}
type SheetFile struct {
	Content string       `json:"content,omitempty"`
	ID      string       `json:"id"`
	Name    string       `json:"name"`
	Origin  string       `json:"origin"`
	Time    int64        `json:"time"`
	Sheets  int          `json:"sheets"`
	Closed  int          `json:"closed"`
	Others  int          `json:"others"`
	Problem string       `json:"problem"`
	Issues  []SheetIssue `json:"issues"`
}
type SheetReport struct {
	ID       string       `json:"id"`
	Start    int64        `json:"start"`
	End      int64        `json:"end"`
	Files    []SheetFile  `json:"files"`
	Warnings []string     `json:"warnings"`
	Created  int          `json:"created"`
	Options  SheetOptions `json:"options"`
}

func emptyReport() SheetReport { return SheetReport{Files: []SheetFile{}, Warnings: []string{}} }

// Include the whole first local date shown in the picker. Do not slide its
// cutoff throughout the day. Clamp to the last day for shorter months.
func previousMonth(t time.Time) time.Time {
	last := time.Date(t.Year(), t.Month(), 0, 0, 0, 0, 0, t.Location())
	return time.Date(last.Year(), last.Month(), min(last.Day(), t.Day()), 0, 0, 0, 0, t.Location())
}

// File identity survives edits. The content digest and physical row also
// identify an exact copy forwarded under a different attachment ID.
func sheetKeys(file SheetFile, issue SheetIssue) []string {
	keys := []string{issue.ID}
	if file.Content != "" {
		keys = append(keys, digest("copy", file.Content, issue.Source.Sheet, strconv.Itoa(issue.Source.Row)))
	}
	return keys
}

func sheetTask(p, links *bolt.Bucket, keys []string) (id string, deleted bool) {
	for _, k := range keys {
		if key := links.Get([]byte(k)); len(key) > 0 {
			if p.Bucket(jobs).Get(key) != nil {
				return string(key), false
			}
			deleted = true
		}
	}
	return "", deleted
}

func readReport(p *bolt.Bucket) (SheetReport, error) {
	r := emptyReport()
	if p.Get(sheetReportKey) == nil {
		return r, nil
	}
	if err := get(p, sheetReportKey, &r); err != nil {
		return r, err
	}
	links := p.Bucket(sheetLinks)
	if links != nil {
		for _, file := range r.Files {
			for i := range file.Issues {
				issue := &file.Issues[i]
				issue.TaskID, issue.Deleted = sheetTask(p, links, sheetKeys(file, *issue))
			}
		}
	}
	return r, nil
}
func (s *Service) SheetResults(account string) (SheetReport, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := emptyReport()
	if err := s.check(account); err != nil {
		return out, err
	}
	err := s.db.View(func(tx *bolt.Tx) error {
		var err error
		out, err = readReport(tx.Bucket([]byte(account)))
		return err
	})
	return out, err
}

// Import only server-side candidates. A rescan never overwrites local edits
// or recreates a deleted task. The user may explicitly add a removed item.
func addIssues(p *bolt.Bucket, r SheetReport, requested map[string]bool, auto bool) (int, error) {
	links, err := p.CreateBucketIfNotExists(sheetLinks)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, file := range r.Files {
		for _, issue := range file.Issues {
			if auto {
				if !issue.Mine || file.Problem != "" {
					continue
				}
			} else if !requested[issue.ID] {
				continue
			}
			delete(requested, issue.ID)
			keys := sheetKeys(file, issue)
			id, deleted := sheetTask(p, links, keys)
			if deleted && auto {
				continue
			}
			if id == "" {
				d := issue.Draft
				if err := d.validate(); err != nil {
					return 0, err
				}
				task := makeTask("", d, false, time.Now().UnixMilli())
				task.Spreadsheet = &issue.Source
				if err := put(p.Bucket(jobs), []byte(task.ID), task); err != nil {
					return 0, err
				}
				id = task.ID
				n++
			}
			for _, key := range keys {
				if err := links.Put([]byte(key), []byte(id)); err != nil {
					return 0, err
				}
			}
		}
	}
	if len(requested) > 0 {
		return 0, errStale
	}
	return n, nil
}
func (s *Service) ImportSheetIssues(account, report string, ids []string) (int, error) {
	if report == "" || len(ids) == 0 || len(ids) > maxSheetIssues {
		return 0, errors.New("请选择要加入本地待办的问题")
	}
	requested := make(map[string]bool, len(ids))
	for _, id := range ids {
		requested[id] = true
	}
	n := 0
	err := s.mutate(account, func(p *bolt.Bucket) error {
		if s.sheetProgress.Busy {
			return errBusy
		}
		r, err := readReport(p)
		if err != nil {
			return err
		}
		if r.ID != report {
			return errStale
		}
		n, err = addIssues(p, r, requested, false)
		return err
	})
	if err != nil {
		return 0, err
	}
	s.changed()
	return n, nil
}
func (s *Service) ClearSheetResults(account, report string) error {
	err := s.mutate(account, func(p *bolt.Bucket) error {
		if s.sheetProgress.Busy {
			return errBusy
		}
		var r struct {
			ID string `json:"id"`
		}
		if get(p, sheetReportKey, &r) != nil || r.ID != report {
			return errStale
		}
		if err := p.Delete(sheetReportKey); err != nil {
			return err
		}
		// Other open panels need a new revision even when no tasks changed.
		s.sheetProgress = SheetProgress{Revision: newID()}
		return nil
	})
	if err == nil {
		s.changed()
	}
	return err
}

// The worker owns this operation so navigation and iframe request deadlines
// don't interrupt a long scan. Shutdown and explicit cancellation do.
func (s *Service) StartSheetScan(account string, opt SheetOptions) error {
	opt.Aliases = strings.TrimSpace(opt.Aliases)
	if utf8.RuneCountInString(opt.Aliases) > 160 || strings.ContainsAny(opt.Aliases, "\x00\n\r") {
		return errors.New("请使用逗号分隔姓名或别名，最多 160 字")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.check(account); err != nil {
		return err
	}
	if !s.connected(account) {
		return errors.New("请先连接钉钉账号")
	}
	if s.sheetProgress.Busy || s.loggingIn {
		return errors.New("正在收集表格或等待登录，请稍后重试")
	}
	idx := slices.IndexFunc(s.profiles, func(a Account) bool { return a.ID == account })
	ctx, cancel := context.WithTimeout(s.ctx, 30*time.Minute)
	s.sheetCancel = cancel
	s.writing++
	s.sheetProgress = SheetProgress{Busy: true, Phase: "正在读取钉盘最近访问记录"}
	source := sheetReader{cli: s.cli, account: s.profiles[idx], options: opt, now: time.Now()}
	source.progress = func(phase string, n, total int) {
		s.mu.Lock()
		s.sheetProgress.Phase = phase
		s.sheetProgress.Processed = n
		s.sheetProgress.Total = total
		s.mu.Unlock()
		s.changed()
	}
	s.wg.Go(func() {
		defer cancel()
		r, err := source.collect(ctx)
		s.mu.Lock()
		if ctx.Err() != nil {
			err = ctx.Err()
		}
		if err == nil && !s.closing && account == s.active {
			err = s.update(account, func(p *bolt.Bucket) error {
				if opt.Auto {
					var e error
					r.Created, e = addIssues(p, r, nil, true)
					if e != nil {
						return e
					}
				}
				return put(p, sheetReportKey, r)
			})
		}
		s.sheetCancel = nil
		s.writing--
		s.sheetProgress = SheetProgress{Revision: newID()}
		if err != nil {
			switch {
			case errors.Is(err, context.Canceled):
				s.sheetProgress.Error = "已取消收集，保留上次结果。"
			case errors.Is(err, context.DeadlineExceeded):
				s.sheetProgress.Error = "收集超时，保留上次结果。"
			case errors.Is(err, errNoSheetSources):
				s.sheetProgress.Error = err.Error()
			default:
				s.sheetProgress.Error = "收集失败，保留上次结果。请检查钉钉授权和本地存储。"
			}
		}
		s.mu.Unlock()
		s.changed()
	})
	return nil
}
func (s *Service) CancelSheetScan(account string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.check(account); err != nil {
		return err
	}
	if s.sheetCancel != nil {
		s.sheetCancel()
	}
	return nil
}
