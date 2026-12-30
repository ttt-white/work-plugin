package desk

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

// Finder does not import the interactive shell's PATH. Execute dws directly,
// never via a shell and never through a command supplied in a received message.
func FindCLI() string {
	name := "dws"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	if path, e := exec.LookPath(name); e == nil && filepath.IsAbs(path) {
		return path
	}
	home, _ := os.UserHomeDir()
	for _, base := range []string{filepath.Join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", filepath.Join(home, "bin")} {
		p := filepath.Join(base, name)
		if filepath.IsAbs(p) {
			if _, e := exec.LookPath(p); e == nil {
				return p
			}
		}
	}
	return ""
}

type obj = map[string]any

func object(value any) obj { m, _ := value.(obj); return m }
func asString(x any) string {
	switch v := x.(type) {
	case string:
		return strings.TrimSpace(v)
	case json.Number:
		return v.String()
	}
	return ""
}
func field(v obj, keys ...string) string {
	for _, key := range keys {
		if t := asString(v[key]); t != "" {
			return t
		}
	}
	return ""
}
func decode(data []byte) any {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	var v any
	if dec.Decode(&v) != nil || dec.Decode(new(any)) != io.EOF {
		return nil
	}
	return v
}
func rows(res any, keys ...string) ([]any, bool) {
	if seq, ok := res.([]any); ok {
		return seq, true
	}
	m := object(res)
	for _, k := range keys {
		if seq, ok := m[k].([]any); ok {
			return seq, true
		}
	}
	return nil, false
}
func unwrap(res any) any {
	for range 3 {
		m := object(res)
		if m == nil {
			break
		}
		if m["result"] != nil {
			res = m["result"]
		} else if m["data"] != nil {
			res = m["data"]
		} else {
			break
		}
	}
	return res
}

// Only categorized diagnostics reach the renderer. In particular, never copy
// CLI stdout, profile data, message text, URLs or credential values to logs.
func problem(raw string) string {
	raw = strings.ToLower(raw)
	has := func(terms ...string) bool {
		for _, term := range terms {
			if strings.Contains(raw, term) {
				return true
			}
		}
		return false
	}
	switch {
	case has("confirmation_required", "需要确认"):
		return "钉钉要求再次确认，请检查当前操作。"
	case has("expired", "unauth", "登录", "profile_not_found", "not_logged_in", "invalid_grant", "token invalid"):
		return "钉钉账号未登录或已过期，请在设置中检查登录或重新授权。"
	case has("permission", "forbidden", "不支持", "无权限", "未开通", "access_denied"):
		return "当前组织未开放此权限，请检查钉钉授权。"
	case has("cooldown", "terminal_hold", "in_flight", "rate_limit", "too many", "频繁"):
		return "当前订阅或接口受限，请稍后再试。"
	case has("unknown command", "unknown flag"):
		return "当前 dws 版本不支持该操作，请更新 dws。"
	case has("connection", "network", "timeout", "deadline", "网络"):
		return "连接钉钉失败，请检查网络后重试。"
	}
	return "钉钉未返回可核验的结果，请检查账号、网络和授权。"
}

type limitedBuffer struct {
	bytes.Buffer
	max int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	n := len(p)
	if b.Len() < b.max {
		b.Buffer.Write(p[:min(n, b.max-b.Len())])
	}
	return n, nil
}
func runJSON(ctx context.Context, cli, profile string, args ...string) (any, error) {
	res, err := commandJSON(ctx, cli, profile, args...)
	if err != nil {
		return nil, err
	}
	return res, nil
}

