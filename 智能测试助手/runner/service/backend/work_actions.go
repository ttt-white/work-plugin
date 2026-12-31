package main

import (
 "context"
 "encoding/json"
 "errors"
 "fmt"


 "strings"
 "time"
)

// Private product operations only. No iframe method names are forwarded to
// desktopCall. Project, role, frame, approvals and native values come from Work.
func(v *workSession)dispatch(ctx context.Context,p workPacket,a workArgs)(any,error){
 w:=v.w
 if p.Method=="internal.detach"||p.Method=="internal.revoke" {
 all:=p.Method=="internal.revoke"
 v.videos.closeFrame(p.Frame,all)
 for id,plan:=range v.plans {if all||plan.frame==p.Frame{delete(v.plans,id)}}
 for id,j:=range v.jobs {if all||j.frame==p.Frame{j.cancel();delete(v.jobs,id)}}
 if all {for _,r:=range w.board().Active{_ = w.StopRun(r.ID)}; if job,_:=w.installStatus("");job.Status=="running"{_ = w.cancelInstall(job.ID)}}
 return true,nil
 }
 if v.kind=="desktop" {return v.desktopLease(p,a)}
 if strings.HasPrefix(p.Method,"testing.api.") && v.kind!="api" || (strings.HasPrefix(p.Method,"testing.visual.")||strings.HasPrefix(p.Method,"testing.schedule."))&&v.kind!="web"{return nil,workInvalid}
 switch p.Method {
 case "testing.assets.list":
 s,revision:=v.libraryVersion();return workMap{"revision":revision,"cases":s.Cases,"projects":s.Projects,"datasets":s.Datasets,"sharedSteps":s.SharedSteps,"environments":s.Environments,"suites":s.Suites,"timed":s.Timed,"video":s.Video,"screenshotPolicy":screenshotPolicy(s.ScreenshotPolicy),"monthlyTokens":s.MonthlyTokens,"replanningLimit":s.ReplanningLimit,"selected":s.Selected,"providers":s.Providers,"limit":cap(v.server.slots),"flowSites":s.FlowSites},nil
 case "testing.assets.versions":return w.versions(a.ID),nil
 case "testing.assets.backup":return w.Library().assetBackup(),nil
 case "testing.runs.preview":return v.preview(p,a)
 case "testing.runs.start":return v.start(p,a)
 case "testing.runs.get":return v.get(a)
 case "testing.runs.stop":return true,w.StopRun(a.RunID)
 case "testing.reports.list":return v.reports(a)
 case "testing.reports.quality":return w.quality(a.Quality)
 case "testing.reports.diagnose":return w.diagnose(a.RunID,a.BaseID,false)
 case "testing.drafts.generated","testing.replay.list","testing.replay.image","testing.visual.image","testing.visual.approve":return v.replay(ctx,p,a)
 case "testing.jobs.get","testing.jobs.cancel","testing.capture.finish":return v.pollJob(p,a)
 case "testing.capture.start":
 if v.kind=="trial" || httpURL(a.Origin)!=nil{return nil,workInvalid}
 if !p.Approved{return workApproval("录制网页操作",a.Origin+"\n将打开独立的 Chromium 窗口，不使用保存的账号。操作可能修改网站，录制只生成待审脚本。","")}
 return v.job(ctx,p.Frame,func(ctx context.Context,id string)(any,error){return v.desktop.CaptureActions(ctx,id,a.Origin)})
 case "testing.runtime.status","testing.runtime.ensure":return v.runtime(ctx,p,a)
 case "testing.runtime.progress":return w.installStatus(a.ID)
 case "testing.runtime.cancel":return true,w.cancelInstall(a.ID)
 case "testing.api.document":
 if a.Source!=""&&!p.Approved{if _,err:=apiURL(a.Source);err!=nil{return nil,err};return workApproval("读取接口文档","仅发送一次 GET 请求，不发送业务请求。\n"+a.Source,"")}
 return readAPIDocument(ctx,a.Source,a.Text)
 case "testing.api.sources":rows,e:=w.summaries();if e!=nil{return nil,e};return w.Library().flowSources(rows),nil
 case "testing.api.flow":return w.apiFlow(a.Flow.Ref)
 case "testing.api.coverage":return w.coverage(a.ID)
 case "testing.api.debug":
 row,target,e:=w.apiDebugTarget(a.Debug);if e!=nil{return nil,e}
 if !p.Approved {notice:="调试结果仅在当前页面显示。";if target.Write{notice+="此请求可能写入业务数据，取消不能撤销已发出的写入。"};return workApproval("确认发送一次请求",target.Method+" "+target.URL+"\n"+notice+"\n"+workJSON(row.API),"")}
 return v.job(ctx,p.Frame,func(ctx context.Context,_ string)(any,error){return w.requestAPI(ctx,row,true),nil})
 case "testing.api.secret":
 if a.Action=="status"{return w.apiSecret(a.Secret,"status","")};if _,err:=w.apiSecretKey(a.Secret);err!=nil{return nil,err}
 if !p.Approved{if a.Action=="delete"{return workApproval("删除接口认证",a.Secret.Origin,"")};return workApproval("保存接口认证",a.Secret.Origin+"\n"+a.Secret.Auth+" "+a.Secret.AuthHeader+"\n密钥保存在当前项目的插件私有文件中。","secret")}
 return w.apiSecret(a.Secret,a.Action,p.Private)
 case "testing.api.file":if !p.Approved||p.File==""{return nil,workInvalid};return w.grantUpload(a.Origin,p.File)
 case "internal.tick":if v.kind!="web"{return nil,workInvalid};return true,w.checkTimedSuites(time.Now())
 }
 return v.write(p,a)
}
func(v *workSession)runtime(ctx context.Context,p workPacket,a workArgs)(any,error){return v.sharedRuntime(ctx,p,a)}

