//go:build !windows

package main

import (
	"fmt"
	"os"
	"syscall"
)

const sourceFileFlags = os.O_RDONLY | syscall.O_NOFOLLOW | syscall.O_NONBLOCK
const sourceDirFlags = os.O_RDONLY | syscall.O_DIRECTORY | syscall.O_NOFOLLOW

func sourceLink(info os.FileInfo) bool { return info.Mode()&os.ModeSymlink != 0 }
func directoryIdentity(_ *os.File, info os.FileInfo) string {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return ""
	}
	return fmt.Sprintf("%d:%d", st.Dev, st.Ino)
}
func sourceGitTool() (string, []string) { return "/usr/bin/git", []string{"PATH=/usr/bin:/bin"} }
