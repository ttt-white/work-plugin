import { memo,useState } from 'react';
import { ArrowUpRight, BookOpen, ChevronDown, FileCode2, FileSearch, FileText, ListChecks, RotateCcw, Search, TextQuote } from 'lucide-react';
import { ProcedureAnswer } from './procedure-answer';
import { CopyAnswer } from './copy-answer';
import brandMark from '../src/knowledge-base.svg?inline';
import { Alert,AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty,EmptyDescription,EmptyHeader,EmptyMedia,EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { focusHit,keyOf,layers,modelName,type Hit,type Focus,type Turn } from '@/lib/kb';

type Reading=(focus:Focus,terms:string[])=>void;
function Answer({turn,read}:{turn:Turn;read:Reading}){
  const cite=(id:number)=>{
    const h=turn.hits[id-1];
    if(!h)return null;
    return <Button variant="secondary" size="icon-xs" key={id} className="mx-0.5 size-[18px] rounded-full align-[1px] text-[11px] font-medium tabular-nums text-muted-foreground hover:text-foreground" aria-label={'引用 '+id+' '+h.title} title={h.path+' · L'+h.start} onClick={()=>read(focusHit(h),turn.terms)}>{id}</Button>;
  };
  if(turn.procedure)return <ProcedureAnswer procedure={turn.procedure} cite={cite} openGuide={id=>{
    const h=turn.hits[id-1];if(h)read({...focusHit(h),line:1,until:1},turn.terms);
  }}/>;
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

function SourceFile({hit,terms,read,selecting,checked,pick,index}:{hit:Hit;terms:string[];read:Reading;selecting:boolean;checked:boolean;pick:(h:Hit)=>void;index:number}){
  const name=hit.path.split('/').at(-1)||hit.title;
  const Icon=hit.layer==='code'?FileCode2:FileText;
  const lines='L'+hit.start+(hit.end>hit.start?'–'+hit.end:'');
  return <div className="flex min-w-0 items-center gap-1" data-testid="evidence">
    {selecting&&<Checkbox className="ml-2" aria-label={'选择第 '+index+' 条证据'} checked={checked} onCheckedChange={()=>pick(hit)}/>}
    <Button size="toolbar" variant="ghost" className="min-w-0 max-w-full shrink justify-start text-left text-[13px] font-normal"
      title={hit.path+' · '+lines} onClick={()=>read(focusHit(hit),terms)}>
      <Icon data-icon="inline-start" className="size-3.5 text-muted-foreground"/><span className="truncate">{name}</span>
      {selecting&&<span className="font-mono text-[11px] text-muted-foreground">{lines}</span>}
    </Button>
  </div>;
}
export const Reply=memo(function Reply({turn,latest,canTask,selected,pick,read,retry}:{turn:Turn;latest:boolean;canTask:boolean;selected:Hit[];pick:(h:Hit)=>void;read:Reading;retry?:()=>void}){
  const [open,setOpen]=useState<boolean>(),[choosing,setChoosing]=useState(false);
  const ask=turn.mode==='ask';
  const pending=['working','first','model','ranked','answer'].includes(turn.phase);
  const first=turn.phase==='first'||turn.phase==='model';
  const work=turn.mode!=='search'&&turn.preference.source==='work';
  const cited=!!turn.answer && /\[\d+\]/.test(turn.answer);
  const expanded=open??(latest && (!ask || (!pending&&!cited&&turn.phase==='done')));
  const selecting=choosing&&canTask&&!pending;
  // A preview starts at the best hit. Task selection preserves individual ranges.
  const files=turn.hits.filter((h,i,hits)=>hits.findIndex(x=>x.path===h.path)===i);
  const visible=selecting?turn.hits:files;
  const excerpt=turn.quote,source=excerpt&&turn.hits[excerpt.ref-1];
  const title=ask?'知识库':turn.mode==='search'?'全文搜索':'智能检索';
  const status=turn.phase==='working'?'正在检索':turn.phase==='model'?'Work 正在筛选原文':first?'正在筛选原文':turn.phase==='answer'?'正在回答':'正在核对依据';
  const retryable=turn.phase==='error'||turn.phase==='stopped'||(work && turn.phase==='done' && turn.engine!=='work');
  const scope=(turn.scope.system||'全部系统')+' · '+layers[turn.scope.layer];
  const details=[scope,turn.timing&&'检索 '+Math.round(turn.timing.total)+' ms',turn.timing?.answer&&'回答 '+(turn.timing.answer/1000).toFixed(1)+' s',turn.engine==='work'&&modelName(turn.preference)].filter(Boolean).join(' · ');
  return <section className="min-w-0 space-y-5" data-testid="turn" data-phase={turn.phase}>
    <div className="flex justify-end" data-author="user">
      <div className="max-w-[90%] min-w-0 rounded-[20px] bg-muted px-4 py-2 text-sm leading-6 whitespace-pre-wrap select-text [overflow-wrap:anywhere] sm:max-w-[80%]" title={scope}>{turn.question}</div>
    </div>
    <div data-author="assistant" aria-live="polite" aria-busy={pending} className="min-w-0 space-y-2.5">
      <div className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
        {ask?<img className="size-[18px] shrink-0" src={brandMark} alt=""/>:<Search className="size-4"/>}
        <span className="shrink-0 text-[13px] font-semibold text-foreground" title={details}>{title}</span>
        {pending&&<span className="flex items-center gap-1.5" role="status"><Spinner className="size-3"/>{status}</span>}
        {turn.phase==='stopped'&&<span role="status">已停止</span>}
        {!pending&&ask&&turn.elapsed!==undefined&&<span title={details}>用时 {turn.elapsed<1000?'不到 1 秒':Math.floor(turn.elapsed/60000)?Math.floor(turn.elapsed/60000)+' 分 '+Math.floor((turn.elapsed%60000)/1000)+' 秒':(turn.elapsed/1000).toFixed(1)+' 秒'}</span>}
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
          <BookOpen data-icon="inline-start"/>{visible.length} 条原文<ChevronDown data-icon="inline-end" className={cn('size-3 transition-transform',expanded&&'rotate-180')}/>
        </Button>}
        {expanded&&!!turn.hits.length&&canTask&&!pending&&<Button variant="chat-tool" size="icon-toolbar"
          title={selecting?'结束选择':'选择原文带入任务草稿'} aria-label={selecting?'结束选择':'选择原文'} aria-pressed={selecting} onClick={()=>setChoosing(v=>!v)}>
          <ListChecks data-icon="inline-start"/>
        </Button>}
        {!pending&&turn.answer&&<CopyAnswer text={turn.answer}/>}
        {!pending&&latest&&retryable&&<Button variant="ghost-muted" size="toolbar" onClick={retry}><RotateCcw data-icon="inline-start"/>重试</Button>}
        {!pending&&latest&&ask&&!retryable&&<Button variant="chat-tool" size="icon-toolbar" title="重新回答" aria-label="重新回答" onClick={retry}><RotateCcw data-icon="inline-start"/></Button>}
      </div>}
      {!!visible.length&&expanded&&<div className="grid min-w-0 gap-0.5" data-testid="source-files">
        {selecting&&<p className="px-2 pb-1 text-xs text-muted-foreground">勾选要带入 Work 任务草稿的片段</p>}
        {visible.map((h,i)=><SourceFile hit={h} key={keyOf(h)} index={i+1} terms={turn.terms} selecting={selecting}
          checked={selected.some(x=>keyOf(x)===keyOf(h))} read={read} pick={pick}/>)}
      </div>}
    </div>
  </section>;
});
