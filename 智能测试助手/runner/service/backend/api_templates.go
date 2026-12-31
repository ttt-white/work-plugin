package main

import (
	"cmp"
	"encoding/json"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/getkin/kin-openapi/openapi3"
)

func (numbers apiExampleNumbers) parameterValue(value any) string {
	switch x := value.(type) {
	case string:
		if n, ok := numbers[x]; ok {
			return n.String()
		}
		return x
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(x)
	}
	return ""
}

func (numbers apiExampleNumbers) apiOperation(doc *openapi3.T, item *openapi3.PathItem, op *openapi3.Operation, method, path string) APIOperation {
	row := APIOperation{Name: cmp.Or(strings.TrimSpace(op.Summary), op.OperationID, method+" "+path), Path: path}
	if len(op.Tags) > 0 {
		row.Tag = strings.TrimSpace(op.Tags[0])
	}
	r := &row.Request
	r.Method = method
	r.TimeoutMS = defaultAPITimeout
	r.Params = []APIParam{}
	r.Auth = "none"
	apiDocumentAuth(doc, op, r)
	// An operation overrides a path parameter with the same (in, name).
	seen := map[string]bool{}
	for _, param := range slices.Concat(op.Parameters, item.Parameters) {
		if param == nil || param.Value == nil {
			row.Issue = "参数引用无效"
			continue
		}
		p := param.Value
		key := p.In + "/" + p.Name
		if seen[key] {
			continue
		}
		seen[key] = true
		if p.In != "query" && p.In != "path" && p.In != "header" {
			if p.Required {
				row.Issue = "暂不支持必填的 " + p.In + " 参数"
			}
			continue
		}
		credential := sensitiveParam.MatchString(p.Name) || apiCredentialParam(doc, p.In, p.Name)
		if p.In == "header" && (credential || strings.EqualFold(p.Name, r.AuthHeader)) {
			if r.Auth == "none" && validAPIHeader(p.Name) {
				r.Auth = "apiKey"
				r.AuthHeader = p.Name
			}
			if !validAPIHeader(p.Name) && p.Required {
				row.Issue = "暂不支持此认证请求头"
			}
			continue
		}
		if credential {
			if p.Required {
				row.Issue = "不支持在网址中传递密钥"
			}
			continue
		}
		example := firstAPIExample(p.Example, p.Examples)
		if example == nil {
			example = p.Extensions["x-example"]
		}
		if example == nil && p.Schema != nil && p.Schema.Value != nil {
			example = schemaDefault(p.Schema.Value)
		}
		required := p.Required || p.In == "path"
		value := ""
		switch sample := example.(type) {
		case []any:
			parts := make([]string, len(sample))
			for i, v := range sample {
				parts[i] = numbers.parameterValue(v)
			}
			if len(parts) > 0 && p.In == "query" && (p.Style == "" || p.Style == "form") && (p.Explode == nil || *p.Explode) {
				for _, part := range parts {
					r.Params = append(r.Params, APIParam{In: p.In, Name: p.Name, Value: part, Required: required})
				}
				continue
			}
			delim := map[string]string{"spaceDelimited": " ", "pipeDelimited": "|"}[p.Style]
			value = strings.Join(parts, cmp.Or(delim, ","))
		default:
			value = numbers.parameterValue(sample)
		}
		r.Params = append(r.Params, APIParam{In: p.In, Name: p.Name, Value: value, Required: required, Disabled: !required && value == ""})
	}
	for _, m := range apiPlaceholder.FindAllStringSubmatch(path, -1) {
		k := "path/" + m[1]
		if !seen[k] {
			r.Params = append(r.Params, APIParam{In: "path", Name: m[1], Required: true})
			seen[k] = true
		}
	}
	if op.RequestBody != nil && op.RequestBody.Value != nil {
		body := op.RequestBody.Value
		r.BodyRequired = body.Required
		content, key := apiJSONMedia(body.Content)
		if content == nil {
			parameterIssue := row.Issue
			row.Issue = "不支持的请求体类型或缺少表单字段定义"
			for _, kind := range []string{"application/x-www-form-urlencoded", "multipart/form-data"} {
				form := body.Content[kind]
				if form == nil || form.Schema == nil || form.Schema.Value == nil || len(form.Schema.Value.Properties) == 0 {
					continue
				}
				row.Issue = parameterIssue
				r.BodyKind = "form"
				if kind == "multipart/form-data" {
					r.BodyKind = "multipart"
				}
				schema := form.Schema.Value
				for _, name := range slices.Sorted(maps.Keys(schema.Properties)) {
					def := schema.Properties[name]
					if def == nil || def.Value == nil || sensitiveParam.MatchString(name) {
						row.Issue = "表单字段无效或包含凭据"
						break
					}
					file := def.Value.Format == "binary" || def.Value.ContentMediaType != ""
					if file && r.BodyKind != "multipart" || def.Value.Type.Is("object") || def.Value.Type.Is("array") {
						row.Issue = "暂不支持嵌套表单"
						break
					}
					required := slices.Contains(schema.Required, name)
					r.Form = append(r.Form, APIFormField{Name: name, File: file, Required: required, Disabled: !required})
				}
				break
			}
		} else {
			example := firstAPIExample(content.Example, content.Examples)
			if content.Schema != nil {
				t := apiSchemaTemplate{budget: 4096, active: map[*openapi3.Schema]bool{}}
				sample := t.expand(content.Schema, "", 0)
				r.RequiredFields = t.required
				if example == nil {
					example = sample
				}
				if t.budget < 0 {
					row.Issue = "请求体定义过大，请拆分后导入"
				}
			}
			if example != nil {
				data, _ := json.MarshalIndent(numbers.bodyExample(example), "", "  ")
				r.Body = string(data)
			}
			if key != "application/json" && key != "*/*" {
				r.Params = append(r.Params, APIParam{In: "header", Name: "Content-Type", Value: key})
			}
		}
	}
	var codes []string
	if op.Responses != nil {
		for status := range op.Responses.Map() {
			if len(status) == 3 && status[0] == '2' && (APIAssertion{Kind: "status", Value: status}).validate() == nil {
				codes = append(codes, status)
			}
		}
	}
	slices.Sort(codes)
	if doc.Info != nil {
		r.Document = label(strings.TrimSpace(doc.Info.Title))
	}
	if spec, e := responseContract(doc, op); e != nil {
		row.ContractIssue = e.Error()
	} else if spec != "" {
		r.Contract = spec
		r.CheckContract = true
	}
	r.Assertions = []APIAssertion{{Kind: "status", Value: cmp.Or(strings.Join(codes, ","), "2xx")}}
	return row
}

