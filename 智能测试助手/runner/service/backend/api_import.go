package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/getkin/kin-openapi/openapi2"
	"github.com/getkin/kin-openapi/openapi2conv"
	"github.com/getkin/kin-openapi/openapi3"
)

type APIDocument struct {
	Title      string         `json:"title"`
	Version    string         `json:"version"`
	BaseURL    string         `json:"baseURL"`
	Operations []APIOperation `json:"operations"`
}
type APIOperation struct {
	ContractIssue string     `json:"contractIssue,omitempty"`
	Name          string     `json:"name"`
	Tag           string     `json:"tag"`
	Path          string     `json:"path"`
	BaseURL       string     `json:"baseURL,omitempty"`
	Request       APIRequest `json:"request"`
	Issue         string     `json:"issue,omitempty"`
	Pending       string     `json:"pending,omitempty"`
}
type APIImport struct {
	Catalog         *APICatalog    `json:"catalog,omitempty"`
	UpdateContracts bool           `json:"updateContracts,omitempty"`
	ProjectID       string         `json:"projectID"`
	BaseURL         string         `json:"baseURL"`
	Operations      []APIOperation `json:"operations"`
}
type APIImportResult struct {
	Updated int    `json:"updated,omitempty"`
	Added   int    `json:"added"`
	Skipped int    `json:"skipped"`
	Pending int    `json:"pending"`
	FirstID string `json:"firstID"`
}

// This is the only network step during import. No operation, security
// scheme, example or $ref in the downloaded document can trigger a fetch.
func readAPIDocument(ctx context.Context, source, raw string) (APIDocument, error) {
	source = strings.TrimSpace(source)
	var location *url.URL
	data := []byte(raw)
	if source != "" {
		if raw != "" {
			return APIDocument{}, errors.New("请只提供文档地址或 JSON 内容")
		}
		var err error
		location, err = apiURL(source)
		if err != nil {
			return APIDocument{}, err
		}
		ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, "GET", source, nil)
		if err != nil {
			return APIDocument{}, errors.New("文档地址无效")
		}
		req.Header.Set("Accept", "application/json, application/vnd.oai.openapi+json")
		resp, err := apiHTTPClient.Do(req)
		if err != nil {
			return APIDocument{}, errors.New("无法读取文档，请确认地址、网络和证书")
		}
		defer resp.Body.Close()
		if resp.StatusCode/100 != 2 {
			return APIDocument{}, fmt.Errorf("文档返回 HTTP %d，请使用直接返回 JSON 的地址", resp.StatusCode)
		}
		data, err = io.ReadAll(io.LimitReader(resp.Body, apiDocumentLimit+1))
		if err != nil {
			return APIDocument{}, errors.New("读取接口文档失败")
		}
	}
	if len(data) > apiDocumentLimit {
		return APIDocument{}, errors.New("接口文档不能超过 8 MB")
	}
	return parseAPIDocument([]byte(strings.TrimPrefix(strings.TrimSpace(string(data)), "\uFEFF")), location)
}

var apiSpecVersion = regexp.MustCompile(`^3\.[012](?:\.[0-9]+)?$`)

// kin-openapi decodes free-form JSON examples through float64. Keep long
// numeric literals out of that conversion: even adjacent order IDs would
// otherwise collapse to one rounded number. Keys are local to this parse.
type apiExampleNumbers map[string]json.Number

var longExampleNumber = regexp.MustCompile(`[0-9.]{16}|[0-9][eE][+-]?[0-9]`)

func preserveExampleNumbers(data []byte) ([]byte, apiExampleNumbers) {
	if !longExampleNumber.Match(data) {
		return data, nil
	}
	root, ok := decodeAPIJSON(data)
	if !ok {
		return data, nil
	}
	numbers := apiExampleNumbers{}
	prefix := rand.Text() + "-"
	var visit func(any, bool) any
	visit = func(value any, example bool) any {
		switch x := value.(type) {
		case map[string]any:
			for key, child := range x {
				sample := key == "example" || key == "examples" || key == "default" || key == "const" || key == "value" || key == "x-example"
				x[key] = visit(child, example || sample)
			}
		case []any:
			for i, child := range x {
				x[i] = visit(child, example)
			}
		case json.Number:
			if example && longExampleNumber.MatchString(x.String()) {
				key := prefix + strconv.Itoa(len(numbers))
				numbers[key] = x
				return key
			}
		}
		return value
	}
	visit(root, false)
	if len(numbers) == 0 {
		return data, nil
	}
	encoded, _ := json.Marshal(root)
	return encoded, numbers
}

