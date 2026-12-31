import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

test('干净项目可无依赖离线构建，运行包与 src 一致，开发资料和演示独立交付', (t) => {
  const target = mkdtempSync(join(root, '..', '.trial-export-'));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  const cwd = join(target, 'plugins', 'test-trial');
  const run = (dir, ...args) => execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
  run(root, 'build.mjs', '--project', target);
  assert.equal(existsSync(join(cwd, 'node_modules')), false);
  assert.equal(existsSync(join(cwd, 'dist')), false);
  for (const name of [
    'README.md',
    'AGENTS.md',
    '.agents/skills/work-plugin-ui/SKILL.md',
    '.agents/skills/work-plugin-ui/agents/openai.yaml',
    'pnpm-lock.yaml',
    'ui-build.json',
    'ui/page.tsx',
    'ui/panel.tsx',
    'ui/shared/replay/player.tsx',
    'engine.mjs',
  ])
    assert.ok(readFileSync(join(cwd, name)).equals(readFileSync(join(root, name))), name);
  assert.match(run(root, 'build.mjs', '--project', target), /插件内容未变/);
  run(cwd, 'build.mjs');
  const src = join(root, 'src');
  const dist = join(cwd, 'dist');
  const plugin = JSON.parse(readFileSync(join(dist, 'work-plugin.json'), 'utf8'));
  assert.equal(plugin.version, JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).version);
  assert.equal(plugin.manifestVersion, 0);
  assert.equal(plugin.pluginApi, 0);
  assert.equal(plugin.engines.work, '>=0.1.0');
  assert.equal(plugin.execution, 'trusted-worker');
  assert.equal(plugin.main, 'worker.mjs');
  assert.equal(plugin.service.scope, 'application');
  assert.ok(!plugin.capabilities.includes('testing:trial'));
  assert.ok(!files(dist).includes('native/engine.gz'));
  assert.ok(files(dist).includes('native/components/midscene/package-lock.json'));
  assert.ok(!plugin.capabilities.some((item) => item.startsWith('testing:')));
  assert.ok(files(dist).includes('web-runtime/darwin-arm64/workrunner'));
  assert.ok(files(dist).includes('web-runtime/windows-amd64/workrunner.exe'));
  assert.deepEqual(files(dist), files(src));
  for (const name of files(src)) assert.ok(readFileSync(join(dist, name)).equals(readFileSync(join(src, name))), name);
  assert.ok(!files(dist).some((name) => /(?:node_modules|tests|fixture|preview|\.env)/.test(name)));
  run(cwd, 'tests/preview/server.mjs', '--offline');
  const preview = readFileSync(join(cwd, '.artifacts/preview.html'), 'utf8');
  assert.match(preview, /使用模拟数据/);
  assert.equal(existsSync(join(cwd, 'node_modules')), false);
  // A changed SVG must invalidate both prebuilt iframe bundles, even offline.
  const icon = plugin.contributes.panels.find((p) => p.id === plugin.leftSidebar[0].panel).icon;
  assert.equal(icon, 'test-trial');
  assert.ok(
    preview.includes('data:image/svg+xml;base64,' + readFileSync(join(dist, icon + '.svg')).toString('base64')),
  );
  appendFileSync(join(cwd, 'src', icon + '.svg'), '\n');
  assert.throws(() => run(cwd, 'build.mjs'), /面板源码有改动/);
});
