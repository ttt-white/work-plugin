package messages

import "strconv"

// Match the TAPD panel's related filter and scan protocol. During a scan
// a page is provisional: poll the same page until scanning becomes false.
func readTapd(read pluginRead, source, kind string) (BotPluginResult, error) {
	var result BotPluginResult
	var conn struct {
		Session  string
		Projects []struct{ ID, Name string }
	}
	if err := read("tapd.connect", map[string]any{"source": source, "reuse": true}, &conn); err != nil || conn.Session == "" || len(conn.Projects) != 1 || conn.Projects[0].ID == "" {
		return result, errQueryRead
	}
	project := conn.Projects[0]
	label := "需求"
	if kind == "bug" {
		label = "Bug"
	}
	result.Scope = project.Name + " · 全部迭代（不含待规划） · 按插件预设人员筛选相关" + label
	result.Items = []BotPluginItem{}
	seen := map[string]bool{}
	for page, attempt := 1, 0; attempt < 40; attempt++ {
		var list struct {
			Items []struct {
				BotPluginItem
				Workspace, Kind string
			}
			Total    *int
			Scanning bool
			HasMore  *bool
		}
		in := map[string]any{"session": conn.Session, "workspace": project.ID, "iteration": "all", "statuses": []string{}, "kind": kind, "related": true, "page": page, "query": "", "refresh": attempt == 0}
		if e := read("tapd.list", in, &list); e != nil || list.Items == nil || list.HasMore == nil {
			if len(result.Items) == 0 {
				return result, errQueryRead
			}
			result.Partial = true
			return result, nil
		}
		if list.Scanning {
			continue
		}
		before := len(result.Items)
		for _, item := range list.Items {
			if _, err := strconv.ParseUint(item.ID, 10, 64); err != nil || item.Workspace != project.ID || item.Kind != kind || item.Title == "" {
				result.Partial = true
				continue
			}
			if seen[item.ID] {
				continue
			}
			seen[item.ID] = true
			result.Items = append(result.Items, item.BotPluginItem)
		}
		if !*list.HasMore {
			result.Partial = result.Partial || list.Total == nil || *list.Total != len(result.Items)
			return result, nil
		}
		if len(result.Items) == before || len(result.Items) >= 100 {
			break
		}
		page++
	}
	result.Partial = true
	return result, nil
}
