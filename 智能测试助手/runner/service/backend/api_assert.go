package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

type APICheck struct {
	Text   string `json:"text"`
	Passed bool   `json:"passed"`
	Error  string `json:"error"`
}

// Field selection is deliberately not an expression language.
var apiPathPattern = regexp.MustCompile(`^(?:\$\.)?(?:[^.\[\]\s$]+|\$?\[[0-9]+\])(?:\.[^.\[\]\s$]+|\[[0-9]+\])*$`)
var apiPathSegment = regexp.MustCompile(`[^.\[\]]+|\[[0-9]+\]`)

func lookupJSON(root any, path string) (any, bool) {
	if path == "$" {
		return root, true
	}
	path = strings.TrimPrefix(strings.TrimPrefix(path, "$"), ".")
	for _, token := range apiPathSegment.FindAllString(path, -1) {
		if token[0] == '[' {
			i, err := strconv.Atoi(token[1 : len(token)-1])
			list, ok := root.([]any)
			if err != nil || !ok || i >= len(list) {
				return nil, false
			}
			root = list[i]
		} else {
			obj, ok := root.(map[string]any)
			if !ok {
				return nil, false
			}
			root, ok = obj[token]
			if !ok {
				return nil, false
			}
		}
	}
	return root, true
}

func (a APIAssertion) validate() error {
	switch a.Kind {
	case "status":
		for _, code := range strings.Split(a.Value, ",") {
			code = strings.TrimSpace(code)
			n, err := strconv.Atoi(code)
			if !strings.EqualFold(code, "2xx") && (err != nil || n < 100 || n > 599 || len(code) != 3) {
				return errors.New("请填写状态码或 2xx，多个状态码使用逗号分隔")
			}
		}
	case "time":
		ms, err := strconv.Atoi(a.Value)
		if err != nil || ms <= 0 {
			return errors.New("请填写正整数毫秒值")
		}
	case "header":
		if !validAPIHeader(a.Path) || observedSensitive.MatchString(a.Path) || !headerValueOK(a.Value) || a.Value == "" {
			return errors.New("请填写非敏感响应头及预期值")
		}
	case "exists", "equals", "type", "range", "length", "contains", "matches":
		if a.Path != "$" && !apiPathPattern.MatchString(a.Path) {
			return errors.New("请填写字段路径，如 data.list[0].id")
		}
		switch a.Kind {
		case "type":
			if !slices.Contains([]string{"string", "number", "boolean", "array", "object", "null"}, a.Value) {
				return errors.New("请选择 JSON 类型")
			}
		case "length":
			if n, err := strconv.Atoi(a.Value); err != nil || n < 0 {
				return errors.New("请填写非负整数长度")
			}
		case "range":
			if _, _, ok := bounds(a.Value); !ok {
				return errors.New("请填写包含边界的数字范围，如 [0,100]")
			}
		case "matches":
			if _, err := regexp.Compile(a.Value); err != nil || len(a.Value) > 1024 {
				return errors.New("请填写有效的 Go 正则表达式（最多 1024 字节）")
			}
		}
		if a.Kind != "exists" && strings.TrimSpace(a.Value) == "" {
			return errors.New("请填写预期值")
		}
	default:
		return errors.New("未知的断言类型")
	}
	return nil
}

