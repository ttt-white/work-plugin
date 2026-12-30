import { WorkModelPicker } from '@/components/ui/work-model-picker';
import { useRuntime } from '../../runtime';
type Launch={agent:string;model:string;effort:string;fast:boolean;surface:string;allowEdits:boolean;extraAgentArgs:string};
export function AgentLaunchPicker({c,update,disabled}:{c:Launch;update:(next:Partial<Launch>)=>void;disabled?:boolean;chatOnly?:boolean;hidePermissions?:boolean;hideFastMode?:boolean;allowedAgents?:readonly string[]}){
 const {work,shell}=useRuntime();return <WorkModelPicker work={work} label="选择模型" value={c.agent+'/'+c.model} effort={c.effort} models={Object.values(shell.catalog).flat().map(m=>({agent:m.agent,model:m.value,value:m.agent+'/'+m.value,label:m.label}))} disabled={disabled} change={(value,effort)=>{const slash=value.indexOf('/');update({agent:value.slice(0,slash),model:value.slice(slash+1),effort:effort??''});}}/>;
}
