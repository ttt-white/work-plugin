package main

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

type SourceHit struct {
	FolderID string `json:"folderID"`
	Alias    string `json:"alias"`
	Path     string `json:"path"`
	Line     int    `json:"line"`
	Symbol   string `json:"symbol,omitempty"`
	Strength string `json:"strength"`
	Reason   string `json:"reason"`
	Checksum string `json:"checksum"`
}
type sourceTerm struct {
	value, kind string
	weight      int
}
type sourceTrace struct {
	file string
	line int
}
type sourceQuery struct {
	terms                              []sourceTerm
	trace                              []sourceTrace
	method, status, fact, advice, skip string
}

// Only conventional machine error identifiers are useful here. Never index
// a response message, arbitrary data, account identifier or numeric value.
var businessCode = regexp.MustCompile(`^(?:[A-Z][A-Z0-9]{0,15}(?:[_-][A-Z0-9]{2,18}){1,4}|E[0-9]{4,8})$`)

func sourceBusinessCode(data []byte, secret string) string {
	if len(data) > 64<<10 {
		return ""
	}
	var v struct {
		Code, ErrorCode, Error json.RawMessage
		SnakeCode              json.RawMessage `json:"error_code"`
	}
	if json.Unmarshal(data, &v) != nil {
		return ""
	}
	var nested struct{ Code json.RawMessage }
	_ = json.Unmarshal(v.Error, &nested)
	for _, field := range []json.RawMessage{v.ErrorCode, v.SnakeCode, nested.Code, v.Code, v.Error} {
		var code string
		if len(field) > 44 || json.Unmarshal(field, &code) != nil || !businessCode.MatchString(code) || privateName.MatchString(code) || privateLine.MatchString(code) || mask(code) != code || secret != "" && strings.Contains(code, secret) {
			continue
		}
		return code
	}
	return ""
}

var sourceStack = regexp.MustCompile(`(?i)([\pL\d_.$-]+\.(?:[cm]?[jt]sx?|vue|svelte|java|kt|go|rb|php|py|cs|rs|cpp|swift|dart)):(\d{1,7})(?::\d+)?`)
var sourceQuoted = regexp.MustCompile(`["'“「‘【]([^"'”」’】\r\n]{2,100})["'”」’】]`)
var sourceWords = regexp.MustCompile(`[A-Za-z_$][A-Za-z0-9_$-]{3,79}|[\p{Han}]{2,40}`)
var sourceSelector = regexp.MustCompile(`(?:#|\.|testid[\s=:"']+)([a-zA-Z_][\w-]{3,80})`)
var sourceRoute = regexp.MustCompile(`^(?:/[\pL\d._~-]+)+/?$`)
var sourceOpaqueSegment = regexp.MustCompile(`(?i)^(?:[a-f0-9]{16,}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$`)
var sourceStop = strings.Fields("error failed test typeerror referenceerror assertionerror syntaxerror undefined null true false expected received actual timeout waiting wait locator visible hidden element button input value have page click status message http https request response time javascript expect data getbyrole getbytext getbytestid innertext title text locate strict mode violation resolved elements found missing undefined cannot reading read property properties null object function anonymous promise throw script count role name called value tobevisible tohavevalue tohavecount tocontaintext tohavetext 已隐藏 已隐藏敏感内容 失败 超时 页面 验证 检查 打开 点击 断言 输入 定位 请求 接口 脚本 元素 按钮 文本 字段存在 字段值相等 未找到字段 字段的值或类型与预期不符 状态码 返回 实际返回 预期 等待 找不到元素 未找到 发生错误 加载 选择 操作 不是有效 测试失败 请查看报告 运行失败")
var sourceChineseAction = regexp.MustCompile(`^(?:请|验证|点击|检查|确认|断言|应该|应当|预期|显示|选择|页面|出现|包含|存在|等待|未找到|找不到|元素|按钮|文本|实际)+|(?:按钮|可见|不可见|元素|文本)$`)

