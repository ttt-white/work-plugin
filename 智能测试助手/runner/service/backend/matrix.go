package main

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

// A profile belongs to the tested page. Never derive its color from the host UI.
type RunProfile struct {
	Engine string `json:"engine"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Color  string `json:"color"`
}
type BrowserSnapshot struct {
	RunProfile
	Version  string  `json:"version"`
	Platform string  `json:"platform"`
	Scale    float64 `json:"scale"`
}

func (p RunProfile) String() string {
	color := "浅色"
	if p.Color == "dark" {
		color = "深色"
	}
	engine := map[string]string{"chromium": "Chromium", "firefox": "Firefox", "webkit": "WebKit"}[p.Engine]
	return fmt.Sprintf("%s %d×%d %s", engine, p.Width, p.Height, color)
}
func validateProfiles(profiles []RunProfile, browser string) error {
	if len(profiles) == 0 {
		return nil
	}
	if browser != "headed" && browser != "headless" {
		return errors.New("执行配置仅支持 Playwright 网页套件")
	}
	if len(profiles) > 36 {
		return errors.New("每个套件最多保存 36 种执行配置")
	}
	seen := map[RunProfile]bool{}
	for _, p := range profiles {
		if !slices.Contains([]string{"chromium", "firefox", "webkit"}, p.Engine) || p.Width < 240 || p.Width > 4096 || p.Height < 240 || p.Height > 4096 || (p.Color != "dark" && p.Color != "light") {
			return errors.New("请检查引擎、明暗和视口尺寸（240 至 4096 像素）")
		}
		if seen[p] {
			return fmt.Errorf("执行配置重复 · %s", p)
		}
		seen[p] = true
	}
	return nil
}
func profileRowID(id string, p RunProfile) string { return id + "@" + digest(p)[:20] }
func dataIdentity(c CaseResult) string {
	if c.Profile != nil {
		id, _, _ := strings.Cut(c.ID, "@")
		return id
	}
	return c.ID
}

const maxExecutionRows = 10000
const maxExecutionBytes = 64 << 20

// Recover the original profiles from failed results. They remain stable when a
// suite is edited, and cannot be replaced by a new matrix during retry.
func (o launchOptions) rowProfiles() (map[string][]RunProfile, error) {
	if o.ParentID == "" {
		return nil, validateProfiles(o.Profiles, o.Browser)
	}
	result := map[string][]RunProfile{}
	for _, id := range o.RetryOrder {
		c := o.RetryCases[id]
		if c.Profile == nil {
			continue
		}
		key := dataIdentity(c)
		if profileRowID(key, *c.Profile) != id {
			return nil, errors.New("原批次执行配置不匹配，请重新运行套件")
		}
		result[key] = append(result[key], *c.Profile)
	}
	for _, ps := range result {
		if err := validateProfiles(ps, o.Browser); err != nil {
			return nil, err
		}
	}
	return result, nil
}
