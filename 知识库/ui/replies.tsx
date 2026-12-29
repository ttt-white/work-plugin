import { memo,useEffect,useRef,useState } from 'react';
import { ArrowUpRight, BookOpen, Check, ChevronDown, Copy, FileSearch, RotateCcw, Search, TextQuote } from 'lucide-react';
import brandMark from '../src/knowledge-base.svg?inline';
import { Alert,AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty,EmptyDescription,EmptyHeader,EmptyMedia,EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { focusHit,keyOf,layerName,layers,modelName,type Hit,type Focus,type Turn } from '@/lib/kb';
import { Marked } from './library';

type Reading=(focus:Focus,terms:string[])=>void;
function Answer({turn,read}:{turn:Turn;read:Reading}){
  const lines=turn.answer?.split('\n')??[];
  return <div data-testid="answer" className="space-y-2 text-sm leading-6 whitespace-pre-wrap select-text [overflow-wrap:anywhere] sm:text-[15px] sm:leading-7">
    {lines.map((line,i)=>{
      const label=/^([^·\n]{1,16}) · /.exec(line)?.[1];
      const body=label?line.slice(label.length+3):line;
      return <p key={i}>{label&&<strong className="mr-2 font-semibold">{label}</strong>}{body.split(/(\[\d+\])/g).map((text,j)=>{
      const n=/^\[(\d+)\]$/.exec(text)?.[1],h=n&&turn.hits[Number(n)-1];
      if(h)return <Button variant="secondary" size="icon-xs" className="mx-0.5 size-[18px] rounded-full align-[1px] text-[11px] font-medium tabular-nums text-muted-foreground hover:text-foreground" key={j} aria-label={'引用 '+n+' '+h.title} title={h.path+' · L'+h.start} onClick={()=>read(focusHit(h),turn.terms)}>{n}</Button>;
      return text.split(/(\b[A-Za-z][A-Za-z0-9]*(?:_[a-zA-Z0-9]+)+\b)/g).map((part,k)=>k%2?<code key={k} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">{part}</code>:part);
    })}{turn.phase==='answer'&&i===lines.length-1&&<span aria-hidden="true" className="ml-1 inline-block h-4 w-0.5 animate-pulse bg-foreground align-middle motion-reduce:hidden"/>}</p>;
    })}
  </div>;
}

function CopyAnswer({text}:{text:string}) {
  const [state,setState]=useState('');
  const timer=useRef<number | undefined>(undefined);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  async function copy(){
    let copied=false;
    try {await navigator.clipboard.writeText(text);copied=true;}
    catch {
      // Sandboxed Work frames may expose only the user-initiated copy event.
      const put=(event:ClipboardEvent)=>{
        if(!event.clipboardData)return;
        event.preventDefault();event.clipboardData.setData('text/plain',text);copied=true;
      };
      document.addEventListener('copy',put,{once:true});
      try {document.execCommand('copy');}catch { /* Show the manual alternative below. */ }
      finally {document.removeEventListener('copy',put);}
    }
    setState(copied?'已复制':'请选中回答后复制');
    clearTimeout(timer.current);timer.current=window.setTimeout(()=>setState(''),2000);
  }
  return <><Button size="icon-toolbar" variant="chat-tool" title="复制回答" aria-label="复制回答" onClick={()=>void copy()}>
    {state==='已复制'?<Check data-icon="inline-start"/>:<Copy data-icon="inline-start"/>}
  </Button>{state&&<span role="status" className="text-xs text-muted-foreground">{state}</span>}</>;
}
function Evidence({hit:h,index,terms,read,checked,pick,disabled}:{hit:Hit;index:number;terms:string[];read:Reading;checked:boolean;pick:(h:Hit)=>void;disabled:boolean}){
  const heading=h.heading.split(' › ').slice(1).join(' / ');
  return <article className={cn('flex min-w-0 gap-3 border-b py-3 last:border-none',checked&&'bg-muted/40')} data-testid="evidence">
    <Checkbox className="mt-1.5 ml-0.5" aria-label={'选择第 '+index+' 条证据'} checked={checked} disabled={disabled} onCheckedChange={()=>pick(h)}/>
    <div className="min-w-0 flex-1 space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono text-xs tabular-nums text-muted-foreground">[{index}]</span>
        <Badge variant="outline" className="rounded-md px-1.5 text-[11px]">{h.system}</Badge>
        <Button size="inline" variant="link" className="h-auto min-w-0 max-w-full shrink justify-start whitespace-normal text-left text-[13px] font-semibold text-foreground [overflow-wrap:anywhere]" title={h.path} onClick={()=>read(focusHit(h),terms)}>{h.title}<ArrowUpRight data-icon="inline-end" className="ml-1 size-3.5 text-muted-foreground"/></Button>
        {h.layer!=='current'&&<Badge variant="secondary" className="text-[11px]">{layerName(h.layer)}</Badge>}
        <Button variant="ghost-muted" size="xs" className="ml-auto font-mono text-[11px]" onClick={()=>read(focusHit(h),terms)} aria-label={'打开原文 '+index+' 第 '+h.start+' 行'}>L{h.start}{h.end>h.start?'–'+h.end:''}</Button>
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"><span className="shrink-0">{h.reason}</span><span>·</span><span className="truncate" title={h.path+' · '+h.heading}>{h.system==='FMS'?(h.module==='plugin'?'宿主插件':h.layer==='scan'?'扫描':h.module==='fms'?'业务专题':'独立 Web'):h.module.replace(/^DMP\.Core\.Cps\./i,'').replace(/\.dll$/i,'')}{heading?' / '+heading:''}</span></div>
      <p className="line-clamp-3 text-[13px] leading-[1.7] text-foreground/85 [overflow-wrap:anywhere]"><Marked text={h.excerpt} terms={terms}/></p>
      {h.sources.length>0&&<p className="truncate font-mono text-[11px] text-muted-foreground" title={h.sources.join('\n')}>{h.sources.join(' · ')}</p>}
    </div>
  </article>;
}
export const Reply=memo(function Reply({turn,latest,selected,pick,read,retry}:{turn:Turn;latest:boolean;selected:Hit[];pick:(h:Hit)=>void;read:Reading;retry?:()=>void}){
  const [open,setOpen]=useState<boolean>(),[more,setMore]=useState(false);
  const ask=turn.mode==='ask';
  const pending=['working','first','review','ranked','answer'].includes(turn.phase);
  const first=turn.phase==='first'||turn.phase==='review';
  const work=turn.mode!=='search'&&turn.preference.source==='work';
  const cited=!!turn.answer && /\[\d+\]/.test(turn.answer);
  const expanded=open??(latest && (!ask || (!pending&&!cited&&turn.phase==='done')));
  const visible=more?turn.hits:turn.hits.slice(0,5);
  const excerpt=turn.quote,source=excerpt&&turn.hits[excerpt.ref-1];
  const title=ask?'知识库':turn.mode==='search'?'全文搜索':'智能检索';
  const status=turn.phase==='working'?'正在检索':turn.phase==='review'?'等待 Work 确认和检索':first?'正在筛选原文':turn.phase==='answer'?'正在回答':'正在核对依据';
  const retryable=turn.phase==='error'||turn.phase==='stopped'||(work && turn.phase==='done' && turn.engine!=='work');
  const scope=(turn.scope.system||'全部系统')+' · '+layers[turn.scope.layer];
  const details=[scope,turn.timing&&'检索 '+Math.round(turn.timing.total)+' ms',turn.timing?.answer&&'回答 '+(turn.timing.answer/1000).toFixed(1)+' s',turn.engine==='work'&&modelName(turn.preference)].filter(Boolean).join(' · ');
  return <section className="min-w-0 space-y-5" data-testid="turn" data-phase={turn.phase}>
    <div className="flex justify-end" data-author="user">
      <div className="max-w-[85%] min-w-0 rounded-xl border border-border/60 bg-muted px-3 py-2 text-sm leading-6 whitespace-pre-wrap select-text [overflow-wrap:anywhere] sm:max-w-[80%]" title={scope}>{turn.question}</div>
    </div>
    <div data-author="assistant" aria-live="polite" aria-busy={pending} className="min-w-0 space-y-2.5">
      <div className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
        {ask?<img className="size-[18px] shrink-0" src={brandMark} alt=""/>:<Search className="size-4"/>}
        <span className="shrink-0 text-[13px] font-semibold text-foreground" title={details}>{title}</span>
        {pending&&<span className="flex items-center gap-1.5" role="status"><Spinner className="size-3"/>{status}</span>}
        {turn.phase==='stopped'&&<span role="status">已停止</span>}
        {!pending&&!ask&&<span className="truncate" title={details}>{scope}</span>}
      </div>
      {turn.problem&&<Alert variant="destructive"><AlertDescription>{turn.problem}</AlertDescription></Alert>}
      {turn.warnings.map(w=><p key={w} role="status" className="text-xs leading-5 text-muted-foreground">{w}</p>)}
      {excerpt&&source&&!turn.answer&&<div className="space-y-1 border-l-2 pl-3 text-[13px] leading-6 [overflow-wrap:anywhere]">
        <Button size="inline" variant="link" className="h-auto max-w-full justify-start text-xs" onClick={()=>read(focusHit(source),turn.terms)} aria-label={'核对原文摘录 '+source.title}>
          <TextQuote data-icon="inline-start"/><span className="truncate">原文摘录 · [{excerpt.ref}] {source.title}</span><ArrowUpRight data-icon="inline-end"/>
        </Button><p>{excerpt.text}</p>
      </div>}
      {turn.answer&&<Answer turn={turn} read={read}/>}
      {turn.note&&<p className="text-xs leading-5 text-muted-foreground">{turn.note}</p>}
      {!pending && turn.phase==='done' && !turn.hits.length && !turn.answer&&<Empty className="py-6"><EmptyHeader><EmptyMedia variant="icon"><FileSearch/></EmptyMedia><EmptyTitle>没有找到匹配原文</EmptyTitle><EmptyDescription>试试缩短关键词，或扩大系统与资料范围。</EmptyDescription></EmptyHeader></Empty>}
      {(!!turn.hits.length || !pending)&&<div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {!!turn.hits.length&&<Button size="toolbar" variant="ghost-muted" title={details} aria-expanded={expanded} className="mr-1 rounded-full bg-muted px-2.5" onClick={()=>setOpen(!expanded)}>
          <BookOpen data-icon="inline-start"/>{turn.hits.length} 条原文<ChevronDown data-icon="inline-end" className={cn('size-3 transition-transform',expanded&&'rotate-180')}/>
        </Button>}
        {!pending&&turn.answer&&<CopyAnswer text={turn.answer}/>}
        {!pending&&latest&&retryable&&<Button variant="ghost-muted" size="toolbar" onClick={retry}><RotateCcw data-icon="inline-start"/>重试</Button>}
        {!pending&&latest&&ask&&!retryable&&<Button variant="chat-tool" size="icon-toolbar" title="重新回答" aria-label="重新回答" onClick={retry}><RotateCcw data-icon="inline-start"/></Button>}
      </div>}
      {!!turn.hits.length&&expanded&&<div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-2 text-xs leading-5 text-muted-foreground">
          <span className="min-w-0 truncate" title={details}>{details}</span>{!first&&<span>勾选后可带入任务</span>}
        </div>
        {visible.map((h,i)=><Evidence hit={h} key={keyOf(h)} index={i+1} terms={turn.terms} checked={selected.some(x=>keyOf(x)===keyOf(h))} disabled={first} read={read} pick={pick}/>)}
        {turn.hits.length>5&&<Button variant="ghost-muted" size="toolbar" className="mt-1 w-full" onClick={()=>setMore(v=>!v)}><BookOpen data-icon="inline-start"/>{more?'收起':'查看其余 '+(turn.hits.length-5)+' 条依据'}</Button>}
      </div>}
    </div>
  </section>;
});
