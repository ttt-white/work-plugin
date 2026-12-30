import { realpathSync,mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Synthetic content. The private evaluation suite is never copied to the project.
export function fixture() {
  const root=mkdtempSync(join(realpathSync(tmpdir()),'work-kb-test-'));
  const home=join(root,'home'),docs=join(root,'docs'),dir=join(home,'fixture-index');
  const write=(rel,data)=>{const dest=join(docs,rel);mkdirSync(join(dest,'..'),{recursive:true});writeFileSync(dest,data);};
  const config={dir,root:docs,embed:'embed-0.6b',depth:8,watch:false};
  mkdirSync(home);writeFileSync(join(home,'config.json'),JSON.stringify({documents:docs,embedding:config.embed,watch:false}));
  write('CPS/生产/工作单.md',[
    '# 工单开工','', '## 业务正文','请先核对指派工位，再确认工单状态。查看[下游文档](../../DMP/调度/调度.md)。','',
    '| 步骤 | 操作 |','|---|---|','| 工单开工 | 工位可用才能开工 |','| 结束 | 核对结果 |','',
    '## 使用的接口','POST /demo/orders/{id}/begin DemoOrderService.BeginWork ops_work_assignment [Order.java](src/Order.java#L21)','',
    '## 业务动线','```mermaid','flowchart TD','  A[指派] --> B[开工]','```','',
    '## 安全样本','<script>window.invalid=true</script> [看这里](https://invalid.example/never)',
    ...Array.from({length:105},(_,i)=>'第 '+(i+1)+' 项记录，只读复查。')].join('\n'));
  write('DMP/调度/调度.md','# 作业调度\n\n## 业务正文\n调度队列接收工单，不代表设备已完成。\n\n## 使用的接口\nPOST /demo/orders/{id}/begin DemoOrderService.BeginWork');
  write('FMS/plugin/视图.md','# 宿主视图\n\n## 业务正文\n宿主插件显示作业。\n');
  write('FMS/全量扫描/说明.md','# 扫描文档\n\n接口扫描证据 ScanService.GetDetail');
  write('CPS/全量扫描/说明.md','# 旧版扫描\n\n旧规则 AutoStartLegacy');
  write('CPS/cps/存档.md','# 历史稿\n\n历史记录 LegacyHistory');
  write('CPS/cps/.manifest.json',JSON.stringify({documents:{'存档.md':{}},last_synced_commit:'e'.repeat(40)}));
  write('CPS/.cps-knowledge-sync.json',JSON.stringify({hashes:{'生产/工作单.md':'fixture'},revision:'f'.repeat(40)}));
  write('CPS/.hidden/秘密.md','# 隐藏资料');
  return {root,docs,home,dir,config,write,cleanup:()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:50})};
}
