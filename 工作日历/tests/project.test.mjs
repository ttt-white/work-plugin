import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const source = join(root, 'src');
const work = JSON.parse(readFileSync(join(source, 'work-plugin.json')));
const build = (cwd, ...args) => spawnSync(process.execPath, ['build.mjs', ...args], { cwd, encoding: 'utf8' });
const files = [
  'assets/cover.png',
  'assets/panel.png',
  'work-calendar.svg',
  'work-plugin.json',
  'sdk.ts',
  'GEIST-LICENSE.txt',
  'SHADCN-LICENSE.md',
  'THIRD-PARTY.md',
  'panel.html',
  'panel.js',
  'panel.css',
  'page.html',
  'page.js',
  'page.css',
].sort();

function checkPackage(dir) {
  assert.deepEqual(
    readdirSync(dir, { recursive: true })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file !== 'assets' && !file.split('/').some((part) => part.startsWith('.')))
      .sort(),
    files,
  );
  for (const name of files) assert.ok(readFileSync(join(dir, name)).equals(readFileSync(join(source, name))), name);
}

test('工作日历只分发两个沙箱入口与本地资源，保留授权与汇总动作', () => {
  assert.equal(work.version, JSON.parse(readFileSync(join(root, 'package.json'))).version);
  assert.equal(work.manifestVersion, 2);
  assert.equal(work.publisher + '.' + work.id, 'local.work-calendar');
  assert.equal(work.execution, 'sandboxed-ui');
  assert.equal(work.cover.path, 'assets/cover.png');
  assert.deepEqual(work.screenshots.map(({ path }) => path), ['assets/panel.png']);
  assert.deepEqual(work.engines, { work: '>=1.4.0' });
  assert.deepEqual(work.capabilities, ['worklog:manage', 'storage:own']);
  assert.deepEqual(work.automationActions, [
    { id: 'daily-summary', title: '汇总当天工作', handler: 'worklog.summarize' },
  ]);
  assert.deepEqual(work.contributes.panels, [
    { id: 'calendar', title: '今日工作', icon: 'work-calendar', entry: 'panel.html', frame: 'iframe' },
  ]);
  assert.deepEqual(work.leftSidebar, [{ panel: 'calendar', title: '工作日历', entry: 'page.html' }]);
  const output = join(root, 'dist', work.id);
  checkPackage(existsSync(output) ? output : source);
});

test('Work 接入补丁注册清单中的图标并使用插件内的同一份 SVG', () => {
  const { icon } = work.contributes.panels[0];
  const svg = readFileSync(join(source, icon + '.svg'), 'utf8').trimEnd();
  const patch = readFileSync(join(root, 'host/work-calendar-icon.patch'), 'utf8').replaceAll('\r\n', '\n');
  assert.ok(patch.includes('+++ b/src/chat/icons/' + icon + '.svg\n'));
  assert.ok(patch.includes(svg.replace(/^/gm, '+') + '\n'));
  assert.ok(patch.includes(`+import workCalendar from '../icons/${icon}.svg';`));
  assert.ok(patch.includes(`+  '${icon}': brandIcon('${icon}', workCalendar),`));
});

test('开发导出保留预览和测试，离线构建不覆盖本地修改，拒绝夹带日志', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'Work 日历导出-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const create = () => build(root, '--project', project);
  const target = join(project, 'plugins', work.id);
  const first = create();
  assert.equal(first.status, 0, first.stderr);
  for (const name of [
    '.agents/skills/work-plugin-ui/SKILL.md',
    'host/work-calendar-icon.patch',
    'ui/panel.tsx',
    'ui/page.tsx',
    'tests/preview/worklog.ts',
    'tests/preview/vite.config.mjs',
    'tests/panel.browser.mjs',
    'pnpm-lock.yaml',
  ]) {
    assert.ok(readFileSync(join(root, name)).equals(readFileSync(join(target, name))), name);
  }
  for (const name of ['node_modules', 'dist', 'worker', 'preview']) assert.ok(!existsSync(join(target, name)), name);
  assert.match(create().stdout, /内容未变/);
  const edited = join(target, 'README.md');
  writeFileSync(edited, '保留本地修改');
  const conflict = create();
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /未覆盖/);
  assert.equal(readFileSync(edited, 'utf8'), '保留本地修改');
  const rebuilt = build(target);
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  const output = join(target, 'dist', work.id);
  checkPackage(output);
  writeFileSync(join(target, 'src', 'private.log'), '本地日志');
  const rejected = build(target);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /未声明文件.*private.log/);
  checkPackage(output);
});
