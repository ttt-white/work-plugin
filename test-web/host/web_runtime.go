package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

// Only Work pins runtime digests. A plugin can never supply a program or path.
const webTestingProtocol = "work.testing/1"

var webTestingPins = []string{ /* pinned at build */ }
var errWebRuntime = errors.New("尚未准备匹配的网页测试运行包，或组件校验失败。请在 Work 中检查运行环境")
var errWebRestart = errors.New("网页测试服务已中断，请刷新并核对历史，不会自动重提")

func webDigest(raw []byte) string { sum := sha256.Sum256(raw); return hex.EncodeToString(sum[:]) }
func webTarget() string           { return runtime.GOOS + "-" + runtime.GOARCH }
func verifyWebPackage(ctx context.Context, base, pin string) (string, error) {
	if len(pin) != 64 {
		return "", errWebRuntime
	}
	if _, err := hex.DecodeString(pin); err != nil {
		return "", errWebRuntime
	}
	dir := filepath.Join(base, webTarget(), pin)
	if info, e := os.Lstat(dir); e != nil || !info.IsDir() {
		return "", errWebRuntime
	}
	raw, e := os.ReadFile(filepath.Join(dir, "integrity.json"))
	if e != nil || webDigest(raw) != pin {
		return "", errWebRuntime
	}
	var meta struct {
		Schema           int
		Protocol, Target string
		Web              bool
		Files            map[string]string
	}
	if json.Unmarshal(raw, &meta) != nil || meta.Schema != 1 || !meta.Web || meta.Protocol != webTestingProtocol || meta.Target != webTarget() {
		return "", errWebRuntime
	}
	exe := "workrunner"
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	if meta.Files[exe] == "" || meta.Files["runner/runtime/manifest.json"] == "" {
		return "", errWebRuntime
	}
	buf := make([]byte, 128<<10)
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if d.IsDir() {
			return nil
		}
		if !d.Type().IsRegular() {
			return errWebRuntime
		}
		rel, err := filepath.Rel(dir, p)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if rel == "integrity.json" {
			return nil
		}
		want := meta.Files[rel]
		if len(want) != 64 {
			return errWebRuntime
		}
		f, err := os.Open(p)
		if err != nil {
			return err
		}
		sum := sha256.New()
		_, err = io.CopyBuffer(sum, f, buf)
		_ = f.Close()
		if err != nil || hex.EncodeToString(sum.Sum(nil)) != want {
			return errWebRuntime
		}
		delete(meta.Files, rel)
		return nil
	})
	if err != nil || len(meta.Files) != 0 {
		return "", errWebRuntime
	}
	return filepath.Join(dir, exe), nil
}

type webEnvelope struct {
	provision                  string // private review binding, never serialized
	Seq                        uint64
	Scope, Frame, Kind, Method string
	Params                     json.RawMessage
	Approved                   bool   `json:"Approved,omitempty"`
	Private                    string `json:"Private,omitempty"`
}
type webResult struct {
	Seq   uint64
	Data  json.RawMessage
	Error string
}
type webRuntime struct {
	mu         sync.Mutex
	bins, home string
	pins       []string
	closed     bool
	seq        uint64
	cmd        *exec.Cmd
	done       chan error
	in         io.WriteCloser
	pipe       *webPipe
}

