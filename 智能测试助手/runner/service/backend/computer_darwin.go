package main

import (
	"context"
	"errors"
	"math"
	"os"
	"runtime"
	"strings"
	"sync"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/cstrings"
	"github.com/ebitengine/purego/objc"
	"golang.org/x/sys/unix"
)

// Public Accessibility APIs work with MyGo's CGO_ENABLED=0 desktop build.
// AX objects must be released as CF objects, not Objective-C views.
type accessibilityAPI struct {
	trusted                                                  func() bool
	app                                                      func(int32) objc.ID
	pidOf                                                    func(objc.ID, *int32) int32
	timeout                                                  func(objc.ID, float32) int32
	copy                                                     func(objc.ID, objc.ID, *objc.ID) int32
	set                                                      func(objc.ID, objc.ID, objc.ID) int32
	writable                                                 func(objc.ID, objc.ID, *bool) int32
	perform                                                  func(objc.ID, objc.ID) int32
	retain                                                   func(objc.ID) objc.ID
	release                                                  func(objc.ID)
	equal                                                    func(objc.ID, objc.ID) bool
	typeOf                                                   func(objc.ID) uintptr
	stringType, numberType, boolType, arrayType, elementType func() uintptr
}

var macAccess = sync.OnceValues(func() (*accessibilityAPI, error) {
	a := &accessibilityAPI{}
	for framework, symbols := range map[string]map[string]any{
		"AppKit": {},
		"ApplicationServices": {
			"AXIsProcessTrusted": &a.trusted, "AXUIElementCreateApplication": &a.app, "AXUIElementGetPid": &a.pidOf,
			"AXUIElementSetMessagingTimeout": &a.timeout, "AXUIElementCopyAttributeValue": &a.copy,
			"AXUIElementSetAttributeValue": &a.set, "AXUIElementIsAttributeSettable": &a.writable,
			"AXUIElementPerformAction": &a.perform, "AXUIElementGetTypeID": &a.elementType,
		},
		"CoreFoundation": {
			"CFRetain": &a.retain, "CFRelease": &a.release, "CFEqual": &a.equal, "CFGetTypeID": &a.typeOf,
			"CFStringGetTypeID": &a.stringType, "CFNumberGetTypeID": &a.numberType, "CFBooleanGetTypeID": &a.boolType, "CFArrayGetTypeID": &a.arrayType,
		},
	} {
		handle, err := purego.Dlopen("/System/Library/Frameworks/"+framework+".framework/"+framework, purego.RTLD_LAZY|purego.RTLD_GLOBAL)
		if err != nil {
			return nil, err
		}
		for name, destination := range symbols {
			address, err := purego.Dlsym(handle, name)
			if err != nil {
				return nil, err
			}
			purego.RegisterFunc(destination, address)
		}
	}
	return a, nil
})

func macPool() func() {
	runtime.LockOSThread()
	pool := objc.ID(objc.GetClass("NSAutoreleasePool")).Send(objc.RegisterName("new"))
	return func() { pool.Send(objc.RegisterName("drain")); runtime.UnlockOSThread() }
}
func macString(s string) objc.ID {
	return objc.ID(objc.GetClass("NSString")).Send(objc.RegisterName("stringWithUTF8String:"), s)
}
func (a *accessibilityAPI) attribute(el objc.ID, key string) objc.ID {
	var result objc.ID
	if el == 0 || a.copy(el, macString(key), &result) != 0 {
		return 0
	}
	return result
}
func (a *accessibilityAPI) label(el objc.ID, key string) string {
	v := a.attribute(el, key)
	if v == 0 {
		return ""
	}
	defer a.release(v)
	if a.typeOf(v) != a.stringType() {
		return ""
	}
	return strings.TrimSpace(cstrings.NSStringToString(v))
}
func (a *accessibilityAPI) flag(el objc.ID, key string, fallback bool) bool {
	v := a.attribute(el, key)
	if v == 0 {
		return fallback
	}
	defer a.release(v)
	if a.typeOf(v) != a.boolType() {
		return fallback
	}
	return objc.Send[bool](v, objc.RegisterName("boolValue"))
}
func (a *accessibilityAPI) canFill(el objc.ID) bool {
	var yes bool
	return a.writable(el, macString("AXValue"), &yes) == 0 && yes
}

