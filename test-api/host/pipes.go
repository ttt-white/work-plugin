// Installed on the Work side only. One private stdin/stdout pair per Work instance.
package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

var errAPIOffline = errors.New("接口测试运行程序不可用，请核对 Work 的运行组件")
var errAPIReview = errors.New("本次审阅已过期，请返回当前项目重新预览")

const apiRunnerSHA = "__API_RUNNER_SHA256__"

// The plugin never chooses the executable, home, project, role, frame or approval.
type apiPacket struct {
	Seq                        uint64
	Scope, Kind, Frame, Method string
	Params                     json.RawMessage
	Approved                   bool
	Private, File              string
}
type apiReply struct {
	Seq   uint64
	Data  json.RawMessage
	Error string
}
type apiPipe struct {
	mu            sync.Mutex
	root, program string
	cmd           *exec.Cmd
	in            io.WriteCloser
	enc           *json.Encoder
	dec           *json.Decoder
	seq           uint64
	done          chan struct{}
	closed        bool
	shutdown      chan struct{}
	closing       sync.Once
}

func newAPIPipe(root string) *apiPipe {
	exe, err := os.Executable()
	if err != nil {
		return nil
	}
	file := "workrunner"
	if runtime.GOOS == "windows" {
		file += ".exe"
	}
	base := filepath.Dir(exe)
	if runtime.GOOS == "darwin" {
		base = filepath.Join(base, "..", "Resources")
	}
	return &apiPipe{shutdown: make(chan struct{}), program: filepath.Join(base, "work-testing", file), root: filepath.Join(root, "testing-api")}
}
func (p *apiPipe) start() error {
	if p.closed {
		return errAPIOffline
	}
	if p.cmd != nil {
		return nil
	}
	data, err := os.ReadFile(p.program)
	if err != nil {
		return errAPIOffline
	}
	hash := sha256.Sum256(data)
	if hex.EncodeToString(hash[:]) != apiRunnerSHA {
		return errors.New("测试运行程序与当前 Work 版本不匹配，请重新准备组件")
	}
	if err = os.MkdirAll(p.root, 0700); err != nil {
		return errAPIOffline
	}
	cmd := exec.Command(p.program, p.root)
	cmd.Dir = p.root
	for _, key := range []string{"PATH", "HOME", "USERPROFILE", "SystemRoot", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "NO_PROXY"} {
		if v, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+v)
		}
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return errAPIOffline
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		in.Close()
		return errAPIOffline
	}
	if err = cmd.Start(); err != nil {
		in.Close()
		out.Close()
		return errAPIOffline
	}
	p.cmd = cmd
	p.in = in
	p.enc = json.NewEncoder(in)
	p.dec = json.NewDecoder(out)
	done := make(chan struct{})
	p.done = done
	go func() { _ = cmd.Wait(); close(done) }()
	raw, e := p.exchange(apiPacket{Method: "hello"})
	var hello struct{ Protocol string }
	if e != nil || json.Unmarshal(raw, &hello) != nil || hello.Protocol != "work.testing/1" {
		p.stop()
		return errAPIOffline
	}
	return nil
}
func (p *apiPipe) stop() {
	if p.cmd == nil {
		return
	}
	p.in.Close()
	select {
	case <-p.done:
	case <-time.After(2 * time.Second):
		p.cmd.Process.Kill()
		<-p.done
	}
	p.cmd = nil
	p.in = nil
	p.dec = nil
	p.enc = nil
	p.done = nil
}
func (p *apiPipe) close() {
	// Interrupt a stalled exchange even while its writer owns the mutex.
	p.closing.Do(func() {
		if p.shutdown != nil {
			close(p.shutdown)
		}
	})
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed = true
	p.stop()
}
func (p *apiPipe) exchange(packet apiPacket) (json.RawMessage, error) {
	p.seq++
	packet.Seq = p.seq
	var reply apiReply
	// A lost stdin/stdout connection must never block Work indefinitely. Do
	// not repeat an operation after interruption. A later query can recover it.
	sent := make(chan bool, 1)
	enc, dec := p.enc, p.dec
	go func() { sent <- (enc.Encode(packet) == nil && dec.Decode(&reply) == nil && reply.Seq == packet.Seq) }()
	deadline := time.NewTimer(110 * time.Second)
	defer deadline.Stop()
	ok := false
	select {
	case ok = <-sent:
	case <-p.shutdown:
	case <-deadline.C:
	}
	if !ok {
		p.stop()
		return nil, errors.New("测试服务连接断开，请先在运行报告中核对状态")
	}
	if reply.Error != "" {
		return nil, errors.New(reply.Error)
	}
	return reply.Data, nil
}
func (p *apiPipe) call(ctx context.Context, packet apiPacket, valid func() bool) (json.RawMessage, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if ctx.Err() != nil || !valid() {
		return nil, errAPIReview
	}
	if err := p.start(); err != nil {
		return nil, err
	}
	if ctx.Err() != nil || !valid() {
		return nil, errAPIReview
	}
	raw, err := p.exchange(packet)
	if ctx.Err() != nil || !valid() {
		return nil, errAPIReview
	}
	return raw, err
}

// Invalidation is scheduled while the Work state lock is held. Do not wait
// for an outstanding native request, and never start a process just to detach.
func (p *apiPipe) invalidate(packet apiPacket) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.closed && p.cmd != nil {
		_, _ = p.exchange(packet)
	}
}
