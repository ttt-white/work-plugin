package messages

import (
	"errors"
	"path/filepath"
	"strings"
)

type TaskVerification struct {
	Artifacts []VerificationArtifact `json:"artifacts,omitempty" yaml:"artifacts,omitempty"`
	Commands  []VerificationCommand  `json:"commands,omitempty" yaml:"commands,omitempty"`
	Manual    bool                   `json:"manual,omitempty" yaml:"manual,omitempty"`
}
type VerificationArtifact struct {
	Path     string `json:"path" yaml:"path"`
	Nonempty bool   `json:"nonempty,omitempty" yaml:"nonempty,omitempty"`
	Format   string `json:"format,omitempty" yaml:"format,omitempty"`
}
type VerificationCommand struct {
	Argv           []string `json:"argv" yaml:"argv"`
	TimeoutSeconds int      `json:"timeoutSeconds" yaml:"timeout_seconds"`
}
type VerificationEvidence struct {
	Check  string `json:"check"`
	Passed bool   `json:"passed"`
	Detail string `json:"detail"`
}
type VerificationAttempt struct {
	Version  string                 `json:"version"`
	Revision int                    `json:"revision"`
	Status   string                 `json:"status"`
	Evidence []VerificationEvidence `json:"evidence"`
	Reason   string                 `json:"reason"`
}
type VerificationReceipt struct {
	At          int64  `json:"at"`
	RequestID   string `json:"requestId"`
	Fingerprint string `json:"fingerprint"`
}
type VerificationRecord struct {
	History    []VerificationAttempt  `json:"history,omitempty"`
	DispatchID string                 `json:"dispatchId"`
	Version    string                 `json:"version"`
	Revision   int                    `json:"revision"`
	Status     string                 `json:"status"`
	Evidence   []VerificationEvidence `json:"evidence"`
	Receipts   []VerificationReceipt  `json:"receipts,omitempty"`
	Reason     string                 `json:"reason,omitempty"`
}
type VerificationOperation struct {
	Ref       BotTaskRef `json:"ref"`
	Version   string     `json:"version"`
	Revision  int        `json:"revision"`
	RequestID string     `json:"requestId"`
	Pass      bool       `json:"pass"`
	Reason    string     `json:"reason"`
}

func validateVerification(v *TaskVerification) error {
	if v == nil {
		return nil
	}
	if len(v.Artifacts) > 32 || len(v.Commands) > 8 || len(v.Artifacts)+len(v.Commands) == 0 && !v.Manual {
		return errors.New("验收必须声明检查或人工确认，文件最多 32 项、命令最多 8 项")
	}
	for _, a := range v.Artifacts {
		if a.Path == "" || len(a.Path) > 1024 || strings.ContainsAny(a.Path, "\\\x00\n\r:") || strings.HasPrefix(a.Path, "/") || filepath.ToSlash(filepath.Clean(a.Path)) != a.Path || a.Path == ".." || strings.HasPrefix(a.Path, "../") || a.Path == "." {
			return errors.New("验收文件必须为工作区内的规范相对路径")
		}
		if a.Format != "" && a.Format != "json" && a.Format != "markdown" && a.Format != "text" {
			return errors.New("不支持的验收文件格式")
		}
	}
	totalSeconds := 0
	for _, c := range v.Commands {
		totalSeconds += c.TimeoutSeconds
		if len(c.Argv) == 0 || len(c.Argv) > 64 || strings.TrimSpace(c.Argv[0]) == "" || c.TimeoutSeconds < 1 || c.TimeoutSeconds > 600 {
			return errors.New("验收命令需要 argv 和 1 至 600 秒超时")
		}
		argvBytes := 0
		for _, arg := range c.Argv {
			argvBytes += len(arg) + 1
			if len(arg) > 8192 || strings.ContainsRune(arg, 0) {
				return errors.New("验收命令参数无效")
			}
		}
		if argvBytes > 32<<10 {
			return errors.New("命令参数总长度不得超过 32 KiB")
		}
	}
	if totalSeconds > 900 {
		return errors.New("单任务的命令验收总超时不得超过 900 秒")
	}
	return nil
}
