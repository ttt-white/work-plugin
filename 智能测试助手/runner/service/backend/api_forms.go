package main

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/egoist/mygo"
)

type APIFormField struct {
	Name     string     `json:"name"`
	Value    string     `json:"value"`
	Required bool       `json:"required,omitempty"`
	Disabled bool       `json:"disabled,omitempty"`
	File     bool       `json:"file,omitempty"`
	Upload   *APIUpload `json:"upload,omitempty"`
}
type APIUpload struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Bytes int64  `json:"bytes"`
}
type localUpload struct {
	File               APIUpload
	Origin, Path, Hash string
	Modified           int64
}

const uploadLimit = 10 << 20

var uploadID = regexp.MustCompile(`^[A-Za-z0-9_-]{20,64}$`)
var changedFile = errors.New("上传文件不可用、已变更或站点不匹配，请重新选择文件")

func (d *Desktop) ChooseUpload(origin string) (APIUpload, error) {
	if _, err := siteOrigin(origin); err != nil {
		return APIUpload{}, err
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: "选择要上传的测试文件（最大 10 MB）"})
	if err != nil || len(paths) == 0 {
		return APIUpload{}, err
	}
	// The public binding accepts an origin only. The local path comes directly
	// from the native dialog and never passes through editable or imported JSON.
	return localCall[APIUpload](d.client, "api.authorizeFile", desktopArgs{ID: origin, BaseID: paths[0]})
}
func uploadBytes(path string) ([]byte, int64, error) {
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return nil, 0, changedFile
	}
	if st.Size() > uploadLimit {
		return nil, 0, errors.New("上传文件不能超过 10 MB")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, 0, changedFile
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || !os.SameFile(st, stat) || !stat.Mode().IsRegular() {
		return nil, 0, changedFile
	}
	data, err := io.ReadAll(io.LimitReader(f, uploadLimit+1))
	if err != nil || int64(len(data)) != st.Size() {
		return nil, 0, changedFile
	}
	return data, st.ModTime().UnixNano(), nil
}
func (w *Workbench) grantUpload(origin, path string) (APIUpload, error) {
	site, err := siteOrigin(origin)
	if err != nil || !filepath.IsAbs(path) || strings.ContainsAny(filepath.Base(path), "\r\n\\") {
		return APIUpload{}, changedFile
	}
	b, modified, err := uploadBytes(path)
	if err != nil {
		return APIUpload{}, err
	}
	out := APIUpload{ID: rand.Text(), Name: filepath.Base(path), Bytes: int64(len(b))}
	dir := filepath.Join(w.home, "upload-links")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return APIUpload{}, errors.New("无法保存本机文件引用")
	}
	if err = writeJSON(filepath.Join(dir, out.ID+".json"), localUpload{out, site, path, fmt.Sprintf("%x", sha256.Sum256(b)), modified}); err != nil {
		return APIUpload{}, errors.New("无法保存本机文件引用")
	}
	return out, nil
}
func (w *Workbench) uploadFile(site string, upload *APIUpload) ([]byte, error) {
	if upload == nil || !uploadID.MatchString(upload.ID) {
		return nil, changedFile
	}
	data, err := os.ReadFile(filepath.Join(w.home, "upload-links", upload.ID+".json"))
	var link localUpload
	if err != nil || json.Unmarshal(data, &link) != nil || link.File != *upload || link.Origin != site {
		return nil, changedFile
	}
	raw, modified, err := uploadBytes(link.Path)
	if err != nil || modified != link.Modified || fmt.Sprintf("%x", sha256.Sum256(raw)) != link.Hash {
		return nil, changedFile
	}
	return raw, nil
}
func (a *APIRequest) portable() *APIRequest {
	if a == nil || len(a.Form) == 0 {
		return a
	}
	copy := *a
	copy.Form = slices.Clone(a.Form)
	for i := range copy.Form {
		copy.Form[i].Upload = nil
	}
	return &copy
}
func (a APIRequest) validateForm(headers http.Header, ready bool) error {
	if a.BodyKind == "" || a.BodyKind == "json" {
		if len(a.Form) > 0 {
			return errors.New("请先移除表单字段")
		}
		return nil
	}
	if (a.BodyKind != "form" && a.BodyKind != "multipart") || a.Method == "GET" || a.Method == "HEAD" || a.Body != "" || len(a.RequiredFields) > 0 {
		return errors.New("请检查表单类型和请求方法，不能与 JSON 请求体同时使用")
	}
	if headers.Values("Content-Type") != nil {
		return errors.New("表单会自动生成 Content-Type，请移除手工请求头")
	}
	if len(a.Form) > 500 {
		return errors.New("最多允许 500 个表单字段")
	}
	size, files, active := 0, int64(0), 0
	for _, p := range a.Form {
		if strings.TrimSpace(p.Name) == "" || !headerValueOK(p.Name) || sensitiveParam.MatchString(p.Name) || len(p.Name) > 256 {
			return errors.New("请检查表单字段名，勿在表单中保存凭据")
		}
		size += len(p.Name) + len(p.Value)
		if p.File && (a.BodyKind != "multipart" || p.Value != "") || !p.File && p.Upload != nil {
			return errors.New("文件字段只支持 multipart，请通过本机文件选择器添加")
		}
		if !p.Disabled {
			active++
		}
		if ready && p.Required && (p.Disabled || !p.File && p.Value == "") {
			return fmt.Errorf("请补充必填表单字段 %s", label(p.Name))
		}
		if p.File && !p.Disabled {
			if p.Upload == nil {
				if ready {
					return fmt.Errorf("请为 %s 选择文件", label(p.Name))
				}
				continue
			}
			if p.Upload.Bytes < 0 || p.Upload.Bytes > uploadLimit || !uploadID.MatchString(p.Upload.ID) {
				return changedFile
			}
			files += p.Upload.Bytes
		}
	}
	if size > apiBodyLimit || files > uploadLimit {
		return errors.New("文本字段合计最多 2 MB，文件合计最多 10 MB")
	}
	if ready && active == 0 {
		return errors.New("请至少启用一个表单字段")
	}
	return nil
}
func (w *Workbench) checkUploads(c TestCase) error {
	for _, p := range c.API.Form {
		if p.File && !p.Disabled {
			if _, err := w.uploadFile(loginSite(c.URL), p.Upload); err != nil {
				return err
			}
		}
	}
	return nil
}
func (w *Workbench) formBody(req *http.Request, a APIRequest) error {
	if a.BodyKind != "form" && a.BodyKind != "multipart" {
		return nil
	}
	var body bytes.Buffer
	if a.BodyKind == "form" {
		vals := url.Values{}
		for _, p := range a.Form {
			if !p.Disabled {
				vals.Add(p.Name, p.Value)
			}
		}
		body.WriteString(vals.Encode())
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	} else {
		writer := multipart.NewWriter(&body)
		for _, p := range a.Form {
			if p.Disabled {
				continue
			}
			if !p.File {
				if err := writer.WriteField(p.Name, p.Value); err != nil {
					return err
				}
				continue
			}
			raw, err := w.uploadFile(loginSite(req.URL.String()), p.Upload)
			if err != nil {
				return err
			}
			part, err := writer.CreateFormFile(p.Name, p.Upload.Name)
			if err != nil {
				return err
			}
			if _, err = part.Write(raw); err != nil {
				return err
			}
		}
		if err := writer.Close(); err != nil {
			return err
		}
		req.Header.Set("Content-Type", writer.FormDataContentType())
	}
	req.Body = io.NopCloser(&body)
	req.GetBody = nil
	req.ContentLength = int64(body.Len())
	return nil
}
