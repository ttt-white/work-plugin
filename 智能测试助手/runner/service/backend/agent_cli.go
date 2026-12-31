package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

const agentHelp = appName + ` Agent · 本机测试工作台
  pnpm agent doctor [--json]
  pnpm agent projects list
  pnpm agent search [关键词] [--kind run|case|project|draft] [--status failed] [--project ID]
  pnpm agent cases list [--project ID] [--search 关键词]
  pnpm agent cases get CASE_ID
  pnpm agent drafts submit --file ./cases.json
  pnpm agent drafts list [--project ID]
  pnpm agent run (--project ID | --case ID,ID) [--workers N] [--headless | --browser ego]
  pnpm agent smoke [--headless | --browser ego --project ID]
  pnpm agent runs list [--project ID]
  pnpm agent runs status|stop|diagnose|retry-failed RUN_ID
  pnpm agent runs logs RUN_ID [--follow]
  pnpm agent runs compare RUN_ID BASE_RUN_ID
  pnpm agent runs screenshot RUN_ID --case ID --json
运行可加 --async、--request-id ID。列表可加 --offset N --limit N。所有命令支持 --json。
退出码 0 成功，1 测试失败，2 参数或配置错误，3 权限不足，4 已停止或中断，5 版本或请求冲突。`

func loadDraftFile(path string) ([]draftInput, error) {
	if path == "" {
		return nil, errors.New("请使用 --file 指定草稿 JSON 文件")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errors.New("无法读取草稿文件")
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() > 4<<20 {
		return nil, errors.New("草稿文件须为不超过 4 MB 的普通文件")
	}
	data, err := io.ReadAll(io.LimitReader(f, 4<<20+1))
	if err != nil || len(data) > 4<<20 {
		return nil, errors.New("无法读取草稿文件或超过 4 MB")
	}
	var rows []draftInput
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if dec.Decode(&rows) != nil || dec.Decode(new(any)) != io.EOF {
		return nil, errors.New("请使用草稿 JSON 数组，检查字段名和内容格式，不可提供凭据")
	}
	return rows, nil
}
func agentCLI(c *localClient, args []string, out, errOut io.Writer) int {
	machine := slices.Contains(args, "--json")
	fail := func(err error) int {
		code := errorCode(err)
		if machine {
			_ = json.NewEncoder(out).Encode(agentReply{"error": err.Error(), "exitCode": code})
		} else {
			fmt.Fprintln(errOut, err)
		}
		return code
	}
	if len(args) == 0 || slices.Contains(args, "--help") || args[0] == "help" {
		if machine {
			_ = json.NewEncoder(out).Encode(agentReply{"help": agentHelp})
		} else {
			fmt.Fprintln(out, agentHelp)
		}
		return 0
	}
	var in agentInput
	cmd := args[0]
	args = args[1:]
	if slices.Contains([]string{"cases", "projects", "drafts", "runs"}, cmd) && len(args) > 0 {
		cmd += " " + args[0]
		args = args[1:]
	}
	op := map[string]string{"search": "search_workbench", "doctor": "get_environment", "projects list": "list_projects", "cases list": "list_cases", "cases get": "get_case", "drafts list": "list_drafts", "drafts submit": "submit_draft", "run": "run_tests", "smoke": "run_smoke", "runs list": "list_runs", "runs status": "get_run", "runs stop": "stop_run", "runs logs": "get_run_logs", "runs retry-failed": "retry_failed", "runs diagnose": "diagnose_run", "runs compare": "compare_runs", "runs screenshot": "get_screenshot"}[cmd]
	if op == "" {
		return fail(errors.New("未知命令，请查看 pnpm agent --help"))
	}
	in.Op = op
	take := func() string {
		if len(args) < 1 || strings.HasPrefix(args[0], "-") {
			return ""
		}
		v := args[0]
		args = args[1:]
		return v
	}
	if op == "search_workbench" {
		in.Query = take()
	}
	if op == "get_case" {
		in.CaseID = take()
		if in.CaseID == "" {
			return fail(errors.New("请指定用例 ID"))
		}
	}
	if strings.HasPrefix(cmd, "runs ") && op != "list_runs" {
		in.RunID = take()
		if in.RunID == "" {
			return fail(errors.New("请指定批次 ID"))
		}
	}
	if op == "compare_runs" {
		in.BaseID = take()
		if in.BaseID == "" {
			return fail(errors.New("请指定基准批次 ID"))
		}
	}
	flags := flag.NewFlagSet(cmd, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.BoolVar(&machine, "json", machine, "")
	var async, follow bool
	var file string
	start := op == "run_tests" || op == "run_smoke" || op == "retry_failed"
	if start {
		flags.BoolVar(&async, "async", false, "")
		flags.StringVar(&in.RequestID, "request-id", "", "")
	}
	if op == "run_tests" || op == "run_smoke" {
		flags.BoolVar(&in.Headless, "headless", false, "")
		flags.StringVar(&in.Browser, "browser", "chromium", "")
	}
	if op == "run_tests" {
		flags.Func("case", "", func(value string) error {
			for _, id := range strings.Split(value, ",") {
				if strings.TrimSpace(id) == "" {
					return errors.New("缺少用例 ID")
				}
				in.CaseIDs = append(in.CaseIDs, strings.TrimSpace(id))
			}
			return nil
		})
		flags.Func("workers", "", func(value string) error {
			n, e := strconv.Atoi(value)
			if e != nil || n < 1 {
				return errors.New("并行数应为正整数")
			}
			in.Workers = n
			return nil
		})
	}
	if op == "search_workbench" {
		flags.StringVar(&in.Kind, "kind", "", "")
		flags.StringVar(&in.Status, "status", "", "")
	}
	if slices.Contains([]string{"run_tests", "run_smoke", "list_cases", "list_drafts", "list_runs", "search_workbench"}, op) {
		flags.StringVar(&in.ProjectID, "project", "", "")
	}
	if strings.HasPrefix(op, "list_") || op == "get_run_logs" || op == "search_workbench" {
		flags.IntVar(&in.Limit, "limit", 0, "")
		flags.IntVar(&in.Offset, "offset", 0, "")
	}
	if op == "list_cases" {
		flags.StringVar(&in.Search, "search", "", "")
	}
	if op == "get_screenshot" {
		flags.StringVar(&in.CaseID, "case", "", "")
	}
	if op == "get_run_logs" {
		flags.BoolVar(&follow, "follow", false, "")
	}
	if op == "submit_draft" {
		flags.StringVar(&file, "file", "", "")
	}
	if flags.Parse(args) != nil || flags.NArg() != 0 {
		return fail(errors.New("参数无效，请查看 pnpm agent --help"))
	}
	if op == "submit_draft" {
		items, e := loadDraftFile(file)
		if e != nil {
			return fail(e)
		}
		in.Drafts = items
	}
	if op == "get_screenshot" && (!machine || in.CaseID == "") {
		return fail(errors.New("请指定 --case ID --json，截图将以 data URL 返回"))
	}
	printResult := func(data agentReply) {
		if machine {
			_ = json.NewEncoder(out).Encode(data)
			return
		}
		if data["logs"] != nil {
			for _, raw := range data["logs"].([]any) {
				line := raw.(map[string]any)
				fmt.Fprintf(out, "[%v] 第 %v 步 · %v\n", line["caseId"], line["step"], line["text"])
			}
			return
		}
		if raw, ok := data["counts"].(map[string]any); ok {
			fmt.Fprintf(out, "批次 %v · %v · 通过 %v · 失败 %v · 等待 %v · 耗时 %v ms\n", data["runId"], statusName(fmt.Sprint(data["status"])), raw["passed"], raw["failed"], raw["pending"], data["duration"])
			return
		}
		enc := json.NewEncoder(out)
		enc.SetIndent("", "  ")
		_ = enc.Encode(data)
	}
	result, err := c.agentCall("cli", in)
	if err != nil {
		return fail(err)
	}
	if start && !async {
		id := result["runId"].(string)
		if !machine {
			fmt.Fprintln(out, "已提交", id, "· 断开连接后继续运行")
		}
		for !complete(Run{Status: fmt.Sprint(result["status"])}) {
			time.Sleep(500 * time.Millisecond)
			result, err = c.agentCall("cli", agentInput{Op: "get_run", RunID: id})
			if err != nil {
				return fail(err)
			}
		}
		printResult(result)
		switch result["status"] {
		case "passed":
			return 0
		case "canceled", "interrupted":
			return 4
		default:
			return 1
		}
	}
	for {
		// Skip idle log polls. Emit the terminal page even when it is empty
		// so NDJSON consumers learn the final status.
		if !follow || int(result["nextOffset"].(float64)) > in.Offset || complete(Run{Status: fmt.Sprint(result["status"])}) {
			printResult(result)
		}
		if !follow {
			return 0
		}
		if result["hasMore"] != true {
			if complete(Run{Status: fmt.Sprint(result["status"])}) {
				return 0
			}
			time.Sleep(500 * time.Millisecond)
		}
		in.Offset = int(result["nextOffset"].(float64))
		result, err = c.agentCall("cli", in)
		if err != nil {
			return fail(err)
		}
	}
}
