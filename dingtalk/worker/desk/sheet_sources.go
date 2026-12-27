package desk

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	maxSheetIssues   = 3000
	maxWorkbookBytes = 32 << 20
)

var errNoSheetSources = errors.New("未能读取钉盘最近访问记录，已保留上次结果。请检查账号、网络和文档权限。")

type sheetReader struct {
	cli      string
	account  Account
	options  SheetOptions
	now      time.Time
	progress func(string, int, int)
}

// Only discover can qualify a node for download. A modification timestamp,
// chat attachment or search hit never constitutes a visit.
type visitedWorkbook struct {
	id, name       string
	accessed, size int64
}

func digest(parts ...string) string {
	h := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(h[:16])
}
func sheetTime(v string) int64 {
	for _, format := range []string{time.RFC3339Nano, time.DateTime, "2006-01-02 15:04", time.DateOnly} {
		if t, err := time.ParseInLocation(format, v, time.Local); err == nil {
			return t.UnixMilli()
		}
	}
	n, _ := strconv.ParseInt(v, 10, 64)
	if n > 0 && n < 100000000000 {
		n *= 1000
	}
	return n
}
func validRef(s string) bool {
	return len(s) > 0 && len(s) <= 2048 && !strings.HasPrefix(s, "-") && !strings.ContainsAny(s, "\x00\r\n\t ")
}
func (r *SheetReport) warn(w string) {
	if !slices.Contains(r.Warnings, w) {
		r.Warnings = append(r.Warnings, w)
	}
}
func (r *SheetReport) within(t int64) bool { return t >= r.Start && t <= r.End }

// Read only the current profile's visit history. A cursor can follow a short
// or empty page. If this source fails, never fall back to a wider file list.
func (s sheetReader) visits(ctx context.Context, report *SheetReport, accept func(obj, int64)) bool {
	cursor := ""
	seen := map[string]bool{"": true}
	read := false
	for page := 0; page < 500; page++ {
		if ctx.Err() != nil {
			return read
		}
		args := []string{"drive", "+recent", "--operate-type", "0", "--limit", "20"}
		if cursor != "" {
			args = append(args, "--cursor", cursor)
		}
		data, err := commandJSON(ctx, s.cli, s.account.ID, args...)
		if err != nil {
			report.warn("最近访问记录未读完。" + err.Error())
			data = firstPartial(object(data), "items")
			if data == nil {
				return read
			}
		}
		m := object(data)
		list, ok := rows(data, "items")
		if !ok {
			report.warn("未能识别最近访问记录，请更新 dws 后重试。")
			return read
		}
		read = true
		older := len(list) > 0
		for _, item := range list {
			row := object(item)
			// Fail closed. The only evidence of a visit is the accessTime
			// returned for this exact node by operate-type 0.
			accessed := sheetTime(field(row, "accessTime"))
			if accessed <= 0 {
				report.warn("部分记录缺少有效访问时间，已跳过。")
				older = false
				continue
			}
			if accessed >= report.Start {
				older = false
			}
			if report.within(accessed) {
				accept(row, accessed)
			}
		}
		failed, _ := rows(m, "failures")
		if err != nil || len(failed) > 0 || m["partial"] == true || first(field(m, "failedCount"), "0") != "0" {
			report.warn("部分最近访问记录未能读取。")
			return read
		}
		// The recent list is ordered newest first. Stop before requesting
		// further history once the entire page predates the monthly window.
		if older || (m["complete"] == true && m["hasMore"] == false && m["truncated"] != true) {
			return read
		}
		cursor = field(m, "nextCursor")
		if m["hasMore"] != true || !validCursor(cursor) || seen[cursor] {
			break
		}
		seen[cursor] = true
	}
	report.warn("最近访问记录分页未结束，已保留读到的文件。请重新收集。")
	return read
}
func firstPartial(m obj, key string) any {
	for _, candidate := range []obj{m, object(m["error"]), object(object(m["error"])["details"]), object(unwrap(m))} {
		if partial := object(unwrap(candidate["partialResult"])); partial != nil {
			if _, ok := rows(partial, key); ok {
				return partial
			}
		}
		if candidate["complete"] == false || candidate["partial"] == true {
			if _, ok := rows(candidate, key); ok {
				return candidate
			}
		}
	}
	return nil
}
func (s sheetReader) discover(ctx context.Context, report *SheetReport) ([]visitedWorkbook, error) {
	report.Start, report.End = previousMonth(s.now).UnixMilli(), s.now.UnixMilli()
	nodes := map[string]visitedWorkbook{}
	read := s.visits(ctx, report, func(m obj, accessed int64) {
		if strings.EqualFold(field(m, "nodeType"), "folder") || strings.EqualFold(field(m, "contentType"), "ALIDOC") {
			return
		}
		id := field(m, "nodeId", "dentryUuid")
		if !validRef(id) {
			report.warn("部分访问记录缺少有效的文件标识，已跳过。")
			return
		}
		if prev, ok := nodes[id]; !ok || accessed > prev.accessed {
			nodes[id] = visitedWorkbook{id: id, name: field(m, "name"), accessed: accessed}
		}
	})
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if !read {
		return nil, errNoSheetSources
	}
	refs := make([]visitedWorkbook, 0, len(nodes))
	for _, ref := range nodes {
		refs = append(refs, ref)
	}
	slices.SortFunc(refs, func(a, b visitedWorkbook) int {
		if a.accessed != b.accessed {
			return cmp.Compare(b.accessed, a.accessed)
		}
		return strings.Compare(a.id, b.id)
	})
	// Recent file names may omit the suffix. Check metadata only for nodes
	// that passed the visit filter, and require an exact XLSX type and ID.
	books := refs[:0]
	for i, ref := range refs {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if s.progress != nil {
			s.progress("核对最近访问的文件类型", i+1, len(refs))
		}
		data, err := runJSON(ctx, s.cli, s.account.ID, "drive", "+inspect", "--node", ref.id)
		if err != nil {
			report.warn("部分访问过的文件无法核对类型。" + err.Error())
			continue
		}
		file := object(object(data)["file"])
		if file == nil {
			file = object(data)
		}
		ext := strings.TrimPrefix(strings.ToLower(field(file, "extension")), ".")
		if ext == "" {
			report.warn("部分访问过的文件缺少文件类型，已跳过。")
			continue
		}
		if ext != "xlsx" {
			continue
		}
		if field(file, "fileId", "nodeId") != ref.id {
			report.warn("有文件的标识与访问记录不符，已跳过。")
			continue
		}
		ref.size, _ = strconv.ParseInt(field(file, "fileSize"), 10, 64)
		ref.name = limited(first(ref.name, field(file, "name"), "未命名表格"), 240)
		if !strings.EqualFold(filepath.Ext(ref.name), ".xlsx") {
			ref.name += ".xlsx"
		}
		books = append(books, ref)
	}
	return books, ctx.Err()
}

