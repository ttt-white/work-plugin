package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	sourceFileLimit  = 512 << 10
	sourceIndexLimit = 64 << 20
	sourceFileCount  = 12000
	sourceEntryLimit = 60000
)

var sourceExtensions = strings.Fields(".ts .tsx .js .jsx .mjs .cjs .vue .svelte .astro .html .htm .css .scss .less .java .kt .kts .scala .groovy .go .py .rb .php .rs .cs .fs .swift .m .mm .h .hpp .c .cc .cpp .dart .sql .graphql .gql .proto .jsp .twig .erb .razor .ex .exs .lua .pl .xml .json .properties .yaml .yml")
var privateName = regexp.MustCompile(`(?i)(^|[-_.])(env|secrets?|credentials?|passwords?|passwds?|tokens?|keystore|id_rsa|id_ed25519|certs?|certificates?|keychain|private[-_]?key|api[-_]?keys?|service[-_]?account|keys?|auth[._-]?config|application-local|appsettings|local.settings|config.local)([-_.]|$)`)
var privateLine = regexp.MustCompile(`(?i)(?:-----BEGIN |-----END |private[-_ ]?key|authorization|set-cookie|\bcookie\b|client[-_ ]?secret|access[-_ ]?key|credential|\bdsn\b|jdbc:|(?:postgres(?:ql)?|mongodb(?:\+srv)?|redis|mysql|amqp|https?)://[^/\s]+@|(?:secret|token|password|passwd|api[-_ ]?key|密钥|口令|密码)["'\s]*[:=]|\b(?:sk-|gh[pousr]_|AKIA|eyJ)[a-zA-Z0-9_./+\-]{6,})`)
var localPath = regexp.MustCompile(`(?i)(?:file://|\b[a-z]:[\\/]|/(?:Users|home|tmp|private|opt|Volumes|var|mnt|root|etc|srv|usr|data|Applications|Library|System)/)[^\s"'<>]+`)
var sourceEmail = regexp.MustCompile(`[\w.!#$%&'*+/=?^_{|}~-]+@[\w.-]+\.[\w-]+`)

func sourceIgnored(name string) bool {
	name = strings.ToLower(name)
	if name == "" || name[0] == '.' || strings.IndexFunc(name, unicode.IsControl) >= 0 || !utf8.ValidString(name) || privateName.MatchString(name) || sourceEmail.MatchString(name) {
		return true
	}
	switch name {
	case "node_modules", "bower_components", "vendor", "dist", "build", "out", "target", "coverage", "bin", "obj", "__pycache__", "venv", "cache", "logs", "log", "tmp", "temp", "generated", "pods", "deriveddata", "packages.lock.json", "package-lock.json", "composer.lock", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "go.sum", "test-results", "playwright-report", "midscene_run", "workspace.json", "source-diagnosis.json", "input.json", "result.json", "progress.json":
		return true
	}
	return strings.HasSuffix(name, ".min.js") || strings.HasSuffix(name, ".min.css") || strings.HasSuffix(name, ".bundle.js") || strings.HasSuffix(name, ".generated.ts") || strings.HasSuffix(name, ".app")
}

func allowedSource(path string) bool {
	if len(path) > 480 || !validSourcePath(path) || !slices.Contains(sourceExtensions, strings.ToLower(filepath.Ext(path))) {
		return false
	}
	for part := range strings.SplitSeq(path, "/") {
		if sourceIgnored(part) {
			return false
		}
	}
	return true
}
func sourceClip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n] + "…"
}
func cleanSourceText(s string, limit int) string {
	if privateLine.MatchString(s) {
		return "[已隐藏敏感内容]"
	}
	return sourceClip(sourceEmail.ReplaceAllString(localPath.ReplaceAllString(mask(s), "[本机路径]"), "[邮箱]"), limit)
}