// Only Work can occupy a slot for a pinned desktop window.
func(v *workSession)desktopLease(p workPacket,a workArgs)(any,error){
 if !workToken.MatchString(a.ID){return nil,workInvalid}
 switch p.Method{
 case "internal.acquire":
 if _,ok:=v.leases[a.ID];ok{return nil,workInvalid}
 select{case v.server.slots<-struct{}{}:default:return false,nil}
 v.leases[a.ID]=func(){<-v.server.slots};return true,nil
 case "internal.release":if f:=v.leases[a.ID];f!=nil{delete(v.leases,a.ID);f()};return true,nil
 }
 return nil,workInvalid
}

// The same version check runs again when the host returns from a dialog.
func(v *workSession)write(p workPacket,a workArgs)(any,error){
 w:=v.w
 if a.Revision!=v.version(){return nil,errors.New("测试库已在其他页面更改，请先刷新并核对差异，当前编辑内容已保留")}
 switch p.Method {
 case "testing.models.select":
 if a.ID!=""{if a.ID=="env"{return nil,workInvalid};if !p.Approved{return workApproval("切换测试模型",a.ID,"")};return true,w.SelectModel(a.ID)}
 if !p.Approved{return workApproval("配置 Midscene 测试模型","连接信息保存在当前项目的插件私有目录。仅在明确确认 AI 运行后发送截图和测试指令。","model")}
 var input struct{BaseURL,Name,Protocol,Key,Family string};if json.Unmarshal([]byte(p.Private),&input)!=nil{return nil,workInvalid}
 provider,err:=w.SaveProvider(Provider{Name:input.Name,BaseURL:input.BaseURL,Protocol:input.Protocol,Models:[]Model{{ID:input.Name,Family:input.Family}}},input.Key);if err!=nil{return nil,err};return true,w.SelectModel(provider.ID+":"+input.Name)
 case "testing.models.remove":if !p.Approved{return workApproval("移除测试模型",a.ID,"")};return true,w.DeleteProvider(a.ID)
 case "testing.assets.login":
 c,ok:=w.Library().caseByID(a.ID);if !ok||c.Mode=="api"||v.kind=="trial"{return nil,workInvalid}
 if !p.Approved{if a.Action=="delete"{return workApproval("解除网站账号",loginSite(c.URL),"")};return workApproval("绑定测试账号",loginSite(c.URL)+"\n凭据只用于这个站点。请使用专用测试账号。","login")}
 var change LoginChange;if a.Action=="delete"{change.Remove=true}else if json.Unmarshal([]byte(p.Private),&change)!=nil{return nil,workInvalid};change.Target=c.URL;return w.SaveCaseWithLogin(c,change)
 case "testing.assets.save":
 if (a.Case.Mode=="api" && v.kind!="api") || (v.kind=="trial" && (a.Case.EgoScript!=""||a.Case.Mode=="api")){return nil,workInvalid}
 if !p.Approved{return workApproval("保存测试用例",a.Case.Name+"\n"+a.Case.URL+"\n仅保存到当前项目，不会执行。","")}
 return w.SaveCase(a.Case)
 case "testing.assets.group":return w.SaveProject(a.Project,"")
 case "testing.assets.move":return true,w.MoveCases(a.IDs,a.ID)
 case "testing.assets.suite":if v.kind=="trial"||a.Suite.Workers>cap(v.server.slots)||a.Suite.Flow&&v.kind!="api"{return nil,workInvalid};return w.saveSuite(a.Suite)
 case "testing.assets.environment":return w.saveEnvironment(a.Environment)
 case "testing.assets.dataset":return v.editShared(p,a,true)
 case "testing.assets.shared":return v.editShared(p,a,false)
 case "testing.assets.settings":if a.Settings.Workers!=cap(v.server.slots){return nil,workInvalid};return true,w.saveRunSettings(a.Settings)
 case "testing.assets.delete":
 if !p.Approved{return workApproval("从当前项目移除",a.Kind+" · "+a.ID+"\n历史记录将保留。","")}
 switch a.Kind{case "case":return true,w.DeleteCase(a.ID);case "suite","environment":return true,w.removePreset(a.ID,a.Kind=="environment");case "group":return true,w.DeleteProject(a.ID);case "dataset":return true,w.deleteDataset(a.ID);case "shared":return true,w.deleteShared(a.ID)}
 case "testing.assets.import":return v.importAssets(p,a)
 case "testing.api.import":if !p.Approved{return workApproval("导入接口定义",fmt.Sprintf("目标 %s\n选中 %d 项，更新已有契约 %t。不会发送业务请求。",a.APIImport.BaseURL,len(a.APIImport.Operations),a.APIImport.UpdateContracts),"")};return w.importAPI(a.APIImport)
 case "testing.api.sites":if !p.Approved{return workApproval("更改网页采集范围",a.Sites.Origin+"\n"+strings.Join(a.Sites.Sites,"\n"),"")};return true,w.saveAPIFlowSites(a.Sites)
 case "testing.api.saveFlow":return w.saveAPIFlow(a.Flow)
 case "testing.schedule.set":
 if !a.Enabled{return true,w.setTimedSuite(a.Timed,false)}
 plan,ok:=v.plans[a.PreviewID];if !ok||plan.frame!=p.Frame||plan.version!=v.version()||plan.launch.SuiteID==""||plan.launch.SuiteID!=a.Timed.SuiteID{return nil,workInvalid}
 if !p.Approved{return workApproval("启用定时网页回归",a.Timed.Frequency+" · "+a.Timed.At+"\n仅本插件的用例与回归整页可见且当前项目仍授权时执行，错过不补跑。\n"+plan.review,"")}
 a.Timed.PreviewKey=plan.preview.PreviewKey;delete(v.plans,a.PreviewID);return true,w.setTimedSuite(a.Timed,true)
 }
 return nil,workInvalid
}
