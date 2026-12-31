package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"sync"
	"time"
)

const workVideoFrameMS int64 = 80
const workVideoChunk = 192 << 10
const workVideoMaxFrame = 8 << 20
const workVideoIdle = 20 * time.Second

// Backpressure bounds stdout to one PNG, while the process limit applies across
// all project sessions. A browser frame only receives PNG data and opaque IDs.
var workVideoSlots = make(chan struct{}, 8)
var workVideoSignature = []byte{137, 80, 78, 71, 13, 10, 26, 10}
var workVideoDuration = regexp.MustCompile(`Duration:\s*(\d+):(\d+):([\d.]+)`)
var errWorkVideo = errors.New("无法读取录屏，请在运行环境中重新准备 Playwright FFmpeg")

type workVideoPart struct {
	Time     int64  `json:"time"`
	Data     string `json:"data"`
	Complete bool   `json:"complete"`
}
type workVideoBatch struct {
	Token string          `json:"token"`
	Total int64           `json:"total"`
	Parts []workVideoPart `json:"parts"`
	Done  bool            `json:"done"`
}
type workVideoReader struct {
	frame, run, row, file string
	request               string
	total, next           int64
	stream                io.ReadCloser
	finished, closed      chan struct{}
	waitErr               error
	cancel                context.CancelFunc
	timer                 *time.Timer
	pending               []byte
	busy                  bool
}
type workPlayback struct {
	mu       sync.Mutex
	readers  map[string]*workVideoReader
	requests map[string]*workVideoRequest
}
type workVideoRequest struct {
	frame, token string
	cancel       context.CancelFunc
	expires      time.Time
	cancelled    bool
}

func newWorkPlayback() *workPlayback {
	return &workPlayback{readers: map[string]*workVideoReader{}, requests: map[string]*workVideoRequest{}}
}
func (v *workPlayback) pruneRequestsLocked() {
	for id, request := range v.requests {
		if time.Now().After(request.expires) {
			delete(v.requests, id)
		}
	}
}
func (v *workPlayback) begin(ctx context.Context, frame, id string) (context.Context, func(), error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.pruneRequestsLocked()
	if !workToken.MatchString(id) || v.requests[id] != nil || len(v.requests) >= 64 {
		return nil, nil, workInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, workVideoIdle)
	v.requests[id] = &workVideoRequest{frame: frame, cancel: cancel, expires: time.Now().Add(workVideoIdle)}
	return ctx, func() {
		v.mu.Lock()
		if request := v.requests[id]; request != nil {
			request.cancel = nil
			if request.token == "" && !request.cancelled {
				delete(v.requests, id)
			}
		}
		v.mu.Unlock()
		cancel()
	}, nil
}
func (v *workPlayback) cancelRequest(frame, id string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.pruneRequestsLocked()
	request := v.requests[id]
	if request == nil && workToken.MatchString(id) && len(v.requests) < 64 {
		// Pipe requests execute concurrently. Keep a bounded tombstone when a
		// cancellation reaches the dispatcher before its initial read.
		request = &workVideoRequest{frame: frame, expires: time.Now().Add(workVideoIdle)}
		v.requests[id] = request
	}
	if request == nil || request.frame != frame {
		return
	}
	request.cancelled = true
	if request.cancel != nil {
		request.cancel()
	}
	if r := v.readers[request.token]; r != nil && r.frame == frame {
		v.closeLocked(request.token, r)
	}
}
func (v *workPlayback) closeLocked(token string, r *workVideoReader) {
	delete(v.readers, token)
	delete(v.requests, r.request)
	if r.timer != nil {
		r.timer.Stop()
	}
	r.cancel()
	_ = r.stream.Close()
	close(r.closed)
}
func (v *workPlayback) close(frame, token string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if r := v.readers[token]; r != nil && r.frame == frame {
		v.closeLocked(token, r)
	}
}
func (v *workPlayback) closeFrame(frame string, all bool) {
	v.mu.Lock()
	defer v.mu.Unlock()
	for _, request := range v.requests {
		if all || request.frame == frame {
			request.cancelled = true
			if request.cancel != nil {
				request.cancel()
			}
		}
	}
	for token, r := range v.readers {
		if all || r.frame == frame {
			v.closeLocked(token, r)
		}
	}
}

