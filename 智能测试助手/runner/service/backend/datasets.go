package main

import (
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// Each linked case keeps an immutable snapshot. Historical revisions and CSV
// exports stay usable after the current dataset changes or is removed.
type Dataset struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Data string `json:"data"`
}

// The editor includes the previous definition and the exact references it
// showed to the user. A second window may have edited either since then.
type SharedReview struct {
	Dataset  *Dataset    `json:"dataset,omitempty"`
	Step     *SharedStep `json:"step,omitempty"`
	CaseIDs  []string    `json:"caseIDs"`
	SuiteIDs []string    `json:"suiteIDs"`
	TimedIDs []string    `json:"timedIDs"`
}

var errSharedChanged = errors.New("共享内容或引用已变更，请刷新后重新核对影响范围")

func (d *Desktop) SaveDataset(row Dataset, review SharedReview) (Dataset, error) {
	return localCall[Dataset](d.client, "saveDataset", desktopArgs{Dataset: row, SharedReview: &review})
}
func (d *Desktop) DeleteDataset(id string) error {
	return d.invoke("deleteDataset", desktopArgs{ID: id})
}
func (d *Desktop) UpdateSharedStep(row SharedStep, review SharedReview) (SharedStep, error) {
	return localCall[SharedStep](d.client, "saveShared", desktopArgs{Shared: row, SharedReview: &review})
}

func (c TestCase) usesStep(id string) bool {
	marker := "{{step:" + id + "}}"
	return strings.Contains(c.Steps, marker) || strings.Contains(c.Script, marker) || strings.Contains(c.EgoScript, marker) || strings.Contains(c.YAML, marker)
}
func (s Workspace) reviewMatches(review SharedReview, uses func(TestCase) bool) bool {
	cases, suites := map[string]bool{}, map[string]bool{}
	var ids, members, timed []string
	for _, c := range s.Cases {
		if uses(c) {
			cases[c.ID] = true
			ids = append(ids, c.ID)
		}
	}
	for _, suite := range s.Suites {
		if slices.ContainsFunc(suite.CaseIDs, func(id string) bool { return cases[id] }) {
			suites[suite.ID] = true
			members = append(members, suite.ID)
		}
	}
	for _, t := range s.Timed {
		if suites[t.SuiteID] {
			timed = append(timed, t.SuiteID)
		}
	}
	return slices.Equal(ids, review.CaseIDs) && slices.Equal(members, review.SuiteIDs) && slices.Equal(timed, review.TimedIDs)
}
func (row *Dataset) validate() error {
	row.Name = strings.TrimSpace(row.Name)
	if row.Name == "" || len(row.Name) > 256 || row.Data == "" {
		return errors.New("请填写共享数据集名称和至少一行数据")
	}
	records, err := dataRows(row.Data)
	if err != nil {
		return err
	}
	if len(records) > maxExecutionRows {
		return fmt.Errorf("共享数据集最多 %d 行", maxExecutionRows)
	}
	return nil
}
func (s Workspace) datasetCurrent(c TestCase) error {
	if c.DatasetID == "" {
		return nil
	}
	for _, row := range s.Datasets {
		if row.ID == c.DatasetID && c.Data == row.Data && c.Data != "" {
			return nil
		}
	}
	return fmt.Errorf("用例「%s」的共享数据集已变更或缺失，请重新选择或转为独立数据", c.Name)
}
func (s Workspace) checkDataset(c TestCase) error {
	if c.DatasetID == "" {
		return nil
	}
	if err := s.datasetCurrent(c); err != nil {
		return err
	}
	return s.validateSharedBindings(c)
}
func (s Workspace) validateSharedBindings(c TestCase) error {
	// Script data can be addressed dynamically. Never execute user code to
	// discover its columns. Template bindings are checked with the real runner.
	if c.Mode == "script" {
		return nil
	}
	if c.Data == "" {
		expanded, err := s.expandShared(c, "headless")
		if err != nil {
			return err
		}
		if (c.Mode == "ai" && (dataMarker.MatchString(expanded.Steps) || dataMarker.MatchString(c.Expected))) || (c.Mode == "yaml" && dataMarker.MatchString(expanded.YAML)) {
			return fmt.Errorf("用例「%s」缺少测试数据", c.Name)
		}
		return nil
	}
	_, err := s.expandRows([]TestCase{c}, launchOptions{Browser: "headless"})
	return err
}
func (w *Workbench) saveDataset(row Dataset, review *SharedReview) (Dataset, error) {
	if err := row.validate(); err != nil {
		return Dataset{}, err
	}
	w.mu.Lock()
	next, generation := w.state, w.generation
	w.mu.Unlock()
	index := -1
	for i, d := range next.Datasets {
		if d.ID == row.ID {
			index = i
		} else if strings.EqualFold(d.Name, row.Name) {
			return Dataset{}, errors.New("共享数据集名称已存在")
		}
	}
	next.Datasets = slices.Clone(next.Datasets)
	if row.ID == "" {
		row.ID = rand.Text()
		next.Datasets = append(next.Datasets, row)
	} else {
		if index < 0 || review == nil || review.Dataset == nil || *review.Dataset != next.Datasets[index] || !next.reviewMatches(*review, func(c TestCase) bool { return c.DatasetID == row.ID }) {
			return Dataset{}, errSharedChanged
		}
		next.Datasets[index] = row
		if review.Dataset.Data != row.Data {
			next.Cases = slices.Clone(next.Cases)
			for i, c := range next.Cases {
				if c.DatasetID != row.ID {
					continue
				}
				c.Data = row.Data
				if err := next.validateSharedBindings(c); err != nil {
					return Dataset{}, err
				}
				next.Cases[i] = c
			}
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.generation != generation {
		return Dataset{}, errSharedChanged
	}
	return row, w.save(next)
}
func (w *Workbench) deleteDataset(id string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	for _, c := range next.Cases {
		if c.DatasetID == id {
			return fmt.Errorf("用例「%s」仍在引用该数据集，请先转为独立数据", c.Name)
		}
	}
	next.Datasets = slices.DeleteFunc(slices.Clone(next.Datasets), func(d Dataset) bool { return d.ID == id })
	return w.save(next)
}