func parseAPIDocument(data []byte, location *url.URL) (result APIDocument, err error) {
	// Some third-party documents contain null operations/parameters. Keep
	// malformed inputs contained at the parser boundary, including conversion.
	defer func() {
		if recover() != nil {
			result = APIDocument{}
			err = errors.New("接口文档结构异常，请检查 paths 和引用对象")
		}
	}()
	var version struct {
		Swagger string
		OpenAPI string
	}
	if json.Unmarshal(data, &version) != nil {
		return result, errors.New("请提供 OpenAPI 或 Swagger JSON 规范，Swagger UI 网页请改用其 JSON 文档地址")
	}
	loader := openapi3.NewLoader()
	loader.IsExternalRefsAllowed = false
	data, numbers := preserveExampleNumbers(data)
	var doc *openapi3.T
	switch {
	case version.Swagger == "2.0":
		var old openapi2.T
		if err = json.Unmarshal(data, &old); err == nil {
			markSwaggerForms(&old)
			if location != nil {
				if old.Host == "" {
					old.Host = location.Host
				}
				if len(old.Schemes) == 0 {
					old.Schemes = []string{location.Scheme}
				}
			}
			doc, err = openapi2conv.ToV3WithLoader(&old, loader, nil)
		}
		result.Version = "Swagger 2.0"
	case apiSpecVersion.MatchString(version.OpenAPI):
		doc, err = loader.LoadFromData(data)
		result.Version = "OpenAPI " + version.OpenAPI
	default:
		return result, errors.New("仅支持 Swagger 2.0 和 OpenAPI 3.0、3.1、3.2 的 JSON 文档")
	}
	if err != nil || doc == nil {
		return APIDocument{}, errors.New("规范解析失败，请检查文档结构和内部 $ref，禁止加载外部引用")
	}
	if doc.Paths == nil || doc.Paths.Len() == 0 {
		return APIDocument{}, errors.New("没有找到 paths 接口清单")
	}
	if doc.Info != nil {
		result.Title = label(strings.TrimSpace(doc.Info.Title))
	}
	result.BaseURL = apiBaseURL(doc.Servers, location)
	paths := doc.Paths.Map()
	// Bound expansion of shared examples referenced by many operations.
	size := 0
	for _, path := range slices.Sorted(maps.Keys(paths)) {
		item := paths[path]
		if item == nil {
			continue
		}
		operations := item.Operations()
		for _, method := range apiMethods {
			op := operations[method]
			if op == nil {
				continue
			}
			row := numbers.apiOperation(doc, item, op, method, path)
			servers := item.Servers
			if op.Servers != nil && len(*op.Servers) > 0 {
				servers = *op.Servers
			}
			if len(servers) > 0 {
				// An unresolved override must not silently fall back to a
				// different (possibly production) document-wide server.
				if override := apiBaseURL(servers, location); override != result.BaseURL {
					row.BaseURL = cmp.Or(override, "/")
				}
			}
			if !validOperationPath(path) {
				row.Issue = "请检查接口路径"
			}
			check := TestCase{URL: "https://example.invalid" + path, Mode: "api", API: &row.Request}
			if row.Issue == "" {
				if _, e := check.prepareAPI(false); e != nil {
					row.Issue = e.Error()
				} else if _, e = check.prepareAPI(true); e != nil {
					row.Pending = e.Error()
				}
			}
			encoded, _ := json.Marshal(row)
			size += len(encoded)
			if size > 24<<20 || len(result.Operations) >= 5000 {
				return APIDocument{}, errors.New("接口数量或展开的示例过多，请拆分文档后导入")
			}
			result.Operations = append(result.Operations, row)
		}
	}
	if len(result.Operations) == 0 {
		return APIDocument{}, errors.New("没有可导入的 HTTP 接口")
	}
	return result, nil
}

