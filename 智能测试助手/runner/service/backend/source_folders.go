package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/egoist/mygo"
)

// Private to the local workspace. Project itself also travels through import,
// asset backup and case files and must never carry a directory permission.
type SourceRule struct {
	Mode     string         `json:"mode"`
	Auto     bool           `json:"auto"`
	Folders  []SourceFolder `json:"folders"`
	Revision string         `json:"revision,omitempty"`
}

type SourceFolder struct {
	ID       string         `json:"id"`
	Alias    string         `json:"alias"`
	Path     string         `json:"path"`
	Identity string         `json:"identity"`
	Info     *SourceVersion `json:"info,omitempty"`
}

type SourceVersion struct {
	Alias    string `json:"alias"`
	Kind     string `json:"kind"`
	State    string `json:"state"`
	Commit   string `json:"commit,omitempty"`
	Worktree string `json:"worktree,omitempty"`
}

type folderChoice struct {
	folder  SourceFolder
	expires time.Time
}

// The first explicit rule, including an opt-out, applies to the entire subtree.
func (s Workspace) sourceRule(id string) SourceRule {
	if len(s.Sources) != 0 {
		for i := 0; id != "" && i < len(s.Projects); i++ {
			n := s.projectIndex(id)
			if n < 0 {
				break
			}
			if rule, ok := s.Sources[id]; ok && rule.Mode != "inherit" {
				return rule
			}
			id = s.Projects[n].ParentID
		}
	}
	return SourceRule{}
}

var errSourceFolder = errors.New("源码目录不可用或已被替换，请重新选择")
var errSourceChanged = errors.New("关联目录或源码已变化，请按当前源码重新排查")

const maxSourceFolders = 16

// The identity is taken from the opened root, never by reopening its name.
func sourceIdentity(root *os.Root, expected os.FileInfo) string {
	dir, err := root.Open(".")
	if err != nil {
		return ""
	}
	defer dir.Close()
	st, err := dir.Stat()
	if err != nil || !st.IsDir() || sourceLink(st) || !os.SameFile(expected, st) {
		return ""
	}
	return directoryIdentity(dir, st)
}

func validSourcePath(path string) bool {
	return path != "." && fs.ValidPath(path) && filepath.IsLocal(path) && !strings.ContainsAny(path, `\:`)
}

// Pin the directory chosen in the native dialog, even across application
// restarts. Never follow a replacement symlink or a new directory at that path.
func (folder SourceFolder) open() (*os.Root, error) {
	if !filepath.IsAbs(folder.Path) || folder.Path == filepath.Dir(folder.Path) || folder.Identity == "" {
		return nil, errSourceFolder
	}
	info, err := os.Lstat(folder.Path)
	if err != nil || !info.IsDir() || sourceLink(info) {
		return nil, errSourceFolder
	}
	root, err := os.OpenRoot(folder.Path)
	if err != nil {
		return nil, errSourceFolder
	}
	if sourceIdentity(root, info) != folder.Identity {
		root.Close()
		return nil, errSourceFolder
	}
	return root, nil
}

// Check every component before opening. Root additionally enforces containment
// if a concurrent rename happens between the metadata check and the read.
func sourceStat(root *os.Root, path string) (os.FileInfo, error) {
	if !validSourcePath(path) {
		return nil, errSourceFolder
	}
	for i := 0; i <= len(path); i++ {
		if i < len(path) && path[i] != '/' {
			continue
		}
		st, e := root.Lstat(path[:i])
		if e != nil || sourceLink(st) {
			return nil, errSourceFolder
		}
		if i == len(path) {
			return st, nil
		}
		if !st.IsDir() {
			return nil, errSourceFolder
		}
	}
	return nil, errSourceFolder
}

func sourceBytes(root *os.Root, path string, maxSize int64) ([]byte, error) {
	st, e := sourceStat(root, path)
	if e != nil || !st.Mode().IsRegular() || st.Size() > maxSize {
		return nil, errSourceFolder
	}
	file, e := root.OpenFile(path, sourceFileFlags, 0)
	if e != nil {
		return nil, errSourceFolder
	}
	defer file.Close()
	if current, e := file.Stat(); e != nil || !current.Mode().IsRegular() || sourceLink(current) || !os.SameFile(st, current) {
		return nil, errSourceFolder
	}
	b, e := io.ReadAll(io.LimitReader(file, maxSize+1))
	if e != nil || int64(len(b)) != st.Size() {
		return nil, errSourceFolder
	}
	return b, nil
}

