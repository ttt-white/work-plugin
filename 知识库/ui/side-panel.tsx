import { type ReactNode, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function SidePanel({title,description,close,children,actions}:{title:string;description?:string;close:()=>void;children:ReactNode;actions?:ReactNode}){
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const previous=document.activeElement;
    heading.current?.focus({preventScroll:true});
    return ()=>{if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.isComposing||event.defaultPrevented)return;
      event.preventDefault();close();
    };
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[close]);
  return <section role="region" aria-label={title} data-testid="side-panel" className="flex h-full min-h-0 min-w-0 flex-col bg-background text-sm">
    <header className="flex shrink-0 items-start gap-2 border-b p-3">
      <div className="min-w-0 flex-1"><h2 ref={heading} tabIndex={-1} className="truncate font-semibold outline-none">{title}</h2>{description&&<p className="mt-1 break-all text-xs leading-5 text-muted-foreground">{description}</p>}</div>
      {actions}<Button variant="ghost" size="icon-toolbar" aria-label={"关闭"+title} onClick={close}><X data-icon="inline-start"/></Button>
    </header>
    {children}
  </section>;
}