func (q *sourceQuery) add(s, kind string, weight int) {
	s = strings.ToLower(strings.TrimSpace(s))
	if len(s) < 3 || len(s) > 200 || len(q.terms) >= 28 || utf8.RuneCountInString(s) < 2 || slices.Contains(sourceStop, s) || strings.Contains(s, "已隐藏") || strings.Contains(s, "本机路径") || strings.Contains(s, "邮箱") || privateLine.MatchString(s) {
		return
	}
	if _, err := strconv.ParseFloat(s, 64); err == nil {
		return
	}
	for i, t := range q.terms {
		if t.value == s {
			if t.weight < weight {
				q.terms[i] = sourceTerm{s, kind, weight}
			}
			return
		}
	}
	q.terms = append(q.terms, sourceTerm{s, kind, weight})
}
func (q *sourceQuery) request(method, path string, status int, elapsed int64) {
	if !slices.Contains(apiMethods, method) {
		return
	}
	q.method = strings.ToLower(method)
	if status > 0 {
		q.status = strconv.Itoa(status)
	}
	if u, err := url.Parse(path); err == nil {
		path = u.Path
	} else {
		path = ""
	}
	if len(path) > 240 || privateLine.MatchString(path) {
		path = ""
	}
	var parts []string
	for part := range strings.SplitSeq(path, "/") {
		if part == "" {
			continue
		}
		if !sourceRoute.MatchString("/"+part) || len(part) > 48 || part == "." || part == ".." || sourceOpaqueSegment.MatchString(part) || mask(part) != part {
			parts = append(parts, "{参数}")
			continue
		}
		if _, e := strconv.ParseInt(part, 10, 64); e == nil {
			parts = append(parts, "{参数}")
			continue
		}
		parts = append(parts, part)
	}
	route := "/" + strings.Join(parts, "/")
	for segment := range strings.SplitSeq(route, "{参数}") {
		part := strings.Trim(segment, "/")
		if part == "" || part == "api" || part == "v1" || part == "v2" || part == "api/v1" || part == "api/v2" {
			continue
		}
		weight := 85
		if status >= 500 || status == 401 || status == 403 {
			// A failing request plus its exact route is stronger evidence than
			// the visible button and label for the same user interaction.
			weight = 128
		}
		q.add("/"+part, "请求路径", weight)
		if p := strings.Split(part, "/"); len(p) > 1 {
			q.add("/"+strings.Join(p[len(p)-2:], "/"), "路径片段", 54)
			if len(p[len(p)-1]) >= 4 {
				q.add("/"+p[len(p)-1], "路由末段", 28)
			}
			if len(p[len(p)-2]) >= 4 {
				q.add(p[len(p)-2], "路由资源", 18)
			}
		}
	}
	label := method + " " + route
	if status > 0 {
		label += " · HTTP " + q.status
	}
	if elapsed > 0 {
		label += fmt.Sprintf(" · %d ms", elapsed)
	}
	q.fact += " · " + label
}
func sourceEvidence(c CaseResult, batchError string) sourceQuery {
	kind, advice := classify(c, batchError)
	q := sourceQuery{fact: kind + "失败", advice: advice}
	step := c.failedStep()
	if step != nil {
		q.fact += fmt.Sprintf(" · 第 %d 步", c.FailedStep)
	}
	skipCategory := slices.Contains([]string{"模型", "规划上限", "请求配置", "网络异常", "登录", "响应过大"}, kind)
	missingCredential := kind == "接口认证" && (c.API == nil || c.API.Status == 0) || strings.Contains(c.Error, "钥匙串") || strings.Contains(c.Error, "凭据管理器")
	runtimeError := strings.Contains(c.Error+batchError, "[RUNTIME_") || strings.Contains(c.Error, "net::ERR_") || c.Error == "测试未正常完成"
	switch {
	case skipCategory || missingCredential || runtimeError:
		q.skip = "现有证据指向执行环境或测试配置，未检索业务源码。"
		return q
	case c.API != nil:
		q.request(c.API.Method, c.API.URL, c.API.Status, c.API.Elapsed)
		q.add(c.API.sourceCode, "业务错误码", 110)
		if step != nil {
			if assertion, field, ok := strings.Cut(step.Text, " · "); ok && (assertion == "字段存在" || assertion == "字段值相等") {
				field = cleanSourceText(field, 180)
				q.add(field, "断言字段路径", 78)
				parts := sourceWords.FindAllString(field, -1)
				if len(parts) > 0 {
					q.add(parts[len(parts)-1], "断言字段", 65)
				}
				q.fact += " · " + assertion + " · " + field
			}
		}
	case c.Capture != nil && step != nil:
		var best *ObservedCall
		for i := range c.Capture.Calls {
			call := &c.Capture.Calls[i]
			if !call.valid() || call.Step < 1 || call.Step > c.FailedStep || call.Step < c.FailedStep-1 {
				continue
			}
			if !call.Failed && call.Status < 400 && !(kind == "超时" && call.Elapsed >= 1000) {
				continue
			}
			if best == nil || call.Step > best.Step || call.Step == best.Step && call.At > best.At {
				best = call
			}
		}
		if best != nil {
			q.request(best.Method, best.Path, best.Status, best.Elapsed)
		}
	}
	switch {
	case q.status == "401" || q.status == "403":
		q.advice = "核对目标环境与认证配置，再检查接口权限和拦截逻辑。"
	case strings.HasPrefix(q.status, "5"):
		q.advice = "检查关联接口的请求处理和异常分支，结合服务端日志确认。"
	case kind == "接口断言":
		q.advice = "对照断言字段检查返回对象、序列化和字段映射。"
	case kind == "定位":
		q.advice = "核对实际选择器、控件名称、条件渲染与可见时机。"
	case kind == "超时":
		q.advice = "对照关联请求耗时，核对异步加载和等待条件。"
	}
	if c.Mode != "api" {
		raw := sourceClip(c.Error, 2000)
		if step != nil {
			raw += "\n" + sourceClip(step.Error, 1000) + "\n" + sourceClip(step.Text, 1000)
		}
		for _, m := range sourceStack.FindAllStringSubmatch(raw, 5) {
			line, _ := strconv.Atoi(m[2])
			if line > 0 {
				q.trace = append(q.trace, sourceTrace{strings.ToLower(m[1]), line})
			}
		}
		for line := range strings.Lines(raw) {
			line = cleanSourceText(line, 1500)
			if strings.Contains(line, "[已隐藏") || strings.Contains(line, "[本机路径]") {
				continue
			}
			for _, m := range sourceQuoted.FindAllStringSubmatch(line, 8) {
				q.add(m[1], "控件或错误文本", 68)
			}
			for _, m := range sourceSelector.FindAllStringSubmatch(line, 8) {
				q.add(m[1], "选择器或方法", 57)
			}
			for _, part := range sourceWords.FindAllString(line, 20) {
				word := sourceChineseAction.ReplaceAllString(part, "")
				if word == "" {
					continue
				}
				if word[0] >= 128 {
					q.add(word, "步骤文案", 58)
				} else if strings.ContainsAny(word, "-_") || strings.ToUpper(word) == word || strings.ToLower(word[1:]) != word[1:] {
					q.add(word, "标识或错误码", 54)
				} else {
					q.add(word, "错误关键词", 22)
				}
			}
		}
	}
	if len(q.terms) == 0 && len(q.trace) == 0 {
		q.skip = "定位信息不足，未提取到可用于检索的路径、字段、文案或堆栈。"
	}
	return q
}

