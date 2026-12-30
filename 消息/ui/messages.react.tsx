import { PanelSurface, PanelToolbar, PanelHeading } from './panel-layout';
import { Activity, useMemo, useEffect } from 'react';
import type { ReactPanelProps } from '../src/sdk';
import { createMessagesClient } from './client';
import { ServiceContext, refreshBots } from './service';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MessagesRuntime, useRuntime } from './work/runtime';
import MessagesPage from './work/page';
import WorkspaceTask from './work/workspace-task';
import { useScopedRead } from './work/lib/use-scoped-read';
import { useCallback } from 'react';
import { Button } from '@/components/ui/button';
import './theme.css';
export default function Messages(props:ReactPanelProps){
 const client=useMemo(()=>createMessagesClient(props.work),[props.work]);
 useEffect(()=>{const listener=props.work.plugin.on('messages.changed',refreshBots);return()=>listener.dispose();},[props.work]);
 return <ServiceContext value={client}><MessagesRuntime {...props}><Activity mode={props.visible?'visible':'hidden'}><TooltipProvider><MessagesSurface sidebar={props.work.surface === 'panel'}/></TooltipProvider></Activity></MessagesRuntime></ServiceContext>;
}
function MessagesSurface({sidebar}:{sidebar:boolean}){
 const Surface=sidebar?PanelSurface:'div';
 const {route,actions,toast,visible,service}=useRuntime();
 const read=useCallback((signal:AbortSignal)=>service.listReadyTasks.with({signal})(route.task?[route.task.runId]:[]),[service,route.task?.runId]);
 const {value,error}=useScopedRead(!!route.task&&visible,read,route.task?.dispatchId);
 const task=value?.find(t=>t.ref.dispatchId===route.task?.dispatchId);
 return <Surface as={sidebar?'div':undefined} data-work-messages="" className="flex size-full min-h-0 min-w-0 flex-col overflow-hidden">{sidebar&&<PanelToolbar><PanelHeading>消息</PanelHeading></PanelToolbar>}{toast&&<p role="status" className="bg-muted m-2 rounded-md px-3 py-2 text-xs">{toast}</p>}{route.task?(task?<WorkspaceTask task={task} close={()=>actions.openMessages({topic:route.topic})}/>:<div role={error?'alert':'status'} className="m-auto p-4 text-sm">{error||'正在打开工作区对话…'}<Button variant="ghost-muted" onClick={()=>actions.openMessages({topic:route.topic})}>返回消息</Button></div>):<MessagesPage route={route}/>}</Surface>;
}
