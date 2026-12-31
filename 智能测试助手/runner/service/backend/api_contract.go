package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"regexp"
	"strings"

	"github.com/getkin/kin-openapi/openapi3"
)

// Save only JSON response schemas and their reachable local components.
// Never attach the API document, servers, security definitions or samples.
func responseContract(doc *openapi3.T, op *openapi3.Operation) (string, error) {
	if op.Responses == nil {
		return "", nil
	}
	defs := map[string]any{}
	responses := map[string]any{}
	var queue []string
	seen := map[string]bool{}
	const maxSize = 1 << 20
	remaining := maxSize
	var clean func(any, bool)
	clean = func(raw any, names bool) {
		switch node := raw.(type) {
		case []any:
			for _, v := range node {
				clean(v, false)
			}
		case map[string]any:
			for k, v := range node {
				if names {
					clean(v, false)
					continue
				}
				switch k {
				case "examples", "example", "default", "description", "externalDocs", "xml", "title", "$comment":
					delete(node, k)
					continue
				case "enum", "const":
					continue
				case "$ref":
					ref, _ := v.(string)
					if name, ok := strings.CutPrefix(ref, "#/components/schemas/"); ok && !seen[name] {
						seen[name] = true
						queue = append(queue, name)
					}
				}
				if strings.HasPrefix(k, "x-") {
					delete(node, k)
					continue
				}
				clean(v, k == "properties" || k == "patternProperties" || k == "$defs" || k == "dependentSchemas")
			}
		}
	}
	snapshot := func(ref *openapi3.SchemaRef) (any, error) {
		b, err := json.Marshal(ref)
		remaining -= len(b)
		if err != nil || remaining < 0 {
			return nil, errors.New("响应定义过大")
		}
		root, ok := decodeAPIJSON(b)
		if !ok {
			return nil, errors.New("响应定义无效")
		}
		clean(root, false)
		return root, nil
	}
	hasSchema := false
	for code, response := range op.Responses.Map() {
		if response == nil || response.Value == nil {
			continue
		}
		content := map[string]any{}
		for media, entry := range response.Value.Content {
			if entry == nil || entry.Schema == nil || entry.Schema.Value == nil {
				continue
			}
			if !strings.Contains(strings.ToLower(media), "json") && media != "*/*" {
				continue
			}
			schema, err := snapshot(entry.Schema)
			if err != nil {
				return "", err
			}
			content[media] = map[string]any{"schema": schema}
			hasSchema = true
		}
		responses[code] = map[string]any{"description": "response", "content": content}
	}
	if !hasSchema {
		return "", nil
	}
	for len(queue) > 0 {
		k := queue[0]
		queue = queue[1:]
		name := strings.ReplaceAll(strings.ReplaceAll(k, "~1", "/"), "~0", "~")
		if doc.Components == nil || doc.Components.Schemas[name] == nil {
			return "", errors.New("响应引用缺失")
		}
		schema, err := snapshot(doc.Components.Schemas[name])
		if err != nil {
			return "", err
		}
		defs[name] = schema
	}
	spec, err := json.Marshal(map[string]any{"openapi": doc.OpenAPI, "info": map[string]string{"title": "Response", "version": "1"}, "components": map[string]any{"schemas": defs}, "paths": map[string]any{"/response": map[string]any{"get": map[string]any{"responses": responses}}}})
	if err != nil || len(spec) > maxSize {
		return "", errors.New("响应定义超过 1 MB")
	}
	if _, err := loadContract(string(spec)); err != nil {
		return "", err
	}
	return string(spec), nil
}

