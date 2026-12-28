// Use the optional desktop sibling's actual slot adapter in an isolated copy.
import { cpSync, copyFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const web = resolve(import.meta.dirname, '../..');
const sibling = resolve(process.env.WORK_DESKTOP_DIR || join(web, '../test-desktop'));
const work = resolve(process.env.WORK_ROOT || join(web, '../../应用/chat'));
const temp = mkdtempSync(join(tmpdir(), 'test-web-slot-'));
try {
  for (const dir of ['host', 'dist/test-desktop', 'dist/editor/test-desktop'])
    cpSync(join(sibling, dir), join(temp, dir), { recursive: true });
  execFileSync(process.execPath, [join(temp, 'host/verify-scheduler.mjs')], {
    stdio: 'inherit',
    env: { ...process.env, WORK_WEB_DIR: web, WORK_ROOT: work },
  });
  mkdirSync(join(web, 'dist/integration'), { recursive: true });
  copyFileSync(join(temp, 'dist/integration/work-desktop-slot.patch'), join(web, 'dist/integration/work-desktop-slot.patch'));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