func decodeAPIJSON(b []byte) (any, bool) {
	if !json.Valid(b) {
		return nil, false
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var val any
	err := dec.Decode(&val)
	return val, err == nil
}

// Compare the coefficient and decimal exponent, preserving every digit of
// large IDs and treating 1.0, 1e0 and 1 as the same JSON number. Do not
// allocate a huge power of ten for a response with a large exponent.
func decimalParts(n json.Number) (string, int64) {
	raw := n.String()
	base, power, exp := strings.Cut(strings.ToLower(raw), "e")
	var scale int64
	if exp {
		parsed, err := strconv.ParseInt(power, 10, 32)
		if err != nil {
			return raw, 0
		}
		scale = parsed
	}
	whole, fraction, _ := strings.Cut(base, ".")
	whole, negative := strings.CutPrefix(whole, "-")
	digits := strings.TrimLeft(whole+fraction, "0")
	if digits == "" {
		return "0", 0
	}
	coefficient := strings.TrimRight(digits, "0")
	scale += int64(len(digits) - len(coefficient) - len(fraction))
	if negative {
		coefficient = "-" + coefficient
	}
	return coefficient, scale
}
func sameJSON(a, b any) bool {
	switch x := a.(type) {
	case json.Number:
		y, ok := b.(json.Number)
		if !ok {
			return false
		}
		if x == y {
			return true
		}
		c1, p1 := decimalParts(x)
		c2, p2 := decimalParts(y)
		return c1 == c2 && p1 == p2
	case map[string]any:
		y, ok := b.(map[string]any)
		return ok && maps.EqualFunc(x, y, sameJSON)
	case []any:
		y, ok := b.([]any)
		return ok && slices.EqualFunc(x, y, sameJSON)
	default:
		return a == b
	}
}

// Assertions may inspect the original response, but report only the field
// name and outcome. Expected and actual business values never become steps.
func evaluateAPI(checks []APIAssertion, data []byte, stats APIStats, headers ...http.Header) ([]APICheck, string) {
	if !slices.ContainsFunc(checks, func(a APIAssertion) bool { return a.Kind == "status" }) || !slices.ContainsFunc(checks, func(a APIAssertion) bool { return !a.Disabled }) {
		checks = append([]APIAssertion{{Kind: "status", Value: "2xx"}}, checks...)
	}
	var out []APICheck
	var root any
	var parsed, valid bool
	failure := ""
	for _, a := range checks {
		if a.Disabled {
			continue
		}
		var check APICheck
		switch a.Kind {
		case "status":
			check.Text = "HTTP 状态码 · " + a.Value
			for _, code := range strings.Split(a.Value, ",") {
				code = strings.TrimSpace(code)
				if code == strconv.Itoa(stats.Status) || strings.EqualFold(code, "2xx") && stats.Status/100 == 2 {
					check.Passed = true
					break
				}
			}
			if !check.Passed {
				check.Error = fmt.Sprintf("实际返回 HTTP %d", stats.Status)
				failure = "HTTP 状态"
				if stats.Status == 401 || stats.Status == 403 {
					failure = "接口认证"
				}
			}
		case "time":
			limit, _ := strconv.ParseInt(a.Value, 10, 64)
			check.Text = fmt.Sprintf("响应耗时 < %d ms", limit)
			check.Passed = stats.Elapsed < limit
			if !check.Passed {
				check.Error = fmt.Sprintf("实际耗时 %d ms", stats.Elapsed)
			}
		case "header":
			check.Text = "响应头 · " + label(a.Path)
			check.Passed = len(headers) > 0 && slices.Contains(headers[0].Values(a.Path), a.Value)
			if !check.Passed {
				check.Error = "响应头缺失或值与预期不符"
			}
		case "exists", "equals", "type", "range", "length", "contains", "matches":
			if !parsed {
				root, valid = decodeAPIJSON(data)
				parsed = true
			}
			check.Text = assertionNames[a.Kind] + " · " + label(a.Path)
			value, exists := lookupJSON(root, a.Path)
			switch {
			case !valid:
				check.Error = "响应不是有效 JSON"
			case !exists:
				check.Error = "未找到字段"
			case a.Kind != "equals":
				check.Passed = fieldMatches(a, value)
				if !check.Passed {
					check.Error = "字段未满足" + assertionNames[a.Kind] + "条件"
				}
			default:
				expected, ok := decodeAPIJSON([]byte(a.Value))
				if !ok {
					expected = a.Value
				}
				check.Passed = sameJSON(value, expected)
				if !check.Passed {
					check.Error = "字段的值或类型与预期不符"
				}
			}
		}
		if !check.Passed && failure == "" {
			failure = "接口断言"
		}
		out = append(out, check)
	}
	return out, failure
}

var assertionNames = map[string]string{"exists": "字段存在", "equals": "字段值相等", "type": "字段类型", "range": "数值范围", "length": "字段长度", "contains": "包含", "matches": "正则匹配"}

// Compare decimal magnitudes without converting an order ID to float64.
func compareNumber(a, b json.Number) (int, bool) {
	left, lp := decimalParts(a)
	right, rp := decimalParts(b)
	if strings.ContainsAny(left+right, "Ee") {
		return 0, false
	}
	sign := func(s string) int {
		if s == "0" {
			return 0
		}
		if s[0] == '-' {
			return -1
		}
		return 1
	}
	lsign, rsign := sign(left), sign(right)
	if lsign != rsign {
		return lsign - rsign, true
	}
	left = strings.TrimPrefix(left, "-")
	right = strings.TrimPrefix(right, "-")
	if d := int64(len(left)-len(right)) + lp - rp; d < 0 {
		return -lsign, true
	} else if d > 0 {
		return lsign, true
	}
	// Coefficients have no trailing zeroes. For a common exponent a shorter
	// prefix sorts before its extension even with implicit trailing zeroes.
	return lsign * strings.Compare(left, right), true
}
func bounds(s string) (json.Number, json.Number, bool) {
	value, _ := decodeAPIJSON([]byte(s))
	pair, ok := value.([]any)
	if !ok || len(pair) != 2 {
		return "", "", false
	}
	lo, l := pair[0].(json.Number)
	hi, h := pair[1].(json.Number)
	if !l || !h {
		return "", "", false
	}
	order, ok := compareNumber(lo, hi)
	return lo, hi, ok && order <= 0
}
func fieldMatches(a APIAssertion, value any) bool {
	if a.Kind == "exists" {
		return true
	}
	typ := "null"
	size := -1
	switch v := value.(type) {
	case string:
		typ = "string"
		size = utf8.RuneCountInString(v)
		if a.Kind == "contains" {
			return strings.Contains(v, a.Value)
		}
		if a.Kind == "matches" {
			ok, _ := regexp.MatchString(a.Value, v)
			return ok
		}
	case json.Number:
		typ = "number"
		if a.Kind == "range" {
			lo, hi, ok := bounds(a.Value)
			if !ok {
				return false
			}
			l, lok := compareNumber(lo, v)
			h, hok := compareNumber(v, hi)
			return lok && hok && l <= 0 && h <= 0
		}
	case bool:
		typ = "boolean"
	case []any:
		typ = "array"
		size = len(v)
		if a.Kind == "contains" {
			needle, ok := decodeAPIJSON([]byte(a.Value))
			if !ok {
				needle = a.Value
			}
			return slices.ContainsFunc(v, func(item any) bool { return sameJSON(item, needle) })
		}
	case map[string]any:
		typ = "object"
		size = len(v)
	}
	if a.Kind == "length" {
		n, err := strconv.Atoi(a.Value)
		return err == nil && size >= 0 && size == n
	}
	return a.Kind == "type" && a.Value == typ
}
