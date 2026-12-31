package main

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"slices"
	"strings"
	"sync"
	"time"
)

// Playwright creates separate worker processes. A run-local private
// endpoint avoids putting site secrets in argv, inherited env or input.json.
// Only the selected case's exact address can claim its login, once per run.
type loginPipe struct {
	path   string
	socket net.Listener
	done   chan struct{}
	closed chan struct{}
	mu     sync.Mutex
	issued map[int]siteLogin
}

func (w *Workbench) openLoginPipe(cases []TestCase) (*loginPipe, error) {
	if !slices.ContainsFunc(cases, func(c TestCase) bool { return c.HasLogin }) {
		return nil, nil
	}
	listener, err := listenLocal("login", "login")
	if err != nil {
		return nil, errors.New("无法打开网站登录通道")
	}
	p := &loginPipe{path: listener.Addr().String(), socket: listener, done: make(chan struct{}), closed: make(chan struct{}), issued: make(map[int]siteLogin)}
	go func() {
		defer close(p.done)
		var workers sync.WaitGroup
		defer workers.Wait()
		for {
			conn, err := p.socket.Accept()
			if err != nil {
				return
			}
			workers.Go(func() {
				defer conn.Close()
				p.send(w, conn, cases)
			})
		}
	}()
	return p, nil
}

func (p *loginPipe) close() {
	close(p.closed)
	p.socket.Close()
	<-p.done
}

func (p *loginPipe) send(w *Workbench, conn net.Conn, cases []TestCase) {
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	var request struct {
		Index   int
		ID, URL string
	}
	if json.NewDecoder(io.LimitReader(conn, 65536)).Decode(&request) != nil || request.Index < 0 || request.Index >= len(cases) {
		return
	}
	c := cases[request.Index]
	if !c.HasLogin || request.ID != c.ID || request.URL != c.URL {
		return
	}
	p.mu.Lock()
	_, claimed := p.issued[request.Index]
	if !claimed {
		p.issued[request.Index] = siteLogin{}
	}
	p.mu.Unlock()
	if claimed {
		return
	}
	// The system credential store may await authorization. Never hold the
	// workspace lock or block another worker or Stop on that system prompt.
	result := make(chan siteLogin, 1)
	go func() {
		var login siteLogin
		data, err := w.store.Get(w.loginKey(c))
		if err != nil || json.Unmarshal(data, &login) != nil {
			login = siteLogin{}
		}
		result <- login
	}()
	var login siteLogin
	select {
	case <-p.closed:
		return
	case <-time.After(29 * time.Second):
		return
	case login = <-result:
	}
	if login.Username == "" || login.Password == "" {
		return
	}
	p.mu.Lock()
	p.issued[request.Index] = login
	p.mu.Unlock()
	_ = conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
	_ = json.NewEncoder(conn).Encode(login)
}

func (p *loginPipe) redact(index int, text string) string {
	if p == nil || text == "" {
		return text
	}
	p.mu.Lock()
	login := p.issued[index]
	p.mu.Unlock()
	if login.Password == "" {
		return text
	}
	return strings.NewReplacer(login.Password, "[已隐藏]", login.Username, "[已隐藏]").Replace(text)
}
