package main

import (
	"context"
	"errors"
	"os"
	"sync"
	"syscall"
	"time"

	"github.com/egoist/mygo"
)

// Downloads always come from the update MyGo checked for this executable.
// The webview can accept that version, but cannot supply a URL, path or key.
type AppUpdate struct {
	Current  string `json:"current"`
	Status   string `json:"status"`
	Version  string `json:"version,omitempty"`
	Notes    string `json:"notes,omitempty"`
	Progress int    `json:"progress"`
	Message  string `json:"message,omitempty"`
}

type appUpdater struct {
	mu      sync.Mutex
	state   AppUpdate
	install func(context.Context, func(int64, int64)) error
}

func (d *Desktop) AppUpdateStatus() AppUpdate {
	u := &d.updates
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.state.Status == "" {
		return AppUpdate{Current: mygo.App.Version(), Status: "idle"}
	}
	return u.state
}

func (d *Desktop) CheckAppUpdate(ctx context.Context) AppUpdate {
	return d.updates.check(ctx, mygo.App.Version(), mygo.Updater.Check)
}

func (u *appUpdater) check(ctx context.Context, current string, lookup func(context.Context) (*mygo.Update, error)) AppUpdate {
	u.mu.Lock()
	switch u.state.Status {
	case "checking", "installing", "ready":
		defer u.mu.Unlock()
		return u.state
	}
	u.install = nil
	u.state = AppUpdate{Current: current, Status: "checking"}
	u.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	up, err := lookup(ctx)
	u.mu.Lock()
	defer u.mu.Unlock()
	switch {
	case errors.Is(err, mygo.ErrUpdatesDisabled):
		u.state.Status = "disabled"
		u.state.Message = "请使用正式发布的独立版，并将它安装在有写入权限的目录。"
	case err != nil:
		u.state.Status = "error"
		u.state.Message = "无法从 GitHub 获取版本信息，请检查网络或代理后重试。"
	case up == nil:
		u.state.Status = "current"
	default:
		u.state.Status = "available"
		u.state.Version = up.Version
		u.state.Notes = up.Notes
		u.install = up.Install
	}
	return u.state
}

func (d *Desktop) InstallAppUpdate(ctx context.Context, version string) (AppUpdate, error) {
	// Share the existing execution lock with the recorder, runner and component installer.
	lease, err := d.media.runtimeLease(true)
	if err != nil {
		return AppUpdate{}, errors.New("运行环境正在使用中，请等待任务结束后再升级")
	}
	defer lease.Close()
	if err := d.checkUpdateTasks(); err != nil {
		return AppUpdate{}, err
	}
	return d.updates.apply(ctx, version)
}

func (d *Desktop) checkUpdateTasks() error {
	board, err := d.Board()
	if err != nil {
		return errors.New("无法确认任务状态，请稍后重试")
	}
	if len(board.Active) > 0 {
		return errors.New("请等当前任务结束后再升级或重启")
	}
	return nil
}

func (u *appUpdater) apply(ctx context.Context, version string) (AppUpdate, error) {
	u.mu.Lock()
	if u.state.Status != "available" || u.install == nil || version != u.state.Version || version == "" {
		u.mu.Unlock()
		return AppUpdate{}, errors.New("更新状态已变更，请重新检查更新")
	}
	install := u.install
	u.state.Status = "installing"
	u.state.Message = ""
	u.state.Progress = 0
	u.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	err := install(ctx, func(done, total int64) {
		if total > 0 {
			u.mu.Lock()
			u.state.Progress = int(100 * float64(min(done, total)) / float64(total))
			u.mu.Unlock()
		}
	})
	u.mu.Lock()
	defer u.mu.Unlock()
	if err == nil {
		u.state.Status = "ready"
		u.state.Progress = 100
		u.install = nil
	} else {
		u.state.Status = "available"
		u.state.Progress = 0
		switch {
		case errors.Is(err, os.ErrPermission):
			u.state.Message = "无法写入应用目录，请检查安装位置的权限。"
		case errors.Is(err, syscall.ENOSPC):
			u.state.Message = "磁盘空间不足，请清理后重试。"
		default:
			u.state.Message = "下载、校验或安装未完成。请重试，或从版本页手动下载。"
		}
	}
	return u.state, nil
}

func (d *Desktop) RestartAfterUpdate() error {
	if d.AppUpdateStatus().Status != "ready" {
		return errors.New("请先完成更新安装")
	}
	if err := d.checkUpdateTasks(); err != nil {
		return err
	}
	mygo.App.Relaunch()
	return nil
}

func (d *Desktop) OpenAppReleases() error {
	return mygo.Shell.OpenExternal("https://github.com/ttt-white/test/releases")
}
