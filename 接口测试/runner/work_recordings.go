package main

import (
	"errors"
	"fmt"
	"strconv"
	"time"
)

func (v *workSession) apiRecordingCleanup(p workPacket, a workArgs) (any, error) {
	if v.kind != "api" {
		return nil, workInvalid
	}
	horizon := time.Now().Add(-30 * 24 * time.Hour).UnixMilli()
	before := horizon
	if a.Action == "remove" {
		var err error
		before, err = strconv.ParseInt(a.ID, 10, 64)
		if err != nil || before <= 0 || before > horizon || before < horizon-10*60*1000 || a.Key == "" {
			return nil, errors.New("录屏预览已过期，请重新核对")
		}
	} else if a.Action != "preview" {
		return nil, workInvalid
	}
	usage, err := v.w.videos(before, true, false, "")
	if err != nil {
		return nil, err
	}
	if a.Action == "remove" {
		if usage.PreviewKey != a.Key || usage.Eligible == 0 {
			return nil, errors.New("录屏清单已变化，请重新核对")
		}
		if !p.Approved {
			return workApproval("清理已通过的网页录屏", fmt.Sprintf("将永久清理当前项目中 30 天前的 %d 个通过录屏，约 %.1f MiB。保留所有报告、截图和失败证据。", usage.Eligible, float64(usage.Reclaimable)/(1<<20)), "")
		}
		usage, err = v.w.videos(before, true, true, a.Key)
		if err != nil {
			return nil, err
		}
	}
	return workMap{"before": strconv.FormatInt(before, 10), "usage": usage}, nil
}
