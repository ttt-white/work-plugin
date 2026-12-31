//go:build !windows

package main

import (
	"context"
	"io"
	"os"
	"os/exec"
	"syscall"
)

func hideConsole(*exec.Cmd)         {}
func detachService(cmd *exec.Cmd)   { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
func separateProcess(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }
func interruptRunner(cmd *exec.Cmd) { _ = cmd.Process.Signal(os.Interrupt) }
func startTree(cmd *exec.Cmd) (kill, release func(), err error) {
	separateProcess(cmd)
	if err := cmd.Start(); err != nil {
		return nil, nil, err
	}
	return func() { _ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }, func() {}, nil
}

func startReporter(ctx context.Context, cmd *exec.Cmd) (io.ReadCloser, func() error, error) {
	reader, writer, err := os.Pipe()
	if err != nil {
		return nil, nil, err
	}
	defer writer.Close()
	cmd.ExtraFiles = []*os.File{writer}
	wait, err := startManaged(ctx, cmd, true)
	if err != nil {
		reader.Close()
		return nil, nil, err
	}
	return reader, wait, nil
}
