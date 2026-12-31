import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('合并清单只使用现有可信 Worker 和 iframe 能力，无 testing 宿主扩展', () => {
  const manifest = JSON.parse(readFileSync(new URL('../dist/work-plugin.json',import.meta.url),'utf8'));
  assert.equal(manifest.execution,'trusted-worker');
  assert.equal(manifest.main,'worker.mjs');
  assert.ok(!manifest.capabilities.some((cap) => cap.startsWith('testing:')));
  assert.equal(manifest.leftSidebar.length,1);
  assert.equal(manifest.contributes.panels.length,1);
});
test('现有 Work 源码通过只读测试 overlay 验证插件安装及现有接口', { timeout:180000 }, () => {
  execFileSync(process.execPath,['tests/integration/work.mjs'],{ cwd:new URL('..',import.meta.url),stdio:'inherit' });
});
