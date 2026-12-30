package backend

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
)

// The iframe may submit JSON, but it never chooses or learns a filesystem path.
func chooseAPIExport(ctx context.Context, name string) (string, error) {
	return mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), Title: "导出" + name, DefaultPath: name + ".json", CreateDirectories: true, Filters: []mygo.FileFilter{{Name: "JSON", Extensions: []string{"json"}}}})
}

func (s *PluginService) exportAPIJSON(ctx context.Context, o apiOwner, raw json.RawMessage) (any, error) {
	var data struct{ Kind, Text string }
	var header struct{ Format, Mode string }
	if json.Unmarshal(raw, &data) != nil || len(data.Text) > 16<<20 || json.Unmarshal([]byte(data.Text), &header) != nil {
		return nil, errors.New("无法导出，请核对 JSON 内容和大小")
	}
	var name string
	switch {
	case data.Kind == "report" && header.Format == "work.testing/report/1":
		name = "接口测试报告"
	case data.Kind == "assets" && header.Format == "midscene-workbench-assets/1":
		name = "接口测试资产"
	case data.Kind == "request" && (header.Format == "midscene-workbench-assets/1" || header.Mode == "api"):
		name = "接口请求"
	default:
		return nil, errors.New("请选择有效的请求、测试资产或报告")
	}
	if ctx.Err() != nil || !s.apiValid(o)() {
		return nil, errAPIReview
	}
	path, err := s.apiTests.selectExport(ctx, name)
	if err != nil {
		return nil, errors.New("无法打开保存窗口")
	}
	if path == "" {
		return map[string]bool{"saved": false}, nil
	}
	if !filepath.IsAbs(path) || !strings.EqualFold(filepath.Ext(path), ".json") {
		return nil, errors.New("请使用 .json 扩展名保存")
	}
	if ctx.Err() != nil || !s.apiValid(o)() {
		return nil, errAPIReview
	}
	// Recheck under the state lock at publication, after any slow I/O has finished.
	err = publishAppSettings(path, []byte(data.Text), func(from, to string) error {
		s.mu.Lock()
		defer s.mu.Unlock()
		if ctx.Err() != nil || !s.apiCurrentLocked(o) {
			return errAPIReview
		}
		return os.Rename(from, to)
	})
	if err != nil {
		return nil, errors.New("保存未完成，请检查项目授权和所选目录")
	}
	return map[string]bool{"saved": true}, nil
}
