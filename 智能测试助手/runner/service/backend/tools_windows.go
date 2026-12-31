package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
)

const nodeName = "node.exe"

func systemBrowserPath(name string) string {
	var suffix string
	switch name {
	case "chrome":
		suffix = `Google\Chrome\Application\chrome.exe`
	case "msedge":
		suffix = `Microsoft\Edge\Application\msedge.exe`
	default:
		return ""
	}
	for _, k := range []string{"LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"} {
		if root := os.Getenv(k); filepath.IsAbs(root) {
			if path := filepath.Join(root, suffix); executable(path) {
				return path
			}
		}
	}
	return ""
}

func windowsCandidates(name string, folders ...string) []string {
	var paths []string
	if path, err := exec.LookPath(name); err == nil && filepath.IsAbs(path) {
		paths = append(paths, path)
	}
	for _, env := range []string{"ProgramFiles", "LOCALAPPDATA", "ProgramFiles(x86)"} {
		root := os.Getenv(env)
		if !filepath.IsAbs(root) {
			continue
		}
		for _, folder := range folders {
			paths = append(paths, filepath.Join(root, folder, name))
		}
	}
	return paths
}
func windowsBinary(name string, folders ...string) string {
	for _, path := range windowsCandidates(name, folders...) {
		if executable(path) {
			return path
		}
	}
	return ""
}
func nodeCandidates() []string {
	paths := windowsCandidates(nodeName, "nodejs", `Programs\nodejs`)
	for _, env := range []string{"NVM_SYMLINK", "FNM_MULTISHELL_PATH"} {
		if path := os.Getenv(env); filepath.IsAbs(path) {
			paths = append(paths, filepath.Join(path, nodeName))
		}
	}
	if root := os.Getenv("NVM_HOME"); filepath.IsAbs(root) {
		versions, _ := os.ReadDir(root)
		slices.SortFunc(versions, func(a, b os.DirEntry) int { return compareVersions(b.Name(), a.Name()) })
		for _, dir := range versions {
			if dir.IsDir() {
				paths = append(paths, filepath.Join(root, dir.Name(), nodeName))
			}
		}
	}
	return paths
}
func npmPath(node string) string {
	dirs := []string{filepath.Dir(node)}
	if path, err := exec.LookPath("npm.cmd"); err == nil {
		dirs = append(dirs, filepath.Dir(path))
	}
	if root := os.Getenv("APPDATA"); filepath.IsAbs(root) {
		dirs = append(dirs, filepath.Join(root, "npm"))
	}
	for _, dir := range dirs {
		path := filepath.Join(dir, "node_modules", "npm", "bin", "npm-cli.js")
		if filepath.IsAbs(path) && fileExists(path) {
			return path
		}
	}
	return ""
}
func egoBinary() string {
	return windowsBinary("ego-browser.exe", `Programs\ego lite`, `Programs\ego-browser`, `Microsoft\WinGet\Links`)
}
func ffmpegBinary() string {
	return windowsBinary("ffmpeg.exe", `ffmpeg\bin`, `Microsoft\WinGet\Links`)
}
