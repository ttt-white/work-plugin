import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve,join } from 'node:path';
import { parseArgs } from 'node:util';
import { hasRuntime,home,makeDir,models,modelPresent,settings } from '../src/core/paths.mjs';
import { sources,counts,openDB,dbFile } from '../src/core/corpus.mjs';
import { vectorReady } from '../src/core/qmd.mjs';
import { build } from '../src/core/index-job.mjs';

const root=resolve(import.meta.dirname,'..');
const args=parseArgs({options:{documents:{type:'string'},model:{type:'string'},candidates:{type:'string'},offline:{type:'boolean'},
  'text-only':{type:'boolean'},'no-watch':{type:'boolean'},watch:{type:'boolean'},check:{type:'boolean'},
  rebuild:{type:'boolean'},repair:{type:'boolean'},all:{type:'boolean'},'skip-index':{type:'boolean'},help:{type:'boolean'}}}).values;
const run=(exe,argv,cwd=root)=>{
  const result=spawnSync(exe,argv,{cwd,env:{...process.env,NODE_LLAMA_CPP_SKIP_DOWNLOAD:'true',npm_config_audit:'false',npm_config_fund:'false'},stdio:'inherit'});
  if(result.error || result.status!==0)throw Error('执行失败，请检查上方提示，修复后可再次运行。');
};
function installRuntime(){
  const dest=join(home,'runtime'),lock='package-lock.json';
  if(!args.repair && hasRuntime() && existsSync(join(dest,lock)) && readFileSync(join(dest,lock)).equals(readFileSync(join(root,'runtime',lock))))return;
  const stage=mkdtempSync(join(home,'.runtime-'));
  try {
    for(const file of ['package.json',lock])copyFileSync(join(root,'runtime',file),join(stage,file));
    run('npm',['ci','--no-fund','--no-audit',...(args.offline?['--offline']:[])],stage);
    const backup=join(home,'.previous-'+Date.now());
    if(existsSync(dest))renameSync(dest,backup);
    try {
      renameSync(stage,dest);
      if(!hasRuntime())throw Error('本地依赖不完整');
    } catch(e){if(existsSync(dest))renameSync(dest,stage);if(existsSync(backup))renameSync(backup,dest);throw e;}
    if(existsSync(backup))rmSync(backup,{recursive:true,force:true});
  } finally {rmSync(stage,{recursive:true,force:true});}
}
async function main(){
  if(args.help){
    console.log('node tools/setup.mjs [--documents="绝对路径"] [--model=embed-0.6b|embed-4b|embed-8b] [--offline] [--text-only] [--all] [--check] [--repair] [--rebuild] [--no-watch]');return;
  }
  if(Number(process.versions.node.split('.')[0])<24)throw Error('需使用 Node.js 24 或更高版本');
  const configFile=join(home,'config.json');
  const config=existsSync(configFile)?JSON.parse(readFileSync(configFile,'utf8')):{};
  if(args.documents)config.documents=resolve(args.documents);
  if(args.model)config.embedding=args.model;
  if(args['no-watch']||args.watch)config.watch=!args['no-watch'];
  if(args.candidates){config.candidates=Number(args.candidates);if(![4,6,8,10,12,16].includes(config.candidates))throw Error('候选数必须为 4、6、8、10、12 或 16');}
  const active=settings(config);
  const required=args.all?Object.keys(models):[active.embed,'rerank','chat'];
  if(args.check){
    console.log('本地运行目录',home,'文档目录',active.root,'运行依赖',hasRuntime()?'已安装':'未安装');
    for(const id of required)console.log(models[id].file,modelPresent(id)?'已就绪':'缺失');
    if(existsSync(dbFile(active.dir))){
      const db=openDB(active.dir);try{console.log('已索引',counts(db).total,'份文档，向量',vectorReady(db,active)?'已就绪':'未就绪');}finally{db.close();}
    }
    if(!args['text-only'])run(process.execPath,['tools/models.mjs','--verify',...required]);
    return;
  }
  const docs=sources(active.root);
  console.log('检测到',docs.length,'份 Markdown。只读访问',active.root);
  if(!docs.length)throw Error('目录中没有可索引的文档，请核对 --documents 参数。');
  makeDir(home);
  if(!args['text-only']){
    installRuntime();
    run(process.execPath,['tools/models.mjs',...(args.offline?['--verify']:[]),...required]);
  }
  const tmp=configFile+'.'+process.pid;
  writeFileSync(tmp,JSON.stringify({...config,documents:active.root,embedding:active.embed,watch:active.watch,candidates:active.depth},null,2)+'\n',{mode:0o600});
  renameSync(tmp,configFile);
  if(!args['skip-index']){
    let last=0;
    const result=await build(active,{rebuild:!!args.rebuild,semantic:!args['text-only'],progress:p=>{
      if(Date.now()-last<2500 && p.done!==p.total)return;
      last=Date.now();console.log(({index:'索引原文',prepare:'准备模型',embedding:'向量化','text-ready':'原文就绪'})[p.phase]||p.phase,p.done??'',p.total??'',p.gpu??'');
    }});
    console.log('本次变更',result.changed,'移除',result.removed,'总数',result.total,'向量',result.vector?.embedded??(result.vector?.skipped?'无需更新':'仅全文'));
  }
  console.log('配置已保存到',configFile,'。在 Work 中添加 knowledge-base 文件夹，已打开的 Worker 请重启。');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
