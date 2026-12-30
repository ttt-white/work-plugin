import { memo, type ReactNode } from 'react';
import { FileCode2, FilePlus2, FileText, RotateCcw, Search } from 'lucide-react';
import { CopyAnswer } from './copy-answer';
import brandMark from '../src/knowledge-base.svg?inline';
import { Alert,AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { focusHit,layers,type Hit,type Focus,type Turn } from '@/lib/kb';

type Reading=(focus:Focus,terms:string[])=>void;
function inline(text:string):ReactNode[]{
  return text.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g).map((part,i)=>part.startsWith('**')?<strong key={i} className="font-semibold">{part.slice(2,-2)}</strong>:part.startsWith(String.fromCharCode(96))?<code key={i} className="rounded bg-muted px-1 text-[0.9em]">{part.slice(1,-1)}</code>:part);
}
function Answer({turn}:{turn:Turn}){
  // Sources are displayed once, after the answer. Keep the prose readable.
  const lines=(turn.answer??'').replace(/\s*\[\d+\]/g,'').split('\n');
  return <div data-testid="answer" className="space-y-2 text-sm leading-7 select-text [overflow-wrap:anywhere] sm:text-[15px]">
    {lines.map((line,i)=>{
      if(!line.trim())return null;
      const title=/^#{1,4}\s+(.+)/.exec(line);
      if(title)return <h3 key={i} className="pt-2 font-semibold">{inline(title[1]!)}</h3>;
      const step=/^(\d+)[.、]\s*(.*)/.exec(line);
      if(step)return <div key={i} className="flex gap-2"><span className="shrink-0 tabular-nums text-muted-foreground">{step[1]}.</span><p>{inline(step[2]!)}</p></div>;
      return <p key={i}>{inline(line.replace(/^[-*]\s+/, '· '))}{turn.phase==='answer'&&i===lines.length-1&&<span aria-hidden className="ml-1 inline-block h-4 w-0.5 animate-pulse bg-foreground align-middle motion-reduce:hidden"/>}</p>;
    })}
  </div>;
}
export const Reply=memo(function Reply({turn,latest,canTask,read,draft,retry}:{turn:Turn;latest:boolean;canTask:boolean;read:Reading;draft:(hits:Hit[])=>void;retry?:()=>void}){
  const pending=['working','first','model','ranked','answer'].includes(turn.phase);
  const used=new Set([...turn.answer?.matchAll(/\[(\d+)\]/g)??[]].map(m=>Number(m[1])));
  const sources=turn.hits.map((hit,index)=>({hit,index:index+1})).filter(({index})=>!used.size||used.has(index));
  const files=sources.filter(({hit},i,rows)=>rows.findIndex(row=>row.hit.path===hit.path)===i);
  const scope=(turn.scope.system||'全部系统')+' · '+layers[turn.scope.layer];
  return <section className="min-w-0 space-y-5" data-testid="turn" data-phase={turn.phase}>
    <div className="flex justify-end" data-author="user"><div className="max-w-[90%] min-w-0 rounded-[20px] bg-muted px-4 py-2 text-sm leading-6 whitespace-pre-wrap select-text [overflow-wrap:anywhere]" title={scope}>{turn.question}</div></div>
    <div data-author="assistant" aria-live="polite" aria-busy={pending} className="min-w-0 space-y-3">
      <div className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
        {turn.mode==='ask'?<img className="size-[18px]" src={brandMark} alt=""/>:<Search className="size-4"/>}<span className="font-medium text-foreground">{turn.mode==='ask'?'知识库':turn.mode==='search'?'全文搜索':'智能检索'}</span>
        {pending&&<span className="flex items-center gap-1.5" role="status"><Spinner className="size-3"/><span className="sr-only">正在回答</span></span>}
        {turn.phase==='stopped'&&<span role="status">已停止</span>}
      </div>
      {turn.problem&&<Alert variant="destructive"><AlertDescription>{turn.problem}</AlertDescription></Alert>}
      {turn.answer&&<Answer turn={turn}/>}
      {!pending&&!turn.answer&&turn.phase==='done'&&<p className="text-sm leading-6">{files.length?'相关资料已列在下方，可在右侧预览。':'当前资料中没有匹配的内容。'}</p>}
      {!!files.length&&(!pending||!!turn.answer)&&<div className="flex flex-wrap gap-1.5 pt-1" data-testid="source-tags" aria-label="回答来源">
        {files.map(({hit,index})=>{const Icon=hit.layer==='code'?FileCode2:FileText;return <Button key={hit.path} data-testid="source-tag" variant="secondary" size="xs" className="max-w-full gap-1 rounded-full px-2.5 font-normal" aria-label={'预览来源 '+index+' '+hit.title} title={hit.system+' · '+hit.path+' · L'+hit.start+'–'+hit.end} onClick={()=>read(focusHit(hit),turn.terms)}><Icon data-icon="inline-start" className="size-3"/><span className="max-w-48 truncate">{hit.title}</span><span className="text-[10px] text-muted-foreground">{hit.system}</span></Button>;})}
      </div>}
      {!pending&&<div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {turn.answer&&<CopyAnswer text={turn.answer.replace(/\s*\[\d+\]/g,'')}/>}
        {latest&&<Button variant="chat-tool" size="icon-toolbar" title="重新回答" aria-label="重新回答" onClick={retry}><RotateCcw data-icon="inline-start"/></Button>}
        {canTask&&!!sources.length&&<Button variant="chat-tool" size="icon-toolbar" title="带入任务草稿" aria-label="带入任务草稿" onClick={()=>draft(sources.slice(0,12).map(row=>row.hit))}><FilePlus2 data-icon="inline-start"/></Button>}
      </div>}
    </div>
  </section>;
});
