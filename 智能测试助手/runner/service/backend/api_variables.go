package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// Only definitions persist. Every ordered flow has a private, short-lived map.
type flowValue struct {
	value  any
	origin string
}
type APIExtraction struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

var bindingName = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]{0,63}$`)

func (a APIRequest) validateExtractions() error {
	if len(a.Extracts) > 32 {
		return errors.New("每次调用最多提取 32 个字段")
	}
	seen := map[string]bool{}
	for _, x := range a.Extracts {
		if !bindingName.MatchString(x.Name) || seen[x.Name] || observedSensitive.MatchString(x.Name) {
			return errors.New("变量名须为不重复的字母、数字或下划线，不能以数字开头或包含凭据")
		}
		if len(x.Path) > 256 || !apiPathPattern.MatchString(x.Path) || observedSensitive.MatchString(x.Path) || x.Path == "$" {
			return errors.New("请指定非敏感业务字段路径，如 data.orderId")
		}
		seen[x.Name] = true
	}
	return nil
}

// Only entire parameter values and JSON string leaves are bindings. Never
// interpolate raw JSON, object keys, destination URLs, headers or credentials.
func bindAPI(c TestCase, scope string, values map[string]any) (TestCase, error) {
	if c.API == nil {
		return c, errors.New("缺少接口配置")
	}
	a := *c.API
	a.Params = slices.Clone(a.Params)
	count := 0
	budget := apiBodyLimit
	lookup := func(s string) (any, error) {
		if !strings.Contains(s, "{{data.") && !strings.Contains(s, "{{flow.") {
			return s, nil
		}
		prefix := "{{" + scope + "."
		key, ok := strings.CutPrefix(s, prefix)
		key, end := strings.CutSuffix(key, "}}")
		if scope == "" || !ok || !end || key == "" || strings.ContainsAny(key, "{}") || observedSensitive.MatchString(key) {
			return nil, errors.New("请将变量作为完整的路径参数、查询参数或 JSON 值，禁止引用凭据")
		}
		v, found := values[key]
		if !found {
			if scope == "flow" {
				return nil, fmt.Errorf("找不到前序调用提取的变量 %s，请检查顺序或重新运行完整动线", label(key))
			}
			return nil, fmt.Errorf("缺少数据列 %s", label(key))
		}
		if scoped, ok := v.(flowValue); ok {
			if scoped.origin != loginSite(c.URL) {
				return nil, errors.New("不能跨站点传递动线变量，请核对来源与目标")
			}
			v = scoped.value
		}
		budget -= len(fmt.Sprint(v))
		if budget < 0 {
			return nil, errors.New("变量展开后超过 2 MB")
		}
		count++
		return v, nil
	}
	for i, p := range a.Params {
		if p.Disabled {
			continue
		}
		before := count
		v, err := lookup(p.Value)
		if err != nil {
			return c, err
		}
		if count == before {
			continue
		}
		if p.In != "query" && p.In != "path" || observedSensitive.MatchString(p.Name) {
			return c, errors.New("仅可向非敏感路径或查询参数传递变量")
		}
		a.Params[i].Value = fmt.Sprint(v)
	}
	a.Form = slices.Clone(a.Form)
	for i, p := range a.Form {
		if p.File || p.Disabled {
			continue
		}
		before := count
		v, err := lookup(p.Value)
		if err != nil {
			return c, err
		}
		if count != before {
			if observedSensitive.MatchString(p.Name) {
				return c, errors.New("不能向敏感表单字段传递变量")
			}
			a.Form[i].Value = fmt.Sprint(v)
		}
	}
	if strings.Contains(a.Body, "{{") || strings.Contains(a.Body, `\u`) {
		root, ok := decodeAPIJSON([]byte(a.Body))
		if !ok {
			return c, errors.New("请求体不是有效的 JSON")
		}
		var visit func(any, int) (any, error)
		visit = func(v any, depth int) (any, error) {
			if depth > 128 {
				return nil, errors.New("请求体嵌套过深")
			}
			switch value := v.(type) {
			case string:
				return lookup(value)
			case map[string]any:
				for k, child := range value {
					if strings.Contains(k, "{{data.") || strings.Contains(k, "{{flow.") {
						return nil, errors.New("变量不能用作 JSON 键名")
					}
					before := count
					x, err := visit(child, depth+1)
					if err != nil {
						return nil, err
					}
					if before != count && observedSensitive.MatchString(k) {
						return nil, errors.New("不能向敏感字段传递变量")
					}
					value[k] = x
				}
			case []any:
				for i, child := range value {
					x, err := visit(child, depth+1)
					if err != nil {
						return nil, err
					}
					value[i] = x
				}
			}
			return v, nil
		}
		before := count
		root, err := visit(root, 0)
		if err != nil {
			return c, err
		}
		if before != count {
			raw, err := json.Marshal(root)
			if err != nil || len(raw) > apiBodyLimit {
				return c, errors.New("变量展开后请求体超过 2 MB")
			}
			a.Body = string(raw)
		}
	}
	if scope == "data" && (count == 0 || !a.DataDriven) {
		return c, errors.New("接口测试数据须显式启用并至少绑定一个 {{data.列名}} 参数")
	}
	a.DataDriven = false
	c.Data = ""
	c.API = &a
	return c, nil
}

func extractAPI(a APIRequest, data []byte, secret string, vars map[string]any) []APICheck {
	if len(a.Extracts) == 0 {
		return nil
	}
	root, valid := decodeAPIJSON(data)
	var checks []APICheck
	for _, x := range a.Extracts {
		check := APICheck{Text: "提取业务字段 · " + label(x.Path)}
		value, found := lookupJSON(root, x.Path)
		switch value.(type) {
		case string, bool, json.Number:
			v := fmt.Sprint(value)
			check.Passed = valid && found && len(v) <= 8192 && (secret == "" || !strings.Contains(v, secret))
		}
		if check.Passed {
			if vars != nil {
				vars[x.Name] = value
			}
		} else {
			check.Error = "无法提取字段 " + label(x.Path) + "，请检查路径、标量类型和字段长度"
		}
		checks = append(checks, check)
	}
	return checks
}
