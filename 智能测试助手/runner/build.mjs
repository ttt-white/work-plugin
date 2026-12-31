import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { generateRunnerLicenses } from './licenses.mjs';
export const serviceRoot = resolve(import.meta.dirname, 'service');
export function withService(fn) {
  const temp = mkdtempSync(join(tmpdir(), 'test-web-build-'));
  const file = join(temp, 'overlay.json');
  writeFileSync(file, JSON.stringify({ Replace:{} }));
  try { return fn({ file, temp, changes:[], root:serviceRoot }); }
  finally { rmSync(temp, { recursive:true, force:true }); }
}
export function buildRunner(path, target = {}) {
  mkdirSync(dirname(path), { recursive:true });
  execFileSync('go', ['build','-trimpath','-buildvcs=false','-ldflags=-s -w','-tags','workrunner','-o',path,'./backend'], {
    cwd:serviceRoot, stdio:'inherit', env:{ ...process.env, CGO_ENABLED:'0', ...target },
  });
  return [];
}
export function syncRunnerAssets() {
  const dest = resolve(import.meta.dirname, '../src/web-runtime/runner');
  rmSync(dest, { recursive:true,force:true });
  cpSync(resolve(import.meta.dirname,'assets'),dest,{ recursive:true });
}
export function buildPluginRunners() {
  syncRunnerAssets();
  generateRunnerLicenses();
  const root = resolve(import.meta.dirname, '../src/web-runtime');
  for (const [GOOS,GOARCH] of [['darwin','arm64'],['windows','amd64']]) {
    const file = join(root, GOOS + '-' + GOARCH, GOOS === 'windows' ? 'workrunner.exe' : 'workrunner');
    buildRunner(file, { GOOS,GOARCH });
  }
}
if (import.meta.main) buildPluginRunners();
