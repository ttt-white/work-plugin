import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { allPlugins, plugins, root } from './plugins.mjs';
export { allPlugins, plugins, root };

function inventory(dir, prefix = '', source = false) {
  const files = new Map();
  for (const name of readdirSync(join(dir, prefix))) {
    if ((name.startsWith('.') && prefix + name !== 'resources/ghostty/shell-integration/zsh/.zshenv') || name === 'node_modules') {
      assert.ok(source, '安装目录不应包含开发或隐藏文件 ' + prefix + name);
      continue;
    }
    const relative = prefix + name;
    const info = lstatSync(join(dir, relative));
    if (info.isDirectory()) {
      for (const [path, bytes] of inventory(dir, relative + '/', source)) files.set(path, bytes);
    } else {
      assert.ok(info.isFile(), '安装资源必须是普通文件 ' + relative);
      files.set(relative, readFileSync(join(dir, relative)));
    }
  }
  return files;
}

export function checkPackage(folder) {
  const dir = resolve(root, folder);
  const output = join(dir, 'dist');
  assert.ok(lstatSync(output).isDirectory(), folder + ' 缺少 dist 安装目录');
  const source = inventory(join(dir, 'src'), '', true);
  const actual = inventory(output);
  assert.deepEqual([...actual.keys()].sort(), [...source.keys()].sort(), folder + ' 安装包包含缺失或额外文件');
  for (const [path, bytes] of source) {
    assert.ok(bytes.equals(actual.get(path)), folder + '/dist/' + path + ' 与源码资源不一致');
  }
  const manifest = JSON.parse(actual.get('work-plugin.json'));
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
  assert.equal(manifest.version, pkg.version, folder + ' 清单版本与 package.json 不一致');
  assert.equal(manifest.manifestVersion, 0);
  assert.equal(manifest.pluginApi, 0);
  assert.equal(manifest.engines?.work, '>=0.1.0');
  const panels = manifest.contributes?.panels ?? [];
  const entries = [
    ...panels.map((panel) => panel.entry),
    ...(manifest.contributes?.customEditors ?? []).map((editor) => editor.entry),
    ...(manifest.contributes?.previewProviders ?? []).map((provider) => provider.entry),
    ...(manifest.leftSidebar ?? []).map((page) => page.entry ?? panels.find((panel) => panel.id === page.panel)?.entry),
    ...(manifest.main ? [manifest.main] : []),
  ];
  for (const entry of entries) assert.ok(actual.has(entry), folder + ' 缺少可加载入口 ' + entry);
  return { folder, id: manifest.id, version: manifest.version, files: actual.size };
}

if (import.meta.main) {
  if (process.argv[2] === '终端') {
    if (!process.argv.includes('--check')) execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: join(root, '终端'), stdio: 'inherit' });
    else execFileSync(process.execPath, ['scripts/check.mjs'], { cwd: join(root, '终端'), stdio: 'inherit' });
    process.exit(0);
  }
  const { syncPluginUI } = await import('./sync-plugin-ui.mjs');
  syncPluginUI({ check: true });
  const { values } = parseArgs({ options: { check: { type: 'boolean' } } });
  for (const folder of allPlugins) {
    if (!values.check) execFileSync('pnpm', ['build'], {
      cwd: join(root, folder), stdio: 'inherit', shell: process.platform === 'win32',
    });
    const result = checkPackage(folder);
    console.log(folder + '/dist：' + result.files + ' 个文件，版本 ' + result.version);
  }
  console.log('全部 ' + allPlugins.length + ' 个插件使用独立、完整的 dist 安装目录');
}