func newSourceFolder(path string) (SourceFolder, error) {
	if info, err := os.Lstat(filepath.Clean(path)); err != nil || !info.IsDir() || sourceLink(info) {
		return SourceFolder{}, errSourceFolder
	}
	path, err := filepath.EvalSymlinks(path)
	if err != nil || !filepath.IsAbs(path) || filepath.Dir(path) == path || !utf8.ValidString(path) {
		return SourceFolder{}, errSourceFolder
	}
	st, e := os.Lstat(path)
	if e != nil || !st.IsDir() || sourceLink(st) || sourceIgnored(filepath.Base(path)) {
		return SourceFolder{}, errSourceFolder
	}
	if home, err := os.UserHomeDir(); err == nil {
		if parent, err := os.Stat(home); err == nil && os.SameFile(st, parent) {
			return SourceFolder{}, errors.New("请选择具体项目目录，不能关联整个用户目录")
		}
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return SourceFolder{}, errSourceFolder
	}
	defer root.Close()
	identity := sourceIdentity(root, st)
	if identity == "" {
		return SourceFolder{}, errSourceFolder
	}
	folder := SourceFolder{ID: rand.Text(), Path: path, Alias: filepath.Base(path), Identity: identity}
	return folder, nil
}

func (folder SourceFolder) inspect(ctx context.Context) SourceVersion {
	v := SourceVersion{Alias: folder.Alias, State: "不可用"}
	root, err := folder.open()
	if err != nil {
		return v
	}
	defer root.Close()
	dir, err := root.Open(".")
	if err != nil {
		return v
	}
	_, err = dir.ReadDir(1)
	dir.Close()
	if err != nil && err != io.EOF {
		return v
	}
	v.State = "可用"
	var kinds []string
	for _, marker := range [][2]string{{"package.json", "JS / TS"}, {"go.mod", "Go"}, {"pom.xml", "Java"}, {"build.gradle", "Java / Kotlin"}, {"build.gradle.kts", "Kotlin"}, {"pyproject.toml", "Python"}, {"requirements.txt", "Python"}, {"Cargo.toml", "Rust"}, {"composer.json", "PHP"}, {"Gemfile", "Ruby"}, {"pubspec.yaml", "Dart"}, {"Package.swift", "Swift"}} {
		if st, err := root.Lstat(marker[0]); err == nil && st.Mode().IsRegular() && !slices.Contains(kinds, marker[1]) {
			kind := marker[1]
			if marker[0] == "package.json" {
				if data, err := sourceBytes(root, "package.json", 256<<10); err == nil {
					for _, framework := range []string{"Vue", "React", "Angular", "Svelte", "Next", "Nuxt"} {
						if strings.Contains(string(data), `"`+strings.ToLower(framework)+`"`) {
							kind = framework
							break
						}
					}
				}
			}
			kinds = append(kinds, kind)
		}
	}
	v.Kind = strings.Join(kinds, " · ")
	if v.Kind == "" {
		v.Kind = "通用源码"
	}
	v.Commit, v.Worktree = sourceGit(ctx, root)
	return v
}

// Only this native method can mint new folder IDs. There is no bound API for
// inspecting a path supplied by JavaScript or by a model.
func (d *Desktop) ChooseSourceFolders(multiple bool) ([]SourceFolder, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: "选择项目源码文件夹", Directory: true, Multiple: multiple})
	if err != nil || len(paths) == 0 {
		return []SourceFolder{}, err
	}
	return localCall[[]SourceFolder](d.client, "source.choose", desktopArgs{IDs: paths})
}
func (d *Desktop) CheckSourceFolders(ids []string) ([]SourceFolder, error) {
	return localCall[[]SourceFolder](d.client, "source.check", desktopArgs{IDs: ids})
}
func (d *Desktop) SaveProjectSources(p Project, wrapID string, rule SourceRule) (Project, error) {
	return localCall[Project](d.client, "source.save", desktopArgs{Project: p, ID: wrapID, SourceRule: rule})
}

