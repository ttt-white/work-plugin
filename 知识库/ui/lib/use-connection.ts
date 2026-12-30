import {useCallback,useEffect,useRef,useState} from 'react';
import {api,call,errorText,type Status,type Progress} from './kb';
import {supportsWorkModel} from './work-model';
export function useConnection(){
  const [status,setStatus]=useState<Status>(),[progress,setProgress]=useState<Progress>(),[failure,setFailure]=useState('');
  const [canTask,setTask]=useState(false),[canPage,setPage]=useState(false),[canWork,setWork]=useState(false),[visible,setVisible]=useState(true);
  const [canSelect,setCanSelect]=useState(false);
  const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    const n=++sequence.current;
    try{const s=await call<Status>('status');if(sequence.current===n){setStatus(s);setProgress(s.progress);setFailure('');}}
    catch(e){if(sequence.current===n)setFailure(errorText(e));}
  },[]);
  useEffect(()=>{
    try {
      const work=api();
      const permissions=()=>{setTask(!!work.host?.has?.('work.openTask'));setPage(!!work.host?.has?.('work.openPage'));setWork(supportsWorkModel());setCanSelect(!!work.host?.has?.('project.select'));};
      permissions();
      const listeners=[work.on('directory.linksChanged',()=>void refresh()),work.on('project.linksChanged',()=>void refresh()),work.on('host.methodsChanged',()=>{permissions();void refresh();}),work.on('visibility.changed',e=>{setVisible(e.visible);if(e.visible)permissions();})];
      return ()=>listeners.forEach(l=>l.dispose());
    } catch(e){setFailure(errorText(e));}
  },[refresh]);
  useEffect(()=>{
    if(!visible)return;
    void refresh();
    try{
      const progress=api().plugin.on('kb.progress',data=>{
        const p=data as Progress;
        if(p.phase==='idle'){void refresh();return;}
        setProgress(p);setStatus(s=>s?{...s,active:true}:s);
      });
      const configured=api().plugin.on('kb.configured',()=>void refresh());
      return ()=>{progress.dispose();configured.dispose();sequence.current++;};
    }catch(e){setFailure(errorText(e));}
  },[refresh,visible]);
  useEffect(()=>{
    if(!visible || failure)return;
    const timer=setInterval(()=>void refresh(),status?.active?1800:35000);
    return ()=>clearInterval(timer);
  },[refresh,status?.active,visible,failure]);
  return {status,progress,failure,refresh,canPage,canTask,canWork,canSelect,visible};
}
