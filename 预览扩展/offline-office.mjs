// The preview frame accepts inline scripts and Blob workers only. Link the
// SDK's optional module sidecars at build time, before the parser worker starts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

const office = dirname(fileURLToPath(import.meta.resolve('@silurus/ooxml/docx')));
const legacy = dirname(fileURLToPath(import.meta.resolve('@silurus/ooxml-legacy-office/doc')));
const formats = { word: 'doc', slides: 'ppt', sheet: 'xls' };
function packed(path) {
  return JSON.stringify(gzipSync(readFileSync(path), { level: 9 }).toString('base64'));
}
function replaceRequired(source, pattern, replacement) {
  if (!pattern.test(source)) throw Error('Office 离线资源接口变动，请检查 SDK 版本：' + pattern);
  return source.replace(pattern, replacement);
}

// These standalone ESM sidecars each export a single class or function. Keep
// their bindings scoped and never allow a document to resolve a module URL.
function sidecar(path, transform = source => source) {
  const source = transform(readFileSync(path, 'utf8'));
  return '(()=>{' + replaceRequired(source, /export\s*\{\s*(\w+) as (\w+)\s*\};?\s*$/, 'return {$2:$1}') + '\n})()';
}
function linkWorker(code, kind) {
  const old = sidecar(join(legacy, 'legacy-' + kind + '-source-module.mjs'), source =>
    replaceRequired(source, /resolveWasm:\w+/, 'resolveWasm:async()=>workBinary(' + packed(join(legacy, 'legacy_' + kind + '_direct_bg.wasm')) + ')'));
  const owner = sidecar(join(office, kind + 'x-source-worker.mjs'), source =>
    replaceRequired(source, /await import\([^)]*\.moduleUrl\s*\)/, () => old));
  const prefix = workBinary.toString() + '\nconst workOwner=' + owner + ';\n';
  code = replaceRequired(code, /import\(\w+\.sourceOwnerUrl\)/, 'Promise.resolve(workOwner)');
  const demand = kind === 'ppt' ? 'const workDemand=' + sidecar(join(office, 'pptx-font-demand.mjs')) + ';\n' : '';
  if (demand) code = replaceRequired(code, /import\(\w+\)\.catch/, 'Promise.resolve(workDemand).catch');
  return replaceRequired(code, /^var e=/, () => 'var e=' + JSON.stringify(prefix + demand) + '+');
}

async function workBinary(data) {
  const compressed = Uint8Array.from(atob(data), x => x.charCodeAt(0));
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export function offlineOffice(name) {
  const kind = formats[name];
  if (!kind) return;
  return {
    name: 'work-offline-office',
    enforce: 'pre',
    resolveId(id) { if (id === 'virtual:office-wasm') return '\0' + id; },
    load(id) {
      if (id !== '\0virtual:office-wasm') return;
      const data = packed(join(office, kind + 'x_parser_bg.wasm'));
      return workBinary.toString() + '\nexport async function parserURL(){ const bytes = await workBinary(' + data + ');' +
        'const reader = new FileReader();return new Promise((ok,fail)=>{reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(new Blob([bytes],{type:"application/wasm"}))})}';
    },
    transform(code, id) {
      if (!id.includes('/@silurus/ooxml')) return;
      if (basename(id).startsWith('render-worker-host-')) return 'export function createRenderWorker(){throw Error("请使用解析 Worker")}';
      if (basename(id).startsWith('worker-source-')) code = linkWorker(code, kind);
      // Module workers perform a CORS fetch even for a same-frame Blob in
      // opaque origins. These workers are self-contained, so use classic mode.
      code = code.replaceAll('URL.revokeObjectURL(import.meta.url)', 'URL.revokeObjectURL(self.location.href)')
        .replaceAll('type:"module",name:', 'type:"classic",name:');
      // Our supplied parserURL and statically linked sidecars replace network URLs.
      return code.replace(/new URL\("(?:\.\/)?([\w.-]+\.(?:wasm|mjs))",\s*import.meta.url\).href/g, '"blob:work/$1"')
        .replace(/,\s*import\.meta\.url/g, ',"blob:work/office"');
    },
  };
}
