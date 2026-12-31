import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkWorkUI } from '../work-plugin/check-work-ui.mjs';
import { plugins, root } from './plugins.mjs';

const reference = join(root, 'work-plugin');
const source = join(root, 'shared/plugin-ui');

// These compositions extend, but must never overwrite, the host snapshot.
export const sharedFiles = [
  { file: 'panel-layout.tsx', plugins },
  ...['search-field', 'empty-state', 'status-badge'].map(name => ({
    file: 'components/ui/' + name + '.tsx', plugins,
  })),
  { file: 'components/ui/progress.tsx', plugins: ['研发协作'] },
  { file: 'components/ui/command.tsx', plugins: ['钉钉助手'] },
];

function read(path) {
  assert.ok(lstatSync(path).isFile(), '共用源码必须是普通文件 ' + path);
  return readFileSync(path, 'utf8');
}

export function syncPluginUI({ check = false } = {}) {
  // Check every host digest before copying any files. Published plugins remain independent.
  checkWorkUI(reference);
  const snapshot = JSON.parse(read(join(reference, 'work-ui.json')));
  const host = new Map([
    'src/sdk.ts', 'work-ui.json', 'check-work-ui.mjs', 'components.json', ...Object.keys(snapshot.files),
  ].map(file => [file, read(join(reference, file))]));
  const theme = read(join(reference, 'ui/theme.css'));
  const destinations = [];
  for (const plugin of plugins) {
    for (const [file, content] of host) destinations.push({ plugin, file, content });
    const extension = join(source, 'themes', plugin + '.css');
    const content = existsSync(extension) ? theme + '\n' + read(extension) : theme;
    destinations.push({ plugin, file: 'ui/theme.css', content });
  }
  for (const { file, plugins: targets } of sharedFiles) {
    assert.ok(!host.has('ui/' + file), '不能覆盖 Work UI 锁定快照 ' + file);
    const content = read(join(source, file));
    for (const plugin of targets) {
      assert.ok(plugins.includes(plugin), '未注册的插件 ' + plugin);
      destinations.push({ plugin, file: 'ui/' + file, content });
    }
  }
  const changed = [];
  for (const { plugin, file, content } of destinations) {
    const target = join(root, plugin, file);
    if (existsSync(target) && read(target) === content) continue;
    changed.push(plugin + '/' + file);
    if (!check) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
  assert.ok(!check || !changed.length, '请运行 node scripts/sync-plugin-ui.mjs 同步 Work SDK 和界面源码\n' + changed.join('\n'));
  return { files: destinations.length, changed };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' } } });
  const result = syncPluginUI({ check: values.check });
  console.log(values.check ? 'Work SDK 和界面源码共 ' + result.files + ' 份校验通过' : '已同步 ' + result.changed.length + ' 份源码');
}
