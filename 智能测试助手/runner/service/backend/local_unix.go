//go:build !windows

package main

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const credentialStore = "项目插件私有文件"

func privateTempFile(dir string) (*os.File, error) { return os.CreateTemp(dir, ".save-*") }

func lockHandle(f *os.File, exclusive, nonblocking bool) error {
	flags := syscall.LOCK_SH
	if exclusive {
		flags = syscall.LOCK_EX
	}
	if nonblocking {
		flags |= syscall.LOCK_NB
	}
	return syscall.Flock(int(f.Fd()), flags)
}

// Keep the Unix socket path below the macOS sun_path limit even for a
// workspace whose name is long or contains multibyte characters.
type localListener struct {
	net.Listener
	dir string
}

func (l *localListener) Close() error {
	err := l.Listener.Close()
	_ = os.RemoveAll(l.dir)
	return err
}
func listenLocal(kind, name string) (net.Listener, error) {
	dir, err := os.MkdirTemp("/tmp", "midscene-"+kind+"-")
	if err != nil {
		return nil, err
	}
	addr := filepath.Join(dir, name+".sock")
	l, err := net.Listen("unix", addr)
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, err
	}
	listener := &localListener{l, dir}
	if err = os.Chmod(addr, 0600); err != nil {
		listener.Close()
		return nil, err
	}
	return listener, nil
}
func validServiceAddress(path string) bool {
	return strings.HasPrefix(path, "/tmp/midscene-service-") && filepath.Dir(filepath.Dir(path)) == "/tmp" && filepath.Base(path) == "workbench.sock" && filepath.Clean(path) == path
}
func dialLocal(path string, timeout time.Duration) (net.Conn, error) {
	return net.DialTimeout("unix", path, timeout)
}
