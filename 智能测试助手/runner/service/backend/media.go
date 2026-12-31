package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"example.com/test/e2e"
)

func videoName(index int, extension string) string {
	return fmt.Sprintf("case-%d.%s", index, extension)
}

// Probe once per parallel batch. A synthetic black frame also detects builds
// that list VideoToolbox but cannot start a hardware session on this Mac.
func egoRecordingEnv(ctx context.Context, workers int) []string {
	enc := ffmpegBinary()
	if enc == "" {
		return nil
	}
	env := []string{"WB_EGO_FFMPEG=" + enc}
	if workers < 2 || runtime.GOOS != "darwin" {
		return env
	}
	limit, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(limit, enc, "-nostdin", "-v", "error", "-filter_threads", "1", "-f", "lavfi", "-i", "color=c=black:size=1920x1080:rate=30", "-frames:v", "1", "-pix_fmt", "yuv420p", "-c:v", "h264_videotoolbox", "-realtime", "1", "-b:v", "6M", "-f", "null", "-")
	hideConsole(cmd)
	cmd.Env = connection{}.env()
	if cmd.Run() == nil {
		env = append(env, "WB_EGO_VIDEOTOOLBOX=1")
	}
	return env
}

// Preserve Playwright's WebM. Its external FFmpeg build can decode this format
// directly. ego recordings already use MP4 and require the local ego FFmpeg.
func prepareVideos(dir string, count int) []string {
	formats := make([]string, count)
	for i := range count {
		for _, ext := range []string{"webm", "mp4"} {
			if fileExists(filepath.Join(dir, videoName(i, ext))) {
				formats[i] = ext
				break
			}
		}
	}
	return formats
}

// Each desktop session has a random loopback address and capability path. Only
// these two fixed artifact kinds are reachable. No workspace or RPC is served.
func (w *Workbench) MediaURL(id, kind string, index int) (string, error) {
	if kind != "video" && kind != "replay" {
		return "", errors.New("无效的回放类型")
	}
	if _, err := w.artifact(id, kind, index); err != nil {
		return "", err
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if w.closing {
		return "", errors.New("工作台正在关闭")
	}
	if w.media == nil {
		listener, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return "", errors.New("无法启动本机回放服务")
		}
		host := listener.Addr().String()
		prefix := "/" + rand.Text() + "/"
		mux := http.NewServeMux()
		mux.HandleFunc("GET "+prefix+"{id}/{kind}/{index}", func(out http.ResponseWriter, req *http.Request) {
			if req.Host != host {
				http.NotFound(out, req)
				return
			}
			w.serveMedia(out, req)
		})
		w.media = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
		w.mediaBase = "http://" + host + prefix
		go w.media.Serve(listener)
	}
	return w.mediaBase + id + "/" + kind + "/" + strconv.Itoa(index), nil
}
func (w *Workbench) serveMedia(out http.ResponseWriter, req *http.Request) {
	kind := req.PathValue("kind")
	index, err := strconv.Atoi(req.PathValue("index"))
	if err != nil || (kind != "replay" && kind != "video") {
		http.NotFound(out, req)
		return
	}
	path, err := w.artifact(req.PathValue("id"), kind, index)
	if err != nil {
		http.NotFound(out, req)
		return
	}
	f, err := os.Open(path)
	if err != nil {
		http.NotFound(out, req)
		return
	}
	defer f.Close()
	h := out.Header()
	h.Set("Cache-Control", "private, no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	if kind == "video" {
		if filepath.Ext(path) == ".mp4" {
			h.Set("Content-Type", "video/mp4")
		} else {
			h.Set("Content-Type", "video/webm")
		}
		// Native seek, streaming and hardware decoding, with byte-range support.
		http.ServeContent(out, req, filepath.Base(path), time.Time{}, f)
		return
	}
	// Keep the official viewer and all of its data tags intact. Adapt only its
	// isolated document. The source report on disk stays byte-for-byte unchanged.
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", "sandbox allow-scripts allow-downloads; default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:")
	reader := bufio.NewReader(f)
	head, _ := reader.Peek(512)
	pos := strings.Index(string(head), "<head>")
	if pos < 0 {
		http.Error(out, "无法识别 Midscene 报告", 422)
		return
	}
	_, _ = io.CopyN(out, reader, int64(pos+len("<head>")))
	_, _ = io.WriteString(out, "<meta charset=\"utf-8\"><script>"+e2e.ReplayViewer+"</script>")
	_, _ = io.Copy(out, reader)
}
