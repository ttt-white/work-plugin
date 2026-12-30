// Validate a host-only UI patch without changing the user's Work checkout.
// All generated files stay in this plugin's .validation directory.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root=resolve(import.meta.dirname,'..');
const host=resolve(process.env.WORK_SOURCE||join(homedir(),'Desktop/应用/chat'));
const require=createRequire(join(host,'package.json'));
const {applyPatch}=await import(pathToFileURL(require.resolve('diff')).href);
const {build}=await import(pathToFileURL(require.resolve('vite')).href);
const target=join(host,'src/chat/plugins/declarative-chat.tsx');
const original=readFileSync(target,'utf8');
const patch=readFileSync(join(root,'host/work-chat-settings-panel.patch'),'utf8');
const updated=original.includes('data-plugin-chat-settings-panel=')?original:applyPatch(original,patch);
if(typeof updated!=='string')throw Error('Work 源码已变化，请先核对 settings Panel 补丁。');
const outDir=join(root,'.validation/work-settings-panel');
await build({
  configFile:join(host,'vite.config.ts'),
  configLoader:'native',
  root:host,
  cacheDir:join(root,'.validation/vite-cache'),
  logLevel:'warn',
  plugins:[{name:'knowledge-settings-panel-preview',enforce:'pre',load(id){if(id===target)return updated;}}],
  build:{outDir,emptyOutDir:true},
});
execFileSync(process.execPath,[join(root,'tools/test-work-model.mjs')],{
  cwd:root,stdio:'inherit',env:{...process.env,WORK_SOURCE:host,KB_WORK_DIST:outDir},
});
