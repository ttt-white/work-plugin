import { useState } from 'react';
import { FolderPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { api, errorText, type Status } from '@/lib/kb';

export function DocumentDirectories({status,refresh,disabled}:{status:Status;refresh:()=>Promise<void>;disabled:boolean}){
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState('');
  const supported=!!api().host?.has?.('directory.select');
  async function change(id?:string){
    setBusy(true);setFailure('');
    try{
      await api().host.call(id?'directory.remove':'directory.select',id?{id}:{});
      await refresh();
    }catch(error){setFailure(errorText(error));}finally{setBusy(false);}
  }
  return <div className="space-y-2">
    <div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">已关联 {status.directories?.length??0} 个文档目录</p>
      <Button variant="outline" size="sm" disabled={!supported||busy||disabled} onClick={()=>void change()}><FolderPlus data-icon="inline-start"/>添加目录</Button></div>
    {status.directories?.map(row=><div key={row.id} className="flex min-w-0 items-center gap-2 rounded-md border px-3 py-2">
      <div className="min-w-0 flex-1"><p className="break-all text-xs font-medium">{row.name} {!row.available&&<Badge variant="outline">不可用</Badge>}</p><p className="mt-1 break-all font-mono text-xs text-muted-foreground">{row.path}</p></div>
      <Button variant="ghost" size="icon-sm" aria-label={'移除目录 '+row.path} disabled={busy||disabled} onClick={()=>void change(row.id)}><X data-icon="inline-start"/></Button>
    </div>)}
    <p className="text-xs leading-5 text-muted-foreground">可多选目录，递归读取其中的 .md 文档，无需加入 Work 项目。重叠目录中的文件只收录一次。未识别系统的文档归入「其他」。</p>
    {!status.directories?.length&&status.suggestedRoot&&<p className="break-all text-xs leading-5 text-muted-foreground">原配置目录：{status.suggestedRoot}。点击「添加目录」选择此路径即可继续使用。</p>}
    {!supported&&<Alert><AlertDescription>请更新 Work 至 0.3.4 或更高版本后添加文档目录。</AlertDescription></Alert>}
    {failure&&<Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
  </div>;
}