// Parse concatenated PNG files without accepting a decoder-supplied URL, path
// or arbitrary response body. Allocation is capped before each PNG chunk.
func workReadPNG(in io.Reader) ([]byte, error) {
	header := make([]byte, 8)
	if _, err := io.ReadFull(in, header); err != nil {
		return nil, err
	}
	if !bytes.Equal(header, workVideoSignature) {
		return nil, errWorkVideo
	}
	out := append([]byte{}, header...)
	for first := true; ; first = false {
		chunk := make([]byte, 8)
		if _, err := io.ReadFull(in, chunk); err != nil {
			return nil, errWorkVideo
		}
		size := int64(binary.BigEndian.Uint32(chunk[:4]))
		kind := string(chunk[4:])
		if size+int64(len(out))+12 > workVideoMaxFrame || first && (kind != "IHDR" || size != 13) || kind == "IEND" && size != 0 {
			return nil, errWorkVideo
		}
		out = append(out, chunk...)
		start := len(out)
		out = append(out, make([]byte, int(size)+4)...)
		if _, err := io.ReadFull(in, out[start:]); err != nil {
			return nil, errWorkVideo
		}
		if first {
			width, height := binary.BigEndian.Uint32(out[start:]), binary.BigEndian.Uint32(out[start+4:])
			if width < 1 || width > 1024 || height < 1 || height > 8192 {
				return nil, errWorkVideo
			}
		}
		if kind == "IEND" {
			return out, nil
		}
	}
}

type workVideoLog struct{ data []byte }

func (b *workVideoLog) Write(p []byte) (int, error) {
	n := len(p)
	if left := (64 << 10) - len(b.data); left > 0 {
		b.data = append(b.data, p[:min(len(p), left)]...)
	}
	return n, nil
}
func workRecordingDuration(ctx context.Context, decoder, file string) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, decoder, "-hide_banner", "-nostdin", "-i", file)
	hideConsole(cmd)
	cmd.Env = connection{}.env()
	var log workVideoLog
	cmd.Stderr = &log
	_ = cmd.Run() // FFmpeg exits nonzero because no output was requested.
	if ctx.Err() != nil {
		return 0, errWorkVideo
	}
	match := workVideoDuration.FindSubmatch(log.data)
	if len(match) != 4 {
		return 0, errWorkVideo
	}
	h, _ := strconv.ParseFloat(string(match[1]), 64)
	m, _ := strconv.ParseFloat(string(match[2]), 64)
	s, _ := strconv.ParseFloat(string(match[3]), 64)
	ms := int64(h*3600000 + m*60000 + s*1000 + 0.5)
	if ms < 1 || ms > int64(24*time.Hour/time.Millisecond) {
		return 0, errWorkVideo
	}
	return ms, nil
}
func (w *Workbench) videoDecoder(ctx context.Context, file string) (string, error) {
	if filepath.Ext(file) == ".mp4" {
		if decoder := ffmpegBinary(); decoder != "" {
			return decoder, nil
		}
		return "", errors.New("ego 录屏需要可用的本机 FFmpeg，请检查运行环境")
	}
	node, _, _ := w.selectNode(ctx)
	p := w.paths(node)
	p.locateNPM(ctx, w.runtimeHome())
	p.base, p.sdk = "", ""
	browsers, err := w.probe(ctx, p, "playwright")
	if b := browsers["ffmpeg"]; err == nil && b.Ready && b.Path != "" {
		return b.Path, nil
	}
	return "", errWorkVideo
}

