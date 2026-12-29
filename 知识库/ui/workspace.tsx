import { useCallback,useEffect,useLayoutEffect,useRef,useState } from 'react';
import { ArrowDown,ArrowUp,ArrowUpRight,Cpu,Database,Expand,FilePlus2,FolderGit2,FolderTree,HardDrive,Library,LockKeyhole,MessageCircle,MessageSquarePlus,PanelLeft,Search,SearchCheck,Square,X } from 'lucide-react';
import { Alert,AlertDescription,AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field,FieldLabel } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle } from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/class-names';
import { api,call,empty,errorText,keyOf,layers,local,modelKey,modelName,number,progressText,snapshotWarning,systems,type EventMessage,type Focus,type Hit,type Progress,type Result,type Scope,type Status,type Turn } from '@/lib/kb';
import { retrieveWithWork,supportsWorkModel,supportsModelStream } from '@/lib/work-model';
import brandMark from '../src/knowledge-base.svg?inline';
import { Catalog,Reader } from './library';
import { Management,TaskDialog } from './manage';
import { responseStream } from '@/lib/response-stream';
import { useTranscript } from '@/lib/use-transcript';
import { Reply } from './replies';

const suggested:Record<string,string[]>={
  all:['如何创建一个完整的柔性线工单，从基础数据开始，给出操作步骤和流程','计划已派工，为什么工单仍然不能开工？','修正托盘位置后，机器人为什么没有移动？','修改工艺后，原订单为什么还显示旧程序？'],
  CPS:['工单指派工位需要满足哪些条件？','托盘位置修正会触发实际搬运吗？'],
  DMP:['工单已启动，为什么自动调度没有派工？','队列排第一的托盘一定先搬吗？'],
  FMS:['修改工艺后，原订单为什么还显示旧程序？','独立 Web 和宿主插件的订单操作有什么区别？'],
};
const modes=[{name:'ask',title:'智能问答',Icon:MessageCircle},{name:'retrieve',title:'智能检索',Icon:SearchCheck},{name:'search',title:'全文搜索',Icon:Search}] as const;
function useConnection(){
  const [status,setStatus]=useState<Status>(),[progress,setProgress]=useState<Progress>(),[failure,setFailure]=useState('');
  const [canTask,setTask]=useState(false),[canPage,setPage]=useState(false),[canWork,setWork]=useState(false),[visible,setVisible]=useState(true);
  const [canSelect,setCanSelect]=useState(false);
  const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    const n=++sequence.current;
    try{const s=await call<Status>('status');if(sequence.current===n){setStatus(s);setProgress(s.progress);setFailure('');}}
    catch(e){if(sequence.current===n)setFailure(errorText(e));}
  },[]);
  useEffect(()=>{
    try {
      const work=api();
      const permissions=()=>{setTask(!!work.host?.has?.('work.openTask'));setPage(!!work.host?.has?.('work.openPage'));setWork(supportsWorkModel());setCanSelect(!!work.host?.has?.('project.select'));};
      permissions();
      const listeners=[work.on('project.linksChanged',()=>void refresh()),work.on('host.methodsChanged',()=>{permissions();void refresh();}),work.on('visibility.changed',e=>{setVisible(e.visible);if(e.visible)permissions();})];
      return ()=>listeners.forEach(l=>l.dispose());
    } catch(e){setFailure(errorText(e));}
  },[refresh]);
  useEffect(()=>{
    if(!visible)return;
    void refresh();
    try{
      const progress=api().plugin.on('kb.progress',data=>{
        const p=data as Progress;
        if(p.phase==='idle'){void refresh();return;}
        setProgress(p);setStatus(s=>s?{...s,active:true}:s);
      });
      const configured=api().plugin.on('kb.configured',()=>void refresh());
      return ()=>{progress.dispose();configured.dispose();sequence.current++;};
    }catch(e){setFailure(errorText(e));}
  },[refresh,visible]);
  useEffect(()=>{
    if(!visible || failure)return;
    const timer=setInterval(()=>void refresh(),status?.active?1800:35000);
    return ()=>clearInterval(timer);
  },[refresh,status?.active,visible,failure]);
  return {status,progress,failure,refresh,canPage,canTask,canWork,canSelect,visible};
}

