// Optional development archive of the plugin-owned executor and adapter scripts.
// SDKs, Node.js and browser binaries are resolved as external runtime components.
import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
import { buildRunner } from './build.mjs';
import { protocol } from '../ui/shared/contracts/runs.ts';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const data = (value) => JSON.stringify(value, null, 2) + '\n';
export const target = (process.platform === 'win32' ? 'windows' : process.platform) + '-' + (process.arch === 'x64' ? 'amd64' : process.arch);
export const outDir = resolve(import.meta.dirname, '../.artifacts/runtime', target);
const name = process.platform === 'win32' ? 'workrunner.exe' : 'workrunner';
function enumerate(dir) {
  const result = {};
  for (const path of readdirSync(dir, { recursive: true }).sort()) {
    const file = join(dir,path), stat = lstatSync(file);
    if (stat.isDirectory()) continue;
    assert.ok(stat.isFile(), '执行器归档必须为普通文件 ' + path);
    assert.ok(!path.split(sep).includes('node_modules'), 'SDK 不得进入执行器归档');
    if (path !== 'integrity.json') result[path.split(sep).join('/')] = sha(readFileSync(file));
  }
  return result;
}
export function verify(dir, expected) {
  const raw = readFileSync(join(dir,'integrity.json'));
  assert.equal(sha(raw),expected,'执行器清单校验失败');
  const meta = JSON.parse(raw);
  assert.equal(meta.protocol,protocol);
  assert.equal(meta.target,target);
  assert.ok(meta.files[name] && meta.files['runner/runtime/manifest.json']);
  assert.deepEqual(enumerate(dir),meta.files,'执行器归档不完整');
  return meta;
}
export async function packageRuntime({ out = outDir } = {}) {
  mkdirSync(out,{ recursive:true });
  const temp = mkdtempSync(join(out,'staging-'));
  try {
    buildRunner(join(temp,name));
    cpSync(resolve(import.meta.dirname,'assets'),join(temp,'runner'),{ recursive:true });
    const versions = JSON.parse(readFileSync(join(temp,'runner/runtime/manifest.json'),'utf8'));
    const meta = { schema:1,protocol,target,web:true,credentials:'local-files-v1',externalComponents:true,versions,files:enumerate(temp) };
    writeFileSync(join(temp,'integrity.json'),data(meta));
    const active = sha(data(meta));
    verify(temp,active);
    const dest = join(out,active);
    if (!existsSync(dest)) renameSync(temp,dest);
    else verify(dest,active);
    const marker = join(out,'current.json');
    const old = existsSync(marker) ? JSON.parse(readFileSync(marker,'utf8')) : {};
    const previous = old.active === active ? old.previous : old.active;
    writeFileSync(join(out,'next.json'),data({ schema:1,protocol,target,active,previous }));
    renameSync(join(out,'next.json'),marker);
    return { dest,active,previous };
  } finally { rmSync(temp,{ recursive:true,force:true }); }
}
if (import.meta.main) await packageRuntime();