func newWebRuntime(root string) *webRuntime {
	return &webRuntime{bins: filepath.Join(root, "runtime"), home: filepath.Join(root, "state"), pins: webTestingPins}
}
func (r *webRuntime) stopLocked() {
	if r.cmd == nil {
		return
	}
	_ = r.in.Close()
	select {
	case <-r.done:
	case <-time.After(8 * time.Second):
		_ = r.cmd.Process.Kill()
		<-r.done
	}
	r.cmd = nil
	r.done = nil
	r.in = nil
	r.pipe = nil
}
func (r *webRuntime) close() { r.mu.Lock(); defer r.mu.Unlock(); r.closed = true; r.stopLocked() }
func (r *webRuntime) launch(ctx context.Context) error {
	if err := os.MkdirAll(r.home, 0700); err != nil {
		return errWebRuntime
	}
	for _, pin := range r.pins {
		path, err := verifyWebPackage(ctx, r.bins, pin)
		if err != nil {
			continue
		}
		cmd := exec.Command(path, r.home)
		cmd.Dir = filepath.Dir(path)
		// Do not inherit provider keys or command-line injection environment variables.
		for _, key := range []string{"HOME", "USER", "LOGNAME", "TMPDIR", "TMP", "TEMP", "PATH", "LANG", "LC_ALL", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "SystemRoot", "WINDIR", "PROGRAMFILES", "PROGRAMFILES(X86)", "DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"} {
			if v, ok := os.LookupEnv(key); ok && v != "" {
				cmd.Env = append(cmd.Env, key+"="+v)
			}
		}
		cmd.Env = append(cmd.Env, "PLAYWRIGHT_BROWSERS_PATH="+filepath.Join(r.home, "browsers"), "PLAYWRIGHT_SKIP_BROWSER_GC=1")
		in, err := cmd.StdinPipe()
		if err != nil {
			continue
		}
		out, err := cmd.StdoutPipe()
		if err != nil {
			in.Close()
			continue
		}
		if err = cmd.Start(); err != nil {
			in.Close()
			out.Close()
			continue
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		r.cmd = cmd
		r.in = in
		r.pipe = connectWebPipe(in, out)
		r.done = done
		raw, err := r.exchange(ctx, webEnvelope{Method: "hello"})
		var hello struct {
			Protocol string
			Limit    int
		}
		if err == nil && json.Unmarshal(raw, &hello) == nil && hello.Protocol == webTestingProtocol && hello.Limit > 0 {
			return nil
		}
		r.stopLocked()
	}
	return errWebRuntime
}

// The service answers independently for each project. A slow report or a lost
// reply cannot consume another request's answer or terminate the shared process.
type webMessage struct {
	ctx     context.Context
	request webEnvelope
	valid   func() bool
	result  chan webResult
}
type webPipe struct {
	mu      sync.Mutex
	replies map[uint64]chan webResult
	queue   chan webMessage
	broken  chan struct{}
}

func connectWebPipe(in io.Writer, out io.Reader) *webPipe {
	p := &webPipe{replies: map[uint64]chan webResult{}, queue: make(chan webMessage, 32), broken: make(chan struct{})}
	fail := sync.OnceFunc(func() { close(p.broken) })
	go func() {
		defer fail()
		enc := json.NewEncoder(in)
		for {
			select {
			case <-p.broken:
				return
			case m := <-p.queue:
				if m.ctx.Err() != nil {
					continue
				}
				if m.valid != nil && !m.valid() {
					m.result <- webResult{Error: errPluginChanged.Error()}
					continue
				}
				if enc.Encode(m.request) != nil {
					return
				}
			}
		}
	}()
	go func() {
		defer fail()
		dec := json.NewDecoder(out)
		for {
			var reply webResult
			if dec.Decode(&reply) != nil {
				return
			}
			p.mu.Lock()
			ch := p.replies[reply.Seq]
			delete(p.replies, reply.Seq)
			p.mu.Unlock()
			if ch != nil {
				ch <- reply
			}
		}
	}()
	return p
}
func (p *webPipe) roundTrip(ctx context.Context, packet webEnvelope, valid func() bool) (json.RawMessage, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	response := make(chan webResult, 1)
	p.mu.Lock()
	p.replies[packet.Seq] = response
	p.mu.Unlock()
	defer func() { p.mu.Lock(); delete(p.replies, packet.Seq); p.mu.Unlock() }()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-p.broken:
		return nil, errWebRestart
	case p.queue <- webMessage{ctx, packet, valid, response}:
	}
	select {
	case <-ctx.Done():
		return nil, errors.New("网页测试请求超时，请按原请求核对进度")
	case <-p.broken:
		return nil, errWebRestart
	case result := <-response:
		if result.Error != "" {
			return nil, errors.New(result.Error)
		}
		if len(result.Data) > 32<<20 {
			return nil, errors.New("测试结果过大，请拆分数据或减小截图尺寸")
		}
		return result.Data, nil
	}
}

// A fixed domain and sequence number are assigned by trusted Work code.
func (r *webRuntime) nextLocked(p webEnvelope) webEnvelope {
	r.seq++
	p.Seq = r.seq
	p.Kind = "web"
	return p
}
func (r *webRuntime) exchange(ctx context.Context, p webEnvelope) (json.RawMessage, error) {
	return r.pipe.roundTrip(ctx, r.nextLocked(p), nil)
}
func (r *webRuntime) call(p webEnvelope, valid func() bool, start bool) (json.RawMessage, error) {
	ctx, stop := context.WithTimeout(context.Background(), 120*time.Second)
	defer stop()
	req, err := r.prepare(ctx, p, valid, start)
	if err != nil || req == nil {
		return nil, err
	}
	return req.pipe.roundTrip(ctx, req.packet, valid)
}

type webPrepared struct {
	pipe   *webPipe
	packet webEnvelope
}

func (r *webRuntime) prepare(ctx context.Context, p webEnvelope, valid func() bool, start bool) (*webPrepared, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || !valid() {
		return nil, errPluginChanged
	}
	if r.cmd != nil {
		select {
		case <-r.pipe.broken:
			r.stopLocked()
		default:
		}
	}
	if r.cmd == nil && !start {
		return nil, nil
	}
	if r.cmd == nil {
		if err := r.launch(ctx); err != nil {
			return nil, err
		}
	}
	if !valid() {
		return nil, errPluginChanged
	}
	return &webPrepared{r.pipe, r.nextLocked(p)}, nil
}
