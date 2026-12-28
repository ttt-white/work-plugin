import { Socket } from 'node:net';
import { appendFileSync } from 'node:fs';
// Test-only guard. UNIX IPC and inherited file descriptors remain usable.
function blocked(){
  if(process.env.KB_NETWORK_AUDIT)appendFileSync(process.env.KB_NETWORK_AUDIT,'unexpected outbound call\n');
  throw Error('测试中禁止访问网络');
}
const connect=Socket.prototype.connect;
Socket.prototype.connect=function(...args){
  const first=Array.isArray(args[0])?args[0][0]:args[0];
  if(typeof first==='number' || first?.port || first?.host)blocked();
  return connect.apply(this,args);
};
globalThis.fetch=blocked;
