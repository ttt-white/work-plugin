// Work owns this headless service through stdin. Only the operations in invoke are available to the panel.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"

	"dingtalk/desk"
)

type request struct {
	ID     int64             `json:"id"`
	Method string            `json:"method"`
	Args   []json.RawMessage `json:"args"`
	Cancel int64             `json:"cancel"`
}
type reply struct {
	ID    int64  `json:"id,omitempty"`
	Data  any    `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
	Event string `json:"event,omitempty"`
	Count int    `json:"count,omitempty"`
}

func main() {
	root, err := os.UserConfigDir()
	if err != nil || !filepath.IsAbs(root) {
		_ = json.NewEncoder(os.Stdout).Encode(reply{Error: "无法访问本机用户配置目录"})
		return
	}
	serve(os.Stdin, os.Stdout, filepath.Join(root, "com.ttjl.chat.dingtalk", "desk.db"), desk.FindCLI())
}

func serve(input io.Reader, output io.Writer, path, cli string) {
	var mu sync.Mutex
	enc := json.NewEncoder(output)
	write := func(msg reply) { mu.Lock(); defer mu.Unlock(); _ = enc.Encode(msg) }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	changed := make(chan struct{}, 1)
	alert := make(chan int, 64)
	s, closeService, err := desk.Open(path, cli, func() {
		select {
		case changed <- struct{}{}:
		default:
		}
	}, func(n int) {
		select {
		case alert <- n:
		default:
		}
	})
	if err != nil {
		write(reply{Error: "钉钉插件数据正在使用或无法打开，请稍后重新启动插件。"})
		return
	}
	var wg sync.WaitGroup
	wg.Go(func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-changed:
				write(reply{Event: "changed"})
				select {
				case <-ctx.Done():
					return
				case <-time.After(300 * time.Millisecond):
				}
			case n := <-alert:
				for len(alert) > 0 {
					n += <-alert
				}
				write(reply{Event: "notify", Count: n})
			}
		}
	})
	// A closed worker pipe cancels foreground CLI calls as well as subscriptions.
	// Each request has its own cancellation context. No reflection or arbitrary
	// exported service methods are exposed to the plugin frame.
	var locks sync.Mutex
	pending := map[int64]context.CancelFunc{}
	write(reply{Event: "ready"})
	scanner := bufio.NewScanner(input)
	scanner.Buffer(nil, 512<<10)
	for scanner.Scan() {
		var r request
		if json.Unmarshal(scanner.Bytes(), &r) != nil {
			break
		}
		locks.Lock()
		if r.Cancel > 0 {
			if stop := pending[r.Cancel]; stop != nil {
				stop()
			}
			locks.Unlock()
			continue
		}
		if r.ID <= 0 || pending[r.ID] != nil || len(pending) >= 32 {
			locks.Unlock()
			write(reply{ID: r.ID, Error: "请求重复或过多，请稍后重试"})
			continue
		}
		call, stop := context.WithTimeout(ctx, 110*time.Second)
		pending[r.ID] = stop
		locks.Unlock()
		wg.Go(func() {
			data, err := invoke(call, s, r)
			stop()
			locks.Lock()
			delete(pending, r.ID)
			locks.Unlock()
			msg := reply{ID: r.ID, Data: data}
			if err != nil {
				msg = reply{ID: r.ID, Error: err.Error()}
			}
			write(msg)
		})
	}
	cancel()
	wg.Wait()
	closeService()
}

var invalid = errors.New("插件参数无效，请重新打开面板")

func invoke(ctx context.Context, s *desk.Service, r request) (any, error) {
	decode := func(args ...any) bool {
		if len(args) != len(r.Args) {
			return false
		}
		for i, dst := range args {
			if string(r.Args[i]) == "null" || json.Unmarshal(r.Args[i], dst) != nil {
				return false
			}
		}
		return true
	}
	var profile, id, op, source string
	var value int
	var yes bool
	switch r.Method {
	case "snapshot":
		if decode(&value) {
			return s.Snapshot(min(max(1, value), 10000))
		}
	case "refreshAccounts":
		if decode() {
			return nil, s.RefreshAccounts(ctx)
		}
	case "checkLogin":
		if decode(&profile) {
			return nil, s.CheckLogin(ctx, profile)
		}
	case "login":
		if decode(&profile, &yes) {
			return nil, s.Login(ctx, profile, yes)
		}
	case "choose":
		if decode(&profile) {
			return nil, s.Choose(profile)
		}
	case "demo":
		if decode(&yes) {
			return nil, s.Demo(yes)
		}
	case "sheetResults":
		if decode(&profile) {
			return s.SheetResults(profile)
		}
	case "startSheetScan":
		var opt desk.SheetOptions
		if decode(&profile, &opt) {
			return nil, s.StartSheetScan(profile, opt)
		}
	case "cancelSheetScan":
		if decode(&profile) {
			return nil, s.CancelSheetScan(profile)
		}
	case "clearSheetResults":
		if decode(&profile, &id) {
			return nil, s.ClearSheetResults(profile, id)
		}
	case "importSheetIssues":
		var ids []string
		if decode(&profile, &id, &ids) {
			return s.ImportSheetIssues(profile, id, ids)
		}
	case "findTargets":
		if decode(&profile, &op, &source, &id) {
			return s.FindTargets(ctx, profile, op, source, id)
		}
	case "start":
		if decode(&profile) {
			return nil, s.Start(profile)
		}
	case "stop":
		if decode(&profile) {
			return nil, s.Stop(ctx, profile)
		}
	case "preferences":
		var prefs desk.Preferences
		if decode(&profile, &prefs, &yes) {
			return nil, s.Preferences(profile, prefs, yes)
		}
	case "saveRule":
		var rule desk.Rule
		if decode(&profile, &rule) {
			return nil, s.SaveRule(profile, rule)
		}
	case "deleteRule":
		if decode(&profile, &id) {
			return nil, s.DeleteRule(profile, id)
		}
	case "collect":
		if decode(&profile, &id, &source, &yes) {
			return s.Collect(profile, id, source, yes)
		}
	case "history":
		if decode(&profile, &op, &id, &source, &value) {
			return s.History(ctx, profile, op, id, source, min(max(1, value), 10000))
		}
	case "read":
		if decode(&profile, &id) {
			return nil, s.Read(profile, id)
		}
	case "removeMessage":
		if decode(&profile, &id) {
			return nil, s.RemoveMessage(profile, id)
		}
	case "saveTask":
		var draft desk.Draft
		if decode(&profile, &id, &source, &value, &draft) {
			return s.SaveTask(profile, id, source, value, draft)
		}
	case "changeTask":
		if decode(&profile, &id, &value, &op) {
			return nil, s.ChangeTask(profile, id, value, op)
		}
	case "deleteTasks":
		var tasks []desk.TaskRef
		if decode(&profile, &tasks) {
			return s.DeleteTasks(profile, tasks)
		}
	case "apply":
		if decode(&profile, &id, &value, &op, &yes) {
			return nil, s.Apply(ctx, profile, id, value, op, yes)
		}
	case "pull":
		if decode(&profile) {
			return s.Pull(ctx, profile)
		}
	}
	return nil, invalid
}
