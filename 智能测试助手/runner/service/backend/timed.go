package main

import (
	"errors"
	"fmt"
	"slices"
	"time"
)

// Desktop-only recurring suite configuration. No background agent, task or
// system registration is installed. A window has to be open at the due minute.
type TimedSuite struct {
	SuiteID    string `json:"suiteID"`
	Frequency  string `json:"frequency"`
	At         string `json:"at"`
	PreviewKey string `json:"previewKey"`
	LastSlot   string `json:"lastSlot,omitempty"`
	Paused     string `json:"paused,omitempty"`
}
type TimedNotice struct {
	At    int64  `json:"at"`
	Text  string `json:"text"`
	RunID string `json:"runID,omitempty"`
}

func (s TimedSuite) valid() bool {
	parsed, err := time.Parse("15:04", s.At)
	return err == nil && parsed.Format("15:04") == s.At && slices.Contains([]string{"daily", "weekdays", "hourly"}, s.Frequency) && s.SuiteID != "" && s.PreviewKey != ""
}
func (s TimedSuite) due(now time.Time) bool {
	if !s.valid() || s.Paused != "" || s.LastSlot >= now.Format("200601021504") {
		return false
	}
	if s.Frequency == "weekdays" && (now.Weekday() == time.Sunday || now.Weekday() == time.Saturday) {
		return false
	}
	if s.Frequency == "hourly" {
		return now.Format("04") == s.At[3:]
	}
	return now.Format("15:04") == s.At
}
func (d *Desktop) SetTimedSuite(config TimedSuite, enabled bool) error {
	return d.invoke("setTimedSuite", desktopArgs{Timed: config, Enabled: enabled})
}
func (d *Desktop) CheckTimedSuites() error { return d.invoke("checkTimedSuites", desktopArgs{}) }
func (w *Workbench) setTimedSuite(config TimedSuite, enabled bool) error {
	w.mu.Lock()
	s, generation := w.state, w.generation
	w.mu.Unlock()
	if enabled {
		if !config.valid() {
			return errors.New("请核对套件、执行周期和时间")
		}
		opts := launchOptions{SuiteID: config.SuiteID, PreviewKey: config.PreviewKey, Source: "desktop"}
		plan, err := w.prepareLaunch(s, &opts)
		if err != nil {
			return err
		}
		if err = plan.preview.check(opts); err != nil {
			return err
		}
		if err = plan.preview.allowTimed(); err != nil {
			return err
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if generation != w.generation {
		return errConflict
	}
	s.Timed = slices.DeleteFunc(slices.Clone(s.Timed), func(t TimedSuite) bool { return t.SuiteID == config.SuiteID })
	if enabled {
		config.LastSlot = time.Now().Format("200601021504")
		config.Paused = ""
		s.Timed = append(s.Timed, config)
	}
	return w.save(s)
}
func (p RunPreview) allowTimed() error {
	if p.Browser == "api" {
		return errors.New("接口测试需要在桌面端逐批确认")
	}
	if p.ModelIssue != "" {
		return errors.New(p.ModelIssue)
	}
	if len(p.Unmapped) != 0 {
		return errors.New("定时执行需要补齐所有站点映射")
	}
	if len(p.Cases) == 0 {
		return errors.New("未找到可定时运行的用例")
	}
	for _, c := range p.Cases {
		if c.Issue != "" {
			return errors.New(c.Issue)
		}
		if c.Write {
			return errors.New("包含写入型接口请求，请在运行前手动确认")
		}
	}
	return nil
}
func (w *Workbench) timedMessage(text, id string) {
	// Caller owns runMu.
	w.boardVersion++
	w.timedNotices = append(w.timedNotices, TimedNotice{time.Now().UnixMilli(), text, id})
	if len(w.timedNotices) > 12 {
		w.timedNotices = slices.Clone(w.timedNotices[len(w.timedNotices)-12:])
	}
}
func (w *Workbench) suiteBusy(id string) bool {
	return slices.ContainsFunc(w.tasks, func(t *task) bool { return t.run.SuiteID == id })
}
func (w *Workbench) claimTimed(config TimedSuite, now time.Time) (TimedSuite, bool, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	s := w.state
	i := slices.Index(s.Timed, config)
	if i < 0 || !config.due(now) {
		return config, false, nil
	}
	// Commit the minute before dispatch. Duplicate windows, a crash, and a
	// repeated daylight-saving hour must never repeat a paid run.
	config.LastSlot = now.Format("200601021504")
	s.Timed = slices.Clone(s.Timed)
	s.Timed[i] = config
	if err := w.save(s); err != nil {
		return config, false, err
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if w.suiteBusy(config.SuiteID) {
		suite, _ := s.suite(config.SuiteID)
		w.timedMessage("「"+suite.Name+"」仍在运行，已跳过本次定时执行", "")
		return config, false, nil
	}
	return config, true, nil
}
func (w *Workbench) checkTimedSuites(now time.Time) error {
	for _, row := range w.Library().Timed {
		if !row.due(now) {
			continue
		}
		config, ok, err := w.claimTimed(row, now)
		if err != nil {
			return err
		}
		if !ok {
			continue
		}
		_, err = w.submit(launchOptions{SuiteID: config.SuiteID, Source: "timed", PreviewKey: config.PreviewKey, Timed: config})
		if err != nil {
			w.mu.Lock()
			s := w.state
			if i := slices.Index(s.Timed, config); i >= 0 {
				suite, _ := s.suite(config.SuiteID)
				s.Timed = slices.Clone(s.Timed)
				s.Timed[i].Paused = "运行条件已变更或不可用，请重新检查配置"
				if errors.Is(err, errRuntime) || errors.Is(err, errRuntimeBusy) {
					s.Timed[i].Paused = err.Error()
				}
				saveErr := w.save(s)
				w.runMu.Lock()
				w.timedMessage(fmt.Sprintf("「%s」定时执行已暂停，%s", suite.Name, s.Timed[i].Paused), "")
				w.runMu.Unlock()
				if saveErr != nil {
					w.mu.Unlock()
					return saveErr
				}
			}
			w.mu.Unlock()
		}
	}
	return nil
}
