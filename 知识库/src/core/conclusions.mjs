// Keep UI answers separate from the verbatim excerpt protocol used by search.
export const introduction = query => /^(?:你好[呀啊]?|嗨|hello|hi|你(?:是干什么的|是谁|能(?:干什么|做什么|做哪些事)|有什么(?:用|功能))|(?:介绍|说明)(?:一下)?(?:你自己|你的功能)|知识库(?:怎么用|能做什么)|怎么使用你)[？?！!。\s]*$/i.test(query.trim())
  ? '我可以根据知识库文档和已关联的项目源码，直接回答业务规则、整理操作步骤、解释接口与字段，并分析异常的判断条件。回答后的来源标签可点击，在右侧预览原文。'
  : undefined;

export function narrativeLines(raw){
  let fenced=false;
  return raw.split('\n').filter(line=>{
    if(/^\s*(?:\x60{3}|~{3})/.test(line)){fenced=!fenced;return false;}
    return !fenced&&!/^\s*(?:flowchart|graph|sequenceDiagram|subgraph|classDef|style|click|end\s*$)/i.test(line)&&!/(?:-->|==>|-\.->|--\s*[^>]{0,30}>)/.test(line)&&!/^\s*\|[-\s|:]+\|\s*$/.test(line);
  }).map(line=>line.trim()).filter(Boolean);
}

// Verify source identities and citation bounds. Wording is a model synthesis,
// so unlike the legacy quote mode it is not required to be a verbatim excerpt.
export function citedConclusion(raw,candidates,{partial=false}={}){
  if(typeof raw!=='string'||raw.length>20000)return '';
  const text=raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi,'').replace(/【(\d+)】/g,'[$1]');
  const boundary=partial&&!/\[\d+\][。.!！\s]*$/.test(text)?text.lastIndexOf('\n')+1:text.length;
  let heading='';const result=[];
  for(const rawLine of text.slice(0,boundary).split(/\r?\n/)){
    const line=rawLine.trim();
    if(!line)continue;
    if(/^#{1,4}\s/.test(line)){heading=line.slice(0,100);continue;}
    if(/[？?]\s*$/.test(line.replace(/\[\d+\]/g,'').trim())||/<\/?[a-z]|\x60{3}|(?:-->|==>|-\.->)|^\s*[\[\]{]/i.test(line)||/https?:\/\//i.test(line))continue;
    const refs=[...line.matchAll(/\[(\d+)\]/g)].map(m=>Number(m[1]));
    if(!refs.length||!refs.every(id=>id>=1&&candidates[id-1]?.lines.length))continue;
    if(line.replace(/\[\d+\]/g,'').trim().length<4)continue;
    if(heading){result.push(heading);heading='';}
    result.push(line);
    if(result.length>=32)break;
  }
  return result.join('\n');
}

export function outlineConclusion(guide){
  if(!guide?.procedure)return;
  const items=guide.procedure.items.filter(item=>['intro','step','note','finish'].includes(item.kind));
  const seen=new Set();let step=0;
  const lines=items.flatMap(item=>{
    if(seen.has(item.text))return [];
    seen.add(item.text);
    return [(item.kind==='step'?String(++step)+'. ':'')+item.text+' ['+item.ref+']'];
  });
  return lines.length?lines.join('\n'):undefined;
}

export function excerptConclusion(candidates){
  return candidates.flatMap(c=>{
    const line=narrativeLines(c.lines.join('\n')).find(s=>s.length>=8&&!/^#|^\*\*菜单|^\|[-\s|:]+\|$|<\/?[a-z]/i.test(s));
    return line?[line.replace(/^\|\s*|\s*\|$/g,'').replace(/\s*\|\s*/g,' · ')+' ['+c.id+']']:[];
  }).slice(0,4).join('\n')||'当前资料尚不足以确定这个问题的结论。';
}