func (s sheetReader) fetch(ctx context.Context, b visitedWorkbook, dir string) (string, string, error) {
	// Check the visit window again before the only file download command.
	if b.accessed < previousMonth(s.now).UnixMilli() || b.accessed > s.now.UnixMilli() || !validRef(b.id) || !strings.EqualFold(filepath.Ext(b.name), ".xlsx") {
		return "", "", errors.New("没有符合条件的 XLSX 访问记录，已跳过。")
	}
	if b.size > maxWorkbookBytes {
		return "", "", errors.New("文件超过 32 MiB，已跳过。")
	}
	const dst = "source.xlsx"
	result, err := commandIn(ctx, s.cli, s.account.ID, dir, "drive", "+download", "--node", b.id, "--output", dst)
	if err != nil {
		return "", "", err
	}
	m := object(result)
	id := field(m, "nodeId", "resourceId")
	size, _ := strconv.ParseInt(field(m, "sizeBytes"), 10, 64)
	path := filepath.Join(dir, dst)
	info, err := os.Lstat(path)
	if (id != "" && id != b.id) || err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || (size > 0 && size != info.Size()) || (b.size > 0 && b.size != info.Size()) {
		return "", "", errors.New("下载结果无法核对，请重新收集。")
	}
	if info.Size() > maxWorkbookBytes {
		return "", "", errors.New("文件超过 32 MiB，已跳过。")
	}
	f, err := os.Open(path)
	if err != nil {
		return "", "", errors.New("无法读取已下载的表格。")
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, maxWorkbookBytes+1)); err != nil {
		return "", "", errors.New("未能完整读取表格。")
	}
	return path, hex.EncodeToString(h.Sum(nil)), nil
}
func (s sheetReader) collect(ctx context.Context) (SheetReport, error) {
	report := emptyReport()
	report.ID = newID()
	report.Options = s.options
	if s.progress == nil {
		s.progress = func(string, int, int) {}
	}
	refs, err := s.discover(ctx, &report)
	if err != nil {
		return report, err
	}
	names := sheetNames(s.account, s.options.Aliases)
	copies := map[string]bool{}
	remaining := maxSheetIssues
	for i, b := range refs {
		if ctx.Err() != nil {
			return report, ctx.Err()
		}
		s.progress("正在读取 XLSX", i+1, len(refs))
		dir, e := os.MkdirTemp("", "dingtalk-xlsx-")
		if e != nil {
			return report, e
		}
		file := SheetFile{ID: digest(b.id, ""), Name: b.name, Origin: "最近访问", Time: b.accessed, Issues: []SheetIssue{}}
		func() {
			defer os.RemoveAll(dir)
			path, sig, err := s.fetch(ctx, b, dir)
			if err != nil {
				file.Problem = err.Error()
				return
			}
			// Newest visits come first. Equal bytes need only one preview.
			if copies[sig] {
				file.ID = ""
				return
			}
			file.Content = digest(sig)
			if remaining <= 0 {
				file.Problem = "本次问题较多，未能继续读取。"
				return
			}
			if err = readWorkbook(ctx, path, &file, names, remaining); err != nil {
				file.Problem = err.Error()
			}
			if file.Problem == "" {
				copies[sig] = true
			}
		}()
		if file.ID == "" {
			continue
		}
		remaining -= len(file.Issues)
		report.Files = append(report.Files, file)
	}
	if remaining <= 0 {
		report.warn(fmt.Sprintf("已达到单次 %d 条问题的预览上限，部分工作表可能未读取。", maxSheetIssues))
	}
	return report, ctx.Err()
}
