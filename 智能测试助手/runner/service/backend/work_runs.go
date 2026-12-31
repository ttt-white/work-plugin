package main

import (
 "context"
 "crypto/rand"
 "encoding/json"
 "errors"
 "fmt"
 "regexp"
 "slices"
 "strings"
 "time"
)

type workArgs struct {
 Token string
 OffsetMS int64
 Revision, RequestID, PreviewID, JobID, RunID, RowID, BaseID, ID, Name, Kind, Source, Text, Origin, Action, Component, Key, Version string
 Cursor, Size, Seq int
 Request LaunchRequest
 Case TestCase
 Project Project
 Dataset Dataset
 Shared SharedStep
 Environment SiteEnvironment
 Suite Suite
 Settings RunSettings
 Timed TimedSuite
 IDs []string
 APIImport APIImport
 Debug APIDebugInput
 Secret APISecretRef
 Flow APIFlow
 Sites APIFlowSites
 Quality QualityQuery
 Enabled bool
}


// A web asset revision changes only on a workspace write or process restart.
// Reading the library and its token under one lock avoids binding a stale
// snapshot to a newer revision while an authorized scheduled run updates it.
func (v *workSession) libraryVersion() (Workspace, string) {
	w := v.w
	w.mu.Lock()
	defer w.mu.Unlock()
	rev := w.revision.Load()
	if v.kind == "web" {
		rev = w.generation
	}
	return w.state, digest([]any{w.boardEpoch, rev})[:24]
}

func (v *workSession) version() string {
	_, revision := v.libraryVersion()
	return revision
}