// Include the line before the requested range when checking wrapped
// assignments. A secret can begin just inside the preview's first line.
func cleanSourceLines(lines []string, start, end int) []string {
	out := make([]string, 0, end-start)
	hidden := false
	for i := max(start-1, 0); i < end; i++ {
		line := strings.TrimSuffix(lines[i], "\r")
		text := strings.TrimSpace(line)
		hide := hidden || privateLine.MatchString(line)
		if text != "" {
			hidden = hide && (strings.HasSuffix(text, "=") || strings.HasSuffix(text, ":") || strings.HasSuffix(text, "+") || strings.HasSuffix(text, "\\"))
		}
		if i < start {
			continue
		}
		if hide {
			out = append(out, "[已隐藏敏感内容]")
		} else {
			out = append(out, cleanSourceText(line, 400))
		}
	}
	return out
}
func readSource(root *os.Root, path string) ([]byte, string, error) {
	if !allowedSource(path) {
		return nil, "", errSourceFolder
	}
	data, err := sourceBytes(root, path, sourceFileLimit)
	if err != nil || !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 || bytes.Contains(data, []byte("-----BEGIN ")) {
		return nil, "", errSourceFolder
	}
	return data, fmt.Sprintf("%x", sha256.Sum256(data)), nil
}

// In-memory only. Reopen the original by ID before displaying any code or
// approving an outbound request. Only metadata and references go to reports.
type sourceFile struct {
	path, checksum, text string
	info                 os.FileInfo
}
type sourceIndex struct {
	files   []*sourceFile
	size    int64
	partial bool
}
type sourceBudget struct {
	bytes          int64
	files, entries int
}

func sourceIndexFolder(ctx context.Context, folder SourceFolder, prev *sourceIndex, b *sourceBudget) (*sourceIndex, error) {
	root, err := folder.open()
	if err != nil {
		return nil, err
	}
	defer root.Close()
	known := map[string]*sourceFile{}
	if prev != nil {
		for _, f := range prev.files {
			known[f.path] = f
		}
	}
	idx := new(sourceIndex)
	limit := func() bool {
		return b.entries >= sourceEntryLimit || b.files >= sourceFileCount || b.bytes >= sourceIndexLimit || ctx.Err() != nil
	}
	// Process bounded directory pages so one huge directory cannot bypass the budget.
	var visit func(string, int) error
	visit = func(dir string, depth int) error {
		if limit() || depth > 32 {
			idx.partial = true
			return nil
		}
		d, e := root.OpenFile(dir, sourceDirFlags, 0)
		if e != nil {
			return errSourceFolder
		}
		defer d.Close()
		if dir != "." {
			expected, err := sourceStat(root, dir)
			if err != nil || !expected.IsDir() {
				return errSourceFolder
			}
			if opened, err := d.Stat(); err != nil || sourceLink(opened) || !os.SameFile(expected, opened) {
				return errSourceFolder
			}
		}
		for {
			list, readErr := d.ReadDir(128)
			for _, ent := range list {
				if limit() {
					idx.partial = true
					return nil
				}
				b.entries++
				if ent.Type()&fs.ModeSymlink != 0 || sourceIgnored(ent.Name()) {
					continue
				}
				path := filepath.ToSlash(filepath.Join(dir, ent.Name()))
				if ent.IsDir() {
					if visit(path, depth+1) != nil {
						idx.partial = true
					}
					continue
				}
				if !ent.Type().IsRegular() || !allowedSource(path) {
					continue
				}
				info, e := ent.Info()
				if e != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > sourceFileLimit {
					continue
				}
				if b.bytes+info.Size() > sourceIndexLimit {
					idx.partial = true
					continue
				}
				b.bytes += info.Size()
				b.files++
				f := known[path]
				if f == nil || f.info.Size() != info.Size() || f.info.ModTime() != info.ModTime() || !os.SameFile(f.info, info) {
					data, checksum, e := readSource(root, path)
					if e != nil {
						continue
					}
					f = &sourceFile{path: path, checksum: checksum, text: strings.ToLower(string(data)), info: info}
				}
				idx.size += int64(len(f.text))
				idx.files = append(idx.files, f)
			}
			if readErr == io.EOF {
				return nil
			}
			if readErr != nil {
				return errSourceFolder
			}
		}
	}
	if visit(".", 0) != nil {
		return nil, errSourceFolder
	}
	slices.SortFunc(idx.files, func(a, b *sourceFile) int { return strings.Compare(a.path, b.path) })
	return idx, nil
}