var sourceFunction = regexp.MustCompile(`(?:\b(?:func|function|def|fn|fun|class)\s+(?:\([^)]*\)\s*)?|\b(?:const|let|var)\s+)([\pL_$][\w$]*)|(?:^|\s)([\pL_$][\w$]*)\s*\([^;{}]*\)\s*(?:throws\b[^{]*)?\{`)
var sourceMethod = regexp.MustCompile(`(?i)(?:\.|@|\b)(get|post|put|delete|patch|options|head)(?:mapping)?\s*\(`)
var sourceTestPath = regexp.MustCompile(`(^|[/._-])(tests?|spec|fixtures?|mocks?|e2e|examples?)([/._-]|$)`)

func sourceSymbol(lines []string, line int) string {
	for i := line - 1; i >= 0 && i >= line-20; i-- {
		if len(lines[i]) > 800 || privateLine.MatchString(lines[i]) {
			continue
		}
		m := sourceFunction.FindStringSubmatch(lines[i])
		if m == nil {
			continue
		}
		name := cmp.Or(m[1], m[2])
		if strings.HasPrefix(m[0], "const ") || strings.HasPrefix(m[0], "let ") || strings.HasPrefix(m[0], "var ") {
			if !strings.Contains(lines[i], "=>") && !strings.Contains(lines[i], "function") {
				continue
			}
		}
		if !slices.Contains([]string{"if", "for", "switch", "catch", "while", "return"}, name) && len(name) <= 90 && mask(name) == name {
			return name
		}
	}
	return ""
}

type sourceCandidate struct {
	hit   SourceHit
	score int
}

func rankSource(a, b sourceCandidate) int {
	return cmp.Or(cmp.Compare(b.score, a.score), strings.Compare(a.hit.Alias, b.hit.Alias), strings.Compare(a.hit.Path, b.hit.Path), cmp.Compare(a.hit.Line, b.hit.Line))
}

