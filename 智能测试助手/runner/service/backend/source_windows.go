package main

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/windows"
)

// Inspect the final reparse point itself. os.Root confines intermediate
// components and we also reject junctions and links before consuming data.
const sourceFileFlags = os.O_RDONLY | windows.FILE_FLAG_OPEN_REPARSE_POINT
const sourceDirFlags = sourceFileFlags

func sourceLink(info os.FileInfo) bool {
	st, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return !ok || st.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0
}
func directoryIdentity(dir *os.File, _ os.FileInfo) string {
	var info windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(windows.Handle(dir.Fd()), &info) != nil {
		return ""
	}
	return fmt.Sprintf("%d:%d", info.VolumeSerialNumber, uint64(info.FileIndexHigh)<<32|uint64(info.FileIndexLow))
}

func sourceGitTool() (string, []string) {
	git := windowsBinary("git.exe", `Git\cmd`, `Programs\Git\cmd`)
	if git == "" {
		return "", nil
	}
	system := os.Getenv("SystemRoot")
	return git, []string{"SYSTEMROOT=" + system, "PATH=" + filepath.Dir(git) + ";" + filepath.Join(system, "System32"), "TEMP=" + os.TempDir(), "TMP=" + os.TempDir()}
}
