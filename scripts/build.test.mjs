import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { allPlugins, checkPackage, plugins, root } from './build.mjs';

test('所有插件只有一份完整安装目录，入口、版本及全部资源与源码一致', () => {
  assert.ok(allPlugins.length > 0);
  const ids = allPlugins.map((folder) => checkPackage(folder).id);
  assert.equal(new Set(ids).size, ids.length, '插件标识不能重复');
});

test('网页界面插件的开发源码可导出并离线重建为同一份 dist 安装目录', (t) => {
  const project = mkdtempSync(join(root, '.work-package-export-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  for (const folder of plugins) {
    const original = checkPackage(folder);
    execFileSync(process.execPath, ['build.mjs', '--project', project], {
      cwd: join(root, folder), stdio: 'pipe',
    });
    const exported = join(project, 'plugins', original.id);
    assert.equal(existsSync(join(exported, 'node_modules')), false, folder);
    assert.equal(existsSync(join(exported, 'dist')), false, folder);
    execFileSync(process.execPath, ['build.mjs'], { cwd: exported, stdio: 'pipe' });
    const rebuilt = checkPackage(exported);
    assert.equal(rebuilt.id, original.id);
    assert.equal(rebuilt.files, original.files);
    assert.equal(rebuilt.version, original.version);
  }
});
