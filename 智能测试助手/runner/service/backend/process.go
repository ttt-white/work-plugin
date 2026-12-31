package main

import (
	"context"
	"errors"
	"os/exec"
	"time"
)

var errReporterDisconnected = errors.New("Playwright 未连接报告通道，请在「运行环境」执行本地自检")

// Cancel a whole process tree. Give Playwright time to finalize videos and
// attachments first. The watcher must finish before releasing the job handle.
func startManaged(ctx context.Context, cmd *exec.Cmd, graceful bool) (func() error, error) {
	cmd.Cancel = nil
	kill, release, err := startTree(cmd)
	if err != nil {
		return nil, err
	}
	exited, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		select {
		case <-exited:
			return
		case <-ctx.Done():
		}
		if graceful {
			interruptRunner(cmd)
			select {
			case <-exited:
				return
			case <-time.After(8 * time.Second):
			}
		}
		kill()
	}()
	return func() error {
		err := cmd.Wait()
		close(exited)
		<-stopped
		release()
		return err
	}, nil
}
