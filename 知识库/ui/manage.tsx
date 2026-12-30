import { useState } from 'react';
import { CheckCircle2, CircleAlert, Database, FolderGit2, FolderOpen, HardDrive, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert,AlertDescription,AlertTitle } from '@/components/ui/alert';
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from '@/components/ui/dialog';
import { Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle } from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { api,call,errorText,layerName,number,progressText,systems,time,type Hit,type Progress,type Status } from '@/lib/kb';
import { DocumentDirectories } from './document-directories';
import { ModelSettings } from './model-settings';

function Versions({groups}:{groups:Status['groups']}){
  const scopes=['current','scan'] as const;
  return <section className="space-y-2"><h3 className="font-medium">文档分布与源码版本</h3>
    <div role="table" aria-label="系统文档数量" className="divide-y overflow-hidden rounded-lg border text-xs tabular-nums">
      <div role="row" className="grid grid-cols-[20%_40%_40%] bg-muted/40 px-3 py-2 text-right font-medium text-muted-foreground">
        <span role="columnheader" className="text-left">系统</span><span role="columnheader">当前主文档</span><span role="columnheader">全量扫描</span>
      </div>
      {systems.map(system=><div role="row" key={system} className="grid grid-cols-[20%_40%_40%] items-center px-3 py-2 text-right">
        <span role="rowheader" className="text-left font-medium">{system}</span>
        {scopes.map(layer=>{const item=groups.find(g=>g.system===system&&g.layer===layer);return <div role="cell" key={layer}>
          <p className="font-medium">{number(item?.n??0)}</p>
          <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={item?.revision}>{item?.revision.slice(0,9)||(item?'未记录':'—')}</p>
        </div>;})}
      </div>)}
      <div role="row" className="grid grid-cols-[20%_40%_40%] bg-muted/30 px-3 py-2 text-right font-semibold"><span role="rowheader" className="text-left">合计</span>{scopes.map(layer=><span role="cell" key={layer}>{number(groups.filter(g=>g.layer===layer).reduce((n,g)=>n+g.n,0))}</span>)}</div>
    </div>
    <p className="text-xs leading-5 text-muted-foreground">当前知识包含主文档及 DMP、FMS 扫描明细。CPS 扫描的源码版本不同，请切换到「全量扫描」单独查看。</p>
  </section>;
}

