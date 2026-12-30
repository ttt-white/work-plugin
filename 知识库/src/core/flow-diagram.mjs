import { readFileSync } from 'node:fs';
import { brotliDecompressSync, deflateSync } from 'node:zlib';
import { Resvg, initWasm } from '../vendor/resvg.mjs';

const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
const clean = text => text.replace(/\*\*|\x60/g, '').replace(/\s*\[\d+\]/g, '').replace(/^\d+[.、)]\s*/, '').trim();
export function flowSteps(result) {
  const structured = result.procedure?.items.filter(item => item.kind === 'step').map(item => item.text);
  const lines = structured?.length >= 2 ? structured : (result.answer ?? '').split('\n').filter(line => /^\s*\d+[.、)]\s*\S/.test(line) && /\[\d+\]/.test(line));
  return lines.map(clean).filter(Boolean).slice(0,32);
}
export function flowSVG(steps, width = 400) {
  const font = 14, chars = Math.floor((width - 66) / font);
  const label = text => {
    const all = Array.from(text), rows = [];
    while (all.length && rows.length < 2) rows.push(all.splice(0,chars).join(''));
    if (all.length) rows[1] = rows[1].slice(0,-1) + '…';
    return rows;
  };
  const height = steps.length * 88 + 92, center = width / 2;
  const arrow = (start,end) => '<path d="M'+center+' '+start+'V'+end+'m-4-5 4 5 4-5" fill="none" stroke="#303038" stroke-width="1.5"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" font-family="Knowledge Flow" font-size="14"><rect width="100%" height="100%" fill="white"/>'+ 
    '<g fill="white" stroke="#303038"><rect x="'+(center-45)+'" y="4" width="90" height="28" rx="14"/></g><text x="'+center+'" y="23" text-anchor="middle">开始</text>'+steps.map((text,i) => {
      const y = 56 + i * 88, rows = label(text);
      return arrow(y-24,y-3)+'<rect x="8" y="'+y+'" width="'+(width-16)+'" height="64" rx="9" fill="white" stroke="#303038"/><text x="23" y="'+(y+37)+'">'+(i+1)+'</text><text x="51" y="'+(y+(rows.length===1?37:27))+'">'+rows.map((row,j) => '<tspan x="51" dy="'+(j?21:0)+'">'+escape(row)+'</tspan>').join('')+'</text>';
    }).join('')+arrow(height-60,height-38)+'<rect x="'+(center-45)+'" y="'+(height-34)+'" width="90" height="28" rx="14" fill="white" stroke="#303038"/><text x="'+center+'" y="'+(height-15)+'" text-anchor="middle">结束</text></svg>';
}

const table = Array.from({length:256},(_,n) => {for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function chunk(name,data) {
  const type=Buffer.from(name), body=Buffer.concat([type,data]);let crc=0xffffffff;
  for(const byte of body)crc=table[(crc^byte)&255]^(crc>>>8);
  const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);body.copy(out,4);out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);return out;
}
// A monochrome diagram keeps all 32 steps inside the host's bounded Markdown
// payload, without external images, native binaries or system-font lookups.
function png(image) {
  const {width,height,pixels}=image, stride=Math.ceil(width/8);
  const raw=Buffer.alloc((stride+1)*height,255);
  for(let y=0;y<height;y++) {
    raw[y*(stride+1)]=0;
    for(let x=0;x<width;x++) {
      const i=(y*width+x)*4;
      if(pixels[i+3]>127 && pixels[i]+pixels[i+1]+pixels[i+2]<570)raw[y*(stride+1)+1+(x>>3)]&=~(128>>(x&7));
    }
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=1;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}
let initialized, font;
async function ready() {
  initialized ??= initWasm(readFileSync(new URL('../vendor/index_bg.wasm',import.meta.url))).then(() => {
    font=brotliDecompressSync(readFileSync(new URL('../vendor/knowledge-flow.ttf.br',import.meta.url)));
  });
  await initialized;
}
export async function flowMarkdown(result, budget = 20000) {
  const steps=flowSteps(result);
  if(steps.length<2)return '';
  await ready();
  // Shorten only the overview labels when necessary. The full verified steps
  // remain in the normal answer, with their original conditions and citations.
  for(const width of [400,320]) {
    const svg=flowSVG(steps,width), renderer=new Resvg(svg,{font:{fontBuffers:[font],defaultFontFamily:'Knowledge Flow'}});
    let image;
    try {
      image=renderer.render();
      const markdown='\n\n### 操作路线\n\n![业务流程图 · '+steps.length+' 步](data:image/png;base64,'+png(image).toString('base64')+')';
      if(markdown.length<=budget)return markdown;
    } finally {image?.free();renderer.free();}
  }
  return '';
}
