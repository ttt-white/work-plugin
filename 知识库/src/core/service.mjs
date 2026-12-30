import { introduction, outlineConclusion, excerptConclusion } from './conclusions.mjs';
import { accessSync, constants, readdirSync, watch, statSync } from 'node:fs';
import { counts, document, listDocs, openDB, readMeta, setMeta } from './corpus.mjs';
import { hasRuntime, models, modelPath, modelPresent, settings, systems, layers, documentRoots, rootPath } from './paths.mjs';
import { assertDocumentPath } from './work-scope.mjs';
import { LocalSearch, openStore, vectorReady, vectorRevision } from './qmd.mjs';
import { runIndex } from './index-job.mjs';
import { ProjectSources, retrieve } from './project-source.mjs';
import { Retriever, analyze } from './search.mjs';
import { procedureIntent, procedureHits, procedurePassages, structuredAnswer } from './procedure.mjs';
import { hostSearch } from './host-search.mjs';
import { answerProof,focusProof,evidence, insufficient, LocalChat, searchQuestion, staticNote, taskEvidence } from './answers.mjs';

function string(s,limit=600) {
  if(typeof s!=='string'||s.length>limit||s.includes('\u0000'))throw Error('文字内容无效或过长');
  return s.trim();
}
function positive(n,limit,otherwise) {
  if(n===undefined)return otherwise;
  if(!Number.isSafeInteger(n)||n<1||n>limit)throw Error('参数超出可用范围');
  return n;
}
function scope(input) {
  const system=input.system||'',layer=input.layer||'current';
  if((system && !systems.includes(system)) || !layers.includes(layer))throw Error('系统或资料范围无效');
  return {system,layer};
}
function historyOf(input){
  const history=input.history??[];
  if(!Array.isArray(history) || history.length>4)throw Error('历史问题格式无效');
  return history.map(s=>string(s));
}
const failure=(err,fallback)=>typeof err?.message==='string' && /^[一-鿿]/.test(err.message)?err.message.slice(0,220):fallback;
const stamp=id=>{try{return statSync(modelPath(id)).mtimeMs;}catch{return 0;}};

