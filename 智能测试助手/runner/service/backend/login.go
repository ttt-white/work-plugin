package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/egoist/mygo"
)

// LoginChange is write-only. It is never a field of TestCase, Workspace or Run.
// Target is the address shown when the credentials were entered, before any
// subsequent edits (including a YAML import) could change the effective site.
type LoginChange struct {
	Target   string `json:"target"`
	Username string `json:"username"`
	Password string `json:"password"`
	Remove   bool   `json:"remove"`
}

type siteLogin struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (w *Workbench) SaveCaseWithLogin(c TestCase, change LoginChange) (TestCase, error) {
	return w.saveCase(c, &change)
}

func loginSite(raw string) string {
	if httpURL(raw) != nil {
		return ""
	}
	u, _ := url.Parse(raw)
	host := strings.ToLower(u.Hostname())
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	port := u.Port()
	if port != "" && !(u.Scheme == "https" && port == "443" || u.Scheme == "http" && port == "80") {
		host += ":" + port
	}
	return u.Scheme + "://" + host
}

func (w *Workbench) loginKey(c TestCase) string {
	// Example IDs are the same in every library. Keep separate workspaces,
	// cases and origins independent, even if workspace.json is edited by hand.
	return fmt.Sprintf("site.%x", sha256.Sum256([]byte(w.home+"\x00"+c.ID+"\x00"+loginSite(c.URL))))
}

var errSiteChanged = errors.New("登录网站已变更，请在「网站账号」中重新填写或移除账号密码")

// Called under w.mu. Roll back the changed resource if the second write fails.
func (w *Workbench) commitLogin(next Workspace, prev, c TestCase, change *LoginChange) error {
	oldKey, key := w.loginKey(prev), w.loginKey(c)
	if change == nil {
		if prev.HasLogin && oldKey != key {
			return errSiteChanged
		}
		return w.save(next)
	}
	var backup []byte
	if !change.Remove {
		if loginSite(change.Target) == "" || loginSite(change.Target) != loginSite(c.URL) {
			return errSiteChanged
		}
		login := siteLogin{Username: strings.TrimSpace(change.Username), Password: change.Password}
		if login.Username == "" || login.Password == "" {
			return errors.New("请同时填写网站账号和密码，或移除登录配置")
		}
		if strings.ContainsAny(login.Username+login.Password, "\r\n\x00") {
			return errors.New("网站账号和密码不能包含换行或空字符")
		}
		data, err := json.Marshal(login)
		if err != nil || len(data) > mygo.MaxSecretSize {
			return errors.New("网站账号和密码过长，无法保存到" + credentialStore)
		}
		if prev.HasLogin && oldKey == key {
			backup, err = w.store.Get(key)
			if err != nil && !errors.Is(err, mygo.ErrSecretNotFound) {
				return errors.New("无法读取原网站账号，请检查" + credentialStore + "权限后重试")
			}
		}
		if err = w.store.Set(key, data); err != nil {
			return errors.New("网站账号保存失败，请检查" + credentialStore + "权限后重试")
		}
	}
	original := w.state
	if err := w.save(next); err != nil {
		if !change.Remove {
			var rollback error
			if backup != nil {
				rollback = w.store.Set(key, backup)
			} else {
				rollback = w.store.Delete(key)
			}
			if rollback != nil {
				return errors.New("保存失败，" + credentialStore + "恢复失败，请重新设置网站账号")
			}
		}
		return err
	}
	if prev.HasLogin && (change.Remove || oldKey != key) {
		if err := w.store.Delete(oldKey); err != nil && !errors.Is(err, mygo.ErrSecretNotFound) {
			if w.save(original) != nil {
				return errors.New("原网站账号清理失败，请刷新工作台并检查" + credentialStore)
			}
			if !change.Remove && w.store.Delete(key) != nil {
				return errors.New("新旧网站账号清理失败，请检查" + credentialStore)
			}
			return errors.New("无法移除原网站账号，请检查" + credentialStore + "权限后重试")
		}
	}
	return nil
}
