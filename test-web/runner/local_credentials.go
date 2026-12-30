package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"

	"github.com/egoist/mygo"
)

// Work runners never access the OS credential store. Each project and testing
// kind gets its own private directory, separate from the old keychain items.
type workLocalKeys struct{ dir string }

func newWorkLocalKeys(home, id string) keyStore {
	return &workLocalKeys{dir: filepath.Join(home, "projects", id, "credentials.local.v1")}
}
func (s *workLocalKeys) path(key string) string {
	sum := sha256.Sum256([]byte(key))
	return filepath.Join(s.dir, hex.EncodeToString(sum[:])+".bin")
}
func (s *workLocalKeys) Get(key string) ([]byte, error) {
	path := s.path(key)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, mygo.ErrSecretNotFound
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("本地凭据文件无效，请重新保存登录信息")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !os.SameFile(info, opened) {
		return nil, errors.New("本地凭据已更改，请重试")
	}
	if runtime.GOOS != "windows" {
		if err := f.Chmod(0600); err != nil {
			return nil, err
		}
	}
	return io.ReadAll(f)
}
func (s *workLocalKeys) Set(key string, value []byte, options ...mygo.SecretOptions) error {
	for _, option := range options {
		if option != (mygo.SecretOptions{}) {
			return errors.New("本地凭据文件不支持系统身份验证选项")
		}
	}
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return err
	}
	if err := os.Chmod(s.dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.dir, ".credential-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err := f.Write(value); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), s.path(key))
}
func (s *workLocalKeys) Delete(key string) error {
	err := os.Remove(s.path(key))
	if errors.Is(err, os.ErrNotExist) {
		return mygo.ErrSecretNotFound
	}
	return err
}
