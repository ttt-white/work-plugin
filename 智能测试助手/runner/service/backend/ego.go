package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// Each Playwright parallelIndex owns a TaskSpace for the entire batch, even
// if its worker process is replaced. Put the number first on ego lite cards.
type egoSpace struct {
	Name string `json:"name"`
	ID   int    `json:"id"`
}

type egoPool struct {
	binary string
	spaces []egoSpace
}

func newEgoPool(runID string, workers int) *egoPool {
	p := &egoPool{binary: egoBinary(), spaces: make([]egoSpace, workers)}
	for i := range p.spaces {
		p.spaces[i].Name = fmt.Sprintf(appName+" · 空间 %d · %s", i+1, runID)
	}
	return p
}

// The CLI accepts scripts on stdin. Never put credentials or page data in
// command arguments.
func (p *egoPool) round(ctx context.Context, body string) (string, error) {
	spaces, err := json.Marshal(p.spaces)
	if err != nil {
		return "", err
	}
	cmd := exec.CommandContext(ctx, p.binary, "nodejs")
	// The parent handles terminal interrupts. An interrupted management
	// round could otherwise lose IDs before the parent can release them.
	separateProcess(cmd)
	cmd.Env = connection{}.env()
	cmd.Stdin = strings.NewReader("const spaces = " + string(spaces) + ";\n" + body)
	data, err := cmd.Output()
	if err != nil {
		return "", errors.New("ego lite 无法连接，请确认应用已安装且 ego-browser 可用")
	}
	for line := range strings.SplitSeq(string(data), "\n") {
		if value, found := strings.CutPrefix(line, "WB_RESULT="); found {
			return strings.TrimSpace(value), nil
		}
	}
	return "", errors.New("ego lite 未返回任务状态，请检查是否已接管或关闭测试空间")
}

func (p *egoPool) create(parent context.Context) ([]string, error) {
	if parent.Err() != nil {
		p.spaces = nil
		return nil, parent.Err()
	}
	// Let the round return the exact set it created even if Stop was clicked.
	// Never start workers with a partial or canceled allocation.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 20*time.Second)
	defer cancel()
	result, err := p.round(ctx, `const ids = [];
 for (const {name} of spaces) {
   try {
     const task = await createTaskSpace(name);
     ids.push(task.spaceId);
   } catch { break; }
 }
 console.log('WB_RESULT=' + JSON.stringify(ids));`)
	if err != nil {
		return nil, err
	}
	var ids []int
	count := len(p.spaces)
	if json.Unmarshal([]byte(result), &ids) != nil || len(ids) > count {
		return nil, errors.New("ego lite 未返回有效的测试空间编号")
	}
	p.spaces = p.spaces[:len(ids)]
	seen := make(map[int]bool)
	for i, id := range ids {
		if id <= 0 || seen[id] {
			return nil, errors.New("ego lite 返回了无效或重复的测试空间编号")
		}
		p.spaces[i].ID = id
		seen[id] = true
	}
	if parent.Err() != nil {
		return nil, parent.Err()
	}
	if len(ids) != count {
		return nil, fmt.Errorf("ego lite 只创建了 %d/%d 个测试空间，已取消本批次，请检查浏览器后重试", len(ids), count)
	}
	spaces, err := json.Marshal(p.spaces)
	if err != nil {
		return nil, err
	}
	return []string{"WB_EGO_CLI=" + p.binary, "WB_EGO_SPACES=" + string(spaces)}, nil
}

func (p *egoPool) finish() error {
	if len(p.spaces) == 0 {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	// Only a lost creation response can leave an unknown ID. In that case
	// the full random batch name still identifies the space.
	result, err := p.round(ctx, `const current = await listTaskSpaces();
 const results = await Promise.allSettled(spaces.map(async ({name, id}) => {
   const entry = current.find(s => s.name === name && (!id || s.id === id));
   if (entry?.ownership !== 'agent') return;
   const task = await useTaskSpace(entry.id);
   if (task.name === name) await task.finish({keep: []});
 }));
 console.log('WB_RESULT=' + results.flatMap((r, i) => r.status === 'rejected' ? [spaces[i].name] : []).join('、'));`)
	if err != nil {
		return errors.New("无法确认 ego lite 测试空间是否已关闭，请在浏览器中检查本批次")
	}
	if result != "" {
		return errors.New("未能结束以下 ego lite 测试空间，请在浏览器中检查 " + result)
	}
	return nil
}
