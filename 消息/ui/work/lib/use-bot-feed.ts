import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { BotTaskRef, BotTaskContent } from '../../contracts';
import { useService, onMessagesChanged, refreshBots, botError } from '../../service';
export { refreshBots, botError };
let revision = 0;
onMessagesChanged(() => revision++);
export const useBotVersion = () => useSyncExternalStore(onMessagesChanged, () => revision);
export function useControlBot() {
 const service = useService();
 return useCallback(async (ref:BotTaskRef,action:string,body='',exchangeId='',verified=false)=>{
  try { await service.controlTask({ref,action,body,exchangeId,interrupt:false,verified}); } finally {refreshBots();}
 },[service]);
}
export function useTaskFeed(ref:BotTaskRef,finished:boolean) {
 const service = useService(); const version = useBotVersion();
 const [value,set] = useState<BotTaskContent>();
 useEffect(()=>{
  const c = new AbortController(); let next: ReturnType<typeof setTimeout>; let cursor = -1;
  async function pull(){
   try { const result = await service.readTaskFeed.with({signal:c.signal})([ref],cursor);if(c.signal.aborted)return;cursor=result.cursor;const found=result.rows.find(row=>row.ref.dispatchId===ref.dispatchId);if(found)set(found); }
   catch { /* Keep the last acknowledged output through service reconnection. */ }
   finally {if(!c.signal.aborted&&!finished)next=setTimeout(()=>void pull(),document.hidden?1500:200);}
  }
  void pull();return()=>{c.abort();clearTimeout(next);};
 },[service,ref.runId,ref.taskId,ref.dispatchId,finished,version]);
 return value?.ref.dispatchId===ref.dispatchId?value:undefined;
}
