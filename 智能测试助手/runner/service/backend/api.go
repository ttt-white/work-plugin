package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
)

// A case carries the authentication scheme, never the credential.
type APIRequest struct {
	BodyKind       string          `json:"bodyKind,omitempty"`
	Form           []APIFormField  `json:"form,omitempty"`
	Contract       string          `json:"contract,omitempty"`
	CheckContract  bool            `json:"checkContract,omitempty"`
	Document       string          `json:"document,omitempty"`
	DataDriven     bool            `json:"dataDriven,omitempty"`
	Extracts       []APIExtraction `json:"extracts,omitempty"`
	Method         string          `json:"method"`
	Params         []APIParam      `json:"params"`
	Body           string          `json:"body"`
	BodyRequired   bool            `json:"bodyRequired,omitempty"`
	RequiredFields []string        `json:"requiredFields,omitempty"`
	Auth           string          `json:"auth"`
	AuthHeader     string          `json:"authHeader"`
	TimeoutMS      int             `json:"timeoutMs"`
	Assertions     []APIAssertion  `json:"assertions"`
}
type APIParam struct {
	In       string `json:"in"`
	Name     string `json:"name"`
	Value    string `json:"value"`
	Required bool   `json:"required,omitempty"`
	Disabled bool   `json:"disabled,omitempty"`
}
type APIAssertion struct {
	Kind     string `json:"kind"`
	Path     string `json:"path"`
	Value    string `json:"value"`
	Disabled bool   `json:"disabled,omitempty"`
}

const (
	apiBodyLimit      = 2 << 20
	apiResponseLimit  = 4 << 20
	apiDocumentLimit  = 8 << 20
	defaultAPITimeout = 30000
)