// Swagger formData has no JSON equivalent. Without an explicit consumes
// value the converter can turn the form fields into a JSON object.
func markSwaggerForms(doc *openapi2.T) {
	for _, item := range doc.Paths {
		if item == nil {
			continue
		}
		for _, op := range item.Operations() {
			var form, file bool
			for _, p := range slices.Concat(op.Parameters, item.Parameters) {
				if p != nil && strings.HasPrefix(p.Ref, "#/parameters/") {
					p = doc.Parameters[strings.TrimPrefix(p.Ref, "#/parameters/")]
				}
				if p != nil && p.In == "formData" {
					form = true
					file = file || p.Type.Is("file")
				}
			}
			if form {
				consumes := op.Consumes
				if len(consumes) == 0 {
					consumes = doc.Consumes
				}
				if file || (slices.Contains(consumes, "multipart/form-data") && !slices.Contains(consumes, "application/x-www-form-urlencoded")) {
					op.Consumes = []string{"multipart/form-data"}
				} else {
					op.Consumes = []string{"application/x-www-form-urlencoded"}
				}
			}
		}
	}
}

func apiBaseURL(servers openapi3.Servers, location *url.URL) string {
	raw := "/"
	if len(servers) > 0 && servers[0] != nil {
		raw = servers[0].URL
		for key, v := range servers[0].Variables {
			if v != nil {
				raw = strings.ReplaceAll(raw, "{"+key+"}", v.Default)
			}
		}
	}
	ref, err := url.Parse(raw)
	if err != nil || ref.User != nil || strings.ContainsAny(raw, "{}?#\\") {
		return ""
	}
	if !ref.IsAbs() && location != nil {
		ref = location.ResolveReference(ref)
	}
	return strings.TrimRight(ref.String(), "/")
}
func validOperationPath(path string) bool {
	return strings.HasPrefix(path, "/") && !strings.HasPrefix(path, "//") && !strings.ContainsAny(path, "?#\\")
}
func apiCaseKey(c TestCase) string {
	if c.API == nil {
		return ""
	}
	target, _ := replaceOrigin(c.URL, loginSite(c.URL))
	return c.ProjectID + "\x00" + c.API.Method + "\x00" + target
}

// Updating an existing case must not reinterpret a JSON body as a form,
// or convert a file grant to a field value. Incompatible definitions stay
// untouched until the user edits the request or imports a separate case.
func mergeAPIContract(saved, incoming TestCase) (TestCase, bool) {
	a := *saved.API
	next := incoming.API
	if (a.Document != "" && a.Document != next.Document) || cmp.Or(a.BodyKind, "json") != cmp.Or(next.BodyKind, "json") {
		return saved, false
	}
	// Imported constraints can change, never replace manually entered values,
	// an auth scheme, a case name, endpoint, data set or assertion.
	a.Document = next.Document
	if next.Contract != "" {
		if a.Contract == "" {
			a.CheckContract = next.CheckContract
		}
		a.Contract = next.Contract
	}
	a.RequiredFields = slices.Clone(next.RequiredFields)
	a.BodyRequired = next.BodyRequired
	a.Form = slices.Clone(a.Form)
	for _, field := range next.Form {
		i := -1
		for j, old := range a.Form {
			if old.Name != field.Name {
				continue
			}
			if old.File != field.File {
				return saved, false
			}
			// Prefer an active occurrence of a repeated field. Never enable a
			// disabled value or file on the user's behalf.
			if i < 0 || a.Form[i].Disabled && !old.Disabled {
				i = j
			}
		}
		if i < 0 {
			a.Form = append(a.Form, APIFormField{Name: field.Name, File: field.File, Required: field.Required, Disabled: !field.Required})
		} else {
			a.Form[i].Required = field.Required
		}
	}
	a.Params = slices.Clone(a.Params)
	for _, p := range next.Params {
		i := slices.IndexFunc(a.Params, func(old APIParam) bool {
			return p.In == old.In && (p.Name == old.Name || p.In == "header" && strings.EqualFold(p.Name, old.Name))
		})
		if i < 0 {
			p.Value = ""
			p.Disabled = !p.Required
			a.Params = append(a.Params, p)
		} else {
			a.Params[i].Required = p.Required || p.In == "path"
		}
	}
	if digest(saved.API) == digest(a) {
		return saved, false
	}
	saved.API = &a
	return saved, true
}

