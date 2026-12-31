package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"example.com/test/e2e"
)

// A long-lived service must not substitute the shell environment of its first
// caller for the current e2e invocation. The private request carries only the
// documented overrides, including explicit empty values, never a full environ.
type cliEnvironment map[string]string

const planningKey = "MIDSCENE_REPLANNING_CYCLE_LIMIT"

var modelKeys = []string{"MIDSCENE_MODEL_NAME", "MIDSCENE_MODEL_BASE_URL", "MIDSCENE_MODEL_API_KEY", "MIDSCENE_MODEL_PROTOCOL", "MIDSCENE_MODEL_FAMILY", planningKey}

func cliOverrides() cliEnvironment {
	values := cliEnvironment{}
	for _, k := range modelKeys {
		if v, ok := os.LookupEnv(k); ok {
			values[k] = v
		}
	}
	return values
}

func envKey(entry string) string {
	key, _, _ := strings.Cut(entry, "=")
	if runtime.GOOS == "windows" {
		return strings.ToUpper(key)
	}
	return key
}

func (env cliEnvironment) apply(base []string) []string {
	if env == nil {
		return base
	}
	values := slices.DeleteFunc(base, func(entry string) bool {
		return slices.Contains(modelKeys, envKey(entry))
	})
	for _, key := range modelKeys {
		if v, ok := env[key]; ok {
			values = append(values, key+"="+v)
		}
	}
	return values
}

