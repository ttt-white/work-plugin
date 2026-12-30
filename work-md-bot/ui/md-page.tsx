import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONValue } from '../src/sdk';
import { useRuntime } from './work/runtime';
import { useBotVersion } from './work/lib/use-bot-feed';
import type { MDInput, MDPreview, MDRules } from './md-contracts';
import type { BotScope, BotTaskBinding } from './contracts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { WorkModelPicker } from '@/components/ui/work-model-picker';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MDVerification } from './md-verification';
const emptyScope:BotScope={projectPath:'',workspacePath:'',branch:'',identity:''};
export default function MDPage(){
 const {work,service,visible,actions,shell}=useRuntime();const version=useBotVersion();
 const initial=useRef((work.pageState?.get() as Record<string,JSONValue>|null)?.mdDraft as unknown as MDInput|undefined);
 const [draft,setDraft]=useState<MDInput>(initial.current??{scope:emptyScope,workflow:'',taskType:'',goal:'',bindings:{}});
 const [rules,setRules]=useState<MDRules>(),[preview,setPreview]=useState<MDPreview>(),[history,setHistory]=useState<MDPreview[]>([]),[tasks,setTasks]=useState<BotTaskBinding[]>([]);
 const [trackedRun,setTrackedRun]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const generation=useRef(0);
 const patch=(value:Partial<MDInput>)=>{setDraft(old=>({...old,...value}));setPreview(undefined);};
 useEffect(()=>{work.pageState?.set({...work.pageState.get() as Record<string,JSONValue>,mdDraft:draft as unknown as JSONValue});},[draft,work]);
 const refresh=useCallback(async(signal?:AbortSignal)=>{const [h,t]=await Promise.all([service.mdHistory.with({signal})(),service.listReadyTasks.with({signal})(trackedRun?[trackedRun]:[])]);if(!signal?.aborted){setHistory(h);setTasks(t);}},[service,trackedRun]);
 useEffect(()=>{if(!visible)return;const c=new AbortController();void refresh(c.signal).catch(e=>{if(!c.signal.aborted)setError(String(e));});const timer=setInterval(()=>void refresh(c.signal).catch(()=>{}),2500);return()=>{c.abort();clearInterval(timer);};},[visible,refresh,version]);
 async function run(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 async function load(scope:BotScope){const gen=++generation.current;setRules(undefined);setPreview(undefined);const value=await service.mdReadRules(scope);if(gen===generation.current){setRules(value);patch({scope,workflow:'',taskType:'',bindings:value.localBindings??{}});}}
 const roles=rules?.documents.filter(d=>d.kind==='role')??[],flows=rules?.documents.filter(d=>d.kind==='workflow')??[];
 const models=Object.values(shell.catalog).flat().map(m=>({...m,model:m.value,value:m.agent+'/'+m.value}));
 return <main className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm">
  <header className="flex flex-wrap items-center gap-2"><h1 className="font-semibold">Work MD Bot</h1><Badge variant="outline">先预览，确认后执行</Badge><Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{await actions.chooseProject(path=>{void run(()=>load({...emptyScope,projectPath:path,workspacePath:path}));});})}>选择规则所在项目</Button></header>
  <p className="break-all text-xs text-muted-foreground">{draft.scope.workspacePath||'请选择包含 .workbot/ 规则目录的本机项目。模板见插件源码 templates/。'}</p>
  {draft.scope.workspacePath&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(()=>load(draft.scope))}>重新读取规则</Button>}
  {error&&<p role="alert" className="rounded-md border p-3 text-destructive">{error}</p>}
  {rules&&<Card><CardHeader><CardTitle>规则与本机模型绑定</CardTitle></CardHeader><CardContent className="space-y-3">
   <p className="break-all text-xs text-muted-foreground">编译器 {rules.compiler} · 规则摘要 {rules.digest}</p>
   <FieldGroup><Field><FieldLabel>工作流</FieldLabel><SelectField label="工作流" value={draft.workflow} options={flows.map(d=>({value:d.id,label:(d.name||d.id)+' · '+d.taskType}))} change={workflow=>patch({workflow,taskType:flows.find(f=>f.id===workflow)?.taskType??''})}/></Field>
   {roles.map(role=>{const binding=draft.bindings[role.id];return <Field key={role.id}><FieldLabel>{role.name||role.id} · 权限 {role.permission}</FieldLabel><WorkModelPicker work={work} label={role.name||role.id} models={models} value={binding?binding.agent+'/'+binding.model:''} effort={binding?.effort} change={(value,effort)=>{const m=models.find(x=>x.value===value);if(m)patch({bindings:{...draft.bindings,[role.id]:{agent:m.agent,model:m.model,effort:effort??''}}});}}/></Field>;})}
   <Field><FieldLabel htmlFor="md-goal">本次任务目标</FieldLabel><Textarea id="md-goal" value={draft.goal} onChange={e=>patch({goal:e.target.value})}/></Field></FieldGroup>
   <Button disabled={busy||!draft.workflow||!draft.goal.trim()} onClick={()=>void run(async()=>setPreview(await service.mdPreview(draft)))}>生成执行预览</Button>
   <Collapsible><CollapsibleTrigger>查看 MD 规则原文</CollapsibleTrigger><div>{rules.documents.map(d=><section className="my-2" key={d.id}><p>{d.file}</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{d.content}</pre></section>)}</div></Collapsible>
  </CardContent></Card>}
  {preview&&<Card><CardHeader><CardTitle>待确认计划 · {preview.plan.goal}</CardTitle></CardHeader><CardContent className="space-y-3"><p className="break-all text-xs">工作区 {preview.input.scope.workspacePath} · 分支 {preview.input.scope.branch} · 并发 {preview.request.concurrency} · 快照 {preview.snapshot.digest}</p>
   {preview.request.tasks.map((t,i)=><section key={i} className="space-y-2 rounded-md border p-3"><p>{i+1}. {t.title} · {t.agent}/{t.model} · {t.allowEdits?'编辑':t.nativeApproval?'逐次审批':'只读'} · {preview.nodes?.[i]?.kind==='repair'?'预定义修复':preview.nodes?.[i]?.kind==='result'?'成功结果汇合':'尝试 '+(preview.nodes?.[i]?.attempt??1)}</p><p>依赖：{t.dependsOn?.length?t.dependsOn.map(d=>d+1).join(', '):'无'} · 条件 {t.when||'前置全部成功'}</p><Collapsible><CollapsibleTrigger>任务指令与验收规则（含命令参数）</CollapsibleTrigger><div><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">{t.prompt}{'\n\n'+(t.verification?JSON.stringify(t.verification,null,2):'只读汇总节点：候选尝试至少一个通过验收后才运行；覆盖任务 '+t.recoveryOf?.map(n=>n+1).join(', '))}</pre></div></Collapsible></section>)}
   <Button disabled={busy||!!preview.runId} onClick={()=>void run(async()=>{const runId=await service.mdConfirm(preview.id,preview.snapshot.digest);setPreview({...preview,runId});setTrackedRun(runId);await refresh();})}>{preview.runId?'已提交执行':'确认以上权限、命令和验收，执行计划'}</Button>
  </CardContent></Card>}
  <Card><CardHeader><CardTitle>运行任务与验收</CardTitle></CardHeader><CardContent className="space-y-3">{!tasks.length&&<p className="text-muted-foreground">暂无执行中的任务。</p>}{tasks.map(task=><section key={task.ref.runId+'/'+task.ref.taskId} className="space-y-2 rounded-md border p-3"><p>{task.index+1}. {task.name} · {task.status}</p><p className="text-xs">{task.goal}</p>{task.error&&<p className="text-xs text-destructive">{task.error}</p>}{task.ref.dispatchId&&<Button size="sm" variant="outline" onClick={()=>actions.openMessages({topic:task.topicId,task:task.ref})}>打开任务与交付</Button>}<MDVerification task={task}/></section>)}</CardContent></Card>
  <Collapsible><CollapsibleTrigger>最近 50 份计划快照与历史</CollapsibleTrigger><div><div className="space-y-2 pt-2">{history.map(p=><section key={p.id} className="rounded-md border p-3"><p>{p.plan.goal} · {p.runId?'已提交':'待确认'}</p><Button variant="outline" size="sm" onClick={()=>{setDraft(p.input);setPreview(p);setTrackedRun(p.runId);}}>查看计划与运行记录</Button><Collapsible><CollapsibleTrigger>来源文件与编译快照</CollapsibleTrigger><div><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(p.snapshot,null,2)}</pre></div></Collapsible></section>)}</div></div></Collapsible>
 </main>;
}