func (v *workPlayback) start(ctx context.Context, decoder, file string, p workPacket, a workArgs) (string, error) {
	if a.OffsetMS < 0 || a.OffsetMS > 9007199254740991 {
		return "", workInvalid
	}
	select {
	case workVideoSlots <- struct{}{}:
	default:
		return "", errors.New("请先关闭其他录屏")
	}
	started := false
	defer func() {
		if !started {
			<-workVideoSlots
		}
	}()
	total, err := workRecordingDuration(ctx, decoder, file)
	if err != nil {
		return "", err
	}
	start := min(a.OffsetMS, max(int64(0), total-workVideoFrameMS))
	life, cancel := context.WithCancel(context.Background())
	cmd := exec.CommandContext(life, decoder, "-hide_banner", "-loglevel", "error", "-nostdin", "-ss", strconv.FormatFloat(float64(start)/1000, 'f', 3, 64), "-i", file,
		"-r", "12.5", "-vf", "scale=1024:-2", "-threads", "2", "-c:v", "png", "-compression_level", "2", "-f", "image2", "-update", "1", "pipe:1")
	hideConsole(cmd)
	cmd.Env = connection{}.env()
	stream, out, err := os.Pipe()
	if err == nil {
		cmd.Stdout = out
		err = cmd.Start()
		_ = out.Close()
	}
	if err != nil {
		cancel()
		if stream != nil {
			_ = stream.Close()
		}
		return "", errWorkVideo
	}
	started = true
	token := rand.Text()
	r := &workVideoReader{frame: p.Frame, run: a.RunID, row: a.RowID, file: file, total: total, next: start, stream: stream, finished: make(chan struct{}), closed: make(chan struct{}), cancel: cancel}
	go func() {
		r.waitErr = cmd.Wait()
		close(r.finished)
		<-r.closed
		<-workVideoSlots
	}()
	v.mu.Lock()
	request := v.requests[a.RequestID]
	if ctx.Err() != nil || request == nil || request.cancelled || request.frame != p.Frame {
		v.mu.Unlock()
		cancel()
		_ = stream.Close()
		close(r.closed)
		return "", workInvalid
	}
	request.token, r.request = token, a.RequestID
	v.readers[token] = r
	r.timer = time.AfterFunc(workVideoIdle, func() { v.close(p.Frame, token) })
	v.mu.Unlock()
	return token, nil
}
func (v *workPlayback) read(ctx context.Context, file string, p workPacket, a workArgs) (batch workVideoBatch, err error) {
	v.mu.Lock()
	r := v.readers[a.Token]
	request := v.requests[a.RequestID]
	if ctx.Err() != nil || request == nil || request.cancelled || request.frame != p.Frame || r == nil || r.frame != p.Frame || r.run != a.RunID || r.row != a.RowID || r.file != file || r.busy {
		v.mu.Unlock()
		return batch, workInvalid
	}
	if r.request != a.RequestID {
		delete(v.requests, r.request)
		r.request = a.RequestID
	}
	request.token = a.Token
	r.busy = true
	r.timer.Reset(workVideoIdle)
	v.mu.Unlock()
	stop := context.AfterFunc(ctx, func() { v.close(p.Frame, a.Token) })
	defer func() {
		stop()
		v.mu.Lock()
		r.busy = false
		v.mu.Unlock()
		if err != nil {
			v.close(p.Frame, a.Token)
		}
	}()
	batch = workVideoBatch{Token: a.Token, Total: r.total, Parts: []workVideoPart{}}
	for space := workVideoChunk; space > 0 && len(batch.Parts) < 5; {
		if len(r.pending) == 0 {
			r.pending, err = workReadPNG(r.stream)
			if err == io.EOF {
				<-r.finished
				if r.waitErr != nil {
					return batch, errWorkVideo
				}
				v.close(p.Frame, a.Token)
				batch.Done = true
				return batch, nil
			}
			if err != nil {
				return batch, errWorkVideo
			}
		}
		take := min(space, len(r.pending))
		if take < len(r.pending) {
			take -= take % 3
		}
		if take == 0 {
			break
		}
		complete := take == len(r.pending)
		batch.Parts = append(batch.Parts, workVideoPart{r.next, base64.StdEncoding.EncodeToString(r.pending[:take]), complete})
		r.pending = r.pending[take:]
		space -= take
		if complete {
			r.next += workVideoFrameMS
		}
	}
	if ctx.Err() != nil {
		return batch, ctx.Err()
	}
	return batch, nil
}
func (v *workSession) video(ctx context.Context, p workPacket, a workArgs) (any, error) {
	if v.kind != "web" && v.kind != "trial" {
		return nil, workInvalid
	}
	if p.Method == "internal.video.cancel" {
		v.videos.cancelRequest(p.Frame, a.RequestID)
		return true, nil
	}
	if p.Method == "testing.video.close" {
		if !workToken.MatchString(a.Token) {
			return nil, workInvalid
		}
		v.videos.close(p.Frame, a.Token)
		return true, nil
	}
	ctx, finish, err := v.videos.begin(ctx, p.Frame, a.RequestID)
	if err != nil {
		return nil, err
	}
	defer finish()
	stop := context.AfterFunc(ctx, func() { v.videos.cancelRequest(p.Frame, a.RequestID) })
	defer stop()
	run, index, err := v.row(a)
	if err != nil || run.Cases[index].Video == "" {
		return nil, workInvalid
	}
	file, err := v.w.artifact(run.ID, "video", index)
	if err != nil {
		return nil, workInvalid
	}
	if info, err := os.Lstat(file); err != nil || !info.Mode().IsRegular() {
		return nil, workInvalid
	}
	if a.Token == "" {
		decoder, err := v.w.videoDecoder(ctx, file)
		if err != nil {
			return nil, err
		}
		a.Token, err = v.videos.start(ctx, decoder, file, p, a)
		if err != nil {
			return nil, err
		}
	}
	return v.videos.read(ctx, file, p, a)
}
