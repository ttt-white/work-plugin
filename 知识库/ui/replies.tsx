import { useState } from 'react';
import { ArrowUpRight,BookOpen,ChevronDown,ChevronUp,FileSearch,MessageCircle,RotateCcw,Search,TextQuote } from 'lucide-react';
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
  return <div className="space-y-2 text-[14px] leading-7 [overflow-wrap:anywhere]" aria-live="polite">
    {turn.answer?.split('\n').map((line,i)=><p key={i}>{line.split(/(\[\d+\])/g).map((text,j)=>{
      const n=/^\[(\d+)\]$/.exec(text)?.[1],h=n&&turn.hits[Number(n)-1];
      return h?<Button variant="secondary" size="icon-xs" className="mx-0.5 h-5 w-5 rounded-md align-middle text-[11px] tabular-nums" key={j} aria-label={'引用 '+n+' '+h.title} title={h.path+' · L'+h.start} onClick={()=>read(focusHit(h),turn.terms)}>{n}</Button>:text;
    })}</p>)}
    {turn.note&&<p className="text-xs leading-5 text-muted-foreground">{turn.note}</p>}
  </div>;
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
export function Reply({turn,latest,selected,pick,read,retry}:{turn:Turn;latest:boolean;selected:Hit[];pick:(h:Hit)=>void;read:Reading;retry:()=>void}){
  const [show,setShow]=useState(false),[more,setMore]=useState(false);
  const expanded=latest||show;
  const pending=['working','first','review','ranked','answer'].includes(turn.phase);
  const first=turn.phase==='first'||turn.phase==='review';
  const work=turn.mode!=='search'&&turn.preference.source==='work';
  const visible=more?turn.hits:turn.hits.slice(0,5);
  const excerpt=turn.quote,source=excerpt&&turn.hits[excerpt.ref-1];
  const SearchIcon=turn.mode==='ask'?MessageCircle:Search;
  return <section className="min-w-0 border-b py-4 last:border-none" data-testid="turn">
    {latest?<h2 className="mb-3 text-base leading-7 font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-lg">{turn.question}</h2>:<Button variant="ghost" className="h-auto w-full min-w-0 justify-start px-1 text-left" aria-expanded={expanded} onClick={()=>setShow(v=>!v)}><SearchIcon data-icon="inline-start" className="text-muted-foreground"/><span className="truncate">{turn.question}</span>{show?<ChevronUp data-icon="inline-end" className="ml-auto"/>:<ChevronDown data-icon="inline-end" className="ml-auto"/>}</Button>}
    {expanded&&<div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{turn.scope.system||'全部系统'} · {layers[turn.scope.layer]}</span>
        {turn.timing&&<span className="tabular-nums">{work?'本机检索':'检索'} {Math.round(turn.timing.total)} ms{turn.timing.answer?' · 回答 '+(turn.timing.answer/1000).toFixed(1)+' s':''}</span>}
        {turn.engine==='work'&&<span className="max-w-full truncate" title={modelName(turn.preference)}>{modelName(turn.preference)}</span>}
        {pending&&<span className="flex items-center gap-1.5" role="status"><Spinner className="size-3"/>{turn.phase==='working'?'正在检索':work?'等待 Work 确认和检索':first?'正在精排':'本地回答中'}</span>}
        {turn.phase==='stopped'&&<span>已停止</span>}
      </div>
      {turn.problem&&<Alert variant="destructive"><AlertDescription>{turn.problem}</AlertDescription></Alert>}
      {(turn.phase==='error'||turn.phase==='stopped'||(work && turn.phase==='done' && turn.engine!=='work'))&&latest&&<Button variant="outline" size="toolbar" onClick={retry}><RotateCcw data-icon="inline-start"/>重试</Button>}
      {turn.warnings.map(w=><p key={w} role="status" className="text-xs leading-5 text-muted-foreground">{w}</p>)}
      {excerpt&&source&&<div className="space-y-1.5 rounded-r-lg border-l-2 border-primary/60 bg-muted/40 px-3 py-2 text-[13px] leading-6 [overflow-wrap:anywhere]">
        <Button size="inline" variant="link" className="h-auto max-w-full justify-start text-xs" onClick={()=>read(focusHit(source),turn.terms)} aria-label={'核对原文摘录 '+source.title}>
          <TextQuote data-icon="inline-start"/><span className="truncate">原文摘录 · [{excerpt.ref}] {source.title}</span><ArrowUpRight data-icon="inline-end"/>
        </Button><p>{excerpt.text}</p>
      </div>}
      {turn.answer&&<Answer turn={turn} read={read}/>}
      {!pending && turn.phase==='done' && !turn.hits.length && !turn.answer&&<Empty className="py-6"><EmptyHeader><EmptyMedia variant="icon"><FileSearch/></EmptyMedia><EmptyTitle>没有找到匹配原文</EmptyTitle><EmptyDescription>试试缩短关键词，或扩大系统与资料范围。</EmptyDescription></EmptyHeader></Empty>}
      {!!turn.hits.length&&<div className="min-w-0">
        <div className="flex items-center gap-1.5 border-b pb-2 pt-1 text-xs font-medium"><TextQuote className="size-3.5"/>{first?'先看原文':'原文证据'} <span className="text-muted-foreground">{turn.hits.length}</span><span className="ml-auto font-normal text-muted-foreground">{!first&&'勾选后可带入任务'}</span></div>
        {visible.map((h,i)=><Evidence hit={h} key={keyOf(h)} index={i+1} terms={turn.terms} checked={selected.some(x=>keyOf(x)===keyOf(h))} disabled={first} read={read} pick={pick}/>)}
        {turn.hits.length>5&&<Button variant="ghost-muted" size="toolbar" className="mt-1 w-full" onClick={()=>setMore(v=>!v)}><BookOpen data-icon="inline-start"/>{more?'收起':'查看其余 '+(turn.hits.length-5)+' 条依据'}</Button>}
      </div>}
    </div>}
  </section>;
}
