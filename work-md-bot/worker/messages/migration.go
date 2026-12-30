package messages

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"work-messages/internal/sqlite"
)

// Migrate is run before the service announces readiness or starts its timer.
// The original profile is never modified. A failed database transaction can
// be retried against the same immutable source backup.
func (b *BotService) Migrate(ctx context.Context) error {
	var source struct {
		Directory string
		Complete  bool
	}
	if e := b.app.host.Call(ctx, "service.migrate", map[string]string{"id": "work.messages.v1", "phase": "prepare"}, &source); e != nil {
		return e
	}
	dest := filepath.Join(filepath.Dir(b.app.Projects.File), "messages.db")
	if e := os.MkdirAll(filepath.Dir(dest), 0700); e != nil {
		return e
	}
	if _, e := os.Lstat(dest); errors.Is(e, os.ErrNotExist) {
		old := filepath.Join(source.Directory, "bots.db")
		if _, e := os.Stat(old); e == nil {
			stage, e := os.MkdirTemp(filepath.Dir(dest), ".migration-")
			if e != nil {
				return e
			}
			defer os.RemoveAll(stage)
			copy := filepath.Join(stage, "bots.db")
			for _, suffix := range []string{"", "-wal"} {
				if e = copyLegacyFile(old+suffix, copy+suffix); e != nil {
					return e
				}
			}
			db, e := sqlite.Open(ctx, copy, sqlite.OpenOptions{})
			if e != nil {
				return e
			}
			_, e = db.Query(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
			if e == nil {
				var r sqlite.Rows
				r, e = db.Query(ctx, "PRAGMA integrity_check")
				if e == nil && (len(r.Values) != 1 || r.Values[0][0] != "ok") {
					e = errors.New("旧消息数据库完整性检查未通过，已保留备份")
				}
			}
			close := db.Close()
			if e != nil {
				return e
			}
			if close != nil {
				return close
			}
			if e = os.Rename(copy, dest); e != nil {
				return e
			}
		} else if !errors.Is(e, os.ErrNotExist) {
			return e
		}
	} else if e != nil {
		return e
	}
	db, e := b.database(ctx)
	if e != nil {
		return e
	}
	if _, e = db.Execute(ctx, "CREATE TABLE IF NOT EXISTS message_migrations(id TEXT PRIMARY KEY,completed INTEGER NOT NULL)"); e != nil {
		return e
	}
	rows, e := db.Query(ctx, "SELECT 1 FROM message_migrations WHERE id='work.messages.v1'")
	if e != nil {
		return e
	}
	if len(rows.Values) == 0 {
		var snapshot struct {
			Automations []Automation
			Runs        []AutomationRun
		}
		data, e := os.ReadFile(filepath.Join(source.Directory, "automations.json"))
		if e != nil && !errors.Is(e, os.ErrNotExist) {
			return e
		}
		if len(data) > 0 {
			// The host's compatibility reader may already have normalized the keys.
			for _, pair := range [][2]string{{"executionSource", "botSource"}, {"executionTopic", "botTopic"}} {
				data = []byte(strings.ReplaceAll(string(data), "\""+pair[0]+"\":", "\""+pair[1]+"\":"))
			}
			if e = json.Unmarshal(data, &snapshot); e != nil {
				return e
			}
		}
		state := AutomationList{Automations: []Automation{}, Runs: []AutomationRun{}}
		ids := map[string]bool{}
		for _, a := range snapshot.Automations {
			if a.Bot != nil {
				state.Automations = append(state.Automations, a)
				ids[a.ID] = true
			}
		}
		for _, r := range snapshot.Runs {
			if ids[r.AutomationID] {
				state.Runs = append(state.Runs, r)
			}
		}
		raw, e := json.Marshal(state)
		if e != nil {
			return e
		}
		e = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
			if _, e := tx.Execute("CREATE TABLE IF NOT EXISTS message_schedules(id TEXT PRIMARY KEY,data BLOB NOT NULL)"); e != nil {
				return e
			}
			if _, e := tx.Execute("INSERT OR IGNORE INTO message_schedules(id,data) VALUES('state',?)", raw); e != nil {
				return e
			}
			_, e := tx.Execute("INSERT INTO message_migrations(id,completed) VALUES('work.messages.v1',1)")
			return e
		})
		if e != nil {
			return e
		}
	}
	return b.app.host.Call(ctx, "service.migrate", map[string]string{"id": "work.messages.v1", "phase": "commit"}, nil)
}
func copyLegacyFile(source, target string) error {
	info, e := os.Lstat(source)
	if errors.Is(e, os.ErrNotExist) {
		return nil
	}
	if e != nil {
		return e
	}
	if !info.Mode().IsRegular() {
		return errors.New("迁移源必须为普通文件")
	}
	in, e := os.Open(source)
	if e != nil {
		return e
	}
	defer in.Close()
	out, e := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	_, e = io.Copy(out, in)
	if sync := out.Sync(); e == nil {
		e = sync
	}
	if close := out.Close(); e == nil {
		e = close
	}
	return e
}
