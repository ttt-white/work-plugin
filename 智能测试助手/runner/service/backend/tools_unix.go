//go:build !windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
)

const nodeName = "node"

func systemBrowserPath(name string) string {
	if name == "chrome" {
		return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
	}
	return ""
}

func nodeCandidates() []string {
	var paths []string
	if bin, err := exec.LookPath("node"); err == nil {
		paths = append(paths, bin)
	}
	paths = append(paths, "/opt/homebrew/bin/node", "/usr/local/bin/node", "/opt/homebrew/opt/node@24/bin/node", "/usr/local/opt/node@24/bin/node")
	home, _ := os.UserHomeDir()
	for _, root := range []string{os.Getenv("NVM_DIR"), filepath.Join(home, ".nvm")} {
		if !filepath.IsAbs(root) {
			continue
		}
		dir := filepath.Join(root, "versions", "node")
		names, _ := os.ReadDir(dir)
		slices.SortFunc(names, func(a, b os.DirEntry) int { return compareVersions(b.Name(), a.Name()) })
		for _, name := range names {
			if name.IsDir() {
				paths = append(paths, filepath.Join(dir, name.Name(), "bin", "node"))
			}
		}
	}
	return append(paths, "/usr/bin/node")
}
func npmPath(node string) string {
	path := filepath.Join(filepath.Dir(node), "npm")
	if !executable(path) {
		path, _ = exec.LookPath("npm")
	}
	return path
}
func egoBinary() string {
	if bin, err := exec.LookPath("ego-browser"); err == nil {
		return bin
	}
	home, _ := os.UserHomeDir()
	for _, path := range []string{filepath.Join(home, ".local/bin/ego-browser"), "/opt/homebrew/bin/ego-browser", "/usr/local/bin/ego-browser"} {
		if bin, err := exec.LookPath(path); err == nil {
			return bin
		}
	}
	return ""
}
func ffmpegBinary() string {
	for _, path := range []string{"ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"} {
		if bin, err := exec.LookPath(path); err == nil {
			return bin
		}
	}
	return ""
}