func (w *Workbench) cli(args []string) error {
	return (&Desktop{client: &localClient{root: w.root, home: w.home, direct: w}}).cli(args)
}
func (d *Desktop) cli(args []string) error {
	d.client.e2e = true
	var files []TestCase
	flags := flag.NewFlagSet("pnpm e2e", flag.ContinueOnError)
	suiteFlag := flags.String("suite", "", "按名称或 ID 执行已保存的网页套件")
	environment := flags.String("environment", "", "按名称或 ID 选择环境，original 使用原址")
	output := flags.String("output-dir", "", "将 JUnit XML 和脱敏 JSON 摘要写入指定目录")
	var workers int
	flags.Func("workers", "同时执行的用例数（正整数，Chromium 默认 1，ego lite 默认 4）", func(value string) error {
		n, err := strconv.Atoi(value)
		if err != nil || n < 1 {
			return errors.New("并发数应为正整数")
		}
		workers = n
		return nil
	})
	browser := flags.String("browser", "chromium", "浏览器引擎 chromium 或 ego（ego lite 使用当前配置，仅可视化）")
	headless := flags.Bool("headless", false, "使用 1920×1080 无头模式")
	smoke := flags.Bool("smoke", false, "仅运行无需密钥的本地浏览器自检")
	mode := flags.String("mode", "", "本次强制使用 ai、script 或 yaml 执行，不更改已保存的用例")
	var yamlFiles []string
	flags.Func("yaml", "直接执行本地 Midscene YAML 文件，可重复传入并搭配 --workers，不写入用例库", func(path string) error {
		if strings.TrimSpace(path) == "" {
			return errors.New("请提供 YAML 文件路径")
		}
		yamlFiles = append(yamlFiles, path)
		return nil
	})
	target := flags.String("url", "", "YAML 未提供 web.url 时使用的目标网址")
	model := flags.String("model", "", "本次使用 env、模型 ID 或 供应商ID:模型ID")
	check := flags.Bool("check-model", false, "仅调用模型检测连通、视觉和定位能力，可能产生费用")
	list := flags.Bool("list", false, "列出已保存的用例和模型")
	var ids []string
	flags.Func("case", "用例 ID，可重复传入或用逗号分隔", func(s string) error {
		for _, id := range strings.Split(s, ",") {
			ids = append(ids, strings.TrimSpace(id))
		}
		return nil
	})
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("参数无效，请运行 pnpm e2e --help")
	}
	explicitBrowser := false
	flags.Visit(func(f *flag.Flag) {
		if f.Name == "browser" || f.Name == "headless" {
			explicitBrowser = true
		}
	})
	if *suiteFlag != "" && (*smoke || *list || *check || len(ids) > 0 || len(yamlFiles) > 0 || *mode != "" || *target != "") {
		return errors.New("--suite 不能与用例、自检、列表或模式覆盖同时使用")
	}
	if *environment != "" && (*smoke || *list || *check || len(yamlFiles) > 0) {
		return errors.New("--environment 仅用于已保存的网页用例或套件")
	}
	if *output != "" && (*list || *check) {
		return errors.New("--output-dir 仅适用于测试批次")
	}
	browserMode := "headed"
	switch *browser {
	case "chromium":
		if *headless {
			browserMode = "headless"
		}
	case "ego", "ego-lite":
		if *headless {
			return errors.New("ego lite 仅支持可视化，请去掉 --headless 或改用 Chromium")
		}
		browserMode = "ego"
	default:
		return errors.New("--browser 仅支持 chromium 或 ego")
	}
	if len(yamlFiles) > 0 {
		if *smoke || *list || *check || len(ids) > 0 || (*mode != "" && *mode != "yaml") {
			return errors.New("--yaml 仅可与 --url、--browser、--headless、--model、--workers 或 --mode yaml 搭配")
		}
		for _, path := range yamlFiles {
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if len(data) > 512*1024 || strings.TrimSpace(string(data)) == "" {
				return fmt.Errorf("%s 为空或超过 512 KB", filepath.Base(path))
			}
			absolute, err := filepath.Abs(path)
			if err != nil {
				return err
			}
			id := "yaml-path-" + digest(absolute)[:24]
			if slices.Contains(ids, id) {
				return errors.New("同一个 YAML 文件不能重复提交")
			}
			files = append(files, TestCase{ID: id, Name: filepath.Base(path), Mode: "yaml", URL: *target, YAML: string(data)})
			ids = append(ids, id)
		}
	} else if *target != "" {
		return errors.New("--url 仅用于 --yaml 文件")
	}
	if *mode != "" {
		if *mode != "ai" && *mode != "script" && *mode != "yaml" {
			return errors.New("--mode 仅支持 ai、script 或 yaml")
		}
		if *smoke || *check || *list {
			return errors.New("--mode 只适用于用例执行")
		}

	}
	// Source directory grants are exclusive to the desktop editor.
	s, err := localCall[Workspace](d.client, "library", desktopArgs{})
	if err != nil {
		return err
	}
	if *list {
		for _, c := range s.Cases {
			fmt.Printf("%s  %s  [%s]\n", c.ID, c.Name, c.Mode)
		}
		for _, suite := range s.Suites {
			if !suite.Flow && suite.Browser != "api" {
				fmt.Printf("%s  %s  [网页套件]\n", suite.ID, suite.Name)
			}
		}
		for _, env := range s.Environments {
			fmt.Printf("%s  %s  [环境]\n", env.ID, env.Name)
		}
		fmt.Println("当前模型", s.Selected)
		for _, p := range s.Providers {
			for _, m := range p.Models {
				fmt.Printf("%s:%s  %s\n", p.ID, m.ID, p.Name)
			}
		}
		return nil
	}
	if *check {
		if *smoke || len(ids) > 0 {
			return errors.New("检测模型时不能同时运行自检或用例")
		}
		ref := *model
		if ref == "" {
			ref = s.Selected
		}
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		fmt.Println("正在检测模型能力，可能产生费用")
		var results []Check
		if ref == "env" {
			err = d.client.call(ctx, "checkEnvironment", desktopArgs{Options: launchOptions{CLIEnv: cliOverrides()}}, &results)
		} else {
			p, m, e := s.model(ref)
			if e != nil {
				return e
			}
			results, err = d.CheckModel(ctx, p, "", m)
		}
		if err != nil {
			return err
		}
		names := map[string]string{"text": "接口连通", "vision": "视觉理解", "aiLocate": "元素定位"}
		passed := true
		for _, result := range results {
			state := "通过"
			if !result.Passed {
				state = "失败 " + result.Message
				passed = false
			}
			fmt.Printf("%s · %s · %d ms\n", names[result.Name], state, result.Duration)
		}
		if !passed {
			return errors.New("模型能力检测未全部通过")
		}
		return nil
	}
	if *smoke && (len(ids) > 0 || *model != "") {
		return errors.New("浏览器自检无需指定模型或用例")
	}
	suiteID, envID, err := resolveCLIPresets(s, *suiteFlag, *environment)
	if err != nil {
		return err
	}
	if suiteID != "" && !explicitBrowser {
		browserMode = ""
	}
	if !*smoke && suiteID == "" && len(ids) == 0 {
		var builtin []TestCase
		if err := json.Unmarshal(e2e.Examples, &builtin); err != nil {
			return err
		}
		for _, e := range builtin {
			if slices.ContainsFunc(s.Cases, func(c TestCase) bool { return c.ID == e.ID }) {
				ids = append(ids, e.ID)
			}
		}
	}
	if workers == 0 && suiteID == "" {
		if browserMode == "ego" {
			workers = 4
		} else {
			workers = 1
		}
	}
	interrupts := make(chan os.Signal, 1)
	signal.Notify(interrupts, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(interrupts)
	if *output != "" {
		if err = os.MkdirAll(*output, 0700); err != nil {
			return err
		}
		for _, name := range []string{"junit.xml", "summary.json"} {
			if info, e := os.Lstat(filepath.Join(*output, name)); e == nil && !info.Mode().IsRegular() {
				return errors.New("报告目标不是普通文件")
			}
		}
		tmp, e := privateTempFile(*output)
		if e != nil {
			return e
		}
		tmp.Close()
		os.Remove(tmp.Name())
	}
	opts := launchOptions{SuiteID: suiteID, EnvironmentID: envID, Source: "e2e", IDs: ids, Files: files, Mode: *mode, Model: *model, Browser: browserMode, Smoke: *smoke, Workers: workers}
	if !*smoke && *mode != "script" {
		opts.CLIEnv = cliOverrides()
	}
	r, err := localCall[Run](d.client, "start", desktopArgs{Options: opts})
	if err != nil {
		return err
	}
	if r.Browser == "ego" && r.Workers > 1 {
		fmt.Printf("ego lite · %d 个独立空间并行，同一站点可能共享登录状态和数据\n", r.Workers)
	} else if r.Workers > 1 {
		fmt.Printf("并行运行 · 最多同时执行 %d 条用例\n", r.Workers)
	}
	fmt.Println("批次", r.ID)
	seen := make(map[string]int)
	for {
		for _, c := range r.Cases {
			for _, step := range c.Steps[seen[c.ID]:] {
				fmt.Printf("[%s] %s\n", c.Name, step.Text)
			}
			seen[c.ID] = len(c.Steps)
		}
		if complete(r) {
			break
		}
		select {
		case <-interrupts:
			_ = d.StopRun(r.ID)
		case <-time.After(250 * time.Millisecond):
		}
		r, err = localCall[Run](d.client, "run", desktopArgs{ID: r.ID})
		if err != nil {
			return err
		}
	}
	for _, c := range r.Cases {
		fmt.Printf("[%s] %s %s\n", c.Name, statusName(c.Status), c.Error)
	}
	dir := filepath.Join(d.client.home, "runs", r.ID)
	counts := map[string]int{}
	for _, c := range r.Cases {
		counts[c.Status]++
	}
	fmt.Printf("通过 %d · 失败 %d · 停止 %d · 耗时 %.2f 秒\n", counts["passed"], counts["failed"], counts["canceled"], float64(r.Duration)/1000)
	if r.Report {
		fmt.Println("测试报告", filepath.Join(dir, "index.html"))
	}
	if r.Replay {
		fmt.Println("Midscene 回放", filepath.Join(dir, "midscene.html"))
	}
	if *output != "" {
		if err = exportCLIReports(r, *output); err != nil {
			return err
		}
		fmt.Println("已导出 JUnit 和 JSON 摘要", *output)
	}
	if r.Error != "" {
		return fmt.Errorf("%w · %s", errTestBatch, r.Error)
	}
	if r.Status != "passed" {
		return fmt.Errorf("%w · %s", errTestBatch, statusName(r.Status))
	}
	return nil
}

