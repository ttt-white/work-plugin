package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

// progress.json stays an atomic starting snapshot, also readable by older
// clients. Serialize only the changed case while holding the scheduler lock.
// A completed append precedes release of the slot. A torn final record is
// ignored, so unfinished work is interrupted, never automatically replayed.
type caseCheckpoint struct {
	Index  int        `json:"index"`
	Result CaseResult `json:"result"`
}

const journalName = "progress.ndjson"

func (t *task) checkpoint(index int) {
	if t.dir == "" || index < 0 || index >= len(t.run.Cases) {
		return
	}
	f, err := os.OpenFile(filepath.Join(t.dir, journalName), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err == nil {
		err = json.NewEncoder(f).Encode(caseCheckpoint{index, t.run.Cases[index]})
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
	}
	if err != nil && t.run.Error == "" {
		t.run.Error = "无法保存执行进度，请检查剩余磁盘空间"
	}
}
func clearProgress(dir string) {
	_ = os.Remove(filepath.Join(dir, journalName))
	_ = os.Remove(filepath.Join(dir, "progress.json"))
}
func readCheckpoints(dir string, r *Run) error {
	f, err := os.Open(filepath.Join(dir, journalName))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	if info, e := f.Stat(); e == nil {
		r.Duration = max(0, info.ModTime().UnixMilli()-r.Started)
	}
	reader := bufio.NewReader(f)
	for {
		line, e := reader.ReadBytes('\n')
		if errors.Is(e, io.EOF) {
			return nil
		}
		if e != nil {
			return e
		}
		var item caseCheckpoint
		if json.Unmarshal(line, &item) != nil || item.Index < 0 || item.Index >= len(r.Cases) || r.Cases[item.Index].ID != item.Result.ID {
			return errors.New("用例进度记录无效，请检查批次 " + r.ID)
		}
		r.Cases[item.Index] = item.Result
	}
}
