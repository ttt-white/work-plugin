import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, rm, appendFile,truncate,open } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { home, models, modelPath } from '../src/core/paths.mjs';

// Only the explicit installer may connect to a model host. No request depends on a query or a document.
const env={...process.env};
if(process.platform==='darwin' && !env.https_proxy && !env.HTTPS_PROXY) {
  const info=execFileSync('/usr/sbin/scutil',['--proxy'],{encoding:'utf8'});
  const port=info.match(/HTTPSPort : (\d+)/)?.[1];
  if(port && /HTTPSEnable : 1/.test(info) && /HTTPSProxy : 127\.0\.0\.1\s/.test(info)) env.https_proxy='http://127.0.0.1:'+port;
}
const size=file=>stat(file).then(s=>s.size).catch(()=>0);
async function valid(file,spec) {
  if(await size(file)!==spec.bytes)return false;
  const digest=createHash('sha256');
  for await(const chunk of createReadStream(file))digest.update(chunk);
  return digest.digest('hex')===spec.sha256;
}
async function piece(url, file, start, end) {
  const part=file+'.part-'+start, expected=end-start+1;
  for(let attempt=1;attempt<=8;attempt++) {
    if(await size(part)===expected)return part;
    const code=await new Promise((resolve,reject)=>{
      spawn('curl',['-q','--http1.1','--fail','--location','--silent','--show-error','--proto','=https','--proto-redir','=https',
        '--connect-timeout','30','--max-time','240','--speed-limit','8192','--speed-time','45','--range',start+'-'+end,
        '--max-filesize',String(expected),'--output',part,url],{stdio:'inherit',env}).on('error',reject).once('exit',resolve);
    });
    if(code===0 && await size(part)===expected)return part;
    await rm(part,{force:true});await delay(attempt*1500);
  }
  throw Error('分段下载失败，请重试 '+start);
}
async function download(id) {
  const spec=models[id];
  if(!Object.hasOwn(models,id))throw Error('未知模型 '+id);
  const file=modelPath(id), partial=file+'.partial';
  if(await valid(file,spec))return console.log('已核验',spec.file);
  if(process.argv.includes('--verify'))throw Error('模型缺失或校验失败 '+id);
  const url='https://huggingface.co/'+spec.repo+'/resolve/'+spec.revision+'/'+spec.file;
  const block=16*1024*1024;
  const parallel=Math.max(1, Math.min(8,Number(process.env.KB_DOWNLOAD_JOBS)||4));
  let next=await size(partial);
  if(next!==spec.bytes && next%block){next-=next%block;await truncate(partial,next);}
  console.log(new Date().toISOString(),spec.file,next,'/',spec.bytes);
  let written=next,last=next,flush=Promise.resolve(),error;
  const complete=new Map();
  async function drain(){
    while(complete.has(written)){
      const chunk=complete.get(written);complete.delete(written);
      const bytes=await readFile(chunk);
      if(bytes.length!==Math.min(block,spec.bytes-written))throw Error('分段长度发生变化，请重试');
      await appendFile(partial,bytes,{mode:0o600});written+=bytes.length;await rm(chunk);
      if(written-last>=block*4 || written===spec.bytes){console.log(new Date().toISOString(),spec.file,written,'/',spec.bytes);last=written;}
    }
  }
  async function consume(){
    while(!error && next<spec.bytes){
      const offset=next;next+=block;
      try {
        complete.set(offset,await piece(url,file,offset,Math.min(offset+block,spec.bytes)-1));
        flush=flush.then(drain);await flush;
      } catch(e){error=e;}
    }
  }
  await Promise.all(Array.from({length:parallel},consume));
  if(error)throw error;
  if(!await valid(partial,spec)) {await rm(partial);throw Error('模型校验失败，请重新下载 '+id);}
  await rename(partial,file);console.log('已核验',spec.file);
}
await mkdir(join(home,'models'),{recursive:true,mode:0o700});
const requested=process.argv.slice(2).filter(arg=>!arg.startsWith('--'));
const queue=process.argv.includes('--all') ? Object.keys(models) : requested.length?[...new Set(requested)]:['embed-4b','rerank','chat'];
async function locked(id){
  if(!Object.hasOwn(models,id))throw Error('未知模型 '+id);
  if(process.argv.includes('--verify'))return download(id);
  const lock=modelPath(id)+'.lock';
  try {
    const pid=Number(await readFile(lock,'utf8'));
    if(pid>0){try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH')await rm(lock);else throw e;}}
  } catch(e){if(e.code!=='ENOENT')throw e;}
  const fd=await open(lock,'wx',0o600).catch(e=>{if(e.code==='EEXIST')throw Error('另一个安装进程正在处理 '+id);throw e;});
  try{await fd.writeFile(String(process.pid));await download(id);}
  finally{await fd.close();await rm(lock,{force:true});}
}
await Promise.all([1,2].map(async()=>{while(queue.length)await locked(queue.shift()).catch(e=>{console.error(e.message);process.exitCode=1;});}));
