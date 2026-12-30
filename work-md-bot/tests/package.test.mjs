import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { runtimeFiles, targets } from '../worker/runtime-files.mjs';
import { reactEntries } from '../check-ui.mjs';

const root = join(import.meta.dirname, '..');
const source = join(root, 'src');
const work = JSON.parse(readFileSync(join(source, 'work-plugin.json'), 'utf8'));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('通用安装包保留六个平台的服务，解压后与清单中的程序摘要一致', () => {
  const hashes = JSON.parse(readFileSync(join(source, 'bin/checksums.json'), 'utf8'));
  assert.deepEqual(Object.keys(hashes), targets);
  for (const target of targets) {
    const bytes = readFileSync(join(source, 'bin', target + '.br'));
    assert.equal(digest(brotliDecompressSync(bytes, { maxOutputLength: 32 << 20 })), hashes[target]);
  }
});

test('安装包只包含已声明的界面和资源，封面及截图摘要有效', () => {
  assert.deepEqual(reactEntries(), ['messages.react.js']);
  const expected = [...runtimeFiles(work, version)].sort();
  for (const dir of [source, join(root, 'dist/work-md-bot')]) {
    const files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/'))
      .sort();
    assert.deepEqual(files, expected);
    for (const path of expected) assert.deepEqual(readFileSync(join(dir, path)), readFileSync(join(source, path)));
  }
  for (const image of [work.cover, ...work.screenshots].filter(Boolean))
    assert.equal(digest(readFileSync(join(source, image.path))), image.sha256);
});
