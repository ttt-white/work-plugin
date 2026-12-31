//go:build workrunner && !windows

package main

import (
	"errors"
	"syscall"
)

func sharedProcessAlive(pid int) bool {
	return !errors.Is(syscall.Kill(pid, 0), syscall.ESRCH)
}