export class KnowledgeService {
  #active=new Set();
  projects=new ProjectSources();
  #prepared=new Map();
  setProjects(entries){
    if(!this.projects.configure(entries))return;
    this.#prepared.clear();
    for(const active of this.#active)active.controller.abort(Error('关联项目已变化，请重新检索。'));
  }
  #modelQueue=Promise.resolve();
  #shutdown=new AbortController();
  #job=null;
  #retry=0;
  #watcher=null;
  #pending=false;
  #timer=null;
  #lastProgress=0;
  #closed=false;
  model=null;
  running=false;
  gpu='';
  progress=null;
  warnings={};
  constructor(config=settings(),post=()=>{},localModels=true){
    this.config=config;this.post=post;
    this.localModels=localModels;
    this.db=openDB(config.dir);
    this.chat=new LocalChat();
    this.logs=JSON.parse(readMeta(this.db,'log')||'[]');
  }
  get directories(){
    return documentRoots(this.config.root).map((row,index)=>{
      const path=rootPath(row);
      const entry=typeof row==='string'?{id:String(index),name:path.split('/').at(-1),path}:row;
      let problem='';
      try{
        if(entry.available===false)throw Error('文档目录已移动、被替换或无法读取，请移除后重新关联：'+path);
        assertDocumentPath(path);
        if(!statSync(path).isDirectory())problem='文档路径不是目录：'+path+'。请重新关联目录。';
        else {accessSync(path,constants.R_OK|constants.X_OK);readdirSync(path);}
      }catch(error){
        if(['ENOENT','ENOTDIR'].includes(error.code))problem='文档目录不存在：'+path+'。请重新关联目录。';
        else if(['EACCES','EPERM'].includes(error.code))problem='无法读取文档目录：'+path+'。请检查系统文件权限后同步。';
        else problem=error.message || '无法检查文档目录：'+path;
      }
      return {...entry,available:!problem,problem};
    });
  }
  get documentProblem(){
    const rows=this.directories;
    return rows.some(row=>row.available)?'':rows[0]?.problem || '尚未关联文档目录，请在「文档与索引」中添加目录。';
  }
  get available(){return !this.documentProblem;}
  start(){
    if(this.config.watch)this.listen();
    if(this.available)this.sync({source:'open'});
    else this.warnings.docs=this.documentProblem;
  }
  listen(){
    if(this.#watcher || this.#closed || !this.available)return;
    try {
      const watchers=this.directories.filter(row=>row.available).map(row=>watch(row.path,{recursive:true,persistent:false},(event,file)=>{
        if(file && !/(?:\.md|\.manifest\.json|\.cps-knowledge-sync\.json)$/i.test(file) && event!=='rename')return;
        this.schedule(850);
      }));
      const watcher={close:()=>watchers.forEach(row=>row.close())};
      watchers.forEach(row=>row.on('error',()=>{watcher.close();this.#watcher=null;this.warnings.watch='目录监听中断，请手动同步以恢复。';}));
      this.#watcher=watcher;delete this.warnings.watch;
    } catch {this.warnings.watch='无法监听文档变动，请使用手动同步。';}
  }
  schedule(ms){
    if(this.#closed)return;
    clearTimeout(this.#timer);
    this.#timer=setTimeout(()=>{if(this.#job)this.#pending=true;else this.sync({source:'watch'});},ms);
    this.#timer.unref();
  }
  snapshot(){
    const {embed,root}=this.config;
    const installed=hasRuntime();
    const documentProblem=this.documentProblem;
    return {...counts(this.db),root:Array.isArray(root)?root.map(rootPath).join('\n'):root,directories:this.directories,suggestedRoot:this.config.suggestedRoot,projects:this.projects.projects,projectRevision:this.projects.revision,available:!documentProblem,watching:!!this.#watcher,active:this.running,
      logs:this.logs,progress:this.progress,warnings:[...new Set([...(documentProblem?[documentProblem]:[]),...this.directories.filter(row=>row.problem).map(row=>row.problem),...Object.entries(this.warnings).filter(([key])=>key!=='docs').map(([,value])=>value)])],runtime:installed,gpu:this.gpu,
      models:[embed,'rerank','chat'].map(id=>({id,file:models[id].file,present:modelPresent(id),loaded:modelPresent(id) && (id==='chat'?this.chat.loaded:!!this.model)})),
      ready:!!this.model && vectorReady(this.db,this.config),embedding:embed};
  }
  update(value,immediate=false){
    this.progress=value;
    if(!immediate && Date.now()-this.#lastProgress<160)return;
    this.#lastProgress=Date.now();
    this.post('kb.progress',value||{phase:'idle'});
  }
  // Native contexts are single-user. Serialize only searches and store swaps,
  // leaving status, previews and chat cancellation responsive during decoding.
  serialize(fn){
    const pending=this.#modelQueue.then(fn);
    this.#modelQueue=pending.catch(()=>{});
    return pending;
  }
  async refresh(){
    const config=this.config;
    const valid=hasRuntime() && vectorReady(this.db,config);
    const version=valid?vectorRevision(this.db,config.embed)+'/'+stamp('rerank'):'';
    if(this.model && (!valid || version!==this.version)){
      const stale=this.model;this.model=null;await stale.close();this.gpu='';
    }
    if(this.model || !valid || this.#closed)return;
    const search=new LocalSearch(this.db,config,await openStore(this.db,config));
    try {
      await search.retain();
      this.gpu=await search.warm();
      this.model=search;this.version=version;
      delete this.warnings.model;
    } catch(e) {await search.close();throw e;}
  }
  sync({rebuild=false,source='manual'}={}) {
    if(this.#job)return {started:false,active:true};
    if(source==='manual')this.#retry=0;
    clearTimeout(this.#timer);
    this.running=true;
    this.update({phase:'index',done:0,total:0},true);
    this.#job=this.synchronize(rebuild,source).catch(()=>{
      this.warnings.sync='无法写入同步记录，请核对磁盘空间与目录权限。';
    }).finally(()=>{
      this.running=false;this.#job=null;this.update(null,true);
      if(this.#pending){this.#pending=false;this.schedule(300);}
    });
    return {started:true,active:true};
  }
  async synchronize(rebuild,source){
    const record={at:new Date().toISOString(),source:rebuild?'rebuild':source};
    try {
      const documentProblem=this.documentProblem;
      if(documentProblem)throw Error(documentProblem);
      if(this.config.watch)this.listen();
      const result=await runIndex(this.config,{rebuild,semantic:this.localModels,signal:this.#shutdown.signal,progress:p=>{
        if(p.phase==='text-ready')this.#active.forEach(r=>{if(r.generation!==p.generation || rebuild)r.controller.abort(Error('原文索引已更新，请重新检索'));});
        this.update(p.phase==='text-ready'?{phase:'text-ready',total:p.total,changed:p.changed,removed:p.removed}:p);
      }});
      Object.assign(record,{changed:result.changed,removed:result.removed,total:result.total});
      this.#retry=0;delete this.warnings.docs;delete this.warnings.sync;
    } catch(e){
      if(this.#closed)return;
      if(process.env.KB_DEBUG==='1')console.error(e);
      record.error=this.warnings.sync=failure(e,'同步失败，已保留可用索引。请核对读取权限和磁盘空间后重试。');
      if(this.#retry<2 && this.available)this.schedule([3000,12000][this.#retry++]);
    }
    if(this.#closed)return;
    if(this.localModels){
      this.update({phase:'warm'},true);
      try {await this.serialize(()=>this.refresh());}
      catch{record.error=this.warnings.model='向量引擎未能启动。可继续使用全文检索，请核验本地模型后同步重试。';}
    }
    if(this.localModels && !this.#closed && hasRuntime() && modelPresent('chat') && !this.chat.busy){
      try {await this.chat.warm();delete this.warnings.chat;}
      catch{this.warnings.chat='问答模型启动失败，请重新校验本地模型。';}
    }
    if(this.#closed)return;
    this.logs=[record,...this.logs].slice(0,12);
    setMeta(this.db,'log',JSON.stringify(this.logs));
  }
  async settled(){await this.#job;}
  async request(name,input={},signal=new AbortController().signal,emit=()=>{}){
    if(this.#closed)throw Error('知识库已关闭');
    if(!input || typeof input!=='object' || Array.isArray(input))throw Error('请求格式无效');
    signal.throwIfAborted();
    switch(name){
      case 'kb.status':return this.snapshot();
      case 'kb.mcpSearch':await this.settled();break;
      case 'kb.list':{
        const docs=listDocs(this.db,{...scope(input),filter:string(input.filter??'',140)});
        const offset=positive(input.page,10000,1)-1;
        return {total:docs.length,docs:docs.slice(offset*100,offset*100+100)};
      }
      case 'kb.document':{
        const options={path:string(input.path,1200),digest:input.digest?string(input.digest,64):undefined,
          line:positive(input.line,10**7,1),until:positive(input.until,10**7,0)};
        return options.path.startsWith('项目源码/')?this.projects.document(options):document(this.db,this.config.root,options);
      }
      case 'kb.sync':return this.sync({rebuild:input.rebuild===true});
      case 'kb.evidence':return taskEvidence(this.db,this.config.root,input.refs,this.projects);
      case 'kb.ask':case 'kb.search':case 'kb.prepare':case 'kb.resolve':break;
      default:throw Error('不支持的知识库请求');
    }

    const mcp=name==='kb.mcpSearch';
    const query=string(input.query),history=mcp||name==='kb.search'||input.searchOnly===true?[]:historyOf(input);
    if(!query)throw Error('请先输入问题或检索词');
    const synthesis=input.synthesis===true&&!mcp&&name!=='kb.search'&&input.searchOnly!==true;
    const welcome=synthesis&&introduction(query);
    if(welcome){const result={hits:[],terms:[],warnings:[],answer:welcome,supported:true,engine:'builtin'};return name==='kb.prepare'?{result,question:query,candidates:[],snapshot:'builtin',builtin:true}:result;}
    const procedure=!mcp&&name!=='kb.search'&&input.searchOnly!==true&&input.structured!==false&&procedureIntent(query);
    const range=scope(input),named=analyze({query:searchQuestion(query,history)}).named;
    if(synthesis&&!range.system&&named.length===1)range.system=named[0];
    const request={query:searchQuestion(query,history),...range,procedure,synthesis,limit:positive(input.limit,10,8)};
    if(procedure && !input.limit)request.limit=16;
    if(mcp && !['current','primary','scan'].includes(request.layer))throw Error('MCP 只查询文档资料');
    if(request.layer==='code'&&!this.projects.available(request))throw Error('当前范围没有关联项目，请先关联项目或切换至全部系统。');
    const documentProblem=this.documentProblem;
    if(documentProblem&&(mcp||!this.projects.available(request)))throw Error(documentProblem);
    const controller=new AbortController();
    const current={controller,generation:readMeta(this.db,'generation')};
    this.#active.add(current);
    const cancel=AbortSignal.any([signal,controller.signal,this.#shutdown.signal]);
    try {
      if(name==='kb.prepare' || name==='kb.resolve'){
        if(this.localModels)throw Error('检索模型已切换，请重新提问。');
        if(name==='kb.resolve' && !input.reply)throw Error('缺少 Work 检索结果');
        return await hostSearch(this.db,this.config,{...request,searchOnly:input.searchOnly===true},{signal:cancel,projects:this.projects,documents:this.available,prepared:this.#prepared,
          first:name==='kb.prepare'?(hits,ms)=>emit({kind:'first',hits,ms}):undefined,
          reply:name==='kb.resolve'?input.reply:undefined});
      }
      if(name==='kb.ask' && !this.localModels)throw Error('检索模型已切换，请重新提问。');
      let result=await this.serialize(async()=>{
        cancel.throwIfAborted();
        const model=!mcp && this.model && vectorReady(this.db,this.config) && this.version===vectorRevision(this.db,this.config.embed)+'/'+stamp('rerank')?this.model:null;
        return retrieve(new Retriever(this.db,this.config,model),mcp?null:this.projects,request,{signal:cancel,documents:this.available,
          first:(hits,ms)=>emit({kind:'first',hits,ms}),mode:mcp||input.keyword===true?'lexical':'relations'});
      });
      cancel.throwIfAborted();
      if(result.engine==='lexical' && !result.exact && !input.keyword && !mcp)result.warnings.push('语义检索暂不可用，本次展示全文检索结果。');
      if(!modelPresent('rerank') && result.engine==='relations')result.warnings.push('缺少本地精排模型，已使用混合检索。');
      if(mcp||name==='kb.search')return result;
      if(procedure&&this.available)result=procedureHits(new Retriever(this.db,this.config),request,result);
      emit({kind:'ranked',result});
      if(!result.supported || !result.hits.length)return {...result,answer:insufficient};

      const rows=evidence(this.db,this.config.root,result.hits,this.projects).map((row,i)=>({...row,reason:result.hits[i].reason}));
      if(procedure){
        const guide=structuredAnswer(rows,procedurePassages(rows));
        if(guide&&(!synthesis||!hasRuntime()||!modelPresent('chat')))return synthesis?{...result,answer:outlineConclusion(guide),supported:true}:{...result,...guide,note:'按原文章节整理，核对进度仅保留在本次对话中。'};
      }
      if(!hasRuntime() || !modelPresent('chat'))return {...result,answer:synthesis?excerptConclusion(answerProof(rows,request.query).map(p=>({id:p.编号,lines:p.片段.split('\n')}))):'本地问答模型或运行环境尚未就绪，请先查看原文依据。'};
      const started=performance.now();let firstToken;
      try {
        const proof=answerProof(rows,request.query);
        const focused=await this.serialize(async()=>{
          cancel.throwIfAborted();
          try {return await focusProof(proof,request.query,this.model,cancel);}
          catch(e){cancel.throwIfAborted();return {proof};}
        });
        if(focused.unsupported)return {...result,supported:false,answer:insufficient};
        const quote=focused.quote,focusMs=performance.now()-started;
        if(quote)emit({kind:'quote',quote});
        const answer=await this.chat.generate({query,history,rows,synthesis,proof:focused.proof,signal:cancel,onText:text=>{
          if(!cancel.aborted){firstToken??=performance.now()-started;emit({kind:'answer',text,verified:true});}
        }});
        cancel.throwIfAborted();
        if(result.generation!==readMeta(this.db,'generation'))throw Error('索引已更新，请重新检索');
        evidence(this.db,this.config.root,rows,this.projects);
        return {...result,quote,answer,note:staticNote,timing:{...result.timing,focus:focusMs,firstAnswer:firstToken,answer:performance.now()-started}};
      } catch(e){cancel.throwIfAborted();return {...result,answer:failure(e,'本地问答暂不可用，请核对原文或重新同步后再试。')};}
    } finally {this.#active.delete(current);}
  }
  async close(){
    if(this.#closed)return;
    this.#closed=true;this.#shutdown.abort();clearTimeout(this.#timer);this.#watcher?.close();
    await this.#job;await this.#modelQueue;
    await this.model?.close();await this.chat.close();this.db.close();
  }
}