// Only group and file discovery may consume explicitly marked partial reads.
// Other commands always discard data on failure via runJSON.
func commandJSON(ctx context.Context, cli, profile string, args ...string) (any, error) {
	return commandIn(ctx, cli, profile, "", args...)
}
func commandIn(ctx context.Context, cli, profile, dir string, args ...string) (any, error) {
	if cli == "" {
		return nil, errors.New("未找到 dws，请安装钉钉命令行工具")
	}
	if profile != "" {
		if !real(profile) {
			return nil, errStale
		}
		args = append([]string{"--profile", profile}, args...)
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, cli, append(args, "--format", "json")...)
	cmd.WaitDelay = 2 * time.Second
	cmd.Dir = dir
	stdout, stderr := &limitedBuffer{max: 16 << 20}, &limitedBuffer{max: 32 << 10}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	err := cmd.Run()
	if ctx.Err() != nil {
		return nil, errors.New("请求已超时或被取消")
	}
	value := decode(stdout.Bytes())
	m := object(value)
	res := unwrap(value)
	result := object(res)
	if err != nil || value == nil || m["ok"] == false || m["success"] == false || m["error"] != nil || result["success"] == false || result["ok"] == false {
		return value, errors.New(problem(stderr.String() + " " + stdout.String()))
	}
	return res, nil
}
func (s *Service) connection(account string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return "", e
	}
	if s.loggingIn {
		return "", errBusy
	}
	if !s.connected(account) {
		return "", errors.New("请先在设置中选择已登录的钉钉账号")
	}
	return s.cli, nil
}
func (s *Service) RefreshAccounts(ctx context.Context) error {
	s.mu.Lock()
	s.refresh++
	rev := s.refresh
	cli := s.cli
	if cli == "" {
		cli = FindCLI()
	}
	s.mu.Unlock()
	res, err := runJSON(ctx, cli, "", "profile", "list")
	accounts := []Account{}
	current := []string{}
	if err == nil {
		list, ok := rows(res, "profiles")
		if !ok {
			err = errors.New("无法读取 dws 账号列表")
		}
		for _, x := range list {
			m := object(x)
			id := field(m, "profile")
			corp, user, ok := strings.Cut(id, ":")
			if !ok || !real(id) || corp == "" || user == "" || strings.ContainsAny(id, ",\r\n\x00 \t") || strings.Contains(user, ":") || strings.HasPrefix(id, "-") || first(field(m, "corpId"), corp) != corp || first(field(m, "userId"), user) != user {
				continue
			}
			a := Account{ID: id, Name: first(field(m, "userName"), "钉钉用户"), Org: first(field(m, "corpName"), "个人账号"), Status: field(m, "status"), Current: m["isOrgCurrent"] == true}
			accounts = append(accounts, a)
			if a.Current {
				current = append(current, id)
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing || s.refresh != rev {
		return nil
	}
	s.warning = ""
	s.cli = cli
	if err != nil {
		s.warning = err.Error()
		s.profiles = nil
		return nil
	}
	s.profiles = accounts
	if s.active == local && s.running == nil && s.writing == 0 && len(accounts) > 0 {
		// An explicit local-only choice must survive refresh and relaunch.
		var chosen bool
		if e := s.db.View(func(tx *bolt.Tx) error { chosen = tx.Bucket(meta).Get([]byte("active")) != nil; return nil }); e != nil {
			return e
		}
		if !chosen && len(current) == 1 {
			return s.selectLocked(current[0])
		}
		if !chosen && len(accounts) == 1 {
			return s.selectLocked(accounts[0].ID)
		}
	}
	if len(accounts) == 0 {
		s.warning = "尚未登录，请点击「登录钉钉」完成浏览器授权。"
	} else if real(s.active) && !s.connected(s.active) {
		s.warning = "原账号已退出，请选择其他账号。"
	}
	return nil
}

var highlight = regexp.MustCompile(`(?i)</?(?:em|mark|strong|b|font)(?:\s[^>]*)?>`)

func validCursor(cursor string) bool {
	return len(cursor) <= 4096 && !strings.ContainsAny(cursor, "\x00\r\n")
}

// FindTargets reads one page. The picker follows the next cursor immediately,
// so every page gets its own deadline and previous rows survive interruptions.
func (s *Service) FindTargets(ctx context.Context, account, kind, q, cursor string) (Results, error) {
	out := Results{Items: []Target{}}
	q = strings.TrimSpace(q)
	if len(q) > 240 {
		return out, errors.New("请输入更短的搜索词")
	}
	supplement := kind == "group-common" || kind == "group-conversations" || kind == "group-managed"
	group := kind == "group" || supplement
	if (!group && kind != "sender") || !validCursor(cursor) || (cursor != "" && (!group || kind == "group-managed" || account == demo)) || (supplement && (q != "" || account == demo)) {
		return out, errStale
	}
	if account == demo {
		if kind == "group" {
			out.Items = []Target{{"demo-design", "产品设计组", "示例"}, {"demo-feedback", "客户反馈群", "示例"}}
		} else {
			out.Items = []Target{{"demo:林夏", "林夏", "示例"}, {"demo:顾言", "顾言", "示例"}}
		}
		return out, nil
	}
	cli, e := s.connection(account)
	if e != nil {
		return out, e
	}
	var args []string
	switch {
	case kind == "group-common":
		// The joined-group endpoint omits some new external groups. DingTalk's
		// common-group index uses the nickname of the signed-in profile.
		s.mu.Lock()
		var name string
		for _, a := range s.profiles {
			if a.ID == account {
				name = a.Name
				break
			}
		}
		s.mu.Unlock()
		if name == "" || name == "钉钉用户" || strings.HasPrefix(name, "-") || strings.ContainsAny(name, ",\r\n\x00") {
			return out, errors.New("无法核对当前账号的昵称，未补全共同群聊。")
		}
		args = []string{"chat", "search-common", "--nicks", name, "--limit", "100"}
	case kind == "group-conversations":
		// The projected conversation list drops singleChat. Keep the typed
		// rows so that direct and unknown conversations can never be selected.
		args = []string{"chat", "list-all-conversations", "--limit", "100"}
	case kind == "group-managed":
		args = []string{"chat", "+chat-list-mine"}
	case kind == "group" && q != "":
		args = []string{"chat", "+chat-search", "--query", q, "--limit", "100"}
	case kind == "group":
		args = []string{"chat", "+my-groups", "--limit", "200"}
	case q != "":
		args = []string{"contact", "user", "search", "--query", q}
	default:
		args = []string{"contact", "+friend-list", "--size", "100"}
	}
	if kind == "group" {
		// page-all requests explicit completion evidence even on a short page.
		args = append(args, "--page-all", "--page-limit", "1")
	}
	if cursor != "" {
		args = append(args, "--cursor", cursor)
	}
	data, e := commandJSON(ctx, cli, account, args...)
	if e != nil {
		if !group || data == nil {
			return out, e
		}
		data = partialGroups(data)
		if data == nil {
			return out, e
		}
		out.Warning = e.Error()
	}
	m := object(data)
	out.More = m["hasMore"] == true || m["complete"] == false
	if group {
		if supplement {
			// Raw single-page commands signal exhaustion with hasMore=false.
			// The managed-group shortcut has no pagination parameters.
			if kind == "group-managed" && m != nil && m["hasMore"] == nil {
				m["hasMore"] = false
			}
			if m["complete"] == nil && m["hasMore"] == false {
				m["complete"] = true
			}
		}
		out.groupPage(m, cursor)
	}
	items, ok := rows(data, "groups", "chats", "conversations", "conversationList", "items", "friends", "users", "userList", "contacts", "list", "records")
	if !ok {
		return out, errors.New("未能识别目录返回内容，请更换搜索词或检查 dws 版本")
	}
	found := map[string]bool{}
	for _, item := range items {
		row := object(item)
		var id, name, detail string
		if group {
			typ := strings.ToLower(field(row, "groupType", "conversationType", "type"))
			if row["singleChat"] == true || typ == "p2p" || typ == "direct" || typ == "single_chat" || typ == "single" || row["disbanded"] == true || row["isMember"] == false || row["isJoined"] == false || row["left"] == true {
				continue
			}
			if kind == "group-conversations" && row["singleChat"] != false {
				out.Skipped = true
				continue
			}
			id = field(row, "openConversationId", "conversationId", "open_conversation_id", "conversation_id")
			name = field(row, "name", "title", "conversationName", "groupName", "chatName")
			name = first(highlight.ReplaceAllString(name, ""), id)
			if !validTarget(id, name) {
				// ID-only rows remain selectable even when their label is unusable.
				if !validTarget(id, id) {
					out.Skipped = true
					continue
				}
				name = id
			}
			if n := field(row, "memberCount", "memberNum"); n != "" {
				detail = n + " 人"
			}
		} else {
			employee := object(row["orgEmployeeModel"])
			id = first(field(row, "openDingTalkId", "open_dingtalk_id"), field(employee, "openDingTalkId"))
			name = first(field(row, "alias", "nick", "name", "userName", "orgUserName"), field(employee, "orgUserName", "userName"))
			name = highlight.ReplaceAllString(name, "")
			detail = field(row, "deptName", "departmentName", "corpName")
		}
		if id == "" || name == "" || found[id] {
			continue
		}
		found[id] = true
		out.Items = append(out.Items, Target{ID: id, Name: name, Detail: detail})
	}
	if !group && len(items) > 0 && len(out.Items) == 0 {
		return out, errors.New("未返回可用于监听的稳定标识，请换个搜索词")
	}
	return out, nil
}

func partialGroups(raw any) any {
	root := object(raw)
	for _, candidate := range []obj{root, object(unwrap(raw)), object(root["error"]), object(object(root["error"])["details"])} {
		if part := object(candidate["partialResult"]); part != nil {
			return unwrap(part)
		}
		if candidate["complete"] == false || candidate["partial"] == true {
			if _, ok := rows(candidate, "groups", "chats", "conversations", "conversationList"); ok {
				return candidate
			}
		}
	}
	return nil
}

func (out *Results) groupPage(m obj, cursor string) {
	failures, _ := rows(m, "failures")
	failed := len(failures) != 0 || first(field(m, "failedCount"), "0") != "0" || m["partial"] == true
	out.More = true
	if out.Warning != "" || failed {
		out.Warning = first(out.Warning, "钉钉未能读取完整群列表，请重试。")
		return
	}
	if m["complete"] == true && m["hasMore"] == false && m["truncated"] != true {
		out.More = false
		return
	}
	if next := field(m, "nextCursor"); m["hasMore"] == true && next != "" && next != cursor && validCursor(next) {
		out.NextCursor = next
	}
}

// CheckLogin lets dws refresh only the selected profile. The
// service never needs to read credentials or change the default organization.
func (s *Service) CheckLogin(ctx context.Context, account string) error {
	ctx, release, e := s.hold(ctx, account)
	if e != nil {
		return e
	}
	defer release()
	cli, e := s.connection(account)
	if e != nil {
		return e
	}
	data, err := runJSON(ctx, cli, account, "auth", "status")
	if err != nil {
		return err
	}
	if object(data)["authenticated"] != true {
		return errors.New("钉钉授权需要更新，请点击「登录钉钉」完成浏览器授权。")
	}
	return s.RefreshAccounts(ctx)
}

// Login is invoked only from the explicit browser-login action. Discard the
// command's output. Refresh only the account list after authorization succeeds.
func (s *Service) Login(ctx context.Context, account string, international bool) error {
	s.mu.Lock()
	if s.check(account) != nil || account == demo || s.loggingIn || s.running != nil || s.writing != 0 {
		s.mu.Unlock()
		return errBusy
	}
	cli := s.cli
	if cli == "" {
		s.mu.Unlock()
		return errors.New("未找到 dws，请先安装钉钉命令行工具并刷新账号。")
	}
	s.loggingIn = true
	s.wg.Add(1)
	s.mu.Unlock()
	defer func() { s.mu.Lock(); s.loggingIn = false; s.mu.Unlock(); s.wg.Done() }()
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	stop := context.AfterFunc(s.ctx, cancel)
	defer stop()
	args := []string{"auth", "login", "--format", "json"}
	if international {
		args = append(args, "--intl")
	}
	cmd := exec.CommandContext(ctx, cli, args...)
	cmd.WaitDelay = 2 * time.Second
	cmd.Stderr = io.Discard
	cmd.Stdout = io.Discard
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return errors.New("登录已取消或超时。")
		}
		return errors.New("未完成浏览器授权，请重试或使用终端登录。")
	}
	if err := s.RefreshAccounts(ctx); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.warning != "" {
		return errors.New(s.warning)
	}
	if len(s.profiles) == 0 {
		return errors.New("没有发现已登录账号，请刷新后重试。")
	}
	return nil
}
