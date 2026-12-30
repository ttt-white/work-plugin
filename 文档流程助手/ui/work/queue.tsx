import { useCallback, useEffect, useContext } from 'react';
import { Bot, ChevronDown } from 'lucide-react';
import { useService } from '../service';
import type { BotTaskBinding } from '../contracts';
import { useRuntime } from './runtime';
import { useBotVersion } from './lib/use-bot-feed';
import { useScopedRead } from './lib/use-scoped-read';
import { botStatus } from './lib/bot-panes';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { OpenMessageTask } from './task-navigation';
import { cn } from '@/lib/class-names';
const empty:BotTaskBinding[]=[];
export default function BotQueue({onTasksChange,className}:{inbox?:boolean;onTasksChange?:(tasks:BotTaskBinding[])=>void;className?:string|undefined}){
 const service=useService(),version=useBotVersion(),{visible}=useRuntime();
 const openTask=useContext(OpenMessageTask);
 const read=useCallback((signal:AbortSignal)=>service.listReadyTasks.with({signal})([]),[service]);
 const {value}=useScopedRead(visible,read,version,'queue');const tasks=value??empty;
 useEffect(()=>{onTasksChange?.(tasks);},[tasks,onTasksChange]);
 useEffect(()=>{if(!visible||!tasks.some(t=>!t.completedAt))return;const id=setInterval(()=>import('../service').then(m=>m.refreshBots()),2000);return()=>clearInterval(id);},[visible,tasks]);
 const active=tasks.filter(t=>!t.completedAt);if(!active.length)return null;
 return <div className={cn("flex h-8 shrink-0 items-center gap-2 border-b border-(--work-divider) px-3 text-xs", className)} data-bot-queue=""><Bot className="size-3.5"/><span>任务 {active.length}</span><div className="flex min-w-0 flex-1 gap-1">{active.slice(0,6).map(task=><Button key={task.ref.dispatchId} size="xs" variant="ghost-muted" className="min-w-0 flex-1 truncate" onClick={()=>openTask?.(task)}>{task.index+1} · {task.prompt}</Button>)}</div><Popover><PopoverTrigger asChild><Button size="icon-xs" variant="ghost-muted" aria-label="任务列表"><ChevronDown/></Button></PopoverTrigger><PopoverContent className="w-80 p-1" align="end">{tasks.map(task=><Button key={task.ref.dispatchId} variant="ghost" size="sm" className="w-full justify-start" onClick={()=>openTask?.(task)}><span className="truncate">{task.name} · {task.prompt}</span><span className="ml-auto text-xs">{botStatus(task)}</span></Button>)}</PopoverContent></Popover></div>;
}