export function Management({open,close,status,progress,refresh,canWork,selectProjects,choosing}:{open:boolean;close:()=>void;status?:Status;progress?:Progress;refresh:()=>Promise<void>;canWork:boolean;selectProjects?:()=>Promise<void>;choosing:boolean}){
  const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState('');
  const active=busy||!!status?.active;
  async function sync(rebuild=false){
    setBusy(true);setFailure('');setConfirm(false);
    try{await call('sync',{rebuild});await refresh();}
    catch(e){setFailure(errorText(e));}finally{setBusy(false);}
  }
  return <Sheet open={open} onOpenChange={on=>{if(!on){setConfirm(false);close();}}}>
    <SheetContent onOpenAutoFocus={event=>{
        event.preventDefault();
        (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-kb-management-title]')?.focus({preventScroll:true});
      }} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[480px]">
      <SheetHeader className="gap-1 border-b"><SheetTitle tabIndex={-1} data-kb-management-title="" className="flex items-center gap-2 text-base outline-none"><Database className="size-4"/>知识库管理</SheetTitle><SheetDescription className="text-xs">原文只读，文档索引保存在本机。</SheetDescription></SheetHeader>
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-6 overflow-y-auto p-4 [overflow-anchor:none]">
        {failure&&<Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
        {!status?<Button onClick={()=>void refresh()} variant="outline">重新连接本地服务</Button>:<>
          <ModelSettings current={status.preference} available={canWork} refresh={refresh}/>
          <section className="space-y-2">
            <div className="flex items-center gap-2"><FolderGit2 className="size-4"/><h3 className="font-medium">项目源码</h3>
              {selectProjects&&<Button variant="outline" size="sm" className="ml-auto" disabled={choosing} onClick={()=>void selectProjects()}>{status.projects?.length?'管理关联':'关联项目'}</Button>}</div>
            {!!status.projects?.length&&<div className="flex flex-wrap gap-1.5">{status.projects.map(p=><Badge variant="secondary" key={p.name} className="max-w-full"><span className="truncate" title={p.name}>{p.name}</span></Badge>)}</div>}
            <p className="text-xs leading-5 text-muted-foreground">{selectProjects?'可多选 Work 已添加的本机项目。当前知识会同时检索文档和源码，也可选择仅项目源码。按项目名识别系统，未识别的项目可在全部系统中查询。使用 Work 模型时，命中的片段会提供给所选模型。':'请使用支持关联项目的 Work，并信任和启动本版本的原生 Worker。'}</p>
          </section>
          <section className="space-y-3">
            <div className="flex items-center gap-2"><FolderOpen className="size-4"/><h3 className="font-medium">文档与索引</h3><Badge className="ml-auto" variant="secondary">{status.watching?'自动同步':'手动同步'}</Badge></div>
            <DocumentDirectories status={status} refresh={refresh} disabled={active}/>
            <div className="grid grid-cols-3 gap-2 text-xs text-muted-foreground">
              {([['文档',status.total],['原文片段',status.chunks],['语义摘要',status.profiles]] as const).map(([key,n])=><div className="rounded-lg border p-2.5" key={key}><p className="mb-1 text-lg font-semibold tabular-nums text-foreground">{number(n)}</p>{key}</div>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={active} size="sm" variant="outline" onClick={()=>void sync()}>{active?<Spinner data-icon="inline-start"/>:<RefreshCw data-icon="inline-start"/>}同步文档</Button>
              <Button disabled={active} size="sm" variant="ghost" onClick={()=>setConfirm(true)}><RotateCcw data-icon="inline-start"/>重建索引</Button>
              <span role="status" className="ml-auto text-xs text-muted-foreground">{active?progressText(progress||status.progress):time(status.synced)}</span>
            </div>
            {status.warnings.map(w=><Alert key={w} variant="destructive"><AlertDescription>{w}</AlertDescription></Alert>)}
          </section>
          {status.preference.source==='local'&&<section className="space-y-3">
            <div className="flex items-center gap-2"><HardDrive className="size-4"/><h3 className="font-medium">本地模型</h3><Badge variant="outline" className="ml-auto">{status.runtime?'QMD 2.9.0':'未安装 QMD'}</Badge>{status.gpu&&<Badge variant="secondary">{status.gpu==='metal'?'Metal':status.gpu}</Badge>}</div>
            {status.models.map(m=>{
              const Icon=m.present?CheckCircle2:CircleAlert;
              return <div key={m.id} className="flex items-center gap-2"><Icon aria-hidden className="size-4 shrink-0 text-muted-foreground"/><div className="min-w-0 flex-1"><p className="text-[13px]">{m.id==='chat'?'问答':m.id==='rerank'?'精排':'向量化'}</p><p className="break-all font-mono text-[11px] text-muted-foreground">{m.file}</p></div><span className="text-xs text-muted-foreground">{m.loaded?'已加载':m.present?'已安装':'未安装'}</span></div>;
            })}
            {(!status.runtime || status.models.some(m=>!m.present))&&<Alert><AlertTitle>可继续查看原文</AlertTitle><AlertDescription>可在上方选择 Work 宿主模型。使用本地模型时，在源码目录运行 node tools/setup.mjs 后重启 Worker。</AlertDescription></Alert>}
          </section>}
          <Versions groups={status.groups}/>
          <section className="space-y-2"><h3 className="font-medium">同步记录</h3>{!status.logs.length&&<p className="text-xs text-muted-foreground">尚无同步记录</p>}
            {status.logs.map(log=><div key={log.at} className="flex flex-wrap items-center gap-2 text-xs"><span className="tabular-nums text-muted-foreground">{time(log.at)}</span><span>{({open:'启动',manual:'手动',rebuild:'重建',watch:'自动'} as Record<string,string>)[log.source]}</span>{log.error?<span className="text-destructive">{log.error}</span>:<span className="ml-auto text-muted-foreground">更新 {log.changed} · 移除 {log.removed}</span>}</div>)}
          </section>
        </>}
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent><DialogHeader><DialogTitle className="font-semibold">重建本地索引？</DialogTitle><DialogDescription className="text-sm leading-6 text-muted-foreground">会重新读取所有文档{status?.preference.source==='local'?'并按本地模型配置生成向量':'并重建全文索引'}。期间可以继续检索已就绪的原文，旧引用可能失效。不会修改原文件。</DialogDescription></DialogHeader><DialogFooter><Button size="sm" variant="outline" onClick={()=>setConfirm(false)}>取消</Button><Button size="sm" onClick={()=>void sync(true)}>开始重建</Button></DialogFooter></DialogContent></Dialog>
    </SheetContent>
  </Sheet>;
}

export function TaskDialog({items,open,close,enabled}:{items:Hit[];open:boolean;close:()=>void;enabled:boolean}){
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState('');
  async function create(){
    setBusy(true);setFailure('');
    try {
      const {input}=await call<{input:string}>('evidence',{refs:items.map(({id,digest})=>({id,digest}))});
      if(!api().host?.has?.('work.openTask'))throw Error('任务入口已关闭，请在插件详情中启用知识库任务。');
      await api().host.call('work.openTask',{command:'kb-evidence',input,destination:'workbench'});
      close();
    }catch(e){setFailure(errorText(e));}finally{setBusy(false);}
  }
  return <Dialog open={open} onOpenChange={on=>{if(!on&&!busy){setFailure('');close();}}}>
    <DialogContent className="gap-4 pointer-fine:gap-3 p-5">
      <DialogHeader><DialogTitle className="flex items-center gap-2 pr-6 text-base font-semibold"><ShieldCheck className="size-4"/>带入 Work 任务草稿</DialogTitle>
        <DialogDescription className="text-sm leading-6 text-muted-foreground">仅带入勾选的 {items.length} 条原文和出处。你可以在工作台编辑草稿，插件不会自动发送。</DialogDescription>
      </DialogHeader>
      <div className="scrollbar-sleek max-h-[32dvh] divide-y overflow-y-auto rounded-lg border px-3">{items.map((h,i)=><div className="py-2 text-xs" key={h.id}><span className="font-medium">[{i+1}] {h.system} · {h.title} · {layerName(h.layer)}</span><p className="mt-1 break-all leading-5 text-muted-foreground">{h.path} · L{h.start}–{h.end}</p></div>)}</div>
      <Alert><AlertTitle>发送前请核对资料范围</AlertTitle><AlertDescription>如果之后选择云端智能体并发送，所选资料可能离开本机。</AlertDescription></Alert>
      {(failure||!enabled)&&<p role="alert" className="text-xs text-destructive">{!enabled?'Work 任务入口未启用或权限已撤销，请在插件详情中检查。':failure}</p>}
      <DialogFooter className="flex-wrap"><Button disabled={busy} variant="outline" size="sm" onClick={close}>取消</Button><Button size="sm" disabled={busy||!enabled||!items.length} onClick={()=>void create()}>{busy&&<Spinner data-icon="inline-start"/>}打开可编辑草稿</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