func computerChoices() ([]computerChoice, error) {
	a, err := macAccess()
	if err != nil {
		return nil, errors.New("无法加载 macOS 辅助功能")
	}
	if !a.trusted() {
		return nil, errors.New("请在系统设置 → 隐私与安全性 → 辅助功能中允许 Test 控制本机应用，然后刷新应用列表。若列表中没有 Test，请点加号添加本应用。")
	}
	defer macPool()()
	workspace := objc.ID(objc.GetClass("NSWorkspace")).Send(objc.RegisterName("sharedWorkspace"))
	apps := workspace.Send(objc.RegisterName("runningApplications"))
	choices := []computerChoice{}
	for i, n := 0, int(apps.Send(objc.RegisterName("count"))); i < n; i++ {
		app := apps.Send(objc.RegisterName("objectAtIndex:"), i)
		if app.Send(objc.RegisterName("activationPolicy")) != 0 {
			continue
		}
		pid := int32(app.Send(objc.RegisterName("processIdentifier")))
		name := cstrings.NSStringToString(app.Send(objc.RegisterName("localizedName")))
		if pid <= 0 || int(pid) == os.Getpid() || name == "" {
			continue
		}
		// NSRunningApplication.launchDate can be nil for a directly started
		// binary. Bind the selected process to its kernel start time instead.
		info, err := unix.SysctlKinfoProc("kern.proc.pid", int(pid))
		if err != nil || info.Proc.P_pid != pid {
			continue
		}
		start := info.Proc.P_starttime
		choices = append(choices, computerChoice{name: name, open: func() (computerWindow, error) {
			defer macPool()()
			current, err := unix.SysctlKinfoProc("kern.proc.pid", int(pid))
			if err != nil || current.Proc.P_starttime != start {
				return nil, errWindowChanged
			}
			app := a.app(pid)
			if app == 0 {
				return nil, errWindowChanged
			}
			a.timeout(app, 0.6)
			win := a.focused(app)
			if win == 0 {
				a.release(app)
				return nil, errors.New("没有可读取的窗口，请打开目标窗口并取消最小化")
			}
			a.timeout(win, 0.6)
			return &macComputerWindow{accessibilityAPI: a, app: app, win: win, pid: pid, start: start}, nil
		}})
	}
	return choices, nil
}

func (a *accessibilityAPI) focused(app objc.ID) objc.ID {
	w := a.attribute(app, "AXFocusedWindow")
	if w == 0 {
		w = a.attribute(app, "AXMainWindow")
	}
	if w != 0 && (a.typeOf(w) != a.elementType() || a.flag(w, "AXMinimized", false)) {
		a.release(w)
		return 0
	}
	return w
}

type macComputerWindow struct {
	*accessibilityAPI
	app, win objc.ID
	pid      int32
	start    unix.Timeval
	refs     []objc.ID
	controls []ComputerControl
}

func (w *macComputerWindow) clearRefs() {
	for _, el := range w.refs {
		w.release(el)
	}
	w.refs = nil
	w.controls = nil
}
func (w *macComputerWindow) close() {
	w.clearRefs()
	w.release(w.win)
	w.release(w.app)
}
func (w *macComputerWindow) current() bool {
	info, err := unix.SysctlKinfoProc("kern.proc.pid", int(w.pid))
	if err != nil || info.Proc.P_starttime != w.start || !w.trusted() {
		return false
	}
	win := w.focused(w.app)
	if win == 0 {
		return false
	}
	defer w.release(win)
	return w.equal(win, w.win)
}
func (w *macComputerWindow) belongs(el objc.ID) bool {
	var pid int32
	return w.pidOf(el, &pid) == 0 && pid == w.pid
}

func (w *macComputerWindow) control(el objc.ID, role string) ComputerControl {
	var c ComputerControl
	switch role {
	case "AXButton", "AXMenuButton", "AXPopUpButton":
		c.Role, c.Kind = "按钮", "press"
	case "AXCheckBox", "AXRadioButton", "AXSwitch":
		c.Role, c.Kind = "选择控件", "press"
	case "AXLink":
		c.Role, c.Kind = "链接", "press"
	case "AXTextField", "AXTextArea", "AXComboBox", "AXSearchField":
		c.Role, c.Kind = "输入框", "fill"
	case "AXScrollBar":
		if w.label(el, "AXOrientation") == "AXHorizontalOrientation" {
			c.Role, c.Kind = "横向滚动条", "horizontal"
		} else {
			c.Role, c.Kind = "纵向滚动条", "vertical"
		}
	case "AXStaticText", "AXHeading":
		c.Role, c.Kind = "文字", "text"
	default:
		return c
	}
	sub := w.label(el, "AXSubrole")
	if strings.Contains(sub, "Secure") || strings.Contains(sub, "CloseButton") || strings.Contains(sub, "ZoomButton") || strings.Contains(sub, "MinimizeButton") || strings.Contains(sub, "FullScreenButton") {
		return ComputerControl{}
	}
	if c.Kind != "text" && !w.flag(el, "AXEnabled", true) {
		return ComputerControl{}
	}
	if c.Kind == "fill" || c.Kind == "vertical" || c.Kind == "horizontal" {
		if !w.canFill(el) {
			return ComputerControl{}
		}
	}
	// Never read the contents of an editable element, including search fields.
	for _, key := range []string{"AXTitle", "AXDescription", "AXPlaceholderValue", "AXIdentifier"} {
		if c.Name = w.label(el, key); c.Name != "" {
			break
		}
	}
	if c.Kind == "text" && role == "AXStaticText" {
		if value := w.label(el, "AXValue"); value != "" {
			c.Name = value
		}
	}
	if c.Name == "" && c.Kind != "text" {
		c.Name = c.Role
	}
	if len(c.Name) > 512 {
		return ComputerControl{}
	}
	return c
}

