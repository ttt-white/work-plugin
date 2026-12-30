package messages

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
	"work-messages/internal/sqlite"

	"go.yaml.in/yaml/v3"
)

const mdCompilerVersion = "1.1.0"

var mdID = regexp.MustCompile("^[a-z][a-z0-9_-]{0,63}$")

type MDStep struct {
	Retry        *MDRetry          `json:"retry,omitempty" yaml:"retry,omitempty"`
	ID           string            `json:"id" yaml:"id"`
	Role         string            `json:"role" yaml:"role"`
	Prompt       string            `json:"prompt" yaml:"prompt"`
	Needs        []string          `json:"needs" yaml:"needs"`
	When         string            `json:"when,omitempty" yaml:"when,omitempty"`
	Verification *TaskVerification `json:"verification" yaml:"verification"`
}
type MDDocument struct {
	Repairs       []MDRepair `json:"repairs,omitempty" yaml:"repairs,omitempty"`
	Schema        int        `json:"schema" yaml:"schema"`
	Kind          string     `json:"kind" yaml:"kind"`
	ID            string     `json:"id" yaml:"id"`
	Name          string     `json:"name" yaml:"name"`
	Permission    string     `json:"permission,omitempty" yaml:"permission,omitempty"`
	MaxTasks      int        `json:"maxTasks,omitempty" yaml:"max_tasks,omitempty"`
	Concurrency   int        `json:"concurrency,omitempty" yaml:"concurrency,omitempty"`
	AllowCommands bool       `json:"allowCommands,omitempty" yaml:"allow_commands,omitempty"`
	Permissions   []string   `json:"permissions,omitempty" yaml:"permissions,omitempty"`
	TaskType      string     `json:"taskType,omitempty" yaml:"task_type,omitempty"`
	Steps         []MDStep   `json:"steps,omitempty" yaml:"steps,omitempty"`
	Body          string     `json:"body" yaml:"-"`
	File          string     `json:"file" yaml:"-"`
	Content       string     `json:"content" yaml:"-"`
}
type MDRules struct {
	LocalBindings map[string]MDBinding `json:"localBindings,omitempty"`
	Compiler      string               `json:"compiler"`
	Digest        string               `json:"digest"`
	Documents     []MDDocument         `json:"documents"`
}
type MDBinding struct {
	Agent  string `json:"agent"`
	Model  string `json:"model"`
	Effort string `json:"effort"`
}
type MDInput struct {
	Scope    BotScope             `json:"scope"`
	Workflow string               `json:"workflow"`
	TaskType string               `json:"taskType"`
	Goal     string               `json:"goal"`
	Bindings map[string]MDBinding `json:"bindings"`
}
type MDPreviewRecord struct {
	Nodes    []MDNode             `json:"nodes"`
	ID       string               `json:"id"`
	Input    MDInput              `json:"input"`
	Snapshot MDRules              `json:"snapshot"`
	Plan     BotPlan              `json:"plan"`
	Request  OrchestrationRequest `json:"request"`
	Source   *BotRunSource        `json:"source"`
	RunID    string               `json:"runId"`
}