func loadContract(spec string) (doc *openapi3.T, err error) {
	invalid := errors.New("响应契约无效，请重新导入有效的 OpenAPI JSON 定义")
	defer func() {
		if recover() != nil {
			doc = nil
			err = invalid
		}
	}()
	if len(spec) > 1<<20 || !json.Valid([]byte(spec)) {
		return nil, invalid
	}
	loader := openapi3.NewLoader()
	loader.IsExternalRefsAllowed = false
	doc, err = loader.LoadFromData([]byte(spec))
	if err != nil || doc.Paths == nil || doc.Paths.Value("/response") == nil || doc.Paths.Value("/response").Get == nil || doc.Paths.Value("/response").Get.Responses == nil || doc.Validate(context.Background(), openapi3.DisableExamplesValidation()) != nil {
		return nil, invalid
	}
	return doc, nil
}

var safeSchemaKey = regexp.MustCompile(`^[\p{L}\p{N}_-]{1,64}$`)

// A response key may be a customer identifier. Display only fields declared
// at that position, even if the key happens to occur in an enum elsewhere.
func contractPath(schema *openapi3.Schema, issue *openapi3.SchemaError) string {
	var path strings.Builder
	path.WriteString("$")
	for _, part := range issue.JSONPointer() {
		if path.Len() > 384 || schema == nil {
			path.WriteString("[*]")
			break
		}
		child := schema.Properties[part]
		if child != nil && safeSchemaKey.MatchString(part) && !observedSensitive.MatchString(part) {
			path.WriteByte('.')
			path.WriteString(part)
		} else {
			path.WriteString("[*]")
			if child == nil {
				child = schema.Items
				if child == nil {
					child = schema.AdditionalProperties.Schema
				}
			}
		}
		schema = nil
		if child != nil {
			schema = child.Value
		}
	}
	if issue.SchemaField == "required" && issue.Schema != nil {
		if obj, ok := issue.Value.(map[string]any); ok {
			for _, k := range issue.Schema.Required {
				if _, has := obj[k]; !has && safeSchemaKey.MatchString(k) && !observedSensitive.MatchString(k) && !strings.HasSuffix(path.String(), "."+k) {
					path.WriteByte('.')
					path.WriteString(k)
					break
				}
			}
		}
	}
	return label(path.String())
}

func checkContract(raw string, status int, contentType string, data []byte) (check APICheck) {
	check.Text = "OpenAPI 响应结构"
	defer func() {
		if recover() != nil {
			check.Passed = false
			check.Error = "响应结构校验未完成"
		}
	}()
	spec, err := loadContract(raw)
	if err != nil {
		check.Error = err.Error()
		return
	}
	responses := spec.Paths.Value("/response").Get.Responses
	ref := responses.Status(status)
	if ref == nil {
		ref = responses.Default()
	}
	if ref == nil || ref.Value == nil {
		check.Error = "文档未定义此响应状态码"
		return
	}
	media, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		check.Error = "缺少有效的响应 Content-Type"
		return
	}
	entry := ref.Value.Content.Get(media)
	if entry == nil || entry.Schema == nil || entry.Schema.Value == nil {
		check.Error = "此状态码和媒体类型没有匹配的响应结构"
		return
	}
	root, valid := decodeAPIJSON(data)
	if !valid {
		check.Error = "响应不是有效 JSON"
		return
	}
	opts := []openapi3.SchemaValidationOption{openapi3.VisitAsResponse()}
	if !strings.HasPrefix(spec.OpenAPI, "3.0.") {
		opts = append(opts, openapi3.EnableJSONSchema2020())
	}
	if err := entry.Schema.Value.VisitJSON(root, opts...); err != nil {
		// The library error includes actual values and schema excerpts. Only pass
		// known field names and the failed keyword to persistent results.
		location := "$"
		keyword := "schema"
		var issue *openapi3.SchemaError
		if errors.As(err, &issue) {
			if safeSchemaKey.MatchString(issue.SchemaField) {
				keyword = issue.SchemaField
			}
			location = contractPath(entry.Schema.Value, issue)
		}
		check.Error = fmt.Sprintf("响应不符合契约 · %s · %s", location, keyword)
		return
	}
	check.Passed = true
	return
}
