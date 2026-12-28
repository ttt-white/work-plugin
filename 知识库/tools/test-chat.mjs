// Real, local end-to-end answers. Keep the prompt suite and all outputs outside the installable plugin.
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { home, makeDir } from '../src/core/paths.mjs';
import { insufficient,staticNote } from '../src/core/answers.mjs';
import { workWorker } from './host.mjs';

const path=process.argv[2]||join(home,'dev/chat.json');
const prompts=JSON.parse(readFileSync(path,'utf8'));
const audit=join(home,'dev/network-'+randomUUID());
let collect;
const t0=performance.now();
const events=[];
const worker=await workWorker({env:{...process.env,NODE_OPTIONS:'--import='+new URL('../tests/offline.mjs',import.meta.url).href,KB_NETWORK_AUDIT:audit},post:({event,payload})=>{
  if(event!=='kb.stream')return;
  if(payload.requestId===collect)events.push({at:performance.now(),kind:payload.kind,text:payload.text});
}});
async function request(name,input={}){const {error,value}=await worker.request('kb.'+name,input);assert(!error,error);return value;}
const round=n=>Math.round(n*100)/100;
try {
  let state=await request('status');
  while(state.active && performance.now()-t0<120000){await delay(200);state=await request('status');}
  assert(state.ready && state.models.every(m=>m.loaded),JSON.stringify(state.warnings));
  const report={model:state.embedding,generation:state.generation,docs:state.total,startupMs:round(performance.now()-t0),rows:[]};
  const output=join(makeDir(join(home,'reports','chat')),state.embedding+'.json');
  console.log('Work 本地服务启动',report.startupMs,state.gpu,state.total);
  for(const {query,history=[],system='',unsupported=false} of prompts){
    collect=randomUUID();events.splice(0);
    const start=performance.now();
    const result=await request('ask',{query,history,system,requestId:collect});
    const elapsed=round(performance.now()-start);
    const lines=result.answer.split('\n');
    const refs=[...new Set([...result.answer.matchAll(/\[(\d+)\]/g)].map(m=>Number(m[1])))];
    const updates=events.filter(e=>e.kind==='answer');
    const row={query,answer:result.answer,refs,quote:result.quote,quoteMs:result.quote?round(events.find(e=>e.kind==='quote').at-start):null,updates:updates.length,firstLineMs:updates.length?round(updates[0].at-start):null,totalMs:elapsed,searchMs:round(result.timing.total),citations:[],sources:result.hits.map(x=>[x.path,x.start,x.end])};
    report.rows.push(row);writeFileSync(output,JSON.stringify(report,null,2),{mode:0o600});
    console.log(report.rows.length,'检索',row.searchMs,'首行',row.firstLineMs,'总计',elapsed,'流式更新',updates.length,'引用',refs.length);
    if(unsupported){assert.equal(result.answer,insufficient);continue;}
    if(result.quote){const hit=result.hits[result.quote.ref-1];assert(hit);assert(result.quote.text.trim());assert(row.quoteMs<row.firstLineMs);}
    assert.equal(result.note,staticNote,result.answer);
    assert(events.some(e=>e.kind==='ranked'));
    assert(updates.length>0);assert.equal(updates.at(-1).text,result.answer);
    assert(!/<think>|<\|/i.test(result.answer));
    for(const line of lines)assert.match(line,/\[\d+\]/);
    for(const n of refs){
      const h=result.hits[n-1];assert(h);
      const doc=await request('document',{path:h.path,line:h.start,digest:h.digest,until:h.end});
      assert.equal(doc.focus,h.start);assert.equal(doc.path,h.path);assert(doc.content[h.start-doc.first]?.trim());row.citations.push(true);
    }
    writeFileSync(output,JSON.stringify(report,null,2),{mode:0o600});
  }
  // Abort during actual inference, after the ranked evidence has arrived.
  collect=randomUUID();events.splice(0);
  const waiting=worker.request('kb.ask',{query:prompts[0].query,requestId:collect});
  for(let i=0;i<400&&!events.some(e=>e.kind==='ranked');i++)await delay(25);
  assert(events.some(e=>e.kind==='ranked'));await delay(100);
  assert((await request('cancel',{requestId:collect})).cancelled);assert.equal((await waiting).error,'已停止');
  assert((await request('search',{query:prompts[0].query})).hits.length);
  assert(!existsSync(audit));
  console.log('已核验本地回答、追问、引用、证据不足、取消和断网运行');
} finally {await worker.close();}