func parseMD(file string, data []byte) (MDDocument, error) {
	var d MDDocument
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return d, errors.New("MD 必须为无 NUL 的 UTF-8 文本")
	}
	text := strings.ReplaceAll(string(data), "\r\n", "\n")
	if !strings.HasPrefix(text, "---\n") {
		return d, errors.New("缺少 YAML frontmatter")
	}
	front, body, ok := strings.Cut(text[4:], "\n---\n")
	if !ok {
		return d, errors.New("frontmatter 缺少结束标记")
	}
	dec := yaml.NewDecoder(strings.NewReader(front))
	dec.KnownFields(true)
	if err := dec.Decode(&d); err != nil {
		return d, err
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		return d, errors.New("只允许一个 YAML 文档")
	}
	if d.Schema != 1 || !mdID.MatchString(d.ID) || len(d.Name) > 256 {
		return d, errors.New("仅支持 schema: 1 和规范的 id")
	}
	allowed := map[string]string{"policy": "schema kind id name max_tasks concurrency allow_commands permissions", "role": "schema kind id name permission", "workflow": "schema kind id name task_type steps repairs"}[d.Kind]
	if allowed == "" {
		return d, errors.New("kind 必须是 policy、role 或 workflow")
	}
	var node yaml.Node
	if err := yaml.Unmarshal([]byte(front), &node); err != nil {
		return d, err
	}
	for i := 0; i < len(node.Content[0].Content); i += 2 {
		key := node.Content[0].Content[i].Value
		if !slices.Contains(strings.Fields(allowed), key) {
			return d, fmt.Errorf("%s 不允许字段 %s", d.Kind, key)
		}
	}
	d.Body = strings.TrimSpace(body)
	d.File = file
	d.Content = string(data)
	return d, nil
}
func loadMDRules(workspace string) (MDRules, error) {
	out := MDRules{Compiler: mdCompilerVersion, Documents: []MDDocument{}}
	workspaceRoot, err := os.OpenRoot(workspace)
	if err != nil {
		return out, err
	}
	defer workspaceRoot.Close()
	info, err := workspaceRoot.Lstat(".workbot")
	if err != nil {
		return out, err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return out, errors.New(".workbot 必须为普通目录")
	}
	root, err := workspaceRoot.OpenRoot(".workbot")
	if err != nil {
		return out, err
	}
	defer root.Close()
	hash := sha256.New()
	_, _ = hash.Write([]byte(mdCompilerVersion))
	total := 0
	nodes := 0
	err = fs.WalkDir(root.FS(), ".", func(path string, entry fs.DirEntry, err error) error {
		nodes++
		if nodes > 256 {
			return errors.New("规则目录条目过多")
		}
		if err != nil {
			return err
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return errors.New("规则目录不允许符号链接：" + path)
		}
		if entry.IsDir() {
			return nil
		}
		if filepath.Ext(path) != ".md" {
			return errors.New("规则目录只允许 Markdown 文件：" + path)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() || info.Size() > 1<<20 {
			return errors.New("规则文件必须为不超过 1 MiB 的普通文件")
		}
		total += int(info.Size())
		if total > 4<<20 || len(out.Documents) >= 64 {
			return errors.New("规则总大小或文档数量超限")
		}
		file, err := root.Open(path)
		if err != nil {
			return err
		}
		data, err := io.ReadAll(io.LimitReader(file, (1<<20)+1))
		_ = file.Close()
		if len(data) > 1<<20 {
			return errors.New("规则文件超过 1 MiB")
		}
		if err != nil {
			return err
		}
		rel := filepath.ToSlash(path)
		d, err := parseMD(rel, data)
		if err != nil {
			return fmt.Errorf("%s: %w", rel, err)
		}
		_, _ = fmt.Fprintf(hash, "\x00%s\x00%d\x00", rel, len(data))
		_, _ = hash.Write(data)
		out.Documents = append(out.Documents, d)
		return nil
	})
	if err != nil {
		return out, err
	}
	out.Digest = fmt.Sprintf("%x", hash.Sum(nil))
	if err := validateMDRules(out); err != nil {
		return out, err
	}
	return out, nil
}
func validateMDRules(r MDRules) error {
	ids := map[string]bool{}
	roles := map[string]MDDocument{}
	routes := map[string]bool{}
	var policy *MDDocument
	for _, d := range r.Documents {
		if ids[d.ID] {
			return fmt.Errorf("重复 id: %s", d.ID)
		}
		ids[d.ID] = true
		switch d.Kind {
		case "role":
			if !slices.Contains([]string{"read", "edit", "ask"}, d.Permission) || d.Body == "" {
				return fmt.Errorf("角色 %s 缺少职责或权限", d.ID)
			}
			roles[d.ID] = d
		case "policy":
			if policy != nil {
				return errors.New("必须且只能有一个 policy")
			}
			copy := d
			policy = &copy
		case "workflow":
			if d.TaskType == "" || routes[d.TaskType] {
				return errors.New("task_type 不能为空或重复")
			}
			routes[d.TaskType] = true
		}
	}
	if policy == nil || policy.MaxTasks < 1 || policy.MaxTasks > 16 || policy.Concurrency < 1 || policy.Concurrency > 9 || len(policy.Permissions) == 0 {
		return errors.New("policy 需要 max_tasks: 1..16、concurrency: 1..9 和 permissions")
	}
	for _, p := range policy.Permissions {
		if !slices.Contains([]string{"read", "edit", "ask"}, p) {
			return errors.New("policy 包含无效权限")
		}
	}
	for _, d := range r.Documents {
		if d.Kind != "workflow" {
			continue
		}
		if len(d.Steps) == 0 || len(d.Steps) > policy.MaxTasks {
			return fmt.Errorf("工作流 %s 任务数超限", d.ID)
		}
		indices := map[string]int{}
		tasks := make([]WorkerTask, len(d.Steps))
		for i, step := range d.Steps {
			if !mdID.MatchString(step.ID) {
				return errors.New("无效任务 id")
			}
			if _, ok := indices[step.ID]; ok {
				return errors.New("重复任务 id")
			}
			indices[step.ID] = i
		}
		for i, step := range d.Steps {
			role, ok := roles[step.Role]
			if !ok {
				return fmt.Errorf("任务 %s 引用了缺失角色", step.ID)
			}
			if !slices.Contains(policy.Permissions, role.Permission) {
				return fmt.Errorf("角色 %s 超出 policy 权限", role.ID)
			}
			if strings.TrimSpace(step.Prompt) == "" || len(step.Prompt) > 16<<10 || step.Verification == nil {
				return errors.New("每个任务必须有 prompt 和 verification")
			}
			if step.When != "" && step.When != "failure" && step.When != "always" {
				return errors.New("when 仅支持 failure、always 或省略")
			}
			if step.When != "" && len(step.Needs) == 0 {
				return errors.New("条件任务必须有 needs")
			}
			if err := validateVerification(step.Verification); err != nil {
				return err
			}
			if len(step.Verification.Commands) > 0 && (!policy.AllowCommands || role.Permission != "edit") {
				return errors.New("命令验收需要 policy.allow_commands 和角色 edit 权限")
			}
			seen := map[string]bool{}
			for _, dep := range step.Needs {
				j, ok := indices[dep]
				if !ok || seen[dep] {
					return errors.New("缺失或重复依赖：" + dep)
				}
				seen[dep] = true
				tasks[i].DependsOn = append(tasks[i].DependsOn, j)
			}
		}
		if err := validateGraph(tasks); err != nil {
			return fmt.Errorf("%s: %w", d.File, err)
		}
		if _, err := expandMDWorkflow(d, roles, *policy); err != nil {
			return fmt.Errorf("%s: %w", d.File, err)
		}
	}
	if len(roles) == 0 || len(routes) == 0 {
		return errors.New("至少需要一个角色和工作流")
	}
	return nil
}
func mdJSON(v any) []byte { data, _ := json.Marshal(v); return data }
func mdTables(ctx context.Context, db *sqlite.DB) error {
	_, err := db.Execute(ctx, "CREATE TABLE IF NOT EXISTS md_records(id TEXT PRIMARY KEY,data BLOB NOT NULL)")
	return err
}
func (b *BotService) MDReadRules(ctx context.Context, scope BotScope) (MDRules, error) {
	scope, err := b.PlanWorkspace(ctx, scope)
	if err != nil {
		return MDRules{}, err
	}
	rules, err := loadMDRules(scope.WorkspacePath)
	if err != nil {
		return rules, err
	}
	db, err := b.database(ctx)
	if err != nil {
		return rules, err
	}
	if err = mdTables(ctx, db); err != nil {
		return rules, err
	}
	rows, err := db.Query(ctx, "SELECT data FROM md_records WHERE id=?", "bindings/"+scope.key())
	if err != nil {
		return rules, err
	}
	if len(rows.Values) == 1 {
		err = json.Unmarshal(rows.Values[0][0].([]byte), &rules.LocalBindings)
	}
	return rules, err
}
func (b *BotService) MDPreview(ctx context.Context, in MDInput) (MDPreviewRecord, error) {
	var out MDPreviewRecord
	db, err := b.database(ctx)
	if err != nil {
		return out, err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	if err = mdTables(ctx, db); err != nil {
		return out, err
	}
	in.Scope, err = b.PlanWorkspace(ctx, in.Scope)
	if err != nil {
		return out, err
	}
	rules, err := loadMDRules(in.Scope.WorkspacePath)
	if err != nil {
		return out, err
	}
	if strings.TrimSpace(in.Goal) == "" || len(in.Goal) > 32<<10 {
		return out, errors.New("任务目标不能为空或超过 32 KiB")
	}
	var workflow, policy MDDocument
	roles := map[string]MDDocument{}
	for _, d := range rules.Documents {
		switch d.Kind {
		case "policy":
			policy = d
		case "role":
			roles[d.ID] = d
		case "workflow":
			if in.Workflow != "" && d.ID == in.Workflow || in.Workflow == "" && d.TaskType == in.TaskType {
				workflow = d
			}
		}
	}
	for id := range in.Bindings {
		if _, ok := roles[id]; !ok {
			return out, fmt.Errorf("模型绑定引用了不存在的角色 %s", id)
		}
	}
	if workflow.ID == "" {
		return out, errors.New("没有唯一匹配的工作流，请选择 workflow 或精确 task_type")
	}
	if in.TaskType != "" && in.TaskType != workflow.TaskType {
		return out, errors.New("workflow 与 task_type 不一致")
	}
	id := "md_" + rand.Text()
	p := BotPlan{TopicID: id, Revision: 1, Goal: in.Goal}
	req := OrchestrationRequest{RequestID: id, Goal: in.Goal, Mode: "graph", Concurrency: policy.Concurrency, ProjectPath: in.Scope.ProjectPath, WorkspacePath: in.Scope.WorkspacePath}
	src := &BotRunSource{TopicID: id, Scope: in.Scope, Revision: 1}
	expanded, err := expandMDWorkflow(workflow, roles, policy)
	if err != nil {
		return out, err
	}
	nodes := make([]MDNode, len(expanded))
	for i, step := range expanded {
		nodes[i] = step.Node
		role := roles[step.Role]
		binding, ok := in.Bindings[role.ID]
		if !ok || binding.Agent == "" || binding.Model == "" {
			return out, fmt.Errorf("角色 %s 尚未绑定本机模型", role.ID)
		}
		profile := BotProfile{ID: role.ID, Name: role.Name, Role: role.Body, Agent: binding.Agent, Model: binding.Model, Effort: binding.Effort}
		if profile.Name == "" {
			profile.Name = profile.ID
		}
		t := profile.worker()
		t.AllowEdits = role.Permission == "edit"
		t.NativeApproval = role.Permission == "ask"
		if step.ReadOnly {
			t.AllowEdits = false
			t.NativeApproval = false
		}
		t.Title = profile.Name + " · " + step.Node.ID
		t.RecoveryOf = step.RecoveryOf
		t.When = step.When
		t.Verification = step.Verification
		t.Prompt = step.Prompt + "\n\n目标：\n" + in.Goal + "\n\n策略：\n" + policy.Body + "\n\n流程：\n" + workflow.Body + "\n\n角色职责：\n" + role.Body
		if step.ReadOnly {
			t.Prompt = step.Prompt + "\n\n目标：" + in.Goal + "\n\n策略：" + policy.Body
		}
		if len(t.Prompt) > 32<<10 {
			return out, errors.New("合成任务提示超过 32 KiB")
		}
		t.DependsOn = append([]int{}, step.DependsOn...)
		req.Tasks = append(req.Tasks, t)
		src.Members = append(src.Members, role.ID)
		src.Web = append(src.Web, false)
		permission := role.Permission
		if step.ReadOnly {
			permission = "read"
		}
		p.Steps = append(p.Steps, BotStep{ProfileID: role.ID, Profile: profile, Prompt: t.Prompt, Permission: permission, DependsOn: t.DependsOn})
		if p.Coordinator.ID == "" {
			p.Coordinator = profile
			req.Coordinator = profile.worker()
		}
	}
	if err = b.app.prepareWorkerTasks(ctx, &req); err != nil {
		return out, err
	}
	for i, t := range req.Tasks {
		p.Steps[i].DependsOn = t.DependsOn
	}
	out = MDPreviewRecord{Nodes: nodes, ID: id, Input: in, Snapshot: rules, Plan: p, Request: req, Source: src}
	err = db.TransactionFunc(ctx, func(tx *sqlite.Tx) error {
		topic := BotConversation{ID: id, Scope: in.Scope, ProfileID: p.Coordinator.ID, Kind: "topic", Title: in.Goal, Status: "draft"}
		if err := saveBotTopic(tx, topic, &p); err != nil {
			return err
		}
		if _, err := tx.Execute("INSERT INTO md_records(id,data) VALUES(?,?)", id, mdJSON(out)); err != nil {
			return err
		}
		_, err := tx.Execute("INSERT OR REPLACE INTO md_records(id,data) VALUES(?,?)", "bindings/"+in.Scope.key(), mdJSON(in.Bindings))
		return err
	})
	b.app.bots.signal()
	return out, err
}
func (b *BotService) MDReadPreview(ctx context.Context, id string) (MDPreviewRecord, error) {
	var out MDPreviewRecord
	db, err := b.database(ctx)
	if err != nil {
		return out, err
	}
	if err = mdTables(ctx, db); err != nil {
		return out, err
	}
	rows, err := db.Query(ctx, "SELECT data FROM md_records WHERE id=?", id)
	if err != nil {
		return out, err
	}
	if len(rows.Values) != 1 {
		return out, errors.New("找不到 MD 计划")
	}
	err = json.Unmarshal(rows.Values[0][0].([]byte), &out)
	if err == nil && out.RunID == "" {
		bindings, e := db.Query(ctx, "SELECT run FROM bindings WHERE topic=? AND scheduled=0 ORDER BY rowid LIMIT 1", id)
		if e != nil {
			return out, e
		}
		if len(bindings.Values) == 1 {
			out.RunID = bindings.Values[0][0].(string)
		}
	}
	return out, err
}
func (b *BotService) MDConfirm(ctx context.Context, id, digest string) (string, error) {
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	p, err := b.MDReadPreview(ctx, id)
	if err != nil {
		return "", err
	}
	if p.Snapshot.Digest != digest {
		return "", errBotStale
	}
	// Confirm replay returns the original run even when rules changed afterwards.
	if p.RunID != "" {
		return p.RunID, nil
	}
	scope, err := b.PlanWorkspace(ctx, p.Input.Scope)
	if err != nil || scope != p.Input.Scope {
		return "", errBotScope
	}
	now, err := loadMDRules(scope.WorkspacePath)
	if err != nil {
		return "", err
	}
	if now.Digest != digest || p.Snapshot.Compiler != mdCompilerVersion {
		return "", errors.New("规则已变化，请重新生成预览")
	}
	db, err := b.database(ctx)
	if err != nil {
		return "", err
	}
	rows, err := db.Query(ctx, "SELECT data FROM md_records WHERE id=?", "bindings/"+scope.key())
	if err != nil {
		return "", err
	}
	if len(rows.Values) != 1 || !bytes.Equal(rows.Values[0][0].([]byte), mdJSON(p.Input.Bindings)) {
		return "", errors.New("模型绑定已变化，请重新预览")
	}
	request := p.Request
	if err = b.app.prepareWorkerTasks(ctx, &request); err != nil {
		return "", err
	}
	if !bytes.Equal(mdJSON(request), mdJSON(p.Request)) {
		return "", errors.New("宿主执行配置已变化，请重新预览")
	}
	run, err := b.app.startOrchestration(ctx, p.Request, p.Source)
	if err != nil {
		return "", err
	}
	p.RunID = run.ID
	_, err = db.Execute(ctx, "UPDATE md_records SET data=? WHERE id=?", mdJSON(p), id)
	return run.ID, err
}
func (b *BotService) MDHistory(ctx context.Context) ([]MDPreviewRecord, error) {
	db, err := b.database(ctx)
	if err != nil {
		return nil, err
	}
	if err = mdTables(ctx, db); err != nil {
		return nil, err
	}
	rows, err := db.Query(ctx, "SELECT data FROM md_records WHERE id LIKE 'md_%' ORDER BY rowid DESC LIMIT 50")
	if err != nil {
		return nil, err
	}
	out := []MDPreviewRecord{}
	for _, r := range rows.Values {
		var p MDPreviewRecord
		if err = json.Unmarshal(r[0].([]byte), &p); err != nil {
			return nil, err
		}
		if p.RunID == "" {
			binding, e := db.Query(ctx, "SELECT run FROM bindings WHERE topic=? AND scheduled=0 ORDER BY rowid LIMIT 1", p.ID)
			if e != nil {
				return nil, e
			}
			if len(binding.Values) == 1 {
				p.RunID = binding.Values[0][0].(string)
			}
		}
		out = append(out, p)
	}
	return out, nil
}
func (b *BotService) MDVerificationRead(ctx context.Context, p VerificationOperation) (any, error) {
	var out any
	err := b.app.host.Call(ctx, "execution.verification.read", p, &out)
	return out, err
}
func (b *BotService) MDVerificationDecide(ctx context.Context, p VerificationOperation) (any, error) {
	var out any
	err := b.app.host.Call(ctx, "execution.verification.decide", p, &out)
	return out, err
}
func (b *BotService) MDVerificationRetry(ctx context.Context, p VerificationOperation) (any, error) {
	var out any
	err := b.app.host.Call(ctx, "execution.verification.retry", p, &out)
	return out, err
}
