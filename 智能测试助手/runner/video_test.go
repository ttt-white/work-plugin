//go:build workrunner

package main

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"image"
	"image/png"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func videoPNG(t *testing.T, large bool) []byte {
	t.Helper()
	var img *image.NRGBA
	if large {
		img = image.NewNRGBA(image.Rect(0, 0, 1024, 120))
		if _, err := rand.Read(img.Pix); err != nil {
			t.Fatal(err)
		}
	} else {
		img = image.NewNRGBA(image.Rect(0, 0, 4, 4))
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}
func videoReader(t *testing.T, content []byte) (*workPlayback, workPacket, workArgs) {
	t.Helper()
	v := newWorkPlayback()
	p := workPacket{Frame: rand.Text()}
	a := workArgs{Token: rand.Text(), RequestID: rand.Text(), RunID: "run", RowID: "row"}
	r := &workVideoReader{frame: p.Frame, run: a.RunID, row: a.RowID, file: "video", total: 4000, stream: io.NopCloser(bytes.NewReader(content)), finished: make(chan struct{}), closed: make(chan struct{}), cancel: func() {}}
	close(r.finished)
	r.timer = time.AfterFunc(workVideoIdle, func() { v.close(p.Frame, a.Token) })
	v.readers[a.Token] = r
	t.Cleanup(func() { v.closeFrame("", true) })
	return v, p, a
}
func videoRead(t *testing.T, v *workPlayback, p workPacket, a workArgs) (workVideoBatch, error) {
	t.Helper()
	a.RequestID = rand.Text()
	ctx, finish, err := v.begin(t.Context(), p.Frame, a.RequestID)
	if err != nil {
		return workVideoBatch{}, err
	}
	defer finish()
	return v.read(ctx, "video", p, a)
}
func TestWebVideoPagination(t *testing.T) {
	frame := videoPNG(t, true)
	small := videoPNG(t, false)
	v, p, a := videoReader(t, append(append([]byte{}, frame...), small...))
	var joined string
	var frames [][]byte
	var times []int64
	for n := 0; n < 20; n++ {
		batch, err := videoRead(t, v, p, a)
		if err != nil {
			t.Fatal(err)
		}
		if batch.Token != a.Token || batch.Total != 4000 || len(batch.Parts) > 5 {
			t.Fatal(batch)
		}
		size := 0
		for _, part := range batch.Parts {
			data, err := base64.StdEncoding.DecodeString(part.Data)
			if err != nil {
				t.Fatal(err)
			}
			size += len(data)
			joined += part.Data
			if !part.Complete && bytes.ContainsRune([]byte(part.Data), '=') {
				t.Fatal("padded intermediate fragment")
			}
			if part.Complete {
				data, err = base64.StdEncoding.DecodeString(joined)
				if err != nil {
					t.Fatal(err)
				}
				frames = append(frames, data)
				times = append(times, part.Time)
				joined = ""
			}
		}
		if size > workVideoChunk {
			t.Fatal("unbounded batch", size)
		}
		if batch.Done {
			break
		}
		if n == 19 {
			t.Fatal("no EOF")
		}
	}
	if len(frames) != 2 || !bytes.Equal(frames[0], frame) || !bytes.Equal(frames[1], small) || times[0] != 0 || times[1] != 80 {
		t.Fatal("frame reconstruction failed", len(frames), times)
	}
	v.mu.Lock()
	left := len(v.readers)
	requests := len(v.requests)
	v.mu.Unlock()
	if left != 0 || requests != 0 {
		t.Fatal("EOF leaked reader", left, requests)
	}
}
func TestWebVideoPNGValidation(t *testing.T) {
	valid := videoPNG(t, false)
	oversized := append([]byte{}, valid[:16]...)
	binary.BigEndian.PutUint32(oversized[8:12], workVideoMaxFrame)
	dimensions := append([]byte{}, valid...)
	binary.BigEndian.PutUint32(dimensions[16:20], 1025)
	for name, data := range map[string][]byte{"signature": []byte("bad data"), "truncated": valid[:len(valid)-1], "large": oversized, "dimensions": dimensions} {
		t.Run(name, func(t *testing.T) {
			if _, err := workReadPNG(bytes.NewReader(data)); err == nil {
				t.Fatal("accepted malformed PNG")
			}
		})
	}
	if _, err := workReadPNG(bytes.NewReader(nil)); err != io.EOF {
		t.Fatal(err)
	}
}
func TestWebVideoOwnersAndClose(t *testing.T) {
	v, p, a := videoReader(t, videoPNG(t, false))
	other := p
	other.Frame = rand.Text()
	if _, err := videoRead(t, v, other, a); err == nil {
		t.Fatal("cross-frame token")
	}
	changed := a
	changed.RowID = "different"
	if _, err := videoRead(t, v, p, changed); err == nil {
		t.Fatal("cross-row token")
	}
	v.close(other.Frame, a.Token)
	v.mu.Lock()
	left := len(v.readers)
	v.mu.Unlock()
	if left != 1 {
		t.Fatal("cross-frame close")
	}
	v.closeFrame(other.Frame, false)
	v.mu.Lock()
	left = len(v.readers)
	v.mu.Unlock()
	if left != 1 {
		t.Fatal("cross-frame detach")
	}
	v.closeFrame(p.Frame, false)
	v.close(p.Frame, a.Token)
	v.mu.Lock()
	left = len(v.readers)
	v.mu.Unlock()
	if left != 0 {
		t.Fatal("detach leaked reader")
	}
}
func TestWebVideoCancellationAndConcurrentReads(t *testing.T) {
	v, p, a := videoReader(t, nil)
	reader, writer := io.Pipe()
	defer writer.Close()
	v.readers[a.Token].stream = reader
	a.RequestID = rand.Text()
	ctx, finish, err := v.begin(t.Context(), p.Frame, a.RequestID)
	if err != nil {
		t.Fatal(err)
	}
	defer finish()
	done := make(chan error, 1)
	go func() { _, err := v.read(ctx, "video", p, a); done <- err }()
	for deadline := time.Now().Add(time.Second); ; {
		v.mu.Lock()
		busy := v.readers[a.Token] != nil && v.readers[a.Token].busy
		v.mu.Unlock()
		if busy {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("read did not start")
		}
		time.Sleep(time.Millisecond)
	}
	if _, err := videoRead(t, v, p, a); err == nil {
		t.Fatal("concurrent token read")
	}
	v.cancelRequest(p.Frame, a.RequestID)
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancel read succeeded")
		}
	case <-time.After(time.Second):
		t.Fatal("cancel blocked")
	}
	v.mu.Lock()
	left := len(v.readers)
	v.mu.Unlock()
	if left != 0 {
		t.Fatal("cancel leaked reader")
	}
	id := rand.Text()
	v.cancelRequest(p.Frame, id)
	if _, _, err := v.begin(t.Context(), p.Frame, id); err == nil {
		t.Fatal("cancel-before-read tombstone ignored")
	}
}
func waitVideoSlots(t *testing.T, n int) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(time.Millisecond) {
		if len(workVideoSlots) == n {
			return
		}
	}
	t.Fatalf("decoder slots %d, want %d", len(workVideoSlots), n)
}
func TestWebVideoPreservePlaywrightSource(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, videoName(0, "webm"))
	original := []byte("original Playwright recording")
	if err := os.WriteFile(file, original, 0600); err != nil {
		t.Fatal(err)
	}
	formats := prepareVideos(dir, 1)
	if len(formats) != 1 || formats[0] != "webm" {
		t.Fatal(formats)
	}
	data, err := os.ReadFile(file)
	if err != nil || !bytes.Equal(data, original) {
		t.Fatal("recording was changed", err)
	}
	if _, err := os.Stat(filepath.Join(dir, videoName(0, "mp4"))); !os.IsNotExist(err) {
		t.Fatal("unexpected MP4 conversion", err)
	}
}

