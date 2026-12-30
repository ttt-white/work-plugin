package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"work-messages/messages"
)

type packet struct {
	Type          string
	ID, RequestID int64
	Method        string
	Params        json.RawMessage
	Value         json.RawMessage
	Error         string
	WindowID      int
}
type requestKey struct{}
type peer struct {
	out     *json.Encoder
	mu      sync.Mutex
	seq     atomic.Int64
	pending sync.Map
	life    context.Context
}

func (p *peer) send(v any) error { p.mu.Lock(); defer p.mu.Unlock(); return p.out.Encode(v) }
func (p *peer) Call(ctx context.Context, method string, params, out any) error {
	id := p.seq.Add(1)
	ch := make(chan packet, 1)
	p.pending.Store(id, ch)
	defer p.pending.Delete(id)
	parent, _ := ctx.Value(requestKey{}).(int64)
	if e := p.send(map[string]any{"type": "host", "id": id, "requestId": parent, "method": method, "params": params}); e != nil {
		return e
	}
	select {
	case r := <-ch:
		if r.Error != "" {
			return errors.New(r.Error)
		}
		if out != nil && len(r.Value) > 0 {
			return json.Unmarshal(r.Value, out)
		}
		return nil
	case <-ctx.Done():
		_ = p.send(map[string]any{"type": "cancel-host", "id": id})
		return ctx.Err()
	case <-p.life.Done():
		return p.life.Err()
	}
}
func main() {
	if e := serve(os.Stdin, os.Stdout); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
func serve(input io.Reader, output io.Writer) error {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p := &peer{out: json.NewEncoder(output), life: ctx}
	var bot *messages.BotService
	var initialized atomic.Bool
	var draining atomic.Bool
	var active atomic.Int64
	var calls sync.Map
	limit := make(chan struct{}, 32)
	var wg sync.WaitGroup
	var initMu sync.Mutex
	scanner := bufio.NewScanner(input)
	scanner.Buffer(nil, 32<<20)
	for scanner.Scan() {
		var r packet
		if e := json.Unmarshal(scanner.Bytes(), &r); e != nil {
			return e
		}
		if r.Type == "answer" {
			if c, ok := p.pending.Load(r.ID); ok {
				select {
				case c.(chan packet) <- r:
				default:
				}
			}
			continue
		}
		if r.Type == "cancel" {
			if c, ok := calls.Load(r.ID); ok {
				c.(context.CancelFunc)()
			}
			continue
		}
		select {
		case limit <- struct{}{}:
		default:
			_ = p.send(map[string]any{"id": r.ID, "error": "消息服务并发请求过多"})
			continue
		}
		request, stop := context.WithCancel(context.WithValue(ctx, requestKey{}, r.ID))
		request = messages.WithWindow(request, r.WindowID)
		calls.Store(r.ID, stop)
		wg.Go(func() {
			defer func() { stop(); calls.Delete(r.ID); <-limit }()
			var value any
			var err error
			switch r.Method {
			case "initialize":
				initMu.Lock()
				defer initMu.Unlock()
				if initialized.Load() {
					err = errors.New("消息服务已初始化")
					break
				}
				var params struct {
					DataDirectory string
					Draining      bool
				}
				if err = json.Unmarshal(r.Params, &params); err != nil {
					break
				}
				draining.Store(params.Draining)
				bot = messages.New(p, params.DataDirectory)
				// Independent fork never claims legacy Work Bot data.
				if err = bot.Refresh(request); err != nil {
					break
				}
				if err = bot.Reconcile(request); err != nil {
					break
				}
				initialized.Store(true)
				unread, _ := bot.Unread(ctx)
				_ = p.send(map[string]any{"event": "messages.changed", "unread": unread, "autoExpand": messageAutoExpand(bot, ctx)})
				value = map[string]any{"ready": true, "protocol": 1}
				wg.Go(func() {
					tick := time.NewTicker(2 * time.Second)
					defer tick.Stop()
					for {
						select {
						case <-ctx.Done():
							return
						case <-bot.Changes():
							unread, _ := bot.Unread(ctx)
							_ = p.send(map[string]any{"event": "messages.changed", "unread": unread, "autoExpand": messageAutoExpand(bot, ctx)})
						case <-tick.C:
							if !draining.Load() {
								if e := bot.Reconcile(ctx); e != nil {
									_ = p.send(map[string]string{"event": "service.error", "error": e.Error()})
								}
							} else {
								_ = bot.Reconcile(ctx)
							}
						}
					}
				})
			case "drain":
				draining.Store(true)
				value = map[string]any{"draining": true}
			case "status":
				if initialized.Load() && draining.Load() {
					err = bot.Reconcile(request)
				}
				value = map[string]any{"active": active.Load(), "draining": draining.Load()}
			case "reconcile":
				if initialized.Load() {
					err = bot.Reconcile(request)
				}
			case "messages.call":
				if !initialized.Load() {
					err = errors.New("消息服务尚未就绪")
					break
				}
				var params struct {
					Method string
					Args   []json.RawMessage
				}
				if err = json.Unmarshal(r.Params, &params); err != nil {
					break
				}
				write := !strings.HasPrefix(params.Method, "MDRead") && params.Method != "MDHistory" && params.Method != "MDVerificationRead" && !strings.HasPrefix(params.Method, "Read") && !strings.HasPrefix(params.Method, "List") && params.Method != "Unread" && params.Method != "BotPreferences" && params.Method != "BotActivity"
				allowedDrain := params.Method == "ControlTask" || params.Method == "RespondToCard" || params.Method == "ConfirmPaneReady" || params.Method == "MarkRead" || params.Method == "PauseSchedule" || params.Method == "MDVerificationDecide" || params.Method == "MDVerificationRetry"
				if draining.Load() && write && !allowedDrain {
					err = errors.New("Work Bot 正在停用，不能接收新任务")
					break
				}
				if write {
					active.Add(1)
					defer active.Add(-1)
				}
				if err = bot.Refresh(request); err != nil {
					break
				}
				value, err = invoke(request, bot, params.Method, params.Args)
			default:
				err = errors.New("未知消息服务方法")
			}
			answer := map[string]any{"id": r.ID, "value": value}
			if err != nil {
				answer["error"] = err.Error()
			}
			_ = p.send(answer)
		})
	}
	cancel()
	calls.Range(func(_, c any) bool { c.(context.CancelFunc)(); return true })
	wg.Wait()
	if bot != nil {
		bot.Close()
	}
	return scanner.Err()
}
func invoke(ctx context.Context, bot *messages.BotService, name string, args []json.RawMessage) (any, error) {
	// Lifecycle methods are not part of the panel RPC namespace.
	if name == "" || strings.ContainsAny(name, ". /\\") || name == "Migrate" || name == "Refresh" || name == "Reconcile" || name == "Tick" || name == "Close" || name == "Changes" {
		return nil, errors.New("不支持的消息接口")
	}
	allowed := map[string]bool{"MDReadRules": true, "MDPreview": true, "MDConfirm": true, "MDHistory": true, "MDReadPreview": true, "MDVerificationRead": true, "MDVerificationDecide": true, "MDVerificationRetry": true, "ReadCatalog": true, "PlanWorkspace": true, "ListReadyTasks": true, "ReadTaskFeed": true, "ReadTaskHistory": true, "ControlTask": true, "ConfirmPaneReady": true, "ReadDelivery": true, "ListBots": true, "ReadTopic": true, "BotPreferences": true, "MarkRead": true}
	if !allowed[name] {
		return nil, errors.New("MD 插件不提供此接口")
	}
	fn := reflect.ValueOf(bot).MethodByName(name)
	if !fn.IsValid() {
		return nil, errors.New("消息接口不存在")
	}
	t := fn.Type()
	contextType := reflect.TypeOf((*context.Context)(nil)).Elem()
	if t.NumIn() != len(args)+1 || t.In(0) != contextType {
		return nil, errors.New("消息参数数量无效")
	}
	values := []reflect.Value{reflect.ValueOf(ctx)}
	for i, raw := range args {
		v := reflect.New(t.In(i + 1))
		if e := json.Unmarshal(raw, v.Interface()); e != nil {
			return nil, e
		}
		values = append(values, v.Elem())
	}
	result := fn.Call(values)
	if len(result) == 0 {
		return nil, nil
	}
	last := result[len(result)-1]
	if last.Type().Implements(reflect.TypeOf((*error)(nil)).Elem()) {
		if !last.IsNil() {
			return nil, last.Interface().(error)
		}
		result = result[:len(result)-1]
	}
	if len(result) > 0 {
		return result[0].Interface(), nil
	}
	return nil, nil
}

func messageAutoExpand(b *messages.BotService, ctx context.Context) bool {
	p, e := b.BotPreferences(ctx)
	return e == nil && p.AutoExpand
}
