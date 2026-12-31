package main

import (
 "context"
 "crypto/rand"
 "encoding/json"
 "errors"
 "path/filepath"
 "regexp"
 "slices"
 "sync"
 "time"

)

const workProtocol="work.testing/1"
var workKey=regexp.MustCompile(`^[a-f0-9]{64}$`)
var workToken=regexp.MustCompile(`^[A-Za-z0-9_-]{12,128}$`)
var workInvalid=errors.New("测试请求无效或授权已失效，请重新核对")
type workMap=map[string]any
type workPacket struct {
 Seq uint64
 Scope,Kind,Frame,Method string
 Params json.RawMessage
 // These fields exist only on the private pipe, never in the iframe request.
 Approved bool
 Private,File string
}
type workReply struct {Seq uint64; Data any; Error string}
type workServer struct {
 root,home string
 mu sync.Mutex
 sessions map[string]*workSession
 slots chan struct{}
 secrets func(string) keyStore
}
type workSession struct {
 server *workServer
 kind string
 w *Workbench
 desktop *Desktop
 waiting bool // under runMu
 mu sync.Mutex
 plans map[string]workPreview
 jobs map[string]*workJob
 videos *workPlayback
 leases map[string]context.CancelFunc
}
type workPreview struct {
 frame,version string
 expires time.Time
 launch LaunchRequest
 preview RunPreview
 review string
}
type workJob struct { frame string; cancel context.CancelFunc; done chan struct{}; result any; err error; expires time.Time }
func newWorkServer(root,home string,n int)*workServer{
 return &workServer{root:root,home:home,slots:make(chan struct{},max(1,n)),sessions:map[string]*workSession{},secrets:func(id string)keyStore{return newWorkLocalKeys(home,id)}}
}
func(s *workServer) session(p workPacket)(*workSession,error){
 if !workKey.MatchString(p.Scope)||!slices.Contains([]string{"trial","web","api","desktop"},p.Kind)||!workToken.MatchString(p.Frame){return nil,workInvalid}
 s.mu.Lock();defer s.mu.Unlock()
 id:=digest([]string{p.Scope,p.Kind})
 if v:=s.sessions[id];v!=nil{return v,nil}
 home:=filepath.Join(s.home,"projects",id)
 w,err:=newWorkbench(s.root,home,s.secrets(id));if err!=nil{return nil,errors.New("无法打开项目测试库，请检查本机存储")}
 if !fileExists(w.path()) {w.state.Cases=[]TestCase{}; w.state.Video="off";w.state.ScreenshotPolicy="all"; if err:=writeJSON(w.path(),w.state);err!=nil{return nil,errors.New("无法初始化项目测试库")}}
 v:=&workSession{server:s,kind:p.Kind,w:w,desktop:&Desktop{media:w},plans:map[string]workPreview{},jobs:map[string]*workJob{},videos:newWorkPlayback(),leases:map[string]context.CancelFunc{}}
 w.work=v;w.slots.limit=cap(s.slots)
 if err:=w.recoverRuns();err!=nil{return nil,errors.New("无法恢复测试记录，未自动重新执行")}
 s.sessions[id]=v;return v,nil
}
func(s *workServer) close(){
 s.mu.Lock();defer s.mu.Unlock()
 for _,v:=range s.sessions {v.mu.Lock();for _,cancel:=range v.leases{cancel()}; for _,job:=range v.jobs{job.cancel()};v.videos.closeFrame("",true);v.desktop.closeCaptures();v.mu.Unlock();v.w.shutdown()}
}
func (v *workSession)job(ctx context.Context,frame string,fn func(context.Context,string)(any,error))(any,error){
 if len(v.jobs)>=12{return nil,errors.New("请先结束或收取已有任务")}
 id:=rand.Text();ctx,cancel:=context.WithTimeout(ctx,30*time.Minute)
 job:=&workJob{frame:frame,cancel:cancel,done:make(chan struct{}),expires:time.Now().Add(31*time.Minute)};v.jobs[id]=job
 go func(){defer close(job.done);defer cancel();select{case <-ctx.Done():job.err=ctx.Err();return;case v.server.slots<-struct{}{}:};defer func(){<-v.server.slots}();if ctx.Err()!=nil{job.err=ctx.Err();return};job.result,job.err=fn(ctx,id)}()
 return workMap{"jobId":id},nil
}