func TestWebVideoFFmpeg(t *testing.T) {
	encoder, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("FFmpeg fixture encoder unavailable")
	}
	decoder := os.Getenv("WEB_VIDEO_DECODER")
	if decoder == "" {
		decoder = encoder
	}
	file := filepath.Join(t.TempDir(), "recording.webm")
	cmd := exec.Command(encoder, "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-t", "1", "-c:v", "libvpx-vp9", "-y", file)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("fixture %v %s", err, out)
	}
	before := len(workVideoSlots)
	v := newWorkPlayback()
	defer v.closeFrame("", true)
	p := workPacket{Frame: rand.Text()}
	a := workArgs{RunID: "run", RowID: "row", RequestID: rand.Text(), OffsetMS: 320}
	ctx, finish, err := v.begin(t.Context(), p.Frame, a.RequestID)
	if err != nil {
		t.Fatal(err)
	}
	a.Token, err = v.start(ctx, decoder, file, p, a)
	if err != nil {
		t.Fatal(err)
	}
	batch, err := v.read(ctx, file, p, a)
	finish()
	if err != nil {
		t.Fatal(err)
	}
	if batch.Total != 1000 || len(batch.Parts) == 0 || batch.Parts[0].Time != 320 {
		t.Fatal("seek", batch.Total, len(batch.Parts))
	}
	for n := 0; !batch.Done && n < 100; n++ {
		a.RequestID = rand.Text()
		ctx, finish, err = v.begin(t.Context(), p.Frame, a.RequestID)
		if err != nil {
			t.Fatal(err)
		}
		batch, err = v.read(ctx, file, p, a)
		finish()
		if err != nil {
			t.Fatal(err)
		}
	}
	if !batch.Done {
		t.Fatal("decoder never completed")
	}
	waitVideoSlots(t, before)
	// Cancellation after start and before any read must still recycle its slot.
	a.Token = ""
	a.RequestID = rand.Text()
	ctx, finish, err = v.begin(t.Context(), p.Frame, a.RequestID)
	if err != nil {
		t.Fatal(err)
	}
	a.Token, err = v.start(ctx, decoder, file, p, a)
	if err != nil {
		t.Fatal(err)
	}
	v.cancelRequest(p.Frame, a.RequestID)
	finish()
	waitVideoSlots(t, before)
	// Revocation can run concurrently with a pending read.
	a.Token = ""
	a.RequestID = rand.Text()
	ctx, finish, err = v.begin(t.Context(), p.Frame, a.RequestID)
	if err != nil {
		t.Fatal(err)
	}
	a.Token, err = v.start(ctx, decoder, file, p, a)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	wg.Go(func() { _, _ = v.read(ctx, file, p, a) })
	v.closeFrame("", true)
	wg.Wait()
	finish()
	waitVideoSlots(t, before)
}
