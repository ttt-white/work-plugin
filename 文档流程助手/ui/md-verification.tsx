import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useRef, useState } from 'react';
import { useService, refreshBots } from './service';
import type { BotTaskBinding } from './contracts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
export const verificationLabels: Record<string,string> = { pending:'等待验收', running:'检查中', waiting_human:'等待人工验收', passed:'验收通过', failed:'验收失败', interrupted:'检查中断', stale:'交付已变化' };
export function MDVerification({task}:{task:BotTaskBinding}) {
 const service=useService(),v=task.verification;
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const receipts=useRef(new Map<string,string>());
 if(!v)return null;
 async function stopRun(){setBusy(true);setError('');try{await service.controlTask({ref:task.ref,action:'stopRun',body:'',exchangeId:'',interrupt:false});refreshBots();}catch(e){setError(String(e instanceof Error?e.message:e));}finally{setBusy(false);}}
 async function act(action:'decide'|'retry',pass=false){
  if(!v)return;setBusy(true);setError('');const key=[task.ref.dispatchId,v.revision,action,pass,reason].join('/');
  let requestId=receipts.current.get(key);if(!requestId){requestId=crypto.randomUUID();receipts.current.set(key,requestId);}
  try{const op={ref:task.ref,version:v.version,revision:v.revision,requestId,pass,reason};await (action==='decide'?service.mdVerificationDecide(op):service.mdVerificationRetry(op));refreshBots();}
  catch(e){setError(String(e instanceof Error?e.message:e));}finally{setBusy(false);}
 }
 return <section aria-label="任务验收" className="space-y-2 rounded-md border p-3 text-xs">
  <Badge variant="outline">{verificationLabels[v.status]??v.status}</Badge>
  <p className="break-all text-muted-foreground">交付版本 {v.version||'人工判断'} · 验收修订 {v.revision}</p>
  {v.reason&&<p>{v.reason}</p>}
  {v.evidence?.map((e,i)=><Collapsible key={i}><CollapsibleTrigger>{e.passed?'通过':'失败'} · {e.check}</CollapsibleTrigger><div><pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all">{e.detail}</pre></div></Collapsible>)}
  {task.status!=='cancelled'&&v.status==='waiting_human'&&<><Textarea aria-label="验收说明" placeholder="填写验收依据" value={reason} onChange={e=>setReason(e.target.value)}/><div className="flex gap-2"><Button size="sm" disabled={busy} onClick={()=>void act('decide',true)}>确认通过</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('decide',false)}>退回</Button></div></>}
  {task.status!=='cancelled'&&['failed','interrupted','stale'].includes(v.status)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('retry')}>重试同一交付的检查</Button>}
  {!task.completedAt&&task.status!=='cancelled'&&v.status!=='passed'&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>void stopRun()}>停止本次运行</Button>}
  {task.status==='cancelled'&&<p>本次运行已停止，请重新生成计划预览后再派发。</p>}
  {error&&<p role="alert" className="text-destructive">{error}</p>}
 </section>;
}
