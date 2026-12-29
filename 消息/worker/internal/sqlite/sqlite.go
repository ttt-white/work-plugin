// Package sqlite supplies the small storage interface used by the message
// domain. The SQLite engine is compiled into every plugin service binary.
package sqlite

import (
	"context"
	"database/sql"
	_ "github.com/ncruces/go-sqlite3/driver"
	"net/url"
	"path/filepath"
	"time"
)

type OpenOptions struct {
	ReadOnly    bool
	BusyTimeout time.Duration
}
type Result struct {
	Changes      int64
	LastInsertID int64
}
type Rows struct {
	Columns []string
	Values  [][]any
}
type Statement struct {
	SQL  string
	Args []any
}
type DB struct{ db *sql.DB }
type Tx struct {
	tx  *sql.Tx
	ctx context.Context
}

var ErrTxDone = sql.ErrTxDone

func Open(ctx context.Context, path string, opts OpenOptions) (*DB, error) {
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path)}
	q := url.Values{"_txlock": {"immediate"}, "_pragma": {"foreign_keys(1)", "busy_timeout(5000)"}}
	if opts.ReadOnly {
		q.Set("mode", "ro")
	}
	u.RawQuery = q.Encode()
	dsn := u.String()
	if path == ":memory:" {
		dsn = path
	}
	d, err := sql.Open("sqlite3", dsn)
	if err != nil {
		return nil, err
	}
	d.SetMaxOpenConns(1)
	if err = d.PingContext(ctx); err != nil {
		d.Close()
		return nil, err
	}
	return &DB{d}, nil
}
func (d *DB) Close() error { return d.db.Close() }
func result(r sql.Result, e error) (Result, error) {
	if e != nil {
		return Result{}, e
	}
	n, e := r.RowsAffected()
	id, _ := r.LastInsertId()
	return Result{n, id}, e
}
func read(r *sql.Rows, e error) (Rows, error) {
	out := Rows{Columns: []string{}, Values: [][]any{}}
	if e != nil {
		return out, e
	}
	defer r.Close()
	out.Columns, e = r.Columns()
	if e != nil {
		return out, e
	}
	for r.Next() {
		values := make([]any, len(out.Columns))
		dest := make([]any, len(values))
		for i := range values {
			dest[i] = &values[i]
		}
		if e = r.Scan(dest...); e != nil {
			return out, e
		}
		for i, v := range values {
			if b, ok := v.([]byte); ok {
				values[i] = append([]byte{}, b...)
			}
		}
		out.Values = append(out.Values, values)
	}
	return out, r.Err()
}
func (d *DB) Execute(ctx context.Context, q string, a ...any) (Result, error) {
	return result(d.db.ExecContext(ctx, q, a...))
}
func (d *DB) Query(ctx context.Context, q string, a ...any) (Rows, error) {
	return read(d.db.QueryContext(ctx, q, a...))
}
func (t *Tx) Execute(q string, a ...any) (Result, error) {
	return result(t.tx.ExecContext(t.ctx, q, a...))
}
func (t *Tx) Query(q string, a ...any) (Rows, error) { return read(t.tx.QueryContext(t.ctx, q, a...)) }
func (d *DB) TransactionFunc(ctx context.Context, fn func(*Tx) error) (err error) {
	t, e := d.db.BeginTx(ctx, nil)
	if e != nil {
		return e
	}
	defer t.Rollback()
	if err = fn(&Tx{t, ctx}); err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	return t.Commit()
}
func (d *DB) Transaction(ctx context.Context, s []Statement) (out []Result, err error) {
	err = d.TransactionFunc(ctx, func(t *Tx) error {
		for _, v := range s {
			r, e := t.Execute(v.SQL, v.Args...)
			if e != nil {
				return e
			}
			out = append(out, r)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