export function Workspace({panel=false}:{panel?:boolean}){
  const {status,progress,failure,refresh,canPage,canTask,canWork,canSelect,visible}=useConnection();
  const projects=status?.projects??[];
  const [choosing,setChoosing]=useState(false);
  const projectRevision=useRef<string | undefined>(undefined);
  const preference=status?.preference??local;
  const usingWork=preference.source==='work';
  const selectedKey=modelKey(preference);
  const [scope,setScope]=useState<Scope>({system:'',layer:'current'}),[mode,setMode]=useState<Turn['mode']>('ask');
  const [turns,setTurns]=useState<Turn[]>([]),[query,setQuery]=useState(''),[selection,setSelection]=useState<Hit[]>([]);
  const [catalog,setCatalog]=useState(true),[mobile,setMobile]=useState(false),[manage,setManage]=useState(false),[task,setTask]=useState(false);
  const [problem,setProblem]=useState(''),[reading,setReading]=useState<{focus:Focus;terms:string[]}>();
  const queryRef=useRef<HTMLTextAreaElement>(null);
  const active=useRef<{requestId:string;ctrl:AbortController;modelKey?:string;usingWork:boolean;stream:ReturnType<typeof responseStream>;finished:boolean}|null>(null);
  const [busy,setBusy]=useState(false);
  const latest=turns.at(-1);
  const transcript=useTranscript(latest);
  // The composer moves when the first turn starts or a chat is cleared.
  // Focus the new field during the commit, before the next user interaction.
  const focusComposer=useRef(false);
  useLayoutEffect(()=>{
    if(!focusComposer.current)return;
    focusComposer.current=false;
    queryRef.current?.focus({preventScroll:true});
  },[latest?.requestId]);
  const dirty=useRef(false);
  const patch=useCallback((id:string,data:Partial<Turn>)=>setTurns(prev=>prev.map(t=>t.requestId===id?{...t,...data}:t)),[]);
  const stop=useCallback(()=>{
    const now=active.current;if(!now)return;
    active.current=null;now.ctrl.abort();setBusy(false);patch(now.requestId,{phase:'stopped'});
    void call('cancel',{requestId:now.requestId}).catch(()=>{});
  },[patch]);
  useEffect(()=>{
    const current=active.current;
    if(!visible || (current?.modelKey && current.modelKey!==selectedKey) || (current?.usingWork && !canWork))stop();
  },[visible,stop,selectedKey,canWork]);
  useEffect(()=>{
    try {
      const work=api();
      if(work.host?.has?.('storage.get'))void work.storage.get('kb.scope.'+(panel?'panel':'page')).then(data=>{
        if(!data || typeof data!=='object' || Array.isArray(data)||dirty.current)return;
        const {system}=data;
        // Only persist the system. Each new session starts with the current documents.
        if(typeof system==='string' && ['',...systems].includes(system))setScope({system,layer:'current'});
      }).catch(()=>{});
      const subscription=work.plugin.on('kb.stream',payload=>{
        const event=payload as EventMessage;
        const now=active.current;
        if(!event?.requestId || !now || now.finished || now.requestId!==event.requestId)return;
        if(event.kind==='first')patch(event.requestId,{hits:event.hits,phase:'first'});
        if(event.kind==='ranked')patch(event.requestId,{...event.result,phase:'ranked'});
        if(event.kind==='quote')patch(event.requestId,{quote:event.quote});
        if(event.kind==='answer')now.stream.push(event.text);
      });
      const keyboard=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!e.isComposing){e.preventDefault();queryRef.current?.focus();}};
      window.addEventListener('keydown',keyboard);
      return ()=>{subscription.dispose();window.removeEventListener('keydown',keyboard);const now=active.current;if(now){now.ctrl.abort();void call('cancel',{requestId:now.requestId}).catch(()=>{});}active.current=null;};
    } catch(e){setProblem(errorText(e));}
  },[patch,panel]);
  useEffect(()=>{
    if(!status)return;
    if(projectRevision.current!==undefined && projectRevision.current!==status.projectRevision){
      stop();setSelection([]);setReading(undefined);setTask(false);setTurns([]);setProblem('');
      if(!status.projects?.length)setScope(s=>s.layer==='code'?{...s,layer:'current'}:s);
    }
    projectRevision.current=status.projectRevision;
  },[status,stop]);
  async function chooseProjects(){
    if(!canSelect || choosing)return;
    setChoosing(true);setProblem('');
    try{await api().host.call('project.select');await refresh();}
    catch(e){setProblem(errorText(e));}
    finally{setChoosing(false);}
  }
  function change(next:Scope){
    dirty.current=true;setScope(next);
    try {if(api().host?.has?.('storage.set'))void api().storage.set('kb.scope.'+(panel?'panel':'page'),{system:next.system}).catch(()=>{});}catch{/* filters remain usable without a storage grant */}
  }
  async function submit(text=query,kind=mode,range=scope,retry=false){
    const question=text.trim();if(!question || active.current)return;
    const requestId=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('');
    const ctrl=new AbortController(),started=performance.now();
    const stream=responseStream(ctrl.signal,answer=>patch(requestId,{answer,phase:'answer'}));
    active.current={requestId,ctrl,stream,finished:false,modelKey:kind!=='search'?selectedKey:undefined,usingWork:kind!=='search'&&usingWork};setBusy(true);setProblem('');dirty.current=true;
    const previous=retry?turns.slice(0,-1):turns;
    const history=kind!=='ask'?[]:previous.filter(t=>t.mode==='ask' && t.phase==='done' && t.scope.system===range.system && t.scope.layer===range.layer && modelKey(t.preference)===selectedKey && (!usingWork||t.engine==='work')).slice(-3).map(t=>t.question);
    focusComposer.current=true;
    setTurns([...previous.slice(-19),{...empty,question,mode:kind,phase:'working',scope:range,requestId,preference}]);
    if(!retry && query.trim()===question)setQuery('');
    try {
      const input={query:question,requestId,...range,history,searchOnly:kind==='retrieve'};
      const liveHost=kind==='ask' && usingWork && supportsModelStream();
      const result=kind!=='search' && preference.source==='work'
        ?await retrieveWithWork(input,preference,ctrl.signal,
          result=>patch(requestId,{...result,phase:'model'}),
          ({answer,hits,terms,engine,procedure})=>{
            if(!answer)return;
            if(liveHost)patch(requestId,{hits,terms,engine,answer,procedure,phase:'answer'});
            else {
              patch(requestId,{hits,terms,engine,phase:'answer'});
              stream.push(answer);
            }
          })
        :await call<Result>(kind==='ask'?'ask':'search',{...input,keyword:kind==='search'},ctrl.signal);
      const current=active.current;
      if(!current || current.requestId!==requestId || ctrl.signal.aborted)return;
      current.finished=true;
      if(!liveHost && !result.procedure && kind==='ask' && result.answer && /\[\d+\]/.test(result.answer)){
        patch(requestId,{hits:result.hits,terms:result.terms,engine:result.engine,phase:'answer'});
        await stream.finish(result.answer);
      }
      if(!ctrl.signal.aborted)patch(requestId,{...result,answer:result.answer,procedure:result.procedure,elapsed:performance.now()-started,phase:'done'});
    } catch(e){if(!ctrl.signal.aborted)patch(requestId,{...empty,answer:undefined,procedure:undefined,quote:undefined,problem:errorText(e),phase:'error'});}
    finally {if(requestId===active.current?.requestId){active.current=null;ctrl.abort();setBusy(false);}}
  }
  const pick=useCallback((h:Hit)=>{
    const found=selection.some(o=>keyOf(o)===keyOf(h));
    setProblem('');
    if(found)setSelection(selection.filter(o=>keyOf(o)!==keyOf(h)));
    else if(selection.length<12)setSelection([...selection,h]);
    else setProblem('一次最多选取 12 条证据。');
  },[selection]);
  const read=useCallback((focus:Focus,terms:string[]=[])=>{setMobile(false);setReading({focus,terms});},[]);
  function reset(){stop();focusComposer.current=true;setSelection([]);setTurns([]);setProblem('');}
  async function expand(){
    try{await api().host.call('work.openPage');}catch(e){setProblem(errorText(e));}
  }
  const initialized=!!turns.length;
  const inScope=status?.groups.filter(g=>(!scope.system||scope.system===g.system) && (scope.layer==='current' ? g.layer==='current'||(g.layer==='scan'&&g.system!=='CPS'):scope.layer==='primary'?g.layer==='current':g.layer===scope.layer)).reduce((n,g)=>n+g.n,0)??0;
  const messages=mode==='ask'?(suggested[scope.system||'all']||[]):['工单','ModifyPalletLocation','自动调度'];
  const linked=projects.filter(item=>!scope.system||scope.system===item.system);
  const hasCode=['current','code'].includes(scope.layer)&&linked.length>0;
  const sidebar=scope.layer==='code'?<div className="space-y-3 p-2 text-sm"><h2 className="font-medium">关联项目</h2>
    {linked.map(item=><p key={item.name} className="flex min-w-0 items-center gap-2"><FolderGit2 className="size-4 shrink-0"/><span className="truncate" title={item.name}>{item.name}</span></p>)}
    <p className="text-xs leading-5 text-muted-foreground">{linked.length?'输入关键词检索源码，点击文件名预览命中位置。':'此范围没有关联项目，请切换到全部系统或关联项目。'}</p></div>:<Catalog scope={scope} generation={status?.generation} open={read} selected={reading?.focus.path}/>;
  const submitBlocked=!query.trim() || !!failure || !status || (!hasCode && (scope.layer==='code'||!status.total||!status.available));
  const layerChoices=projects.length||scope.layer==='code'?layers:{current:layers.current,primary:layers.primary,scan:layers.scan};
  const engineLabel=mode==='search'?'全文检索':usingWork?(canWork?'Work 宿主模型':'Work 不可用 · 仅全文检索'):status?.ready?'混合检索已就绪':'全文检索';
  const composer=<div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5" aria-label="检索方式">
        {modes.map(({name,title,Icon})=><Button key={name} size="toolbar" className={cn('gap-1 has-[>svg]:px-1.5 sm:gap-1.5 sm:has-[>svg]:px-2',mode===name&&'bg-background shadow-xs hover:bg-background')} variant={name===mode?'ghost':'ghost-muted'} aria-pressed={name===mode} onClick={()=>{setMode(name);queryRef.current?.focus();}}><Icon data-icon="inline-start"/>{title}</Button>)}
      </div>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        <SelectField label="业务系统" value={scope.system} change={system=>change({...scope,system})} options={{'':'全部系统',CPS:'CPS',DMP:'DMP',FMS:'FMS'}} className="h-8 w-auto gap-2 text-xs"/>
        <SelectField label="资料范围" value={scope.layer} change={layer=>change({...scope,layer:layer as Scope['layer']})} options={layerChoices} className="h-8 w-auto gap-2 text-xs"/>
      </div>
    </div>
    {snapshotWarning(scope.layer)&&<div className="text-xs leading-5 text-status-warning">{snapshotWarning(scope.layer)}</div>}
    <div className="rounded-2xl border border-input bg-card p-3 shadow-sm transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/10">
      <Field className="gap-1">
        <FieldLabel className="sr-only" htmlFor="kb-query">{mode==='ask'?'输入业务问题':'输入检索词'}</FieldLabel>
        <Textarea ref={queryRef} variant="plain" id="kb-query" rows={initialized?1:panel?3:2} className={cn('scrollbar-sleek field-sizing-content max-h-40 w-full resize-none bg-transparent px-0.5 text-[14px] leading-6 placeholder:text-muted-foreground/80',initialized?'min-h-7':'min-h-14 sm:text-[15px]')}
          placeholder={mode==='search'?'搜索业务词、接口路径、类名或表名…':mode==='retrieve'?'描述要找的资料，只返回相关原文…':initialized?'继续追问…':'描述业务场景或异常现象…'}
          maxLength={600} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.altKey){e.preventDefault();if(!submitBlocked&&!busy)void submit();}}}/>
      </Field>
      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
        {mode==='search'?<><LockKeyhole className="size-3.5"/><span>仅本机</span></>:<Button variant="ghost-muted" size="xs" aria-label="配置检索模型" title={modelName(preference)} className="min-w-0 max-w-[75%] shrink px-1 text-[11px] sm:max-w-[50%]" onClick={()=>setManage(true)}>
          {usingWork?<Cpu data-icon="inline-start"/>:<LockKeyhole data-icon="inline-start"/>}<span className="truncate">{usingWork?modelName(preference):'仅本机 · 本地模型'}</span>
        </Button>}
        {canSelect&&<Button variant="ghost-muted" size="xs" disabled={choosing||busy} aria-label="关联项目" title={projects.map(p=>p.name).join('、')||'选择 Work 中的本机项目'} className="shrink-0 gap-1 px-1 text-[11px]" onClick={()=>void chooseProjects()}>
          <FolderGit2 data-icon="inline-start"/>{projects.length?'项目 '+projects.length:'关联项目'}
        </Button>}
        {query.length>480?<span>{query.length}/600</span>:<span className="hidden shrink-0 lg:inline">· Enter 提交，Shift + Enter 换行</span>}
        {busy?<Button aria-label="停止生成" className="ml-auto" size="icon-round" variant="default" onClick={stop}><Square data-icon="inline-start" className="size-3 fill-current"/></Button>:<Button className="ml-auto" size="icon-round" disabled={submitBlocked} aria-label={mode==='ask'?'提交问题':mode==='retrieve'?'开始检索':'开始搜索'} onClick={()=>void submit()}>{mode==='ask'?<ArrowUp data-icon="inline-start"/>:<Search data-icon="inline-start"/>}</Button>}
      </div>
    </div>
  </div>;
  return <main className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-background">
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b px-3 sm:px-4">
      {!panel&&<Button className="hidden lg:inline-flex" size="icon-toolbar" variant="ghost-muted" aria-pressed={catalog} aria-label="切换文档目录" onClick={()=>setCatalog(!catalog)}><PanelLeft data-icon="inline-start"/></Button>}
      <Button className={panel?'':'lg:hidden'} size="icon-toolbar" variant="ghost-muted" aria-label="浏览目录" onClick={()=>setMobile(true)}><FolderTree data-icon="inline-start"/></Button>
      <h1 className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold"><img data-kb-icon="header" className="size-5 shrink-0" src={brandMark} alt=""/>{panel?'知识库':'业务知识库'}</h1>
      <div className="ml-auto flex items-center gap-1">
        {initialized&&<Button variant="ghost-muted" size="icon-toolbar" aria-label="新对话" title="新对话" onClick={reset}><MessageSquarePlus data-icon="inline-start"/></Button>}
        {status&&<span className={cn('mr-1 hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex',panel&&'sm:hidden')}>{status.active?<Spinner className="size-3"/>:<HardDrive className="size-3.5"/>}{status.active?progressText(progress):engineLabel}</span>}
        <Button variant="ghost-muted" size="toolbar" aria-label="知识库管理" title="知识库管理" className="px-1.5" onClick={()=>setManage(true)}>{panel&&status?.active?<Spinner data-icon="inline-start"/>:<Database data-icon="inline-start"/>}<span className={panel?'sr-only':'hidden sm:inline'}>管理</span></Button>
        {panel&&canPage&&<Button size="icon-toolbar" variant="ghost-muted" aria-label="打开知识库整页" onClick={()=>void expand()}><Expand data-icon="inline-start"/></Button>}
      </div>
    </header>
    <div className="flex min-h-0 flex-1">
      {!panel&&catalog&&<aside className="hidden h-full w-60 shrink-0 border-r bg-muted/25 px-3 pt-3 lg:block xl:w-64">{sidebar}</aside>}
      <div className="flex min-w-0 flex-1 flex-col">
        {failure&&<Alert variant="destructive" className="rounded-none border-x-0 border-t-0"><AlertTitle>无法连接知识库</AlertTitle><AlertDescription className="gap-2 [overflow-wrap:anywhere]">{failure} 请在 Work 插件详情检查原生 Worker 信任和运行状态。<Button size="toolbar" variant="outline" onClick={()=>void refresh()}>重新连接</Button></AlertDescription></Alert>}
        {!failure && status && (!status.total||!status.available||!!status.warnings.length)&&<div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground"><span className="[overflow-wrap:anywhere]">{status.warnings[0]||(status.active?progressText(progress):'还没有可检索的文档')}</span><Button variant="outline" size="xs" onClick={()=>setManage(true)}>查看状态</Button></div>}
        <div className="relative min-h-0 flex-1">
          <div className="scrollbar-sleek h-full overflow-y-auto overscroll-contain [overflow-anchor:none]" ref={transcript.viewport} data-testid="transcript">
          <div ref={transcript.content} className={cn('mx-auto flex w-full max-w-3xl flex-col px-3 sm:px-6',initialized?'gap-8 pt-6 pb-5':'min-h-full',panel&&'sm:px-3')}>
            {initialized?turns.map((t,i)=><Reply key={t.requestId} turn={t} latest={i===turns.length-1} canTask={canTask} selected={selection} pick={pick} read={read} retry={i===turns.length-1?()=>void submit(t.question,t.mode,t.scope,true):undefined}/>):<div className={cn('py-5',panel?'':'my-auto sm:py-12')}>
              {!panel&&<div className="mb-7 flex flex-col items-center gap-2 text-center">
                <img data-kb-icon="welcome" className="mb-1 size-14" src={brandMark} alt=""/>
                <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{mode==='ask'?'你想了解哪条业务规则？':mode==='retrieve'?'按业务场景查找相关原文':'从业务文档中查找原文'}</h2>
                <p className="flex flex-wrap items-center justify-center gap-1.5 text-xs leading-5 text-muted-foreground sm:text-[13px]">{status?<>{scope.layer!=='code'&&<>当前范围 {number(inScope)} 份 · 全库 {number(status.total)} 份 · </>}{hasCode&&<>{linked.length} 个项目 · </>} {mode==='search'?'仅本机':usingWork?(canWork?'已连接 Work 模型':'Work 接口不可用'):mode==='retrieve'?engineLabel:status.models[2]?.loaded?'本地问答已就绪':status.active?'本地服务准备中':'可查阅原文'}</>:failure?'请检查本地服务':'正在连接本地服务…'}</p>
              </div>}
              {composer}
              <section className="mt-6 space-y-1">
                <div className="mb-2 flex items-center gap-1.5 px-1.5 text-xs font-medium text-muted-foreground"><Library className="size-3.5"/>{mode==='ask'?'试试这样问':'常用检索词'}</div>
                {messages.map(m=><Button key={m} variant="ghost" className="h-auto w-full min-w-0 justify-between gap-2 whitespace-normal px-2 py-2 text-left text-[13px] leading-5 font-normal" onClick={()=>{setQuery(m);queryRef.current?.focus();}}><span>{m}</span><ArrowUpRight data-icon="inline-end" className="size-3.5 text-muted-foreground"/></Button>)}
              </section>
              {panel&&<p className="mt-4 border-t px-1 pt-3 text-[11px] leading-5 text-muted-foreground">{status?.active?progressText(progress):status?number(status.total)+' 份文档 · '+engineLabel:'本地服务连接中'}</p>}
            </div>}
          </div>
          </div>
          {transcript.away&&<Button aria-label="回到最新消息" title="回到最新消息" size="icon-round" variant="outline" className="absolute bottom-2 left-1/2 -translate-x-1/2 shadow-md" onClick={transcript.bottom}><ArrowDown data-icon="inline-start"/></Button>}
        </div>
        {!!problem&&<div role="alert" className="flex items-center gap-1 border-t px-3 py-1 text-xs text-destructive">{problem}<Button size="icon-xs" aria-label="关闭提示" variant="ghost" className="ml-auto" onClick={()=>setProblem('')}><X data-icon="inline-end"/></Button></div>}
        {!!selection.length&&<div className="flex flex-wrap items-center justify-between gap-1 border-t bg-muted/30 px-3 py-2 text-xs sm:px-5">
          <div className="flex items-center gap-1">已选 {selection.length} 条<Button size="xs" variant="ghost-muted" aria-label="清空选择" onClick={()=>setSelection([])}>清空</Button></div>
          <Button size="toolbar" onClick={()=>setTask(true)}><FilePlus2 data-icon="inline-start"/>任务草稿</Button>
        </div>}
        {initialized&&<div className={cn('mx-auto w-full max-w-3xl shrink-0 px-3 pt-2 pb-3 sm:px-6 sm:pb-5',panel&&'sm:px-3')}>{composer}</div>}
      </div>
    </div>
    <Sheet open={mobile} onOpenChange={setMobile}><SheetContent side="left" className="gap-0 p-3 data-[side=left]:w-[min(90vw,310px)]">
      <SheetHeader className="sr-only"><SheetTitle>浏览目录</SheetTitle><SheetDescription>按系统和模块查看文档</SheetDescription></SheetHeader><div className="min-h-0 flex-1 pt-6">{sidebar}</div>
    </SheetContent></Sheet>
    <Reader focus={reading?.focus||null} terms={reading?.terms||[]} close={()=>setReading(undefined)}/>
    <Management open={manage} close={()=>setManage(false)} status={status} progress={progress} refresh={refresh} canWork={canWork} selectProjects={canSelect?chooseProjects:undefined} choosing={choosing||busy}/>
    <TaskDialog open={task} close={()=>setTask(false)} items={selection} enabled={canTask}/>
  </main>;
}
