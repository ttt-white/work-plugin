import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
// Published releases keep the paths from their pinned commits. Find the current
// source folders by plugin identity so local directory renames preserve that catalog.
const folders = new Map(readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
  if (!entry.isDirectory()) return [];
  const file = join(root, entry.name, 'src/work-plugin.json');
  if (!existsSync(file)) return [];
  const manifest = JSON.parse(readFileSync(file));
  return [['ttt-white.' + manifest.id, entry.name]];
}));

test('市场面板图标与安装包清单一致，封面与截图保持独立', () => {
  const { plugins } = JSON.parse(readFileSync(join(import.meta.dirname, '../work-catalog.json')));
  for (const { id, source, releases: [release] } of plugins) {
    const folder = folders.get(id);
    assert.ok(folder, '缺少本地插件 ' + id);
    const manifest = JSON.parse(readFileSync(join(root, folder, 'src/work-plugin.json')));
    const panels = release.contributes.filter((item) => item.kind === 'panels');
    assert.deepEqual(
      panels.map((item) => item.icon),
      (manifest.contributes?.panels ?? []).map((panel) => panel.icon),
      id,
    );
    assert.ok(release.contributes.every((item) => item.kind === 'panels' || !('icon' in item)));
    assert.equal(release.images.cover?.path, manifest.cover && source.path + '/' + manifest.cover.path);
    assert.deepEqual(
      release.images.screenshots.map((item) => item.path),
      (manifest.screenshots ?? []).map((item) => source.path + '/' + item.path),
    );
  }
});

// Exercise real Git object IDs and version transitions without touching the developer's index.
test('发布目录固定已提交的文件，拒绝未提交的包和复用旧版本的更改', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'work-catalog-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = () => {
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-qm',
      'fixture',
    );
    return git('rev-parse', 'HEAD');
  };
  const run = (...args) =>
    spawnSync(process.execPath, ['scripts/catalog.mjs', ...args], { cwd, encoding: 'utf8' });
  const catalog = () => JSON.parse(readFileSync(join(cwd, 'work-catalog.json'))).plugins;
  const version = (name, id, version) => {
    const m = {
      manifestVersion: 2,
      id,
      name,
      version,
      engines: { work: '>=1.4.0' },
      execution: 'sandboxed-ui',
      contributes: { panels: [{ id: 'main', title: name, entry: 'panel.html' }] },
    };
    writeFileSync(join(cwd, name, 'package.json'), JSON.stringify({ version }));
    writeFileSync(join(cwd, name, 'src/work-plugin.json'), JSON.stringify(m));
  };
  git('init', '-q', '--template=', '-b', 'main');
  mkdirSync(join(cwd, 'scripts'));
  copyFileSync(join(import.meta.dirname, 'catalog.mjs'), join(cwd, 'scripts/catalog.mjs'));
  const { plugins } = JSON.parse(readFileSync(join(import.meta.dirname, '../work-catalog.json')));
  for (const { id } of plugins) {
    const dir = folders.get(id);
    assert.ok(dir, '缺少本地插件 ' + id);
    mkdirSync(join(cwd, dir, 'src'), { recursive: true });
    version(dir, id.split('.')[1], '0.1.9');
    writeFileSync(join(cwd, dir, 'src/panel.html'), '<main>测试</main>');
  }
  const first = commit();
  assert.equal(run().status, 0);
  const before = catalog();
  assert.ok(before.every((item) => item.releases[0].commit === first));
  assert.ok(before.every((item) => !('icon' in item.releases[0].contributes[0])));
  commit();
  assert.equal(run('--check').status, 0);
  writeFileSync(join(cwd, '工作日历/src/panel.html'), '<main>新版</main>');
  assert.match(run().stderr, /请先提交/);
  commit();
  assert.match(run().stderr, /版本升至/);
  assert.deepEqual(catalog(), before);
  version('工作日历', 'work-calendar', '0.1.10');
  const latest = commit();
  assert.match(run('--check').stderr, /目录已过期/);
  assert.equal(run().status, 0);
  for (const [i, item] of catalog().entries()) {
    if (item.id !== 'ttt-white.work-calendar') assert.deepEqual(item, before[i]);
    else {
      assert.equal(item.releases[0].commit, latest);
      assert.equal(item.releases[0].version, '0.1.10');
      assert.notEqual(item.releases[0].contentHash, before[i].releases[0].contentHash);
    }
  }
});
