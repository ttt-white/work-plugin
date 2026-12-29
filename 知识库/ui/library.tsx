import { useEffect,useMemo,useRef,useState } from 'react';
import { ArrowLeft,ArrowRight,BookMarked,ChevronDown,ChevronRight,FileText,Folder,FolderOpen,GitBranch,Library,Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Badge } from '@/components/ui/badge';
import { Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle } from '@/components/ui/sheet';
import { Alert,AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/class-names';
import { call,errorText,layerName,number,type Doc,type Focus,type Preview,type Scope } from '@/lib/kb';

export function Marked({text,terms}:{text:string;terms:string[]}){
  const ranges:number[][]=[];
  const lower=text.toLowerCase();
  for(const word of terms.slice(0,24)){
    const key=word.toLowerCase();if(!key)continue;
    for(let i=lower.indexOf(key);i>=0 && ranges.length<120;i=lower.indexOf(key,i+key.length))ranges.push([i,i+key.length]);
  }
  if(!ranges.length)return <>{text}</>;
  const parts=[];let last=0,end=0,start=-1;
  function flush(){
    if(start<0)return;
    parts.push(text.slice(last,start),<mark className="rounded-xs bg-primary/15 text-foreground" key={start}>{text.slice(start,end)}</mark>);last=end;
  }
  for(const r of ranges.sort((a,b)=>a[0]!-b[0]!)){
    if(start<0||r[0]!>end){flush();start=r[0]!;}
    end=Math.max(end,r[1]!);
  }
  flush();parts.push(text.slice(last));return <>{parts}</>;
}

type CatalogProps={scope:Scope;generation?:string;open:(f:Focus)=>void;selected?:string};
export function Catalog({scope,generation,open,selected}:CatalogProps){
  const [filter,setFilter]=useState(''),[docs,setDocs]=useState<Doc[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set());
  useEffect(()=>{
    const ctrl=new AbortController();
    const timer=setTimeout(async()=>{
      setBusy(true);setError('');
      try {
        const all:Doc[]=[];
        for(let page=1;page<=100;page++){
          const batch=await call<{docs:Doc[];total:number}>('list',{...scope,filter,page},ctrl.signal);
          all.push(...batch.docs);if(!batch.docs.length||all.length>=batch.total)break;
        }
        if(!ctrl.signal.aborted)setDocs(all);
      } catch(e){if(!ctrl.signal.aborted)setError(errorText(e));}
      finally{if(!ctrl.signal.aborted)setBusy(false);}
    },filter?180:0);
    return ()=>{clearTimeout(timer);ctrl.abort();};
  },[filter,scope.system,scope.layer,generation]);
  const groups=useMemo(()=>{
    const groups=new Map<string,Map<string,Doc[]>>();
    for(const doc of docs){
      const system=groups.get(doc.system)||new Map<string,Doc[]>();
      const name=doc.layer==='scan'?'全量扫描 / '+doc.module:doc.module===doc.system?'概览与导航':doc.module;
      const module=system.get(name)||[];module.push(doc);system.set(name,module);groups.set(doc.system,system);
    }
    return [...groups].sort(([a],[b])=>a.localeCompare(b));
  },[docs]);
  function toggle(key:string){setExpanded(prev=>{const next=new Set(prev);if(next.has(key))next.delete(key);else next.add(key);return next;});}
  return <section aria-label="文档目录" className="flex h-full min-h-0 flex-col gap-3">
    <div className="flex items-center gap-2 px-1 pt-1 text-[13px] font-medium"><Library className="size-4"/>文档目录<span className="ml-auto font-normal text-muted-foreground tabular-nums">{busy?<Spinner/>:number(docs.length)}</span></div>
    <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground"/><Input className="h-8 bg-background pl-8 text-xs md:text-xs" placeholder="查找标题或路径" aria-label="查找文档" maxLength={140} value={filter} onChange={e=>setFilter(e.target.value)}/></div>
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto pb-3">
      {error && <p className="break-words text-xs text-destructive">{error}</p>}
      {!busy&&!error&&!docs.length&&<p className="px-1 py-2 text-xs text-muted-foreground">当前范围没有匹配文档</p>}
      {groups.map(([system,modules])=> <section className="mb-4" key={system}>
        <div className="mb-1 flex h-6 items-center gap-1 px-1 text-xs font-semibold tracking-wide text-muted-foreground">{system}<span className="ml-auto font-normal tabular-nums">{[...modules.values()].reduce((n,ds)=>n+ds.length,0)}</span></div>
        {[...modules].sort(([a],[b])=>Number(a.startsWith('全量扫描'))-Number(b.startsWith('全量扫描'))).map(([name,items])=>{
          const key=system+name,show=expanded.has(key)||!!filter.trim();
          const label=name.replace(/^DMP\.Core\.Cps\./i,'').replace(/\.dll$/i,'');
          const Icon=show?FolderOpen:Folder,Chevron=show?ChevronDown:ChevronRight;
          return <div key={key}>
            <Button size="toolbar" variant="ghost" className="w-full justify-start px-1 font-normal" title={name} aria-expanded={show} onClick={()=>toggle(key)}>
              <Chevron data-icon="inline-start" className="size-3 text-muted-foreground"/><Icon data-icon="inline-start" className="size-3.5 text-muted-foreground"/><span className="truncate">{label}</span><span className="ml-auto text-[11px] text-muted-foreground">{items.length}</span>
            </Button>
            {show&&<div className="ml-2.5 border-l pl-2">{items.map(doc=><Button key={doc.path} size="toolbar" variant={selected===doc.path?'secondary':'ghost-muted'} className="w-full justify-start gap-1.5 px-1.5 font-normal" title={doc.path} onClick={()=>open({path:doc.path})}><FileText data-icon="inline-start" className="size-3.5"/><span className="truncate">{doc.title}</span></Button>)}</div>}
          </div>;
        })}
      </section>)}
    </div>
  </section>;
}

export function Reader({focus,terms,close}:{focus:Focus|null;terms:string[];close:()=>void}){
  const [list,setList]=useState<Focus[]>([]),[doc,setDoc]=useState<Preview>(),[error,setError]=useState(''),[links,setLinks]=useState(false);
  const [line,setLine]=useState('');const anchor=useRef<HTMLDivElement>(null);
  const target=list.at(-1);
  useEffect(()=>{setList(focus?[focus]:[]);setLinks(false);},[focus]);
  useEffect(()=>{
    if(!target)return;
    const ctrl=new AbortController();setDoc(undefined);setError('');
    call<Preview>('document',target,ctrl.signal).then(d=>{if(!ctrl.signal.aborted){setDoc(d);setLine(String(d.focus));}}).catch(e=>{if(!ctrl.signal.aborted)setError(errorText(e));});
    return ()=>ctrl.abort();
  },[target]);
  useEffect(()=>{if(doc && !links){const id=requestAnimationFrame(()=>anchor.current?.scrollIntoView({block:'center'}));return ()=>cancelAnimationFrame(id);}},[doc,links]);
  function go(f:Focus){setLinks(false);setList(l=>[...l.slice(-15),f]);}
  function jump(n:number){if(doc && n>=1 && n<=doc.lines)go({path:doc.path,digest:doc.digest,line:n});}
  return <Sheet open={!!focus} onOpenChange={open=>{if(!open)close();}}>
    <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[min(80vw,860px)]" aria-label="原文阅读">
      <SheetHeader className="gap-1.5 border-b pr-12">
        <SheetTitle className="flex min-w-0 items-center gap-2 text-sm">
          {list.length>1?<Button aria-label="返回上一个位置" size="icon-toolbar" variant="outline" onClick={()=>{setLinks(false);setList(l=>l.slice(0,-1));}}><ArrowLeft data-icon="inline-start"/></Button>:<BookMarked className="size-4 shrink-0"/>}
          <span className="truncate">{doc?.title||'阅读原文'}</span>
        </SheetTitle>
        <SheetDescription className="break-all text-xs">{target?.path||'本地文档'}</SheetDescription>
      </SheetHeader>
      {error?<Alert variant="destructive" className="rounded-none"><AlertDescription>{error}</AlertDescription></Alert>:!doc?<div className="m-auto"><Spinner/></div>:<>
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
          {doc.layer==='code'?<><Badge variant="secondary">项目源码</Badge><span className="min-w-0 truncate">{doc.module}</span></>:<>
          <Badge variant="secondary">{doc.system}</Badge><span>{layerName(doc.layer)}</span>
          <span className="font-mono" title={doc.revision}>{doc.revision.slice(0,10)||'未标注版本'}</span>
          <Button variant={links?'secondary':'ghost'} className="ml-auto" size="toolbar" aria-pressed={links} onClick={()=>setLinks(v=>!v)}><GitBranch data-icon="inline-start"/>{links?'返回原文':'业务关联'} {doc.links.length}</Button></>}
        </div>
        {links?<div className="scrollbar-sleek flex-1 overflow-y-auto p-4">
          <p className="mb-3 text-xs leading-5 text-muted-foreground">依据章节互引和共用技术标识关联。共享标识需要进一步核对调用方向。</p>
          {!doc.links.length && <p className="text-muted-foreground">此文档尚无可追踪的关联。</p>}
          {doc.links.map(d=><Button key={d.path} className="h-auto w-full justify-start gap-2 whitespace-normal py-2 text-left" variant="ghost" onClick={()=>go({path:d.path})}><Badge variant="outline">{d.system}</Badge><span className="min-w-0"><span className="block truncate">{d.title}</span><span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">{d.reason}</span></span><ArrowRight data-icon="inline-end" className="ml-auto"/></Button>)}
        </div>:<>
          <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto py-3 font-mono text-xs leading-6" data-testid="original">
            {doc.content.map((s,i)=>{
              const n=i+doc.first,hit=n>=doc.focus && n<=(target?.until||doc.focus);
              return <div key={n} ref={n===doc.focus?anchor:null} data-focus={hit||undefined} className={cn('grid grid-cols-[3.1rem_minmax(0,1fr)] border-l-2 border-transparent pr-4',hit&&'border-primary bg-primary/[0.06]')}><span className="select-none pr-3 text-right text-[11px] text-muted-foreground">{n}</span><span className="whitespace-pre-wrap [overflow-wrap:anywhere]"><Marked text={s} terms={terms}/></span></div>;
            })}
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t p-3">
            <Button variant="ghost" size="icon-toolbar" aria-label="上一段" disabled={doc.first===1} onClick={()=>jump(Math.max(1,doc.first-42))}><ArrowLeft data-icon="inline-start"/></Button>
            <Input aria-label="跳至原文行" inputMode="numeric" className="h-7 w-16 px-1.5 text-center font-mono text-xs" value={line} onChange={e=>setLine(e.target.value.replace(/\D/g,'').slice(0,7))} onKeyDown={e=>{if(e.key==='Enter')jump(Number(line));}}/>
            <span className="text-xs text-muted-foreground">/ {number(doc.lines)} 行</span>
            <Button variant="ghost" size="toolbar" disabled={!Number(line)||Number(line)>doc.lines} onClick={()=>jump(Number(line))}>跳转</Button>
            <Button variant="ghost" size="icon-toolbar" aria-label="下一段" disabled={doc.last===doc.lines} onClick={()=>jump(doc.last+1)}><ArrowRight data-icon="inline-end"/></Button>
          </div>
        </>}
      </>}
    </SheetContent>
  </Sheet>;
}