// A prefix such as /orders must not count as an exact match for /orders-old
// or /ordersArchive. Treat a child route as independent unless the original
// request contained a parameter boundary.
func (t sourceTerm) onLine(line string) bool {
	if !strings.HasPrefix(t.value, "/") {
		return strings.Contains(line, t.value)
	}
	for {
		_, tail, ok := strings.Cut(line, t.value)
		if !ok {
			return false
		}
		if len(tail) == 0 || strings.ContainsRune(" \t\n\r\"'`?&#),;]}", rune(tail[0])) ||
			len(tail) > 1 && tail[0] == '/' && strings.ContainsRune(":{$<\"'`", rune(tail[1])) {
			return true
		}
		line = tail
	}
}
func (q sourceQuery) match(file *sourceFile, folder SourceFolder) sourceCandidate {
	lowerName := strings.ToLower(filepath.Base(file.path))
	var target int
	for _, trace := range q.trace {
		if lowerName == trace.file {
			target = trace.line
			break
		}
	}
	terms := make([]sourceTerm, 0, len(q.terms))
	for _, t := range q.terms {
		if strings.Contains(file.text, t.value) {
			terms = append(terms, t)
		}
	}
	if target == 0 && len(terms) == 0 {
		return sourceCandidate{}
	}
	best := sourceCandidate{}
	n := 0
	for line := range strings.Lines(file.text) {
		n++
		if len(line) > 3000 {
			continue
		}
		score := 0
		var why []string
		if n == target {
			score = 200
			why = append(why, "异常堆栈文件名及行号")
		}
		for _, t := range terms {
			if !t.onLine(line) || slices.Contains(why, t.kind) {
				continue
			}
			if t.kind == "路径片段" && slices.Contains(why, "请求路径") || t.kind == "路由末段" && (slices.Contains(why, "请求路径") || slices.Contains(why, "路径片段")) {
				continue
			}
			score += t.weight
			why = append(why, t.kind)
		}
		// A generic resource name or an isolated English word and HTTP method
		// cannot independently establish a route match.
		if score < 28 {
			continue
		}
		if q.method != "" {
			if method := sourceMethod.FindStringSubmatch(line); method != nil {
				if method[1] == q.method {
					score += 22
					why = append(why, "请求方法")
				} else {
					score -= 46
				}
			}
		}
		if q.status != "" && strings.Contains(line, q.status) {
			score += 10
			why = append(why, "状态码")
		}
		if score < 40 || score <= best.score || privateLine.MatchString(line) {
			continue
		}
		best = sourceCandidate{hit: SourceHit{FolderID: folder.ID, Alias: folder.Alias, Path: file.path, Line: n, Checksum: file.checksum, Reason: "匹配" + strings.Join(why, "、")}, score: score}
	}
	if sourceTestPath.MatchString(strings.ToLower(file.path)) {
		best.score -= 24
	}
	if best.score < 40 {
		return sourceCandidate{}
	}
	best.hit.Strength = "中"
	if best.score >= 85 {
		best.hit.Strength = "高"
	}
	return best
}

type sourceScan struct {
	version SourceVersion
	index   *sourceIndex
	folder  SourceFolder
}

func (q sourceQuery) search(ctx context.Context, scans []sourceScan) ([]SourceHit, bool) {
	var candidates []sourceCandidate
	partial := false
	for _, scan := range scans {
		if scan.index == nil {
			partial = true
			continue
		}
		partial = partial || scan.index.partial
		for _, file := range scan.index.files {
			if ctx.Err() != nil {
				partial = true
				break
			}
			hit := q.match(file, scan.folder)
			if hit.score == 0 {
				continue
			}
			i, _ := slices.BinarySearchFunc(candidates, hit, rankSource)
			if i < 10 {
				candidates = slices.Insert(candidates, i, hit)
				if len(candidates) > 10 {
					candidates = candidates[:10]
				}
			}
		}
	}
	results := []SourceHit{}
	for _, candidate := range candidates {
		if ctx.Err() != nil {
			partial = true
			break
		}
		hit := candidate.hit
		i := slices.IndexFunc(scans, func(s sourceScan) bool { return s.folder.ID == hit.FolderID })
		root, e := scans[i].folder.open()
		if e != nil {
			partial = true
			continue
		}
		data, sum, e := readSource(root, hit.Path)
		root.Close()
		if e != nil || sum != hit.Checksum {
			partial = true
			continue
		}
		lines := strings.Split(string(data), "\n")
		hit.Symbol = sourceSymbol(lines, hit.Line)
		if (hit.Symbol == "" || strings.HasPrefix(strings.TrimSpace(lines[hit.Line-1]), "@")) && hit.Line < len(lines) {
			hit.Symbol = sourceSymbol(lines, hit.Line+1)
		}
		results = append(results, hit)
		if len(results) == 5 {
			break
		}
	}
	return results, partial
}
