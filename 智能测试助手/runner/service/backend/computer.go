package main

import (
	"context"
	"crypto/rand"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Native control is deliberately scoped to this desktop window. The service,
// CLI, Agent endpoints and web runners never receive a desktop capability.
type ComputerApp struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type ComputerControl struct {
	Name string `json:"name"`
	Role string `json:"role"`
	Kind string `json:"kind"`
}

type ComputerView struct {
	ID        string            `json:"id"`
	Window    string            `json:"window"`
	Controls  []ComputerControl `json:"controls"`
	Truncated bool              `json:"truncated"`
}

type computerChoice struct {
	name string
	open func() (computerWindow, error)
}

type computerWindow interface {
	read(context.Context) (ComputerView, error)
	act(context.Context, int, string, string) error
	close()
}

var errWindowChanged = errors.New("应用或目标窗口已变化，请刷新应用列表并重新选择")
var errControlChanged = errors.New("控件已变化，请重新读取窗口后核对")

type computerSession struct {
	mu       sync.Mutex
	apps     map[string]computerChoice
	selected string
	window   computerWindow
	view     ComputerView
}

func (c *computerSession) clear() {
	if c.window != nil {
		c.window.close()
	}
	c.selected, c.window, c.view = "", nil, ComputerView{}
}

func (d *Desktop) ComputerApps() ([]ComputerApp, error) {
	c := &d.computer
	c.mu.Lock()
	defer c.mu.Unlock()
	c.clear()
	c.apps = nil
	choices, err := computerChoices()
	if err != nil {
		return nil, err
	}
	c.apps = make(map[string]computerChoice, len(choices))
	result := make([]ComputerApp, 0, len(choices))
	for _, choice := range choices {
		id := rand.Text()
		c.apps[id] = choice
		result = append(result, ComputerApp{ID: id, Name: choice.name})
	}
	slices.SortFunc(result, func(a, b ComputerApp) int { return strings.Compare(a.Name, b.Name) })
	return result, nil
}

func (d *Desktop) ComputerRead(ctx context.Context, appID string) (ComputerView, error) {
	c := &d.computer
	c.mu.Lock()
	defer c.mu.Unlock()
	choice, ok := c.apps[appID]
	if !ok {
		return ComputerView{}, errWindowChanged
	}
	if c.selected != appID {
		c.clear()
		win, err := choice.open()
		if err != nil {
			return ComputerView{}, err
		}
		c.window, c.selected = win, appID
	}
	c.view = ComputerView{}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	view, err := c.window.read(ctx)
	if err != nil {
		return ComputerView{}, err
	}
	view.ID = rand.Text()
	c.view = view
	return view, nil
}

// Single-use view IDs prevent a delayed callback, double submission or old
// selection from acting on a different control. No global keyboard/mouse.
func (d *Desktop) ComputerAct(ctx context.Context, viewID string, index int, action, value string) error {
	c := &d.computer
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.window == nil || viewID == "" || viewID != c.view.ID || index < 0 || index >= len(c.view.Controls) {
		return errControlChanged
	}
	target := c.view.Controls[index]
	valid := action == "check" || action == "press" && target.Kind == "press" || action == "fill" && target.Kind == "fill" ||
		(action == "up" || action == "down") && target.Kind == "vertical" || (action == "left" || action == "right") && target.Kind == "horizontal"
	if !valid || action != "fill" && value != "" || strings.ContainsRune(value, 0) || !utf8.ValidString(value) || len(value) > 4096 {
		return errors.New("当前控件不支持该操作，填写内容上限 4096 字节")
	}
	if action != "check" {
		if c.view.Truncated {
			return errors.New("窗口控件未读取完整，无法确认操作目标唯一，请缩小内容范围后重试")
		}
		for i, other := range c.view.Controls {
			if i != index && other.Name == target.Name && other.Kind == target.Kind {
				return errors.New("存在同名控件，请在应用中缩小目标范围后再操作")
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	c.view = ComputerView{}
	return c.window.act(ctx, index, action, value)
}

func (d *Desktop) ComputerClose(appID string) {
	c := &d.computer
	c.mu.Lock()
	defer c.mu.Unlock()
	if appID == "" || c.selected == appID {
		c.clear()
	}
	if appID == "" {
		c.apps = nil
	}
}