var apiMethods = []string{"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
var apiPlaceholder = regexp.MustCompile(`\{([^{}?#/]+)\}`)
var apiHeader = regexp.MustCompile("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")
var sensitiveParam = regexp.MustCompile(`(?i)^(?:(?:x[-_])?(?:api[-_]?key|auth(?:orization)?|(?:access[-_]?|refresh[-_]?)?token|secret|password|passwd)|cookie|set-cookie|proxy-authorization|client[-_]?secret)$`)
var mixedCasesError = errors.New("接口用例与网页用例请分批运行，分别保存为套件")

func apiWrite(method string) bool {
	return method != "GET" && method != "HEAD" && method != "OPTIONS"
}
func validAPIHeader(name string) bool {
	return apiHeader.MatchString(name) && !slices.Contains([]string{"host", "connection", "content-length", "transfer-encoding", "trailer", "upgrade", "proxy-authorization", "cookie", "set-cookie"}, strings.ToLower(name))
}
func headerValueOK(v string) bool {
	return strings.IndexFunc(v, func(r rune) bool { return r < 32 && r != '\t' || r == 127 }) < 0
}

func apiURL(raw string) (*url.URL, error) {
	if httpURL(raw) != nil || strings.ContainsAny(raw, "\\#\r\n\t ") {
		return nil, errors.New("请填写完整的 HTTP(S) 地址，移除账号、空格和锚点")
	}
	u, err := url.Parse(raw)
	if err != nil || strings.ContainsAny(u.Host, "{}") {
		return nil, errors.New("请检查接口站点")
	}
	if _, err = siteOrigin(u.Scheme + "://" + u.Host); err != nil {
		return nil, err
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return nil, errors.New("请检查网址中的查询参数编码")
	}
	for k := range query {
		if sensitiveParam.MatchString(k) {
			return nil, errors.New("请从地址中移除凭据，在「认证」中设置密钥")
		}
	}
	return u, nil
}
func (a APIRequest) authName() (string, error) {
	switch a.Auth {
	case "", "none", "pending":
		return "", nil
	case "bearer":
		return "Authorization", nil
	case "apiKey":
		if validAPIHeader(a.AuthHeader) {
			return http.CanonicalHeaderKey(a.AuthHeader), nil
		}
		return "", errors.New("请填写有效的 API Key 请求头名称")
	}
	return "", errors.New("不支持的认证方式")
}

// Preserve existing snapshots when normalizing a saved case. The desktop
// contract always uses arrays, including for an empty parameter list.
func (c *TestCase) normalizeAPI() {
	if c.Mode != "api" || c.API == nil {
		return
	}
	a := *c.API
	if a.Auth == "" {
		a.Auth = "none"
	}
	if a.TimeoutMS == 0 {
		a.TimeoutMS = defaultAPITimeout
	}
	a.Form = slices.Clone(a.Form)
	a.Extracts = slices.Clone(a.Extracts)
	a.Params = append([]APIParam{}, a.Params...)
	a.Assertions = append([]APIAssertion{}, a.Assertions...)
	a.RequiredFields = slices.Clone(a.RequiredFields)
	path, _, _ := strings.Cut(c.URL, "?")
	for _, match := range apiPlaceholder.FindAllStringSubmatch(path, -1) {
		name := match[1]
		i := slices.IndexFunc(a.Params, func(p APIParam) bool { return p.In == "path" && p.Name == name })
		if i < 0 {
			a.Params = append(a.Params, APIParam{In: "path", Name: name, Required: true})
		} else {
			a.Params[i].Required = true
		}
	}
	c.API = &a
}

// Incomplete imported templates can be saved. The same validation with
// ready=true runs before debugging, preview and scheduled execution.
func (c TestCase) prepareAPI(ready bool) (*http.Request, error) {
	a := c.API
	if c.Mode != "api" || a == nil || !slices.Contains(apiMethods, a.Method) {
		return nil, errors.New("请检查接口请求方法")
	}
	if a.CheckContract || a.Contract != "" && !ready {
		if _, err := loadContract(a.Contract); err != nil {
			return nil, err
		}
	}
	if err := a.validateExtractions(); err != nil {
		return nil, err
	}
	if (c.Data != "") != a.DataDriven || (ready && a.DataDriven) {
		return nil, errors.New("接口用例请先移除网页测试数据集，避免重复请求")
	}
	if c.HasLogin {
		return nil, errors.New("接口用例不能使用网站登录账号")
	}
	if ready && a.Auth == "pending" {
		return nil, errors.New("请在「认证」中确认文档要求的认证方式")
	}
	if a.TimeoutMS < 0 || a.TimeoutMS > 60000 {
		return nil, errors.New("超时上限为 60000 毫秒")
	}
	if len(a.Body) > apiBodyLimit {
		return nil, errors.New("请求体不能超过 2 MB")
	}
	if len(a.Params) > 1000 || len(a.Assertions) > 200 {
		return nil, errors.New("单条用例最多 1000 个参数和 200 条断言")
	}
	auth, err := a.authName()
	if err != nil {
		return nil, err
	}
	if _, err = apiURL(c.URL); err != nil {
		return nil, err
	}
	base, rawQuery, queryPresent := strings.Cut(c.URL, "?")
	if strings.ContainsAny(apiPlaceholder.ReplaceAllString(base, ""), "{}") || strings.ContainsAny(rawQuery, "{}") {
		return nil, errors.New("请仅在路径中使用 {名称} 占位符")
	}
	headers := make(http.Header)
	query := url.Values{}
	paths := map[string]string{}
	for _, p := range a.Params {
		k := strings.TrimSpace(p.Name)
		if k == "" {
			return nil, errors.New("请补充参数名称或移除空行")
		}
		if sensitiveParam.MatchString(k) || auth != "" && strings.EqualFold(auth, k) && p.In == "header" {
			return nil, errors.New("请在「认证」中管理凭据，移除重复的敏感参数")
		}
		if ready && p.Required && (p.Disabled || strings.TrimSpace(p.Value) == "") {
			return nil, fmt.Errorf("请补充必填参数 %s", label(k))
		}
		switch p.In {
		case "path":
			if !strings.Contains(base, "{"+k+"}") || k != p.Name || p.Disabled {
				return nil, errors.New("请检查路径参数及地址中的占位符")
			}
			if _, exists := paths[k]; exists {
				return nil, errors.New("路径参数名称不能重复")
			}
			if p.Value == "." || p.Value == ".." {
				return nil, errors.New("路径参数不能为 . 或 ..")
			}
			paths[k] = p.Value
		case "query":
			if !p.Disabled {
				query.Add(k, p.Value)
			}
		case "header":
			if !validAPIHeader(k) || !headerValueOK(p.Value) {
				return nil, errors.New("请检查请求头名称和值，不能覆盖主机或传输控制字段")
			}
			if !p.Disabled {
				headers.Add(k, p.Value)
			}
		default:
			return nil, errors.New("未知的请求参数类型")
		}
	}
	var missing string
	expanded := apiPlaceholder.ReplaceAllStringFunc(base, func(key string) string {
		name := key[1 : len(key)-1]
		val := paths[name]
		if strings.TrimSpace(val) == "" {
			missing = name
			return key
		}
		return url.PathEscape(val)
	})
	if ready && missing != "" {
		return nil, fmt.Errorf("请补充路径参数 %s", label(missing))
	}
	if extra := query.Encode(); extra != "" {
		if rawQuery != "" {
			rawQuery += "&"
		}
		rawQuery += extra
	}
	if queryPresent || rawQuery != "" {
		expanded += "?" + rawQuery
	}
	if loginSite(expanded) != loginSite(c.URL) {
		return nil, errors.New("路径参数不能改变请求站点")
	}
	if err := a.validateForm(headers, ready); err != nil {
		return nil, err
	}
	body := strings.TrimSpace(a.Body)
	if body != "" {
		if a.Method == "GET" || a.Method == "HEAD" {
			return nil, errors.New("GET 和 HEAD 请使用查询参数并清空请求体")
		}
		if !json.Valid([]byte(body)) {
			return nil, errors.New("请求体不是有效的 JSON")
		}
		if headers.Get("Content-Type") == "" {
			headers.Set("Content-Type", "application/json")
		}
		if ready && len(a.RequiredFields) > 0 {
			data, ok := decodeAPIJSON([]byte(body))
			if !ok {
				return nil, errors.New("无法解析请求体")
			}
			for _, name := range a.RequiredFields {
				if !requiredJSONField(data, name) {
					return nil, fmt.Errorf("请补充请求体必填字段 %s", label(strings.ReplaceAll(name, "/~2/", "/[]/")))
				}
			}
		}
	} else if ready && a.BodyRequired && (a.BodyKind == "" || a.BodyKind == "json") {
		return nil, errors.New("请补充必填 JSON 请求体")
	}
	for i, check := range a.Assertions {
		if !check.Disabled {
			if err := check.validate(); err != nil {
				return nil, fmt.Errorf("第 %d 条断言 · %w", i+1, err)
			}
		}
	}
	req, err := http.NewRequest(a.Method, expanded, strings.NewReader(body))
	if err != nil {
		return nil, errors.New("无法构建请求，请检查地址和参数")
	}
	req.Header = headers
	return req, nil
}

// JSON Pointer segments keep required property names containing dots or
// slashes unambiguous. A missing optional parent remains optional. The
// reserved ~2 segment matches every array item, unlike a literal key "*".
func requiredJSONField(data any, pointer string) bool {
	parts := strings.Split(strings.TrimPrefix(pointer, "/"), "/")
	return checkRequiredParts(data, parts)
}

func checkRequiredParts(data any, parts []string) bool {
	for i, part := range parts {
		if part == "~2" {
			items, ok := data.([]any)
			if !ok {
				return false
			}
			for _, item := range items {
				if !checkRequiredParts(item, parts[i+1:]) {
					return false
				}
			}
			return true
		}
		k := strings.ReplaceAll(strings.ReplaceAll(part, "~1", "/"), "~0", "~")
		obj, ok := data.(map[string]any)
		if !ok {
			return false
		}
		v, exists := obj[k]
		if i == len(parts)-1 {
			return exists && v != nil
		}
		if !exists {
			return true
		}
		data = v
	}
	return true
}