func (w *macComputerWindow) read(ctx context.Context) (ComputerView, error) {
	defer macPool()()
	w.clearRefs()
	if !w.current() {
		return ComputerView{}, errWindowChanged
	}
	view := ComputerView{Window: w.label(w.win, "AXTitle"), Controls: []ComputerControl{}}
	const maxNodes = 720
	visited := 0
	var visit func(objc.ID, int)
	visit = func(el objc.ID, depth int) {
		if ctx.Err() != nil || visited >= maxNodes || depth > 24 || len(view.Controls) >= 240 {
			view.Truncated = true
			return
		}
		visited++
		if !w.belongs(el) {
			return
		}
		w.timeout(el, 0.4)
		role := w.label(el, "AXRole")
		if role == "" || w.flag(el, "AXHidden", false) {
			return
		}
		if c := w.control(el, role); c.Name != "" {
			w.refs = append(w.refs, w.retain(el))
			view.Controls = append(view.Controls, c)
		}
		switch role {
		case "AXTextField", "AXTextArea", "AXSearchField", "AXComboBox", "AXSecureTextField", "AXStaticText", "AXScrollBar":
			return
		}
		children := w.attribute(el, "AXChildren")
		if children == 0 {
			return
		}
		defer w.release(children)
		if w.typeOf(children) != w.arrayType() {
			return
		}
		for i, n := 0, int(children.Send(objc.RegisterName("count"))); i < n; i++ {
			if view.Truncated {
				break
			}
			child := children.Send(objc.RegisterName("objectAtIndex:"), i)
			if child != 0 && w.typeOf(child) == w.elementType() {
				visit(child, depth+1)
			}
		}
	}
	visit(w.win, 0)
	if ctx.Err() != nil {
		w.clearRefs()
		return ComputerView{}, errors.New("读取窗口超时，请缩小内容范围后重试")
	}
	if !w.current() {
		w.clearRefs()
		return ComputerView{}, errWindowChanged
	}
	w.controls = view.Controls
	return view, nil
}

func (w *macComputerWindow) act(ctx context.Context, index int, action, value string) error {
	defer macPool()()
	defer w.clearRefs()
	if !w.current() || index < 0 || index >= len(w.refs) {
		return errWindowChanged
	}
	el := w.refs[index]
	parent := w.attribute(el, "AXWindow")
	if parent == 0 {
		return errControlChanged
	}
	defer w.release(parent)
	if !w.equal(parent, w.win) || !w.belongs(el) || w.flag(el, "AXHidden", false) || w.control(el, w.label(el, "AXRole")) != w.controls[index] {
		return errControlChanged
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	var result int32
	switch action {
	case "check":
		return nil
	case "press":
		result = w.perform(el, macString("AXPress"))
	case "fill":
		result = w.set(el, macString("AXValue"), macString(value))
	case "up", "down", "left", "right":
		previous := w.attribute(el, "AXValue")
		if previous == 0 {
			return errControlChanged
		}
		defer w.release(previous)
		if w.typeOf(previous) != w.numberType() {
			return errControlChanged
		}
		before := objc.Send[float64](previous, objc.RegisterName("doubleValue"))
		delta := 0.18
		if action == "up" || action == "left" {
			delta = -delta
		}
		next := math.Min(1, math.Max(0, before+delta))
		if next == before {
			return errors.New("滚动条已到边界")
		}
		number := objc.ID(objc.GetClass("NSNumber")).Send(objc.RegisterName("numberWithDouble:"), next)
		result = w.set(el, macString("AXValue"), number)
	default:
		return errors.New("未知操作")
	}
	if result != 0 {
		return errors.New("应用未确认操作，请核对窗口后再决定是否重试")
	}
	return nil
}