// Validate every row after updating the constraints, without sending any
// requests or resolving credentials. The import counter counts cases, not rows.
func (s Workspace) pendingAPI(c TestCase) bool {
	rows, err := s.expandRows([]TestCase{c}, launchOptions{Browser: "api"})
	if err != nil || len(rows) == 0 {
		return true
	}
	for _, row := range rows {
		if _, err := row.Case.prepareAPI(true); err != nil {
			return true
		}
	}
	return false
}

// Group creation, deduplication and inserting all selected templates form
// one workspace transaction. Only explicitly opted-in definitions are updated.
func (w *Workbench) importAPI(in APIImport) (APIImportResult, error) {
	var result APIImportResult
	if len(in.Operations) == 0 || len(in.Operations) > 5000 {
		return result, errors.New("请勾选 1 至 5000 个接口")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	if in.ProjectID != "" && next.projectIndex(in.ProjectID) < 0 {
		return result, errNoProject
	}
	next.Projects = slices.Clone(next.Projects)
	groups := map[string]string{}
	for _, p := range next.Projects {
		if p.ParentID == in.ProjectID {
			groups[strings.ToLower(p.Name)] = p.ID
		}
	}
	seen := map[string]bool{}
	locations := map[string]int{}
	next.Cases = slices.Clone(next.Cases)
	for i, c := range next.Cases {
		if c.Mode == "api" {
			key := apiCaseKey(c)
			if seen[key] {
				locations[key] = -1
			} else {
				locations[key] = i
			}
			seen[key] = true
		}
	}
	var added []TestCase
	for _, op := range in.Operations {
		base := strings.TrimRight(strings.TrimSpace(cmp.Or(op.BaseURL, in.BaseURL)), "/")
		u, err := apiURL(base)
		if err != nil || u.RawQuery != "" || u.ForceQuery || strings.ContainsAny(base, "{}") {
			return APIImportResult{}, errors.New("请填写不含查询参数的完整 HTTP(S) 基础地址")
		}
		if op.Issue != "" || !validOperationPath(op.Path) {
			return APIImportResult{}, errors.New("请取消选择不支持的操作，检查接口路径和请求类型")
		}
		project := in.ProjectID
		if tag := strings.TrimSpace(op.Tag); tag != "" {
			key := strings.ToLower(tag)
			if groups[key] == "" {
				groups[key] = rand.Text()
				next.Projects = append(next.Projects, Project{ID: groups[key], Name: tag, ParentID: in.ProjectID})
			}
			project = groups[key]
		}
		c := TestCase{ID: rand.Text(), Name: op.Name, Mode: "api", URL: base + op.Path, ProjectID: project, API: op.Request.portable()}
		if err := c.validate(); err != nil {
			return APIImportResult{}, fmt.Errorf("%s · %w", label(op.Name), err)
		}
		k := apiCaseKey(c)
		if seen[k] {
			if i, ok := locations[k]; ok && i >= 0 && in.UpdateContracts && op.ContractIssue == "" {
				delete(locations, k)
				if changed, update := mergeAPIContract(next.Cases[i], c); update {
					if err := changed.validate(); err != nil {
						return APIImportResult{}, err
					}
					next.Cases[i] = changed
					result.Updated++
					if next.pendingAPI(changed) {
						result.Pending++
					}
					if result.FirstID == "" {
						result.FirstID = changed.ID
					}
					continue
				}
			}
			result.Skipped++
			continue
		}
		seen[k] = true
		if _, e := c.prepareAPI(true); e != nil {
			result.Pending++
		}
		if result.FirstID == "" {
			result.FirstID = c.ID
		}
		added = append(added, c)
	}
	result.Added = len(added)
	if err := next.updateCatalog(in); err != nil {
		return APIImportResult{}, err
	}
	if len(added) > 0 || result.Updated > 0 || in.Catalog != nil {
		next.Cases = append(added, next.Cases...)
		if err := w.save(next); err != nil {
			return APIImportResult{}, err
		}
	}
	return result, nil
}