// Even an alternative scheme can identify a custom credential parameter.
// Never copy a sample API key into saved headers or the query string.
func apiCredentialParam(doc *openapi3.T, location, name string) bool {
	if doc.Components != nil {
		for _, ref := range doc.Components.SecuritySchemes {
			if ref != nil && ref.Value != nil && ref.Value.Type == "apiKey" && ref.Value.In == location && strings.EqualFold(ref.Value.Name, name) {
				return true
			}
		}
	}
	return false
}

func apiDocumentAuth(doc *openapi3.T, op *openapi3.Operation, r *APIRequest) {
	security := doc.Security
	if op.Security != nil {
		security = *op.Security
	}
	for _, set := range security {
		if len(set) == 0 {
			return
		}
		// Security objects are alternatives, but all schemes in one object
		// are required together. Never silently select half of a requirement.
		if len(set) != 1 || doc.Components == nil {
			continue
		}
		for _, name := range slices.Sorted(maps.Keys(set)) {
			ref := doc.Components.SecuritySchemes[name]
			if ref == nil || ref.Value == nil {
				continue
			}
			scheme := ref.Value
			if scheme.Type == "http" && strings.EqualFold(scheme.Scheme, "bearer") {
				r.Auth = "bearer"
				return
			}
			if scheme.Type == "apiKey" && scheme.In == "header" && validAPIHeader(scheme.Name) {
				r.Auth = "apiKey"
				r.AuthHeader = scheme.Name
				return
			}
		}
	}
	if len(security) > 0 {
		r.Auth = "pending"
	}
}
func apiJSONMedia(content openapi3.Content) (*openapi3.MediaType, string) {
	if content["application/json"] != nil {
		return content["application/json"], "application/json"
	}
	for _, k := range slices.Sorted(maps.Keys(content)) {
		typ, _, _ := strings.Cut(strings.ToLower(k), ";")
		if typ == "application/json" || strings.HasSuffix(typ, "+json") {
			return content[k], k
		}
	}
	return content["*/*"], "*/*"
}
func firstAPIExample(value any, examples openapi3.Examples) any {
	if value != nil {
		return value
	}
	for _, k := range slices.Sorted(maps.Keys(examples)) {
		e := examples[k]
		if e != nil && e.Value != nil && e.Value.Value != nil {
			return e.Value.Value
		}
	}
	return nil
}
func schemaDefault(s *openapi3.Schema) any {
	if s.Example != nil {
		return s.Example
	}
	if len(s.Examples) > 0 {
		return s.Examples[0]
	}
	if s.Default != nil {
		return s.Default
	}
	return s.Const
}
func (numbers apiExampleNumbers) bodyExample(data any) any {
	switch x := data.(type) {
	case string:
		if n, ok := numbers[x]; ok {
			return n
		}
	case map[string]any:
		out := map[string]any{}
		for k, v := range x {
			if !sensitiveParam.MatchString(k) {
				out[k] = numbers.bodyExample(v)
			}
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, v := range x {
			out[i] = numbers.bodyExample(v)
		}
		return out
	}
	return data
}

// Use documented examples and defaults, not invented business values. Null
// placeholders make required fields visible but keep execution blocked.
type apiSchemaTemplate struct {
	budget   int
	active   map[*openapi3.Schema]bool
	required []string
}

func (t *apiSchemaTemplate) expand(ref *openapi3.SchemaRef, path string, depth int) any {
	t.budget--
	if ref == nil || ref.Value == nil || t.active[ref.Value] || depth > 20 || t.budget < 0 {
		return nil
	}
	s := ref.Value
	t.active[s] = true
	defer delete(t.active, s)
	obj := map[string]any{}
	for _, part := range s.AllOf {
		if o, ok := t.expand(part, path, depth+1).(map[string]any); ok {
			maps.Copy(obj, o)
		}
	}
	// The required keyword can be declared separately from properties,
	// notably in schemas assembled with allOf.
	keys := slices.Concat(slices.Collect(maps.Keys(s.Properties)), s.Required)
	slices.Sort(keys)
	for _, k := range slices.Compact(keys) {
		prop := s.Properties[k]
		if prop != nil && prop.Value != nil && prop.Value.ReadOnly {
			continue
		}
		child := path + "/" + strings.ReplaceAll(strings.ReplaceAll(k, "~", "~0"), "/", "~1")
		required := slices.Contains(s.Required, k)
		if required {
			t.required = append(t.required, child)
		}
		v := t.expand(prop, child, depth+1)
		if t.budget < 0 {
			return nil
		}
		if v != nil || required && obj[k] == nil {
			obj[k] = v
		}
	}
	var item any
	if s.Items != nil {
		item = t.expand(s.Items, path+"/~2", depth+1)
	}
	if sample := schemaDefault(s); sample != nil {
		return sample
	}
	if item != nil {
		return []any{item}
	}
	if len(obj) > 0 {
		return obj
	}
	return nil
}
