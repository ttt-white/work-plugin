import { getPanelAPI, type JSONValue, type PanelAPI } from '../../src/sdk.ts';
export const systems=['CPS','DMP','FMS','其他'] as const;
export const layers={current:'当前知识',primary:'仅主文档',scan:'全量扫描',code:'仅项目源码'};
export const layerName=(layer:string)=>layer==='code'?'项目源码':layer==='scan'?'扫描明细':'当前正文';
export type Scope={system:string;layer:keyof typeof layers};
export type Preference={source:'local'}|{source:'work';agent:string;model:string;effort?:string};
export const local:Preference={source:'local'};
export const modelKey=(p:Preference)=>p.source==='local'?'local':JSON.stringify(p.effort?[p.agent,p.model,p.effort]:[p.agent,p.model]);
export const modelName=(p:Preference)=>p.source==='work'?'Work · '+p.agent+' / '+p.model:'本地模型';
export type Doc={path:string;title:string;system:string;module:string;layer:string;revision:string;lines:number};
export type Hit=Doc & {id:number;digest:string;heading:string;start:number;end:number;excerpt:string;sources:string[];reason:string;tag:string};
export type Focus={path:string;line?:number;until?:number;digest?:string};
export type Preview=Doc & {first:number;last:number;focus:number;content:string[];digest:string;links:(Pick<Doc,'path'|'title'|'system'|'layer'>&{reason:string})[]};
export type Progress={phase:string;done?:number;total?:number;path?:string};
export type SyncLog={at:string;source:string;changed?:number;removed?:number;total?:number;error?:string};
export type Status={
  directories:{id:string;name:string;path:string;available:boolean;problem?:string}[];suggestedRoot?:string;
  preference:Preference;projects:{name:string;system:string}[];projectRevision:string;
  total:number;groups:{system:string;layer:string;n:number;revision:string}[];chunks:number;profiles:number;generation:string;synced:string;
  ready:boolean;watching:boolean;embedding:string;available:boolean;active:boolean;root:string;gpu:string;runtime:boolean;progress?:Progress;
  models:{id:string;file:string;present:boolean;loaded:boolean}[];logs:SyncLog[];warnings:string[];
};
export type Quote={ref:number;text:string};
export type ProcedureItem={kind:'intro'|'check'|'step'|'example'|'note'|'state'|'finish';ref:number;text:string;title?:string;variant?:string;requires?:string};
export type Procedure={title:string;guide?:number;items:ProcedureItem[]};
export type Result={hits:Hit[];answer?:string;procedure?:Procedure;elapsed?:number;quote?:Quote;note?:string;warnings:string[];terms:string[];supported?:boolean;engine?:string;timing?:{total:number;first:number;answer?:number}};
export type Phase='working'|'first'|'model'|'ranked'|'answer'|'done'|'stopped'|'error';
export type Turn=Result & {requestId:string;question:string;mode:'ask'|'retrieve'|'search';phase:Phase;problem?:string;scope:Scope;preference:Preference};
export type EventMessage={requestId:string}&({kind:'first';hits:Hit[];ms:number}|{kind:'ranked';result:Result}|{kind:'answer';text:string}|{kind:'quote';quote:Quote});
export const empty:Result={hits:[],terms:[],warnings:[]};
export const number=(value:number)=>value.toLocaleString('zh-CN');
export const time=(iso:string)=>iso?new Date(iso).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'从未同步';
export const errorText=(e:unknown)=>e instanceof Error?e.message:'请求失败，请重试';
export const focusHit=(h:Hit)=>({path:h.path,line:h.start,until:h.end,digest:h.digest});
export const keyOf=(h:Hit)=>h.id+'-'+h.digest;
export function api():PanelAPI {return getPanelAPI();}
export async function call<T>(method:string,input:JSONValue={},signal?:AbortSignal):Promise<T>{
  const result=await api().plugin.request('kb.'+method,input,{signal}) as {value?:T;error?:string}|undefined;
  if(!result || result.error || result.value===undefined)throw Error(result?.error||'未收到本地服务响应，请检查 Work 原生 Worker 信任。');
  return result.value;
}
export const progressText=(p?:Progress)=>{
  if(!p)return '准备同步';
  const label=({index:'索引原文',prepare:'准备模型',embedding:'生成向量','text-ready':'原文就绪',warm:'预热模型'} as Record<string,string>)[p.phase]||'同步中';
  return label+(p.total && p.done!==undefined?' '+number(p.done)+' / '+number(p.total):'');
};
export const snapshotWarning=(layer:string)=>layer==='scan'?'正在检索全量扫描。CPS 扫描与当前正文的源码版本不同。':'';
