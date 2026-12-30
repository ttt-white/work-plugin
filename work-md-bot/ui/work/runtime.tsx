import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { JSONValue, ReactPanelProps } from '../../src/sdk';
import type { BotProfile, BotTopic, BotTaskBinding, SessionRecord } from '../contracts';
import { useService, botError, onMessagesChanged, refreshBots } from '../service';
import type { WorkspaceChatTarget } from './workspace-chat';
export const DEFAULT_CHAT_FONT_SIZE=13, MIN_CHAT_FONT_SIZE=12, MAX_CHAT_FONT_SIZE=24;
type Model={agent:string;value:string;label:string;default?:boolean;efforts?:{value:string;label:string}[]};
export type MessagesRoute={topic?:string;task?:BotTaskBinding['ref'];seq?:number};
export const RuntimeContext=createContext<ReturnType<typeof useMessagesRuntime>|null>(null);
export function useRuntime(){const value=useContext(RuntimeContext);if(!value)throw Error('消息界面尚未连接');return value;}
export function useShellFields(..._fields:string[]){const {shell,actions}=useRuntime();return {shell,actions};}
export const useShellActions=()=>useRuntime().actions;
export const useSidebarSize=(_side:string)=>({width:280});
export function MessagesRuntime({children,...props}:ReactPanelProps&{children:ReactNode}){
 const value=useMessagesRuntime(props);return <RuntimeContext value={value}>{children}</RuntimeContext>;
}
function useMessagesRuntime(props:ReactPanelProps){
 const {work,visible}=props;const service=useService();
 const memory=()=>work.pageState?.get() as Record<string,JSONValue>|null;
 const [route,navigate]=useState<MessagesRoute>(()=>(props.route??memory()?.route??{})as MessagesRoute);
 const [models,setModels]=useState<Model[]>([]),[projects,setProjects]=useState<string[]>([]);
 const [context,setContext]=useState<{path:string;branch:string}>({path:'',branch:''});
 const [sessionHistory,setSessions]=useState<SessionRecord[]>([]);
 const [sessionHistoryBusy,busySessions]=useState(false),[sessionHistoryError,failSessions]=useState('');
 const [sessionHistoryUpdatedAt,sessionTime]=useState(0);
 const [chatAppearance,appearance]=useState(()=>memory()?.chatAppearance as {fontSize:number;width:'comfortable'|'wide'|'full'}??{fontSize:DEFAULT_CHAT_FONT_SIZE,width:'comfortable'});
 const [toast,notifyToast]=useState('');
 useEffect(()=>{navigate((props.route??memory()?.route??{})as MessagesRoute);},[props.route]);
 useEffect(()=>{if(!visible)return;const c=new AbortController();const read=()=>{void service.readCatalog.with({signal:c.signal})().then(value=>{if(c.signal.aborted)return;setModels(value.models);setProjects(value.projects);}).catch(e=>{if(!c.signal.aborted)notifyToast(botError(e));});};read();const off=onMessagesChanged(read);
 if(work.host.has('work.context'))void work.host.call('work.context').then(value=>setContext(value as typeof context)).catch(()=>{});
 return()=>{c.abort();off();};},[service,visible,work]);
 useEffect(()=>{work.pageState?.set({...memory(),route:route as JSONValue,chatAppearance});},[route,chatAppearance,work]);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>notifyToast(''),5000);return()=>clearTimeout(timer);},[toast]);
 const catalog=useMemo(()=>{const result:Record<string,Model[]>={};for(const model of models)(result[model.agent]??=[]).push(model);return result;},[models]);
 const shell={catalog,available:models.map(m=>m.agent),defaultAgent:models[0]?.agent??'',workspace:{...context,recent:projects.map(path=>({path,name:path.split(/[\\/]/).at(-1)??path,branch:path===context.path?context.branch:''}))},sessionHistory,sessionIdentities:new Map<string,import('../session-archive').SessionIdentity>(),sessionHistoryBusy,sessionHistoryError,sessionHistoryDepth:1000,sessionHistoryUpdatedAt,workspaceBusy:false,gitBusy:false,chatAppearance,expandedGroupId:null,botClose:null,orchestration:null};
 const actions=useMemo(()=>({
  openMessages:(next:MessagesRoute={})=>navigate(next),
  closeMessages:()=>{void work.host.call('work.closePage').catch(e=>notifyToast(botError(e)));},
  notifyToast,
  refreshSessionHistory:async(_depth:number)=>{busySessions(true);failSessions('');try{setSessions(await service.readSessions());sessionTime(Date.now());}catch(e){failSessions(botError(e));}finally{busySessions(false);}},
  chooseProject:async(selected:(path:string)=>void)=>{const value=await work.host.call('work.chooseProject',{});if(value&&typeof value==='object'&&'path'in value&&typeof value.path==='string'){setProjects(current=>[...new Set([...current,value.path as string])]);selected(value.path);}},
  openSessionRecord:async(record:SessionRecord)=>{await work.host.call('work.openSession',{record:record as unknown as JSONValue});},
  openBotWorkspaceChat:async(topic:BotTopic,profile:BotProfile):Promise<WorkspaceChatTarget|undefined>=>{
   const chat=await work.host.call('work.openChat',{id:topic.conversation.id,title:topic.conversation.title,path:topic.conversation.scope.workspacePath,branch:topic.conversation.scope.branch,agent:profile.agent,model:profile.model,effort:profile.effort,messages:topic.messages.slice(-24).map(m=>({id:String(m.seq),role:m.role==='user'?'user':'assistant',markdown:m.body,timestamp:m.createdAt}))});
   return chat as WorkspaceChatTarget;
  },
  setChatFontSize:(action:'increase'|'decrease'|'reset')=>appearance(old=>({...old,fontSize:action==='reset'?DEFAULT_CHAT_FONT_SIZE:Math.max(MIN_CHAT_FONT_SIZE,Math.min(MAX_CHAT_FONT_SIZE,old.fontSize+(action==='increase'?1:-1)))})),
  setChatWidth:(width:'comfortable'|'wide'|'full')=>appearance(old=>({...old,width})),
  updateBotPane:(id:string,changes:{draft?:boolean;deliveryOpen?:boolean})=>{void work.host.call('work.paneState',{id,draft:!!changes.draft,deliveryOpen:!!changes.deliveryOpen}).catch(()=>{});},
  resolveBotClose:(_task:BotTaskBinding,_hide:boolean)=>{},
 }),[work,service]);
 return {work,ui:props.ui,visible,route,actions,shell,toast,service,refreshBots};
}
