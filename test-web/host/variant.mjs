// Build the connected variant entirely offline, with no Work or Test checkout.
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const dist = resolve(import.meta.dirname, '../dist');
export function buildWebVariant() {
  const from = join(dist, 'test-web');
  const manifest = JSON.parse(readFileSync(join(from, 'work-plugin.json'), 'utf8'));
  if (manifest.id !== 'test-web' || manifest.execution !== 'sandboxed-ui') throw Error('请先构建网页测试插件');
  manifest.engines.work = '>=1.12.0';
  // Keep this legacy build path as an identical alias for existing scripts.
  const parent = join(dist, 'integration');
  const dest = join(parent, manifest.id);
  mkdirSync(parent, { recursive: true });
  if (!lstatSync(parent).isDirectory() || (existsSync(dest) && !lstatSync(dest).isDirectory())) throw Error('运行版输出目录无效');
  const stage = mkdtempSync(join(parent, '.test-web-'));
  try {
    cpSync(from, stage, { recursive: true });
    writeFileSync(join(stage, 'work-plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
    if (existsSync(dest)) rmSync(dest, { recursive: true });
    renameSync(stage, dest);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return dest;
}
