package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"
)

// This format deliberately excludes providers, logins, Agent grants, old
// drafts, revisions and evidence. The editable test bodies are still private.
const backupFormat = "midscene-workbench-assets/1"

type assetBackup struct {
	Catalogs     []APICatalog      `json:"catalogs,omitempty"`
	Datasets     []Dataset         `json:"datasets,omitempty"`
	Format       string            `json:"format"`
	Projects     []Project         `json:"projects"`
	Cases        []TestCase        `json:"cases"`
	Steps        []SharedStep      `json:"sharedSteps"`
	Suites       []Suite           `json:"suites"`
	Environments []SiteEnvironment `json:"environments"`
	Settings     RunSettings       `json:"settings"`
}
type BackupPreview struct {
	Catalogs     int         `json:"catalogs"`
	Datasets     int         `json:"datasets"`
	Group        string      `json:"group"`
	Projects     int         `json:"projects"`
	Cases        int         `json:"cases"`
	Suites       int         `json:"suites"`
	Missing      int         `json:"missing"`
	Steps        int         `json:"steps"`
	Environments int         `json:"environments"`
	Settings     RunSettings `json:"settings"`
	PreviewKey   string      `json:"previewKey"`
}

func (s Workspace) assetBackup() assetBackup {
	rows := slices.Clone(s.Cases)
	for i := range rows {
		rows[i].HasLogin = false
		rows[i].API = rows[i].API.portable()
	}
	video := s.Video
	if video == "" {
		video = "all"
	}
	settings := RunSettings{Workers: s.Agent.limit(), Video: video, MonthlyTokens: s.MonthlyTokens, ReplanningLimit: s.ReplanningLimit}
	return assetBackup{Format: backupFormat, Catalogs: s.Catalogs, Projects: s.Projects, Cases: rows, Steps: s.SharedSteps, Datasets: s.Datasets, Suites: s.Suites, Environments: s.Environments, Settings: settings}
}
func (d *Desktop) BackupAssets() (bool, error) {
	s, err := d.Library()
	if err != nil {
		return false, err
	}
	data, err := json.MarshalIndent(s.assetBackup(), "", "  ")
	if err != nil {
		return false, err
	}
	return saveDocument("备份测试资产", appName+"-assets-"+time.Now().Format("20060102-150405"), "json", data)
}
func (d *Desktop) PreviewBackup(source string) (BackupPreview, error) {
	return localCall[BackupPreview](d.client, "previewBackup", desktopArgs{Backup: source})
}
func (d *Desktop) RestoreAssets(source, previewKey string, settings bool) (BackupPreview, error) {
	if previewKey == "" {
		return BackupPreview{}, errors.New("请先核对备份内容")
	}
	return localCall[BackupPreview](d.client, "restoreAssets", desktopArgs{Backup: source, Key: previewKey, RestoreSettings: settings})
}
func readBackup(source string) (assetBackup, error) {
	var b assetBackup
	decoder := json.NewDecoder(bytes.NewBufferString(strings.TrimPrefix(source, "\uFEFF")))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&b) != nil || decoder.Decode(new(any)) != io.EOF || b.Format != backupFormat {
		return b, errors.New("请使用工作台导出的测试资产 JSON 备份")
	}
	if validateReplanning(b.Settings.ReplanningLimit) != nil || b.Settings.MonthlyTokens < 0 || b.Settings.MonthlyTokens > 9007199254740991 || b.Settings.Workers < 1 || !slices.Contains([]string{"all", "failed", "off"}, b.Settings.Video) {
		return b, errors.New("备份的运行设置无效")
	}
	return b, nil
}

// Name collisions never overwrite a current asset or its references.
func uniqueAssetName(name string, used map[string]bool) string {
	name = strings.TrimSpace(name)
	candidate := name
	for i := 2; used[strings.ToLower(candidate)]; i++ {
		candidate = fmt.Sprintf("%s (%d)", name, i)
	}
	used[strings.ToLower(candidate)] = true
	return candidate
}
func newAssetID(id string, index map[string]string) (string, error) {
	if strings.TrimSpace(id) == "" || index[id] != "" {
		return "", errors.New("文件中存在空白或重复标识")
	}
	index[id] = rand.Text()
	return index[id], nil
}
func (s *Workspace) newImportGroup(name string) Project {
	names := map[string]bool{}
	for _, x := range s.Projects {
		if x.ParentID == "" {
			names[strings.ToLower(x.Name)] = true
		}
	}
	root := Project{ID: rand.Text(), Name: uniqueAssetName(name, names)}
	s.Projects = append(slices.Clone(s.Projects), root)
	return root
}

