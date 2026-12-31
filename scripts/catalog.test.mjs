import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { root, allPlugins as packages, nativePlugins } from './plugins.mjs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const folders = new Map(packages.map(folder => {
  const manifest = JSON.parse(readFileSync(join(root, folder, 'src/work-plugin.json')));
  return ['ttt-white.' + manifest.id, folder];
}));

function fixture(t, { archived = false } = {}) {
  const cwd = mkdtempSync(join(root, '.work-catalog-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const modes = new Map();
  const write = (path, bytes, mode) => {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    if (mode !== undefined) {
      chmodSync(file, mode);
      modes.set(path, mode === 0o755);
    }
  };
  const commit = (...paths) => {
    git('add', ...(paths.length ? paths : ['.']));
    for (const [path, executable] of modes) {
      if (existsSync(join(cwd, path))) git('update-index', executable ? '--chmod=+x' : '--chmod=-x', '--', path);
    }
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const run = (...args) => spawnSync(process.execPath, ['scripts/catalog.mjs', ...args], { cwd, encoding: 'utf8' });
  const catalog = () => JSON.parse(readFileSync(join(cwd, 'work-catalog.json'))).plugins;
  const version = (name, id, version, work = '>=0.1.0') => {
    const native = nativePlugins.includes(name);
    const manifest = {
      manifestVersion: 0,
      pluginApi: 0,
      id,
      name,
      version,
      engines: { work },
      execution: native ? 'trusted-native' : 'sandboxed-ui',
      ...(native && { capabilities: ['native:view', 'workspace:read', 'notifications:show'] }),
      contributes: { panels: [{ id: 'main', title: name, entry: native ? 'native.json' : 'panel.html', ...(native && { frame: 'native', defaultEnabled: false }) }] },
      ...(native && { leftSidebar: [{ panel: 'main', title: name, frame: 'native', defaultEnabled: true }] }),
    };
    write(name + '/package.json', JSON.stringify({ version }));
    write(name + '/src/work-plugin.json', JSON.stringify(manifest));
  };
  git('init', '-q', '--template=', '-b', 'main');
  mkdirSync(join(cwd, 'scripts'));
  copyFileSync(join(import.meta.dirname, 'catalog.mjs'), join(cwd, 'scripts/catalog.mjs'));
  copyFileSync(join(import.meta.dirname, 'plugins.mjs'), join(cwd, 'scripts/plugins.mjs'));
  const retired = { id: 'ttt-white.retired', releases: [{ version: '0.1.0', pluginApi: 2 }] };
  write('work-catalog.json', JSON.stringify({ catalogVersion: archived ? 2 : 0, plugins: archived ? [retired] : [] }));
  for (const [id, dir] of folders) {
    version(dir, id.split('.')[1], '0.1.9');
    if (nativePlugins.includes(dir)) {
      write(dir + '/src/native.json', JSON.stringify({ protocolVersion: 0, platform: 'darwin', arch: 'arm64', executable: 'runtime/darwin-arm64/WorkTerminal', resources: 'resources' }));
      write(dir + '/src/runtime/darwin-arm64/WorkTerminal', Buffer.from('cffaedfe0c00000100000000020000000000000000000000000000000000000000', 'hex'), 0o755);
      write(dir + '/src/resources/ghostty/shell-integration/zsh/.zshenv', 'export WORK_SHELL_INTEGRATION=1\n');
      write(dir + '/src/resources/terminfo/78/xterm-ghostty', 'terminfo fixture');
      write(dir + '/src/licenses/Ghostty.txt', 'Ghostty license fixture');
      write(dir + '/src/licenses/ThirdParty.txt', 'Third-party notices fixture');
    } else {
      write(dir + '/src/panel.html', '<main>测试</main>');
    }
  }
  return { cwd, git, write, commit, run, catalog, version };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function failure(result, message) {
  assert.notEqual(result.status, 0, result.stdout);
  if (message) assert.match(result.stderr, message);
}

test('协议 0 市场仅包含当前构建的插件，版本、入口、图标和预览与安装包一致', () => {
  const { catalogVersion, plugins } = JSON.parse(readFileSync(join(root, 'work-catalog.json')));
  assert.equal(catalogVersion, 0);
  assert.equal(plugins.length, packages.length);
  assert.deepEqual(plugins.map(({ id }) => id), [...folders.keys()]);
  for (const { id, source, releases } of plugins) {
    const folder = folders.get(id);
    const manifest = JSON.parse(readFileSync(join(root, folder, 'src/work-plugin.json')));
    assert.deepEqual(source, {
      kind: 'git', url: 'https://github.com/ttt-white/work-plugin.git', ref: 'main', path: folder + '/src',
    });
    assert.equal(releases.length, 1, id);
    const [release] = releases;
    assert.equal('ttt-white.' + manifest.id, id);
    assert.equal(release.version, manifest.version, id);
    assert.equal(release.pluginApi, 0, id);
    assert.equal(release.minimumWork, '0.1.0', id);
    assert.equal(release.execution, manifest.execution, id);
    assert.ok(release.changelog?.trim(), id + ' 缺少更新说明');
    assert.match(release.commit, /^[0-9a-f]{40}$/);
    assert.match(release.contentHash, /^[0-9a-f]{64}$/);
    const panels = release.contributes.filter((item) => item.kind === 'panels');
    assert.deepEqual(
      panels.map((item) => item.icon),
      (manifest.contributes?.panels ?? []).map((panel) => panel.icon),
      id,
    );
    assert.ok(release.contributes.every((item) => item.kind === 'panels' || !('icon' in item)));
    const cover = manifest.cover ?? (id === 'ttt-white.preview-extension' ? { path: 'icon.png', alt: manifest.name + ' 图标' } : undefined);
    assert.deepEqual(release.images.cover, cover && {
      ...cover,
      path: source.path + '/' + cover.path,
      sha256: createHash('sha256').update(readFileSync(join(root, source.path, cover.path))).digest('hex'),
    });
    assert.deepEqual(
      release.images.screenshots.map((item) => item.path),
      (manifest.screenshots ?? []).map((item) => source.path + '/' + item.path),
    );
  }
});

test('纯预览插件通过已提交的 PNG 封面展示图标，保留显式封面和其他插件的展示方式', async (t) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=', 'base64');
  const cases = [
    { name: '纯预览图标', icon: true, expected: 'icon.png' },
    { name: '显式封面优先', icon: true, cover: { path: 'cover.png', alt: '自定义封面', caption: '预览' }, expected: 'cover.png' },
    { name: '缺少 PNG 时不生成封面', icon: false },
    { name: '带面板的插件不使用默认封面', icon: true, panels: true },
    { name: '带后台入口的插件不使用默认封面', icon: true, main: true },
    { name: '带消息操作的插件不使用默认封面', icon: true, commands: true },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, (t) => {
      const f = fixture(t);
      const path = '预览扩展/src/';
      const manifest = JSON.parse(readFileSync(join(f.cwd, path, 'work-plugin.json')));
      manifest.contributes = {
        ...(scenario.panels && { panels: manifest.contributes.panels }),
        previewProviders: [{ id: 'image', title: '图片', entry: 'preview.html', extensions: ['png'] }],
      };
      if (scenario.cover) {
        manifest.cover = scenario.cover;
        f.write(path + scenario.cover.path, png);
      }
      if (scenario.main) {
        manifest.main = 'main.js';
        f.write(path + manifest.main, '// worker');
      }
      if (scenario.commands) manifest.commands = [{ id: 'inspect', title: '查看' }];
      f.write(path + 'work-plugin.json', JSON.stringify(manifest));
      f.write(path + 'preview.html', '<main>预览</main>');
      if (scenario.icon) f.write(path + 'icon.png', png);
      const commit = f.commit();
      success(f.run());
      const before = f.catalog();
      const release = before.find(({ id }) => id === 'ttt-white.preview-extension').releases[0];
      assert.equal(release.commit, commit);
      assert.deepEqual(release.images.cover, scenario.expected ? {
        ...(scenario.cover ?? { alt: manifest.name + ' 图标' }),
        path: path + scenario.expected,
        sha256: createHash('sha256').update(png).digest('hex'),
      } : undefined);
      assert.ok(release.contributes.every((item) => item.kind === 'panels' || !('icon' in item)));
      if (scenario.name !== '纯预览图标') return;
      // Updating presentation metadata needs no package change or version bump.
      const withoutCover = structuredClone(before);
      delete withoutCover.find(({ id }) => id === 'ttt-white.preview-extension').releases[0].images.cover;
      f.write('work-catalog.json', JSON.stringify({ catalogVersion: 0, name: 'Work 插件', plugins: withoutCover }));
      f.commit('work-catalog.json');
      success(f.run('--plugin', '预览扩展'));
      assert.deepEqual(f.catalog(), before);
      success(f.run('--plugin', '预览扩展', '--check'));
      f.write(path + 'icon.png', Buffer.from('uncommitted image'));
      failure(f.run('--plugin', '预览扩展'), /请先提交/);
      assert.deepEqual(f.catalog(), before);
    });
  }
});

// Exercise real Git object IDs and version transitions without touching the developer's index.
test('发布目录固定已提交的文件，拒绝未提交的包和复用旧版本的更改', (t) => {
  const { write, commit, run, catalog, version } = fixture(t, { archived: true });
  const first = commit();
  success(run());
  const before = catalog();
  assert.deepEqual(before.map(({ id }) => id), [...folders.keys()]);
  assert.ok(before.every((item) => item.releases[0].commit === first));
  assert.ok(before.every((item) => !('icon' in item.releases[0].contributes[0])));
  commit();
  success(run('--check'));
  write('研发协作/src/panel.html', '<main>新版</main>');
  failure(run(), /请先提交/);
  commit();
  failure(run(), /版本升至/);
  assert.deepEqual(catalog(), before);
  version('研发协作', 'tapd', '0.1.10', '>=1.11.0');
  commit();
  failure(run(), /请核对插件清单、接口和版本/);
  assert.deepEqual(catalog(), before);
  version('研发协作', 'tapd', '0.1.10');
  const latest = commit();
  failure(run('--check'), /目录已过期/);
  success(run());
  for (const [i, item] of catalog().entries()) {
    if (item.id !== 'ttt-white.tapd') assert.deepEqual(item, before[i]);
    else {
      assert.equal(item.releases[0].commit, latest);
      assert.equal(item.releases[0].version, '0.1.10');
      assert.notEqual(item.releases[0].contentHash, before[i].releases[0].contentHash);
    }
  }
});

test('原生 Shell 集成隐藏文件随已提交内容参与目录哈希和版本校验', (t) => {
  const { write, commit, run, catalog, version } = fixture(t);
  commit();
  success(run());
  const before = catalog().find(({ id }) => id === 'ttt-white.terminal');
  assert.equal(before.releases[0].execution, 'trusted-native');
  commit();
  write('终端/src/resources/ghostty/shell-integration/zsh/.zshenv', 'export WORK_SHELL_INTEGRATION=2\n');
  commit();
  failure(run('--plugin', '终端'), /版本升至/);
  version('终端', 'terminal', '0.1.10');
  const latest = commit();
  success(run('--plugin', '终端'));
  const updated = catalog().find(({ id }) => id === 'ttt-white.terminal').releases[0];
  assert.equal(updated.commit, latest);
  assert.notEqual(updated.contentHash, before.releases[0].contentHash);
});

test('原生资源仅允许 Shell 集成所需的精确隐藏文件路径', async (t) => {
  for (const path of [
    '终端/src/.zshenv',
    '终端/src/resources/ghostty/shell-integration/zsh/.gitconfig',
    '终端/src/resources/ghostty/shell-integration/zsh/.cache/state',
    '终端/src/licenses/.zshenv',
  ]) {
    await t.test(path, (t) => {
      const { write, commit, run } = fixture(t);
      write(path, 'unapproved hidden file');
      commit();
      failure(run('--plugin', '终端'), /不支持的插件文件名/);
    });
  }
  await t.test('网页插件的相同隐藏路径仍被拒绝', (t) => {
    const { write, commit, run } = fixture(t);
    write('研发协作/src/resources/ghostty/shell-integration/zsh/.zshenv', 'unexpected shell integration');
    commit();
    failure(run('--plugin', '研发协作'), /不支持的插件文件名/);
  });
});

test('发布前拒绝不完整或平台和可执行模式不符的原生包', async (t) => {
  const cases = [
    ['缺少原生入口', ({ cwd }) => rmSync(join(cwd, '终端/src/native.json')), /缺少插件入口/],
    ['缺少原生程序', ({ cwd }) => rmSync(join(cwd, '终端/src/runtime/darwin-arm64/WorkTerminal')), /原生插件/],
    ['原生程序没有可执行模式', ({ cwd, write }) => write('终端/src/runtime/darwin-arm64/WorkTerminal', readFileSync(join(cwd, '终端/src/runtime/darwin-arm64/WorkTerminal')), 0o644), /单个带执行权限/],
    ['包含额外架构程序', ({ write }) => write('终端/src/runtime/windows-x64/WorkTerminal.exe', 'fixture', 0o755), /原生插件/],
    ['缺少运行资源', ({ cwd }) => rmSync(join(cwd, '终端/src/resources'), { recursive: true }), /原生插件/],
    ['缺少许可证', ({ cwd }) => rmSync(join(cwd, '终端/src/licenses'), { recursive: true }), /原生插件/],
    ['架构不符', ({ write }) => write('终端/src/native.json', JSON.stringify({ protocolVersion: 0, platform: 'darwin', arch: 'x64', executable: 'runtime/darwin-arm64/WorkTerminal', resources: 'resources' })), /原生插件/],
    ['平台不符', ({ write }) => write('终端/src/native.json', JSON.stringify({ protocolVersion: 0, platform: 'windows', arch: 'arm64', executable: 'runtime/darwin-arm64/WorkTerminal', resources: 'resources' })), /原生插件/],
    ['原生协议不符', ({ write }) => write('终端/src/native.json', JSON.stringify({ protocolVersion: 1, platform: 'darwin', arch: 'arm64', executable: 'runtime/darwin-arm64/WorkTerminal', resources: 'resources' })), /原生插件/],
  ];
  for (const [name, mutate, message] of cases) {
    await t.test(name, (t) => {
      const f = fixture(t);
      mutate(f);
      f.commit();
      failure(f.run('--plugin', '终端'), message);
    });
  }
  await t.test('网页入口缺失', (t) => {
    const f = fixture(t);
    rmSync(join(f.cwd, '研发协作/src/panel.html'));
    f.commit();
    failure(f.run('--plugin', '研发协作'), /缺少插件入口/);
  });
});

test('定向发布保留其他已发布条目并允许其他插件保留未提交修改', (t) => {
  const { write, commit, run, catalog, version, git } = fixture(t);
  commit();
  success(run());
  const before = catalog();
  commit();
  write('研发协作/src/panel.html', '<main>尚未发布的页面</main>');
  write('终端/src/resources/ghostty/shell-integration/zsh/.zshenv', 'export WORK_SHELL_INTEGRATION=3\n');
  version('终端', 'terminal', '0.1.10');
  const latest = commit('终端');
  assert.match(git('status', '--porcelain', '--', '研发协作'), /panel.html/);
  failure(run(), /请先提交/);
  success(run('--plugin', '终端', '--plugin', '钉钉助手'));
  const after = catalog();
  assert.deepEqual(after.map(({ id }) => id), before.map(({ id }) => id));
  for (const item of after) {
    const previous = before.find(({ id }) => id === item.id);
    if (item.id === 'ttt-white.terminal') {
      assert.equal(item.releases[0].version, '0.1.10');
      assert.equal(item.releases[0].commit, latest);
      assert.notEqual(item.releases[0].contentHash, previous.releases[0].contentHash);
    } else {
      assert.deepEqual(item, previous);
    }
  }
  success(run('--plugin', '终端', '--check'));
  failure(run('--plugin', '未登记'), /未登记的插件/);
});