func workApproval(title, detail, form string) (any,error) {
 if len(detail)>8<<20{return nil,errors.New("待核对的内容超过 8 MiB，请缩小选择范围")}
 return workMap{"approval":workMap{"title":title,"detail":detail,"form":form}},nil
}
func workJSON(value any)string{b,_:=json.MarshalIndent(value,"","  ");return string(b)}
var trialURL=regexp.MustCompile(`(?i)^(?:(?:请)?(?:打开|访问|进入|前往|open|visit)\s*)?(https?://[^\s，。；、<>「」“”]+)`)
func(v *workSession)preview(p workPacket,a workArgs)(any,error){
 in:=a.Request;in.PreviewKey=""
 if v.kind=="desktop"|| (v.kind=="trial")!=(in.Trial!=nil) || (v.kind!="api" && (len(in.Flows)>0 || in.Browser=="api")) {return nil,workInvalid}
 if len(v.plans)>=24{return nil,errors.New("待审预览过多，请稍后重试")}
 if t:=in.Trial;t!=nil {if match:=trialURL.FindStringSubmatch(strings.TrimSpace(t.Steps));len(match)>1&&strings.TrimSuffix(match[1],",")!=t.URL{return nil,errors.New("开头的网址与目标网址不同，请只保留一个入口")}}
 w:=v.w;state,revision:=v.libraryVersion();opts,err:=w.requestOptions(in);if err!=nil{return nil,err}
 plan,err:=w.prepareLaunch(state,&opts);if err!=nil{return nil,err};pv:=plan.preview
 if pv.Browser=="api"&&v.kind!="api" || len(pv.Cases)==0{return nil,workInvalid}
 if plan.needsModel&&state.Selected=="env"{pv.ModelIssue="请先在 Work 配置测试模型"}
 if pv.Workers>cap(v.server.slots){return nil,fmt.Errorf("共享并行上限为 %d，请调低并行数",cap(v.server.slots))}
 var b strings.Builder
 fmt.Fprintf(&b,"%s  ·  %d 项  ·  并行 %d  ·  %s\n",pv.Browser,len(pv.Cases),pv.Workers,pv.Environment)
 if plan.needsModel {fmt.Fprintf(&b,"将向测试模型 %s 发送页面截图与任务内容，可能产生费用。\n",pv.Model);if provider,_,e:=state.model(state.Selected);e==nil{fmt.Fprintf(&b,"模型服务 %s\n",provider.BaseURL)}}
 if pv.Browser!="api" {fmt.Fprintf(&b,"会打开目标网站并保存执行步骤和截图。录像策略 %s，截图策略 %s。浏览器操作可能修改业务数据。\n",state.Video,screenshotPolicy(state.ScreenshotPolicy));if pv.Browser=="ego" {b.WriteString("ego lite 可能共享同站点的登录状态。\n")}}
 if in.RetryID!=""{b.WriteString("复测可能重复之前的写入。\n")}
 if len(pv.Unmapped)>0 {fmt.Fprintf(&b,"未映射站点将使用原址 %s\n",strings.Join(pv.Unmapped,"、"))}
 writes:=0;script:=false;seen:=map[string]bool{}
 for i,c:=range pv.Cases {if c.Write{writes++};if c.Mode=="script"{script=true};if c.Login{fmt.Fprintf(&b,"使用已绑定的网站账号 · %s\n",c.Name)};if i<len(plan.cases){row:=plan.cases[i];if row.API!=nil&&row.API.Auth!=""&&row.API.Auth!="none"{fmt.Fprintf(&b,"使用接口认证 · %s · %s\n",row.API.Auth,loginSite(c.URL))}}}
 if writes>0 {fmt.Fprintf(&b,"包含 %d 次可能写入的请求。停止不会撤销已发出的请求。\n",writes)}
 if script {b.WriteString("脚本以当前用户权限在本机运行，能访问文件和网络。请逐项审查下方实际代码和来源。\n")}
 if opts.Checks!=nil {b.WriteString("页面检查及模拟规则\n"+workJSON(opts.Checks)+"\n")}
 for i,c:=range pv.Cases {
 fmt.Fprintf(&b,"\n%d. %s · %s %s\n",i+1,c.Name,c.Method,c.URL)
 if c.Profile!=nil{fmt.Fprintln(&b,c.Profile.String())};if len(c.Uploads)>0{fmt.Fprintln(&b,"上传文件",strings.Join(c.Uploads,"、"))}
 if i>=len(plan.cases){return nil,workInvalid};row:=plan.cases[i]
 if extra:=state.additionalSites(row.ID);len(extra)>0{fmt.Fprintln(&b,"额外采集站点",strings.Join(extra,"、"))}
 var body string
 switch row.Mode{case "script":body=row.Script;if pv.Browser=="ego"{body=row.EgoScript};case "ai":body=row.Steps+"\n预期 · "+row.Expected;case "yaml":body=row.YAML;case "api":body=workJSON(row.API)}
 if row.Data!=""{body+="\n数据 · "+row.Data};if !seen[body]{fmt.Fprintln(&b,body);seen[body]=true}else{fmt.Fprintln(&b,"与前面相同的操作和参数")}
 if b.Len()>8<<20{return nil,errors.New("审阅内容过大，请拆分运行")}
 }
 in.PreviewKey=pv.PreviewKey
 id:=rand.Text();for k,old:=range v.plans {if old.frame==p.Frame{delete(v.plans,k)}}
 v.plans[id]=workPreview{p.Frame,revision,time.Now().Add(4*time.Minute),in,pv,b.String()}
 pv.PreviewKey="";pv.ModelKey="";total:=len(pv.Cases);pv.Cases=pv.Cases[:min(100,total)]
 return workMap{"previewId":id,"plan":pv,"total":total,"writes":writes,"script":script,"video":state.Video,"screenshotPolicy":screenshotPolicy(state.ScreenshotPolicy)},nil
}
func(v *workSession)byRequest(id string)(Run,bool,error){
 if !workToken.MatchString(id){return Run{},false,workInvalid};runs,err:=v.w.allRuns();if err!=nil{return Run{},false,err};key:=digest(id)
 for _,r:=range runs {if r.RequestHash==key{return r,true,nil}};return Run{},false,nil
}
func(v *workSession)start(p workPacket,a workArgs)(any,error){
 old,ok,err:=v.byRequest(a.RequestID);if err!=nil{return nil,err}
 if ok{if old.InputHash!=digest(a.PreviewID){return nil,errors.New("该请求编号已用于其他预览")};return workMap{"runId":old.ID},nil}
 plan,ok:=v.plans[a.PreviewID];if !ok||plan.frame!=p.Frame||plan.version!=v.version()||time.Now().After(plan.expires){return nil,errors.New("测试预览已失效，请重新核对")}
 opts,err:=v.w.requestOptions(plan.launch);if err!=nil{return nil,err}
 if err:=plan.preview.check(opts);err!=nil{return nil,err}
 if !p.Approved{return workApproval("确认执行测试",plan.review,"")}
 delete(v.plans,a.PreviewID)
 opts.RequestHash=digest(a.RequestID);opts.InputHash=digest(a.PreviewID)
 r,err:=v.w.submit(opts);if err!=nil{return nil,err};return workMap{"runId":r.ID},nil
}
func workSummary(r Run)workMap{
 counts:=map[string]int{};var tokens int64;var last string
 for _,c:=range r.Cases {counts[c.Status]++;tokens+=c.Tokens;if c.Status=="running"&&len(c.Steps)>0{last=c.Steps[len(c.Steps)-1].Text}}
 name:=r.SuiteName;if name==""&&len(r.Cases)>0{name=r.Cases[0].Name};return workMap{"runId":r.ID,"status":r.Status,"name":name,"browser":r.Browser,"model":r.Model,"started":r.Started,"duration":r.Duration,"parentId":r.ParentID,"total":len(r.Cases),"counts":counts,"tokens":tokens,"last":last}
}
func workPage(n int,a workArgs)(int,int){start:=min(n,max(0,a.Cursor));size:=a.Size;if size<=0{size=40};return start,min(n,start+min(200,size))}
func(v *workSession)reports(a workArgs)(any,error){
 rows,err:=v.w.allRuns();if err!=nil{return nil,err};start,end:=workPage(len(rows),a);items:=[]workMap{}
 for _,r:=range rows[start:end]{items=append(items,workSummary(r))}
 return workMap{"items":items,"total":len(rows),"used":len(v.server.slots),"limit":cap(v.server.slots)},nil
}
func(v *workSession)get(a workArgs)(any,error){
 if a.RequestID!=""{old,ok,e:=v.byRequest(a.RequestID);if e!=nil{return nil,e};if !ok{return nil,errors.New("未查到对应请求，请刷新历史记录核对")};a.RunID=old.ID}
 r,err:=v.w.findRun(a.RunID);if err!=nil{return nil,err};out:=workSummary(r);out["error"]=r.Error
 start,end:=workPage(len(r.Cases),a);rows:=[]workMap{};for i,c:=range r.Cases[start:end]{rows=append(rows,workMap{"rowId":c.ID,"index":start+i,"name":c.Name,"baseId":c.subject(),"mode":c.Mode,"status":c.Status,"started":c.Started,"duration":c.Duration,"profile":c.Profile,"category":c.FailureKind,"flow":c.Flow,"tokens":c.Tokens,"replans":c.Replans,"hasVideo":c.Video!="","visual":c.Visual})}
 out["rows"]=rows;out["firstFailed"]=slices.IndexFunc(r.Cases,func(c CaseResult)bool{return c.Status=="failed"});return out,nil
}
func (v *workSession)row(a workArgs)(Run,int,error){r,err:=v.w.findRun(a.RunID);if err!=nil{return r,-1,err};idx:=slices.IndexFunc(r.Cases,func(c CaseResult)bool{return c.ID==a.RowID});if idx<0{return r,-1,errors.New("该批次没有指定的执行行")};return r,idx,nil}
func(v *workSession) replay(ctx context.Context,p workPacket,a workArgs)(any,error){
 r,i,err:=v.row(a);if err!=nil{return nil,err};c:=r.Cases[i];w:=v.w
 switch p.Method{
 case "testing.drafts.generated":return w.GeneratedScript(ctx,r.ID,i)
 case "testing.visual.image":return w.visualImage(r.ID,i,a.Kind)
 case "testing.visual.approve":if !p.Approved{return workApproval("更新视觉基线",c.Name+"\n此次批准仅用于以后的比较。","")};return true,w.approveVisual(r.ID,i,a.Key)
 }
 var frames []Frame
 if r.Replay && c.Mode!="script"&&r.Browser!="api" {all,_:=w.Replay(ctx,r.ID);for _,f:=range all{if f.Index==i && (len(frames)==0||frames[len(frames)-1]!=f){frames=append(frames,f)}}}
 if p.Method=="testing.replay.image"{if a.Kind=="screenshot"&&c.Screenshot{return w.Screenshot(r.ID,i)};if a.Seq<1||a.Seq>len(frames)||frames[a.Seq-1].Image==""{return nil,workInvalid};return w.FrameImage(r.ID,frames[a.Seq-1].Image)}
 evidence:="playwright";if r.Browser=="api"{evidence="http"}else if r.Browser=="ego"{evidence="ego"}
 items:=[]workMap{}
 if len(frames)>0 {for i,f:=range frames{items=append(items,workMap{"seq":i+1,"source":"midscene","title":f.Title,"detail":strings.TrimSpace(f.Instruction+"\n"+f.Detail),"at":f.At,"duration":f.Duration,"status":f.Status,"image":f.Image!="","x":f.X,"y":f.Y,"tokens":f.Tokens})}}else{for i,s:=range c.Steps{items=append(items,workMap{"seq":i+1,"source":evidence,"title":s.Text,"detail":s.Error,"status":s.Status,"duration":s.Duration,"at":s.At})}}
 if len(items)==0&&complete(r){items=append(items,workMap{"seq":1,"source":evidence,"title":c.Name,"detail":c.Error,"status":c.Status,"at":c.Started,"duration":c.Duration})}
 start,end:=workPage(len(items),a);return workMap{"items":items[start:end],"total":len(items),"api":c.API,"screenshot":c.Screenshot,"error":c.Error,"failedStep":c.FailedStep,"videoStarted":c.VideoStarted,"capture":c.Capture,"evidence":c.Evidence},nil
}