// Both backup restores and case imports append independent copies. Resolve
// references only against this file, never against the existing workspace.
func (s *Workspace) appendCaseCopies(b CaseBundle, rootID string, caseIDs, projectIDs map[string]string) error {
	stepIDs := map[string]string{}
	projectNames := map[[2]string]bool{}
	parents := map[string]string{}
	for _, x := range b.Projects {
		if _, err := newAssetID(x.ID, projectIDs); err != nil {
			return err
		}
		parents[x.ID] = x.ParentID
	}
	for _, x := range b.Projects {
		for parent, n := x.ParentID, 0; parent != ""; parent, n = parents[parent], n+1 {
			if projectIDs[parent] == "" || n >= len(parents) {
				return errors.New("文件中的项目层级无效")
			}
		}
		x.Name = strings.TrimSpace(x.Name)
		if x.Name == "" {
			return errors.New("项目组名称不能为空")
		}
		key := [2]string{x.ParentID, strings.ToLower(x.Name)}
		if projectNames[key] {
			return errors.New("同一层级的项目组不能重名")
		}
		projectNames[key] = true
		x.ID = projectIDs[x.ID]
		x.ParentID = projectIDs[x.ParentID]
		if x.ParentID == "" {
			x.ParentID = rootID
		}
		s.Projects = append(s.Projects, x)
	}
	names := map[string]bool{}
	for _, x := range s.SharedSteps {
		names[strings.ToLower(x.Name)] = true
	}
	s.SharedSteps = slices.Clone(s.SharedSteps)
	stepKinds := map[string]string{}
	for _, x := range b.SharedSteps {
		id, err := newAssetID(x.ID, stepIDs)
		if err != nil {
			return err
		}
		if !stepLine.MatchString("{{step:"+x.ID+"}}") || strings.TrimSpace(x.Name) == "" || strings.TrimSpace(x.Body) == "" || strings.Contains(x.Body, "{{step:") || !slices.Contains([]string{"ai", "script", "ego"}, x.Kind) {
			return errors.New("文件中有无效公共步骤")
		}
		stepKinds[x.ID] = x.Kind
		x.Name = uniqueAssetName(x.Name, names)
		x.ID = id
		s.SharedSteps = append(s.SharedSteps, x)
	}
	datasetIDs := map[string]string{}
	names = map[string]bool{}
	for _, x := range s.Datasets {
		names[strings.ToLower(x.Name)] = true
	}
	s.Datasets = slices.Clone(s.Datasets)
	for _, x := range b.Datasets {
		id, err := newAssetID(x.ID, datasetIDs)
		if err != nil {
			return err
		}
		if err = x.validate(); err != nil {
			return err
		}
		x.Name = uniqueAssetName(x.Name, names)
		x.ID = id
		s.Datasets = append(s.Datasets, x)
	}
	s.Cases = slices.Clone(s.Cases)
	for i, c := range b.Cases {
		if c.DatasetID != "" {
			c.DatasetID = datasetIDs[c.DatasetID]
			if c.DatasetID == "" {
				return fmt.Errorf("第 %d 条用例的共享数据集缺失", i+1)
			}
		}
		c.API = c.API.portable()
		id, err := newAssetID(c.ID, caseIDs)
		if err != nil {
			return err
		}
		if c.ProjectID != "" && projectIDs[c.ProjectID] == "" {
			return errNoProject
		}
		c.ID = id
		c.HasLogin = false
		c.ProjectID = projectIDs[c.ProjectID]
		if c.ProjectID == "" {
			c.ProjectID = rootID
		}
		for _, field := range []struct {
			body *string
			kind string
		}{{&c.Steps, "ai"}, {&c.Script, "script"}, {&c.EgoScript, "ego"}, {&c.YAML, "ai"}} {
			if !strings.Contains(*field.body, "{{step:") {
				continue
			}
			var out strings.Builder
			rest := *field.body
			for {
				prefix, tail, found := strings.Cut(rest, "{{step:")
				out.WriteString(prefix)
				if !found {
					break
				}
				key, after, closed := strings.Cut(tail, "}}")
				if !closed || stepKinds[key] != field.kind {
					return fmt.Errorf("第 %d 条用例的公共步骤缺失或类型不匹配", i+1)
				}
				out.WriteString("{{step:" + stepIDs[key] + "}}")
				rest = after
			}
			*field.body = out.String()
		}
		if err := s.checkDataset(c); err != nil {
			return fmt.Errorf("第 %d 条用例 · %w", i+1, err)
		}
		if err := c.validate(); err != nil {
			return fmt.Errorf("第 %d 条用例 · %w", i+1, err)
		}
		if c.Mode == "yaml" && (strings.TrimSpace(c.YAML) == "" || httpURL(c.URL) != nil) {
			return errors.New("请检查文件中 YAML 的入口地址与内容")
		}
		s.Cases = append(s.Cases, c)
	}
	return nil
}