func (w *Workbench) sourceFolders(items []string, choose bool) ([]SourceFolder, error) {
	if len(items) > maxSourceFolders {
		return nil, fmt.Errorf("每个项目组最多关联 %d 个源码目录", maxSourceFolders)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	folders := make([]SourceFolder, 0, len(items))
	if choose {
		for _, path := range items {
			f, err := newSourceFolder(path)
			if err != nil {
				return nil, err
			}
			folders = append(folders, f)
		}
	} else {
		w.mu.Lock()
		known := make(map[string]SourceFolder)
		for _, rule := range w.state.Sources {
			for _, f := range rule.Folders {
				known[f.ID] = f
			}
		}
		for _, id := range items {
			if f, ok := known[id]; ok {
				folders = append(folders, f)
			} else if c, ok := w.source.choices[id]; ok && time.Now().Before(c.expires) {
				folders = append(folders, c.folder)
			}
		}
		w.mu.Unlock()
		if len(folders) != len(items) {
			return nil, errSourceFolder
		}
	}
	for i, f := range folders {
		info := f.inspect(ctx)
		if choose && info.State != "可用" {
			return nil, errSourceFolder
		}
		folders[i].Info = &info
	}
	if choose {
		w.mu.Lock()
		defer w.mu.Unlock()
		choices := w.source.choices
		if choices == nil {
			choices = make(map[string]folderChoice)
			w.source.choices = choices
		}
		now := time.Now()
		for key, c := range choices {
			if now.After(c.expires) {
				delete(choices, key)
			}
		}
		for _, f := range folders {
			f.Info = nil
			choices[f.ID] = folderChoice{f, now.Add(time.Hour)}
		}
	}
	return folders, nil
}

// Called under w.mu, with no filesystem IO. The UI can rename a permission
// or replace it using a picker ID, but cannot alter its path or identity.
func (w *Workbench) validateSources(prev, in SourceRule) (SourceRule, error) {
	if prev.Revision != in.Revision {
		return SourceRule{}, errors.New("源码配置已变化，请重新打开项目组")
	}
	out := SourceRule{Mode: in.Mode, Revision: rand.Text(), Folders: []SourceFolder{}}
	switch in.Mode {
	case "inherit", "off":
		return out, nil
	case "own":
	default:
		return out, errors.New("无效的源码关联方式")
	}
	if len(in.Folders) == 0 || len(in.Folders) > maxSourceFolders {
		return out, fmt.Errorf("请关联 1 到 %d 个源码目录", maxSourceFolders)
	}
	out.Auto = in.Auto
	for _, choice := range in.Folders {
		alias := strings.TrimSpace(choice.Alias)
		if alias == "" || utf8.RuneCountInString(alias) > 60 || strings.ContainsAny(alias, "/\\:") || strings.IndexFunc(alias, unicode.IsControl) >= 0 || mask(alias) != alias {
			return out, errors.New("请使用简短的目录别名，避免路径或敏感信息")
		}
		var f SourceFolder
		if i := slices.IndexFunc(prev.Folders, func(f SourceFolder) bool { return f.ID == choice.ID }); i >= 0 {
			f = prev.Folders[i]
		} else if c, ok := w.source.choices[choice.ID]; ok && time.Now().Before(c.expires) {
			f = c.folder
		}
		if f.ID == "" {
			return out, errors.New("目录选择已过期，请通过文件夹选择器重新关联")
		}
		for _, other := range out.Folders {
			if other.Identity == f.Identity {
				return out, errors.New("同一源码目录只能关联一次")
			}
			if strings.EqualFold(other.Alias, alias) {
				return out, errors.New("请为各个源码目录设置不同的别名")
			}
		}
		f.Alias = alias
		f.Info = nil
		out.Folders = append(out.Folders, f)
	}
	// Renaming a group alone must not invalidate a running source scan.
	if prev.Mode == out.Mode && prev.Auto == out.Auto && slices.Equal(prev.Folders, out.Folders) {
		return prev, nil
	}
	return out, nil
}
