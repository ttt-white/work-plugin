package main

import (
	"encoding/json"
	"errors"
	"math"
	"net/url"
	"slices"
	"strings"
)

type PageChecks struct {
	Mocks         []NetworkMock `json:"mocks,omitempty"`
	Visual        *VisualPolicy `json:"visual,omitempty"`
	Evidence      bool          `json:"evidence,omitempty"`
	Accessibility bool          `json:"accessibility,omitempty"`
}
type NetworkMock struct {
	Method string `json:"method"`
	Path   string `json:"path"`
	Status int    `json:"status"`
	Body   string `json:"body"`
	Delay  int    `json:"delay"`
}
type VisualPolicy struct {
	Tolerance int      `json:"tolerance"`
	Pixels    int      `json:"pixels"`
	Percent   float64  `json:"percent"`
	Masks     []string `json:"masks,omitempty"`
}
type PageEvidence struct {
	Console    int `json:"console"`
	Exceptions int `json:"exceptions"`
	Network    int `json:"network"`
	MockHits   int `json:"mockHits"`
}

func (p *PageChecks) hash() string {
	if p == nil {
		return ""
	}
	return digest(p)
}
func (p *PageChecks) validate(browser string) error {
	if p == nil {
		return nil
	}
	if browser != "headed" && browser != "headless" {
		return errors.New("页面检查仅适用于 Playwright 套件")
	}
	if len(p.Mocks) > 20 {
		return errors.New("每个套件最多 20 条网络模拟规则")
	}
	seen := map[string]bool{}
	total := 0
	for _, m := range p.Mocks {
		u, err := url.ParseRequestURI(m.Path)
		if err != nil || !strings.HasPrefix(m.Path, "/") || strings.HasPrefix(m.Path, "//") || u.Path != m.Path || slices.ContainsFunc(strings.Split(m.Path, "/"), func(seg string) bool { return seg == "." || seg == ".." }) || strings.ContainsAny(m.Path, "?#\\ \r\n\t") || observedSensitive.MatchString(m.Path) || len(m.Path) > 1024 || !slices.Contains(apiMethods, m.Method) || m.Delay < 0 || m.Delay > 30000 || m.Status != 0 && (m.Status < 200 || m.Status > 599 || m.Status >= 300 && m.Status < 400) {
			return errors.New("请检查模拟方法、同站路径、响应状态和延迟，不支持登录等敏感路径或重定向")
		}
		key := m.Method + " " + m.Path
		if seen[key] {
			return errors.New("网络模拟规则重复")
		}
		seen[key] = true
		total += len(m.Body)
		if total > 512<<10 || m.Body != "" && (!json.Valid([]byte(m.Body)) || m.Status == 0 || m.Status == 204 || m.Method == "HEAD") {
			return errors.New("模拟响应应为有效 JSON，合计不超过 512 KB，超时、204 和 HEAD 应留空")
		}
	}
	if v := p.Visual; v != nil {
		if v.Tolerance < 0 || v.Tolerance > 255 || v.Pixels < 0 || v.Pixels > 16777216 || v.Percent < 0 || v.Percent > 100 || math.IsNaN(v.Percent) || v.Percent > 0 && v.Pixels > 0 || len(v.Masks) > 30 {
			return errors.New("请检查单像素容差，差异限额请选择像素数或百分比")
		}
		for _, m := range v.Masks {
			if strings.TrimSpace(m) == "" || len(m) > 256 || strings.ContainsAny(m, "\x00\n\r") {
				return errors.New("每行填写一个有效的遮罩选择器")
			}
		}
	}
	return nil
}
