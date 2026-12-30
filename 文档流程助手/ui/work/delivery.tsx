import { useCallback } from 'react';
import type { BotTaskBinding } from '../contracts';
import { useService } from '../service';
import { useScopedRead } from './lib/use-scoped-read';
import { Panel, PanelContent, PanelTitle, PanelDescription, PanelHeader, PanelBody } from '../panel-layout';
export default function Delivery({task,close}:{task:BotTaskBinding;close():void}){
 const service=useService();const read=useCallback((signal:AbortSignal)=>service.readDelivery.with({signal})(task.ref),[service,task.ref.dispatchId]);const {value,error,loading}=useScopedRead(true,read,task.ref.dispatchId);const scope=task.target??task.scope;
 return <Panel open onOpenChange={open=>!open&&close()}><PanelContent wide>
   <PanelHeader>
     <PanelTitle>交付差异与验证</PanelTitle>
     <PanelDescription>{task.name} · {scope.workspacePath} · {scope.branch}</PanelDescription>
   </PanelHeader>
   <PanelBody>
     {loading&&<p role="status">正在读取交付快照…</p>}
     {error&&<p role="alert">{error}</p>}
     {value&&<><div className="flex flex-col gap-1 text-xs">{value.delivery.files.length?value.delivery.files.map(file=><p className="flex gap-2" key={file.path}><span className="min-w-0 truncate">{file.path}</span><span>{file.binary?'二进制文件':'+'+file.added+' −'+file.removed}</span>{file.existing&&<span>已有改动</span>}</p>):'交付快照没有文件变化'}</div>{value.delivery.truncated&&<p className="text-xs">差异已截断。</p>}{value.delivery.patch&&<pre className="scrollbar-sleek bg-muted max-h-[55vh] overflow-auto rounded-lg p-3 font-mono text-xs select-text">{value.delivery.patch}</pre>}<h3 className="text-sm font-medium">验证记录</h3><div className="text-muted-foreground text-xs">{value.record.warning}{value.record.attempts.length?value.record.attempts.map(a=><p key={a.revision}>{new Date(a.startedAt).toLocaleString()} · {a.commands.join(' / ')} · {a.status} {a.reason}</p>):'没有已记录的验证结果'}</div></>}
   </PanelBody>
 </PanelContent></Panel>;
}
