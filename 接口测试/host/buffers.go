package backend

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"slices"
	"time"
)

// Only large editor inputs are buffered. They are never written to disk or
// used as operations. A reference is valid only once, by the originating frame.
var apiBufferedMethods = []string{"testing.api.export", "testing.api.document", "testing.api.import", "testing.api.debug", "testing.api.saveFlow", "testing.assets.save", "testing.assets.dataset", "testing.assets.import", "testing.assets.shared", "testing.assets.suite", "testing.runs.preview"}

type apiBuffer struct {
	id, method string
	total      int
	body       []byte
	expires    time.Time
}

var errAPIBuffer = errors.New("大段内容已失效，请重新提交")

func (h *apiHost) appendPayload(frame string, raw json.RawMessage) (any, error) {
	var in struct {
		ID, Method    string
		Chunk         []byte
		Offset, Total int
	}
	if json.Unmarshal(raw, &in) != nil || !slices.Contains(apiBufferedMethods, in.Method) || in.Offset < 0 || in.Total < 1 || in.Total > 16<<20 || len(in.Chunk) == 0 || len(in.Chunk) > 90<<10 {
		return nil, errAPIBuffer
	}
	b := h.buffers[frame]
	if in.ID == "" && in.Offset == 0 {
		if len(h.buffers) >= 8 && b == nil {
			return nil, errAPIBuffer
		}
		b = &apiBuffer{id: rand.Text(), method: in.Method, total: in.Total, expires: time.Now().Add(2 * time.Minute)}
		h.buffers[frame] = b
	} else if b == nil || b.id != in.ID || b.method != in.Method || in.Total != b.total || time.Now().After(b.expires) {
		return nil, errAPIBuffer
	}
	if in.Offset != len(b.body) || len(in.Chunk) > b.total-in.Offset {
		return nil, errAPIBuffer
	}
	b.body = append(b.body, in.Chunk...)
	return map[string]string{"id": b.id}, nil
}
func (h *apiHost) resolvePayload(frame, method string, raw json.RawMessage) (json.RawMessage, error) {
	var p struct{ PayloadID string }
	if json.Unmarshal(raw, &p) != nil {
		return nil, errAPIBuffer
	}
	if p.PayloadID == "" {
		return raw, nil
	}
	b := h.buffers[frame]
	if b == nil || b.id != p.PayloadID || b.method != method || len(b.body) != b.total || time.Now().After(b.expires) {
		return nil, errAPIBuffer
	}
	delete(h.buffers, frame)
	if len(b.body) == 0 || b.body[0] != '{' || !json.Valid(b.body) {
		return nil, errAPIBuffer
	}
	return b.body, nil
}