func restorePlan(s Workspace, b assetBackup) (Workspace, BackupPreview, error) {
	p := BackupPreview{Catalogs: len(b.Catalogs), Datasets: len(b.Datasets), Projects: len(b.Projects), Cases: len(b.Cases), Suites: len(b.Suites), Steps: len(b.Steps), Environments: len(b.Environments), Settings: b.Settings}
	caseIDs, envIDs, projectIDs := map[string]string{}, map[string]string{}, map[string]string{}
	root := s.newImportGroup("备份恢复")
	p.Group = root.Name
	if err := s.appendCaseCopies(CaseBundle{Datasets: b.Datasets, Projects: b.Projects, Cases: b.Cases, SharedSteps: b.Steps}, root.ID, caseIDs, projectIDs); err != nil {
		return s, p, err
	}
	// An ungrouped catalog belongs to the restored root. Never associate a
	// restored document with a project already on this machine.
	projectIDs[""] = root.ID
	for _, doc := range b.Catalogs {
		doc.ProjectID = projectIDs[doc.ProjectID]
		before := len(s.Catalogs)
		if doc.ProjectID == "" || s.updateCatalog(APIImport{ProjectID: doc.ProjectID, Catalog: &doc}) != nil || len(s.Catalogs) != before+1 || len(s.Catalogs[before].Routes) != len(doc.Routes) {
			return s, p, errors.New("请检查备份中的接口覆盖清单、路径和所属项目")
		}
	}
	names := map[string]bool{}
	for _, x := range s.Environments {
		names[strings.ToLower(x.Name)] = true
	}
	s.Environments = slices.Clone(s.Environments)
	for _, x := range b.Environments {
		id, err := newAssetID(x.ID, envIDs)
		if err != nil {
			return s, p, err
		}
		if strings.TrimSpace(x.Name) == "" || len(x.Mappings) == 0 {
			return s, p, errors.New("备份中的环境无效")
		}
		x.ID = id
		x.Name = uniqueAssetName(x.Name, names)
		x.Mappings = slices.Clone(x.Mappings)
		seen := map[string]bool{}
		for i, m := range x.Mappings {
			from, err := siteOrigin(m.From)
			if err != nil || seen[from] {
				return s, p, errors.New("原站点无效或存在重复映射")
			}
			seen[from] = true
			to, err := siteOrigin(m.To)
			if err != nil {
				return s, p, err
			}
			x.Mappings[i] = SiteMapping{from, to}
		}
		s.Environments = append(s.Environments, x)
	}
	names = map[string]bool{}
	for _, x := range s.Suites {
		names[strings.ToLower(x.Name)] = true
	}
	s.Suites = slices.Clone(s.Suites)
	for _, x := range b.Suites {
		if x.Checks.validate(x.Browser) != nil || validateProfiles(x.Profiles, x.Browser) != nil || strings.TrimSpace(x.Name) == "" || x.Workers < 1 || (!validBrowser(x.Browser) && x.Browser != "api") || x.Flow && x.Browser != "api" || len(x.CaseIDs) == 0 || x.EnvironmentID != "" && envIDs[x.EnvironmentID] == "" {
			return s, p, errors.New("请检查备份中的套件及默认环境")
		}
		x.ID = rand.Text()
		x.Name = uniqueAssetName(x.Name, names)
		x.EnvironmentID = envIDs[x.EnvironmentID]
		x.CaseIDs = slices.Clone(x.CaseIDs)
		seen := map[string]bool{}
		for i, ref := range x.CaseIDs {
			if ref == "" || seen[ref] {
				return s, p, errors.New("套件引用为空或重复")
			}
			seen[ref] = true
			x.CaseIDs[i] = caseIDs[ref]
			if source, ok := s.caseByID(x.CaseIDs[i]); x.Flow && ok && source.Mode == "api" {
				return s, p, errors.New("请检查动线套件的来源用例")
			}
			if x.CaseIDs[i] == "" {
				p.Missing++
				x.CaseIDs[i] = "missing-" + rand.Text()
			}
		}
		s.Suites = append(s.Suites, x)
	}
	return s, p, nil
}
func (w *Workbench) restoreAssets(source, key string, apply, settings bool) (BackupPreview, error) {
	b, err := readBackup(source)
	if err != nil {
		return BackupPreview{}, err
	}
	w.mu.Lock()
	s, generation := w.state, w.generation
	w.mu.Unlock()
	next, p, err := restorePlan(s, b)
	if err != nil {
		return p, err
	}
	if err = w.checkImportedYAML(next.Cases[len(s.Cases):]); err != nil {
		return p, err
	}
	p.PreviewKey = digest([]any{source, generation, p})
	if !apply {
		return p, nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if key != p.PreviewKey || w.generation != generation {
		return p, errors.New("备份或工作区已变化，请重新预览")
	}
	if settings {
		next.Agent.Workers = b.Settings.Workers
		next.Video = b.Settings.Video
		next.MonthlyTokens = b.Settings.MonthlyTokens
		next.ReplanningLimit = b.Settings.ReplanningLimit
	}
	if err = w.save(next); err != nil {
		return p, err
	}
	if settings {
		w.setLimit(b.Settings.Workers)
	}
	return p, nil
}
