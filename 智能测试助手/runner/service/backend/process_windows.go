package main

import (
	"context"
	"io"
	"os/exec"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func hideConsole(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}
func separateProcess(cmd *exec.Cmd) {
	hideConsole(cmd)
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_NEW_PROCESS_GROUP
}
func detachService(cmd *exec.Cmd) { separateProcess(cmd) }

// Start suspended so Node cannot launch a worker or Chromium outside our job.
// os/exec closes the original thread handle. Only the initial thread exists
// while suspended, so reopen that thread after attaching the process.
func attachAndResume(job windows.Handle, pid uint32) error {
	proc, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, pid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(proc)
	if err = windows.AssignProcessToJobObject(job, proc); err != nil {
		return err
	}
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snapshot)
	var entry windows.ThreadEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Thread32First(snapshot, &entry); err == nil; err = windows.Thread32Next(snapshot, &entry) {
		if entry.OwnerProcessID != pid {
			continue
		}
		thread, err := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, entry.ThreadID)
		if err != nil {
			return err
		}
		defer windows.CloseHandle(thread)
		_, err = windows.ResumeThread(thread)
		return err
	}
	return err
}
func startTree(cmd *exec.Cmd) (kill, release func(), err error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, nil, err
	}
	closeJob := func() { _ = windows.CloseHandle(job) }
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		closeJob()
		return nil, nil, err
	}
	separateProcess(cmd)
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
	if err = cmd.Start(); err != nil {
		closeJob()
		return nil, nil, err
	}
	if err = attachAndResume(job, uint32(cmd.Process.Pid)); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		closeJob()
		return nil, nil, err
	}
	return func() { _ = windows.TerminateJobObject(job, 1) }, closeJob, nil
}

// There is no inherited fd 3 on Windows. The reporter uses a dedicated,
// duplex named pipe. A stop message replaces SIGINT on a GUI process.
func interruptRunner(*exec.Cmd) {}
func startReporter(ctx context.Context, cmd *exec.Cmd) (io.ReadCloser, func() error, error) {
	l, err := listenLocal("report", "events")
	if err != nil {
		return nil, nil, err
	}
	cmd.Env = append(cmd.Env, "WB_REPORT_PIPE="+l.Addr().String())
	child, cancel := context.WithCancel(ctx)
	wait, err := startManaged(child, cmd, true)
	if err != nil {
		cancel()
		l.Close()
		return nil, nil, err
	}
	result := make(chan error, 1)
	go func() { result <- wait(); l.Close() }()
	// The test watchdog allows minutes per case. An unconnected reporter
	// cannot make progress, regardless of the number of queued cases.
	timer := time.AfterFunc(45*time.Second, func() { l.Close() })
	conn, err := l.Accept()
	timer.Stop()
	l.Close()
	if err != nil {
		cancel()
		<-result
		return nil, nil, errReporterDisconnected
	}
	stop := context.AfterFunc(ctx, func() {
		_ = conn.SetWriteDeadline(time.Now().Add(time.Second))
		_, _ = io.WriteString(conn, "stop\n")
	})
	return conn, func() error {
		defer cancel()
		defer stop()
		return <-result
	}, nil
}
