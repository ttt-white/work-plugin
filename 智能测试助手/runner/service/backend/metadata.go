package main

import (
	"errors"
	"slices"
)

type CaseMetadata struct {
	Owner    string `json:"owner"`
	Tags     string `json:"tags"`
	Priority string `json:"priority"`
}
type MetadataEdit struct {
	ID     string       `json:"id"`
	Before CaseMetadata `json:"before"`
	After  CaseMetadata `json:"after"`
}

func (d *Desktop) UpdateCaseMetadata(items []MetadataEdit) error {
	return d.invoke("metadata", desktopArgs{Metadata: items})
}
func (w *Workbench) updateMetadata(items []MetadataEdit) error {
	if len(items) == 0 {
		return errors.New("请至少选择一条用例")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	index := map[string]int{}
	for i, c := range next.Cases {
		index[c.ID] = i
	}
	next.Cases = slices.Clone(next.Cases)
	for _, item := range items {
		i, ok := index[item.ID]
		if !ok {
			return errors.New("用例已删除或重复，请刷新后重新选择")
		}
		delete(index, item.ID)
		c := next.Cases[i]
		if (CaseMetadata{Owner: c.Owner, Tags: c.Tags, Priority: c.Priority}) != item.Before {
			return errors.New("用例属性已被修改，请刷新后重新确认")
		}
		c.Owner, c.Tags, c.Priority = item.After.Owner, item.After.Tags, item.After.Priority
		if err := c.normalizeMetadata(); err != nil {
			return err
		}
		next.Cases[i] = c
	}
	return w.save(next)
}
