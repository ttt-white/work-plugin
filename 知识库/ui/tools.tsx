import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { Settings2, FolderGit2 } from 'lucide-react';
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
  return <main className="flex h-dvh min-h-0 flex-col p-3">
    <header className="mb-3 flex flex-wrap items-center gap-2">
      <SelectField label="资料系统" value={scope.system} options={[{value:'',label:'全部系统'},...systems.map(value=>({value,label:value}))]} change={system=>setScope(s=>({...s,system}))}/>
      <SelectField label="资料范围" value={scope.layer} options={layers} change={layer=>setScope(s=>({...s,layer:layer as Scope['layer']}))}/>
      <Button variant="outline" size="toolbar" onClick={()=>setManage(true)}><Settings2/>管理</Button>
      {canSelect&&<Button variant="ghost" size="toolbar" disabled={choosing} onClick={()=>void projects()}><FolderGit2/>关联项目</Button>}
    </header>
    {(failure||problem)&&<Alert variant="destructive"><AlertDescription>{failure||problem}</AlertDescription></Alert>}
    <Catalog scope={scope} generation={status?.generation} open={setFocus} selected={focus?.path}/>
    <Reader focus={focus} terms={[]} close={()=>setFocus(null)}/>
    <Management open={manage} close={()=>setManage(false)} status={status} progress={progress} refresh={refresh} canWork={canWork} selectProjects={canSelect?projects:undefined} choosing={choosing}/>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Tools/>);
