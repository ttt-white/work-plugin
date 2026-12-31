package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var sourceOID = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

// Never chase a worktree's .git file outside the selected folder. HEAD is
// useful even without a git binary or when checking the working tree times out.
func sourceHEAD(root *os.Root) string {
	raw, err := sourceBytes(root, ".git/HEAD", 4096)
	if err != nil {
		return ""
	}
	head := strings.TrimSpace(string(raw))
	if sourceOID.MatchString(head) {
		return head
	}
	ref, ok := strings.CutPrefix(head, "ref: ")
	if !ok || !strings.HasPrefix(ref, "refs/") || !validSourcePath(ref) {
		return ""
	}
	if b, e := sourceBytes(root, ".git/"+ref, 4096); e == nil {
		if hash := strings.TrimSpace(string(b)); sourceOID.MatchString(hash) {
			return hash
		}
	}
	if b, e := sourceBytes(root, ".git/packed-refs", 4<<20); e == nil {
		for line := range strings.Lines(string(b)) {
			if hash, r, ok := strings.Cut(strings.TrimSpace(line), " "); ok && r == ref && sourceOID.MatchString(hash) {
				return hash
			}
		}
	}
	return ""
}

type gitChanges bool

func (changes *gitChanges) Write(b []byte) (int, error) {
	if len(b) > 0 {
		*changes = true
	}
	return len(b), nil
}

// Use an isolated index/config so that status cannot run checkout-supplied
// filters, fsmonitor hooks or custom commands, or write locks into the project.
func sourceGit(ctx context.Context, root *os.Root) (string, string) {
	head := sourceHEAD(root)
	if head == "" {
		return "", ""
	}
	const unknown = "状态未知"
	if len(head) != 40 || ctx.Err() != nil {
		return head, unknown
	}
	if st, err := sourceStat(root, ".git/objects"); err != nil || !st.IsDir() {
		return head, unknown
	}
	if _, err := root.Lstat(".git/objects/info/alternates"); !os.IsNotExist(err) {
		return head, unknown
	}
	index, err := sourceBytes(root, ".git/index", 16<<20)
	if err != nil {
		return head, unknown
	}
	dir, err := os.MkdirTemp("", "test-git-")
	if err != nil {
		return head, unknown
	}
	defer os.RemoveAll(dir)
	if os.Mkdir(filepath.Join(dir, "refs"), 0700) != nil || os.WriteFile(filepath.Join(dir, "HEAD"), []byte(head+"\n"), 0600) != nil || os.WriteFile(filepath.Join(dir, "index"), index, 0600) != nil {
		return head, unknown
	}
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	git, paths := sourceGitTool()
	if git == "" {
		return head, unknown
	}
	command := exec.CommandContext(ctx, git, "--no-optional-locks", "--no-replace-objects", "--git-dir="+dir, "--work-tree="+root.Name(), "status", "--porcelain=v1", "--ignore-submodules=all", "--untracked-files=normal", "-z")
	command.Dir = dir
	hideConsole(command)
	command.Env = append(paths, "HOME="+dir, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_ATTR_NOSYSTEM=1", "GIT_TERMINAL_PROMPT=0", "GIT_OBJECT_DIRECTORY="+filepath.Join(root.Name(), ".git", "objects"))
	var changed gitChanges
	command.Stdout = &changed
	if command.Run() != nil {
		return head, unknown
	}
	if changed {
		return head, "有修改"
	}
	return head, "干净"
}