var errTestBatch = errors.New("测试批次未通过")

func cliExitCode(err error) int {
	if err == nil {
		return 0
	}
	if errors.Is(err, errTestBatch) {
		return 1
	}
	if errorCode(err) == 6 {
		return 6
	}
	return 2
}
func resolveCLIPresets(s Workspace, suite, environment string) (string, string, error) {
	var suiteID, envID string
	if suite != "" {
		for _, p := range s.Suites {
			if p.ID == suite || strings.EqualFold(p.Name, suite) {
				if p.Flow || p.Browser == "api" {
					return "", "", errors.New("接口套件需在桌面端预览确认")
				}
				if suiteID != "" {
					return "", "", errors.New("套件名称和 ID 存在歧义")
				}
				suiteID = p.ID
			}
		}
		if suiteID == "" {
			return "", "", errors.New("找不到网页套件，请运行 --list 查看")
		}
	}
	if environment == "original" {
		envID = "original"
	} else if environment != "" {
		for _, e := range s.Environments {
			if e.ID == environment || strings.EqualFold(e.Name, environment) {
				if envID != "" {
					return "", "", errors.New("环境名称和 ID 存在歧义")
				}
				envID = e.ID
			}
		}
		if envID == "" {
			return "", "", errors.New("找不到运行环境，请运行 --list 查看")
		}
	}
	return suiteID, envID, nil
}
func exportCLIReports(r Run, dir string) error {
	for _, format := range []string{"junit", "summary"} {
		data, ext, err := reportBytes(r, format)
		if err != nil {
			return err
		}
		if err = writeAtomic(filepath.Join(dir, format+"."+ext), data); err != nil {
			return err
		}
	}
	return nil
}
