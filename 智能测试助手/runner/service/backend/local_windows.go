package main

import (
	"crypto/rand"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

func lockHandle(f *os.File, exclusive, nonblocking bool) error {
	var flags uint32
	if exclusive {
		flags |= windows.LOCKFILE_EXCLUSIVE_LOCK
	}
	if nonblocking {
		flags |= windows.LOCKFILE_FAIL_IMMEDIATELY
	}
	return windows.LockFileEx(windows.Handle(f.Fd()), flags, 0, 1, 0, &windows.Overlapped{})
}

const pipePrefix = `\\.\pipe\midscene-`

var servicePipe = regexp.MustCompile(`^` + regexp.QuoteMeta(pipePrefix+"service-workbench-") + `[a-zA-Z0-9]{26,64}$`)

func validServiceAddress(path string) bool { return servicePipe.MatchString(path) }

const credentialStore = "项目插件私有文件"

func userSecurity() (*windows.SecurityAttributes, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	sd, err := windows.SecurityDescriptorFromString("D:P(A;;GA;;;" + user.User.Sid.String() + ")")
	if err != nil {
		return nil, err
	}
	security := &windows.SecurityAttributes{SecurityDescriptor: sd}
	security.Length = uint32(unsafe.Sizeof(*security))
	return security, nil
}

// Windows ignores the Unix 0600 create mode. Protect private data at creation,
// before writing it and atomically moving it into place in the same directory.
func privateTempFile(dir string) (*os.File, error) {
	security, err := userSecurity()
	if err != nil {
		return nil, err
	}
	name := filepath.Join(dir, ".save-"+rand.Text())
	path, err := filepath.Abs(name)
	if err != nil {
		return nil, err
	}
	if len(path) >= 248 && !strings.HasPrefix(path, `\\?\`) {
		if strings.HasPrefix(path, `\\`) {
			path = `\\?\UNC\` + path[2:]
		} else {
			path = `\\?\` + path
		}
	}
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(p, windows.GENERIC_WRITE, 0, security, windows.CREATE_NEW, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "create", Path: name, Err: err}
	}
	return os.NewFile(uintptr(h), name), nil
}

func listenLocal(kind, name string) (net.Listener, error) {
	// Restrict access to this account and reject network connections.
	security, err := userSecurity()
	if err != nil {
		return nil, err
	}
	l := &pipeListener{name: pipeAddress(pipePrefix + kind + "-" + name + "-" + rand.Text()), security: *security}
	l.next, err = l.create(windows.FILE_FLAG_FIRST_PIPE_INSTANCE)
	if err != nil {
		return nil, err
	}
	return l, nil
}

type pipeAddress string

func (p pipeAddress) Network() string { return "pipe" }
func (p pipeAddress) String() string  { return string(p) }

type pipeConn struct {
	*os.File
	addr pipeAddress
}

func (p *pipeConn) LocalAddr() net.Addr  { return p.addr }
func (p *pipeConn) RemoteAddr() net.Addr { return p.addr }

// Keep exactly one pending instance. In particular, do not reserve the pipe
// name with a separate, unreadable first instance that Node could connect to.
// Once connected, Go's poller provides deadlines and concurrent file IO.
type pipeListener struct {
	name            pipeAddress
	security        windows.SecurityAttributes
	acceptMu, mu    sync.Mutex
	next            windows.Handle
	closed, pending bool
}

func (l *pipeListener) Addr() net.Addr { return l.name }
func (l *pipeListener) create(flags uint32) (windows.Handle, error) {
	name, err := windows.UTF16PtrFromString(l.name.String())
	if err != nil {
		return 0, err
	}
	return windows.CreateNamedPipe(name, flags|windows.PIPE_ACCESS_DUPLEX|windows.FILE_FLAG_OVERLAPPED,
		windows.PIPE_TYPE_BYTE|windows.PIPE_REJECT_REMOTE_CLIENTS, windows.PIPE_UNLIMITED_INSTANCES, 64<<10, 64<<10, 0, &l.security)
}
func (l *pipeListener) Accept() (net.Conn, error) {
	l.acceptMu.Lock()
	defer l.acceptMu.Unlock()
	l.mu.Lock()
	defer l.mu.Unlock()
	for !l.closed {
		event, err := windows.CreateEvent(nil, 1, 0, nil)
		if err != nil {
			return nil, err
		}
		ov := windows.Overlapped{HEvent: event}
		handle := l.next
		err = windows.ConnectNamedPipe(handle, &ov)
		if err == windows.ERROR_IO_PENDING {
			l.pending = true
			l.mu.Unlock()
			var n uint32
			err = windows.GetOverlappedResult(handle, &ov, &n, true)
			l.mu.Lock()
			l.pending = false
		}
		windows.CloseHandle(event)
		if l.closed {
			windows.CloseHandle(handle)
			return nil, net.ErrClosed
		}
		if err != nil && err != windows.ERROR_PIPE_CONNECTED && err != windows.ERROR_NO_DATA {
			return nil, err
		}
		// Reserve the next instance before handing this one to its client. This
		// keeps both the name and its original ACL live between connections.
		next, createErr := l.create(0)
		if createErr != nil {
			return nil, createErr
		}
		l.next = next
		if err == windows.ERROR_NO_DATA {
			windows.CloseHandle(handle)
			continue
		}
		return &pipeConn{os.NewFile(uintptr(handle), l.name.String()), l.name}, nil
	}
	return nil, net.ErrClosed
}
func (l *pipeListener) Close() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.closed {
		return nil
	}
	l.closed = true
	if l.pending {
		// Accept owns the handle until the overlapped operation has completed.
		err := windows.CancelIoEx(l.next, nil)
		if err == windows.ERROR_NOT_FOUND {
			return nil
		}
		return err
	}
	return windows.CloseHandle(l.next)
}
func dialLocal(path string, timeout time.Duration) (net.Conn, error) {
	return winio.DialPipe(path, &timeout)
}
