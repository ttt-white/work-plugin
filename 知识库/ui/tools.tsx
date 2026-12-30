import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { Library, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useConnection } from './lib/use-connection';
import { api, errorText, layers, systems, type Focus, type Scope } from './lib/kb';
import { Catalog, Reader } from './library';
import { Management } from './manage';
import './theme.css';

function Tools() {
  const {status,progress,failure,refresh,canWork,canSelect}=useConnection();
  const [scope,setScope]=useState<Scope>({system:'',layer:'current'});
  const [focus,setFocus]=useState<Focus|null>(null),[manage,setManage]=useState(false),[choosing,setChoosing]=useState(false),[problem,setProblem]=useState('');
  async function projects(){
    setChoosing(true);setProblem('');
    try{await api().host.call('project.select',{});await refresh();}catch(cause){setProblem(errorText(cause));}finally{setChoosing(false);}
  }
  return <main className="flex h-dvh min-h-0 min-w-0 flex-col">
    <nav aria-label="资料面板" className="flex shrink-0 gap-1 border-b p-2">
      <Button variant={!manage?'secondary':'ghost'} size="toolbar" onClick={()=>{setManage(false);setFocus(null);}}><Library data-icon="inline-start"/>资料</Button>
      <Button variant={manage?'secondary':'ghost'} size="toolbar" onClick={()=>{setManage(true);setFocus(null);}}><Settings2 data-icon="inline-start"/>设置</Button>
    </nav>
    {(failure||problem)&&<Alert variant="destructive"><AlertDescription>{failure||problem}</AlertDescription></Alert>}
    {manage?<Management open close={()=>setManage(false)} status={status} progress={progress} refresh={refresh} canWork={canWork} selectProjects={canSelect?projects:undefined} choosing={choosing}/>:focus?<Reader focus={focus} terms={[]} close={()=>setFocus(null)}/>:<div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <div className="flex flex-wrap gap-2"><SelectField label="资料系统" value={scope.system} options={[{value:'',label:'全部系统'},...systems.map(value=>({value,label:value}))]} change={system=>setScope(s=>({...s,system}))}/><SelectField label="资料范围" value={scope.layer} options={layers} change={layer=>setScope(s=>({...s,layer:layer as Scope['layer']}))}/></div>
      <div className="min-h-0 flex-1"><Catalog scope={scope} generation={status?.generation} open={setFocus}/></div>
    </div>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Tools/>);
