package main

import (
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Revisions 9 and 10 support temporary desktop Files and check PreviewKey
// under the same lock as saved cases. Neither understands trial limits.
// errServiceUpgrade is raised locally BEFORE any RPC is sent. Never translate
// transport failures, server errors or a request for an older protocol.
func (d *Desktop) useTrialV9(in LaunchRequest, err error) bool {
	return in.Trial != nil && d.media != nil && errors.Is(err, errServiceUpgrade) && d.client.prePlanning.Load() && !d.client.preMatrix.Load()
}

func (d *Desktop) previewTrialV9(in LaunchRequest) (RunPreview, error) {
	opts, err := trialOptions(in, d.RunDetail)
	if err != nil {
		return RunPreview{}, err
	}
	s, err := d.Library()
	if err != nil {
		return RunPreview{}, err
	}
	var limit *int64
	if opts.Files[0].Mode == "ai" {
		limit = opts.replanningLimit(s)
	}
	// The old service still validates the original key. Bind the additional
	// trial-only setting to it locally, never trusting a stale confirmation.
	opts.Source = "desktop"
	if s.MonthlyTokens > 0 {
		d.media.invalidateSummaries()
	}
	p, err := d.media.previewOptions(s, opts, d.Environment)
	if err == nil && limit != nil {
		p.ReplanningLimit = limit
		p.PreviewKey = trialV9Key(p.PreviewKey, *limit)
	}
	return p, err
}

func trialV9Key(key string, limit int64) string {
	return key + "." + digest([]any{key, limit})
}

// The old service only accepts desktop or e2e as sources. Tag its temporary
// input in the persisted record, without reserving an Agent request ID.
const trialV9Marker = "desktop-prompt-trial-v1"

// The packaged v9 runner accepts only positive safe integers. Use the
// largest representable one for this invocation, still subject to the same
// Playwright timeout and manual cancellation as a native trial.
const trialV9PlanningLimit = "9007199254740991"

var trialCaseID = regexp.MustCompile("^trial-[0-9a-f]{16}$")

func (d *Desktop) startTrialV9(in LaunchRequest) (Run, error) {
	if in.PreviewKey == "" {
		return Run{}, errors.New("请先预览运行条件")
	}
	opts, err := trialOptions(in, d.RunDetail)
	if err != nil {
		return Run{}, err
	}
	opts.InputHash = trialV9Marker
	if opts.Files[0].Mode == "ai" {
		limit := *opts.replanningLimit(Workspace{})
		key, _, ok := strings.Cut(in.PreviewKey, ".")
		if !ok || key == "" || in.PreviewKey != trialV9Key(key, limit) {
			return Run{}, errors.New("重新规划上限已变更，请重新预览")
		}
		opts.PreviewKey = key
		opts.InputHash += "/" + strconv.FormatInt(limit, 10)
		value := planningValue(limit)
		if limit == 0 {
			value = trialV9PlanningLimit
		}
		// The desktop may have a different environment than the service.
		// Do not forward any model credentials as a side effect of this setting.
		opts.CLIEnv = cliEnvironment{planningKey: value}
	}
	opts.Source = "desktop"
	opts.ReplanningLimit = nil
	r, err := localCall[Run](d.client, "start", desktopArgs{Options: opts})
	if err != nil && strings.Contains(err.Error(), "请在 .env.local 填写 MIDSCENE_MODEL_API_KEY") {
		return Run{}, errors.New("旧版后台未能加载环境模型。请在「模型配置」选择已保存的供应商，或在任务结束后切换到新版后台再试")
	}
	return r, err
}

// Normalize both live responses and stored summaries, including after an
// upgrade. A similarly named saved case must never authorize script replay.
func (r *Run) restoreTrialV9() {
	if r == nil || r.Source != "desktop" || len(r.Cases) != 1 || !trialCaseID.MatchString(r.Cases[0].ID) {
		return
	}
	marker, value, hasLimit := strings.Cut(r.InputHash, "/")
	if marker != trialV9Marker {
		return
	}
	if hasLimit {
		limit, err := strconv.ParseInt(value, 10, 64)
		if err != nil || validateReplanning(&limit) != nil {
			return
		}
		r.ReplanningLimit = &limit
	}
	r.Source = "trial"
	if r.ReplanningLimit == nil || *r.ReplanningLimit == 0 {
		for i, step := range r.Cases[0].Steps {
			if n, ok := strings.CutPrefix(step.Text, "AI 重新规划 · "); ok {
				if n, ok = strings.CutSuffix(n, "/"+trialV9PlanningLimit+" 轮"); ok {
					r.Cases[0].Steps[i].Text = "AI 重新规划 · 第 " + n + " 轮"
				}
			}
		}
	}
	if r.Status != "passed" {
		r.Cases[0].Generated = false
	}
}

func restoreTrialV9Reply(out any) {
	var rows []Run
	switch value := out.(type) {
	case *Run:
		value.restoreTrialV9()
	case **Run:
		(*value).restoreTrialV9()
	case *[]Run:
		rows = *value
	case *HistoryPage:
		rows = value.Rows
	case *BoardUpdate:
		if value.Board != nil {
			rows = value.Board.Active
		}
	case *TaskBoard:
		rows = value.Active
	case *SearchPage:
		for i, h := range value.Hits {
			if h.Source == "desktop" && trialCaseID.MatchString(h.CaseID) {
				value.Hits[i].Source = "trial"
			}
		}
	}
	for i := range rows {
		rows[i].restoreTrialV9()
	}
}

func (d *Desktop) filterTrialsV9(recent RecentResults) (RecentResults, error) {
	// The original service includes temporary cases in editor rollups. Keep
	// its flow data and only walk back as far as the last non-trial batch.
	latest, web := false, false
	recent.Cases = slices.DeleteFunc(recent.Cases, func(row LatestCase) bool {
		if !trialCaseID.MatchString(row.Case.ID) {
			return false
		}
		latest = latest || recent.LatestID == row.RunID
		web = web || recent.LatestWebID == row.RunID
		return true
	})
	if latest {
		recent.LatestID = ""
	}
	if web {
		recent.LatestWebID = ""
	}
	for offset := 0; latest || web; {
		page, err := d.HistoryPage(HistoryQuery{Offset: offset})
		if err != nil {
			return RecentResults{}, err
		}
		for _, r := range page.Rows {
			if r.Source == "trial" {
				continue
			}
			if latest {
				recent.LatestID, latest = r.ID, false
			}
			if web && r.Browser != "api" {
				recent.LatestWebID, web = r.ID, false
			}
		}
		offset += len(page.Rows)
		if offset >= page.Total || len(page.Rows) == 0 {
			break
		}
	}
	return recent, nil
}
