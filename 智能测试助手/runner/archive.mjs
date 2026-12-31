// The archive has exactly one level of files below the supplied directory.
// Pin content independently from its transport zip, including executable bits.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { outDir, target, verify } from './package.mjs';
const releaseDir = resolve(import.meta.dirname, '../.artifacts/release');
export const digestOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
export function zipTree(dir, to) {
  mkdirSync(dirname(to), { recursive: true });
  const temp = to + '.' + process.pid + '.zip';
  try {
    // Generate the same archive on repeated builds from identical input files.
    const source = String.raw`import os, sys, zipfile, stat, shutil
from pathlib import Path
root = Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=5) as z:
    for p in sorted(root.rglob('*')):
        if p.is_symlink(): raise ValueError('不支持链接')
        if p.is_dir(): continue
        if not p.is_file(): raise ValueError('仅允许普通文件')
        info=zipfile.ZipInfo(p.relative_to(root).as_posix(), date_time=(2026,1,1,0,0,0))
        info.create_system=3
        info.compress_type=zipfile.ZIP_DEFLATED
        info.external_attr=(stat.S_IFREG | (0o755 if p.stat().st_mode & 0o111 else 0o644)) << 16
        with p.open('rb') as src,z.open(info,'w') as dst: shutil.copyfileobj(src,dst,1024*128)
with zipfile.ZipFile(sys.argv[2]) as z:
    if z.testzip()!=None: raise ValueError('压缩包校验失败')`;
    execFileSync(process.env.PYTHON || 'python3', ['-c', source, dir, temp], { stdio: 'inherit' });
    renameSync(temp, to);
  } finally {
    rmSync(temp, { force: true });
  }
  return { sha256: digestOf(to), size: statSync(to).size };
}
export function runtimeArchive() {
  const marker = JSON.parse(readFileSync(join(outDir, 'current.json'), 'utf8'));
  const pin = marker.active;
  if (!/^[a-f0-9]{64}$/.test(pin) || marker.target !== target) throw Error('运行程序清单与平台不匹配');
  const meta = verify(join(outDir, pin), pin);
  const name = 'work-testing-' + target + '-' + pin.slice(0, 12) + '.zip';
  const file = join(releaseDir, name),
    lock = join(releaseDir, 'runtime.json');
  if (existsSync(file) && existsSync(lock)) {
    const cached = JSON.parse(readFileSync(lock, 'utf8'));
    if (cached.pin === pin && cached.name === name && cached.size === statSync(file).size && cached.sha256 === digestOf(file))
      return { ...cached, file };
  }
  const info = { pin, name, target, versions: meta.versions, ...zipTree(join(outDir, pin), file) };
  writeFileSync(lock, JSON.stringify(info, null, 2) + '\n');
  return { ...info, file };
}
if (import.meta.main) console.log('独立运行程序已打包', runtimeArchive());
