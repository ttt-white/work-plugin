import { type ReactNode, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PanelSurface, PanelToolbar, PanelHeading } from './panel-layout';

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
  return <PanelSurface as="section" role="region" aria-label={title} data-testid="side-panel" data-panel-surface="docked" className="h-full flex-1">
    <PanelToolbar className="flex-nowrap items-start">
      <div className="min-w-0 flex-1"><PanelHeading as="h2" ref={heading} tabIndex={-1} className="outline-none">{title}</PanelHeading>{description&&<p className="mt-1 break-all text-xs leading-5 text-muted-foreground">{description}</p>}</div>
      {actions}<Button variant="ghost-muted" size="icon-toolbar" aria-label={"关闭"+title} onClick={close}><X data-icon="inline-start"/></Button>
    </PanelToolbar>
    {children}
  </PanelSurface>;
}
