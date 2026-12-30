import { flowMarkdown } from './core/flow-diagram.mjs';
import { outlineConclusion } from './core/conclusions.mjs';
import { readPreview, visibleAnswer, workPrompt } from './core/chat-output.mjs';

const validID = value => typeof value === 'string' && /^[a-z0-9_-]{8,128}$/i.test(value);
const empty = { hits: [], terms: [], warnings: [] };
const systems = ['', 'CPS', 'DMP', 'FMS', '其他'];
const layers = { current: '当前知识', primary: '仅主文档', scan: '全量扫描', code: '仅项目源码' };
const modes = { ask: '智能问答', retrieve: '智能检索', search: '全文搜索' };
function controls(input = {}) {
  if(!input || typeof input!=='object' || Array.isArray(input))input={};
  return { system: systems.includes(input.system) ? input.system : '', layer: Object.hasOwn(layers, input.layer) ? input.layer : 'current', mode: Object.hasOwn(modes, input.mode) ? input.mode : 'ask' };
}
/** Convert checked business results to bounded host-owned UI slots. No raw model output is returned. */
export function chatResult(result = empty) {
  const hits = (result.hits ?? []).slice(0, 64);
  return {
    markdown: outlineConclusion(result) ?? result.answer ?? (hits.length ? '已找到相关资料，请核对以下原文。' : '暂未找到相关依据，请补充系统、操作名称或业务标识。'),
    citations: hits.map((hit, index) => ({ id: String(index + 1), title: '[' + (index + 1) + '] ' + (hit.title || hit.heading || hit.path),
      detail: hit.path + ' L' + hit.start + '–' + hit.end,
      input: { path: hit.path, line: hit.start, until: hit.end, digest: hit.digest }, evidence: { refs: [{id:hit.id,digest:hit.digest}] } })),
    warnings: [...(result.warnings ?? []), ...(result.note ? [result.note] : [])],
    ...(hits.length && { evidence: { refs: hits.slice(0,12).map(({ id, digest }) => ({ id, digest })) } }),
  };
}
async function completeResult(result) {
  const reply = chatResult(result);
  // Flow labels come only from verified numbered steps. The host renders and
  // previews the packaged PNG through the same Markdown image component.
  try { reply.markdown += await flowMarkdown(result, 20000 - reply.markdown.length); }
  catch { reply.warnings.push('流程图生成失败，完整操作步骤仍可查看。'); }
  return reply;
}
export function createKnowledgeChatProvider(connection, post = () => {}, storage) {
  const requests = new Map();
  async function invoke(name, input, ctx) {
    const reply = await connection.request('kb.' + name, input, ctx);
    if (!reply || reply.error || reply.value === undefined) throw Error(reply?.error || '知识库未响应');
    return reply.value;
  }
  async function state(input, ctx) {
    const scopeKey='kb.scope.'+(ctx.panel.view==='page'?'page':'panel');
    let chosen=controls(input.controls);
    if(!input.controls && storage){const saved=await storage.get(scopeKey).catch(()=>null);chosen=controls(saved);}
    if(input.controls && storage)await storage.set(scopeKey,chosen);
    const status=await invoke('status',{},ctx), p=connection.preference();
    return {
      revision: JSON.stringify([p, status.projectRevision, status.directories?.map(row=>[row.id,row.available])]),
      controls: [
        { id:'system',label:'资料系统',value:chosen.system,options:systems.map(value=>({value,label:value||'全部系统'})) },
        { id:'layer',label:'资料范围',value:chosen.layer,options:Object.entries(layers).map(([value,label])=>({value,label})) },
        { id:'mode',label:'提问方式',value:chosen.mode,options:Object.entries(modes).map(([value,label])=>({value,label})) },
      ],
      modelLabel: p.source==='work' ? p.agent+' / '+p.model : '本地模型',
      ...(p.source==='work' && { model:{key:'kb.model.v1',agent:p.agent,model:p.model,...(p.effort&&{effort:p.effort})} }),
    };
  }
  async function handle(input,ctx) {
    if(ctx.panel?.id!=='knowledge' || !validID(ctx.panel.instance))throw Error('无效的聊天页面实例');
    if(ctx.signal.aborted)throw Error('已停止');
    if(!input || typeof input!=='object' || Array.isArray(input))throw Error('聊天请求格式无效');
    const instance=ctx.panel.instance;
    for(const [key,request] of requests)if(request.expires<Date.now())requests.delete(key);
    if(input.op==='state')return {state:await state(input,ctx)};
    if(input.op==='configure') {
      await invoke('configure',input.model?{source:'work',...input.model}:input.input,ctx);
      for(const [key,r] of requests)if(r.instance===instance)requests.delete(key);
      return {state:await state(input,ctx)};
    }
    if(input.op==='document') {
      const doc=await invoke('document',input.input,ctx);
      return {preview:{title:doc.title+' · '+doc.path,content:doc.content.map((line,i)=>String(doc.first+i).padStart(4)+'  '+line).join('\n')}};
    }
    if(input.op==='evidence') {
      const evidence=await invoke('evidence',input.input,ctx);
      return {draft:{taskId:'kb-evidence',input:evidence.input}};
    }
    if(!validID(input.requestId))throw Error('无效的聊天请求标识');
    const key=instance+':'+input.requestId;
    if(input.op==='release'){requests.delete(key);return {};}
    if(input.op==='submit') {
      if(typeof input.query!=='string'||!input.query.trim()||input.query.length>4000)throw Error('请输入 1 到 4000 字的问题');
      if(requests.has(key))throw Error('请求已提交');
      if(requests.size>=128)throw Error('聊天请求过多，请稍后重试');
      const chosen=controls(input.controls), preference={...connection.preference()};
      const query={...chosen,query:input.query,history:Array.isArray(input.history)?input.history.filter(q=>typeof q==='string'&&q.length<=4000).slice(-3):[],requestId:input.requestId,searchOnly:chosen.mode!=='ask',synthesis:chosen.mode==='ask'};
      const request={instance,preference,query,expires:Date.now()+120000,result:empty,finished:false,sequence:0};
      requests.set(key,request);
      const current=()=>requests.get(key)===request&&!ctx.signal.aborted;
      if(preference.source!=='work'||chosen.mode==='search') {
        const stream = event => {
          if(!current())return;
          if(event.kind==='first')request.result={...empty,hits:event.hits};
          else if(event.kind==='ranked')request.result=event.result;
          else if(event.kind==='answer' && event.verified===true && typeof event.text==='string')request.result={...request.result,answer:event.text};
          else return;
          post({instance,requestId:input.requestId,sequence:++request.sequence,reply:{result:chatResult(request.result)}});
        };
        const result=await invoke(chosen.mode==='ask'?'ask':'search',{...query,keyword:chosen.mode==='search'}, {...ctx,stream});
        if(!current())throw Error('请求已停止');
        request.finished=true;request.result=result;
        return {result:await completeResult(result)};
      }
      const prepared=await invoke('prepare',{...query,agent:preference.agent,model:preference.model,structured:true},ctx);
      if(!current())throw Error('请求已停止');
      request.prepared=prepared;request.result=prepared.result;
      if(prepared.builtin){request.finished=true;return {result:chatResult(prepared.result)};}
      return {result:chatResult(prepared.result),generation:{prompt:workPrompt(prepared.question,prepared.candidates,query.searchOnly,prepared.procedure,query.synthesis)}};
    }
    const request=requests.get(key);
    if(!request || request.instance!==instance || request.finished || !request.prepared)throw Error('聊天请求已失效，请重新提问');
    if(JSON.stringify(request.preference)!==JSON.stringify(connection.preference()))throw Error('检索模型已切换，请重新提问');
    if(input.op!=='update'&&input.op!=='complete')throw Error('不支持的聊天操作');
    if(typeof input.text!=='string'||input.text.length>8192)throw Error('模型返回过长或格式无效');
    const final=input.op==='complete', prepared=request.prepared;
    let text=input.text, fragment;
    if(!final && !prepared.procedure && !request.query.synthesis) {
      const preview=readPreview(text);
      if(!preview)return {};
      text=JSON.stringify({matches:preview.matches});fragment=preview.fragment;
    }
    if(!final && (prepared.procedure || request.query.synthesis)) {
      const end=(request.query.synthesis?/\[\d+\][。.!！\s]*$/.test(text):text.trimEnd().endsWith('}'))?text.length:text.lastIndexOf('\n')+1;
      if(!end)return {};
      text=text.slice(0,end);
    }
    // The daemon rechecks snapshot, source digests, scope and linked projects.
    const signature=prepared.procedure||request.query.synthesis?text:JSON.stringify(readPreview(input.text)?.matches??[]);
    const result=!final && request.partialSignature===signature ? structuredClone(request.partialResult) : await invoke('resolve',{...request.query,agent:request.preference.agent,model:request.preference.model,structured:true,
      reply:{snapshot:prepared.snapshot,text:text||'{}',partial:!final&&(!!prepared.procedure||request.query.synthesis)}},ctx);
    if(requests.get(key)!==request || ctx.signal.aborted)throw Error('请求已停止');
    if(!final){request.partialSignature=signature;request.partialResult=structuredClone(result);}
    if(!final && fragment!==undefined) {
      const visible=result.answer&&visibleAnswer(result.answer,fragment);
      if(!visible)return {};
      result.answer=visible;
    }
    if(final && !input.text)result.warnings=[...(result.warnings??[]),'Work 模型未完成回答，已保留本机检索和原文章节。'];
    request.result=result;request.finished=final;
    return {result:final ? await completeResult(result) : chatResult(result)};
  }
  return handle;
}
