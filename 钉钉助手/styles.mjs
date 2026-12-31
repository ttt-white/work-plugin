// Build a self-contained browser bundle. Work only loads local assets in the
// verified snapshot, and never resolves dependencies from a user's workspace.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';
import { checkUI, fingerprint, uiEntries } from './check-ui.mjs';

const root = import.meta.dirname;
await checkUI();
const entries = uiEntries();
if (!entries.length) throw new Error('请为 src/ 下的 HTML 入口添加同名 ui/*.tsx 文件');
const assets = new Map();
const licenses = new Set();
for (const name of entries) {
  const file = basename(name);
  const result = await build({
    root,
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: 'warn',
    plugins: [tailwindcss()],
    resolve: { alias: { '@': join(root, 'ui') } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      target: 'es2022',
      rolldownOptions: {
        onwarn(warning, warn) {
          // This is always a client bundle. RSC boundaries are unnecessary.
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')) return;
          warn(warning);
        },
      },
      lib: {
        entry: join(root, 'ui/' + name + '.tsx'),
        name: 'WorkPanel',
        formats: ['iife'],
        fileName: () => file + '.js',
        cssFileName: file,
      },
      license: { fileName: 'THIRD-PARTY.md' },
      write: false,
    },
  });
  const output = Array.isArray(result) ? result.flatMap((r) => r.output) : result.output;
  const expected = [file + '.js', file + '.css', 'THIRD-PARTY.md'];
  if (output.length !== expected.length || !expected.every((name) => output.some((file) => file.fileName === name))) {
    throw new Error(
      name + ' 构建应仅生成内联依赖的 JS、CSS 与许可文件，实际输出 ' + output.map((file) => file.fileName).join(', '),
    );
  }
  for (const asset of output) {
    if (asset.fileName === 'THIRD-PARTY.md') {
      for (const block of Buffer.from(asset.source)
        .toString()
        .split(/\n(?=## )/))
        licenses.add(block.trim());
    } else
      assets.set(
        'src/' + name + (asset.type === 'chunk' ? '.js' : '.css'),
        asset.type === 'chunk' ? asset.code : asset.source,
      );
  }
}
const manifest = JSON.parse(readFileSync(join(root, 'src/work-plugin.json'), 'utf8'));
if (manifest.execution === 'trusted-worker') {
  const { bundleWorker } = await import('./worker/bundle.mjs');
  const worker = await bundleWorker(root);
  for (const [path, data] of worker.assets) assets.set('src/' + path, data);
  if (worker.notices) licenses.add(worker.notices);
}
// Publish only after all entries succeed, so a broken page won't replace
// a working panel while Work is watching the development directory.
function publish(path, content) {
  const target = join(root, path);
  try {
    if (readFileSync(target).equals(Buffer.from(content))) return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
for (const [path, content] of assets) publish(path, content);
if (manifest.execution === 'trusted-worker') {
  const { supportedTargets, packageTarget } = await import('./worker/runtime-files.mjs');
  const current = packageTarget();
  for (const target of supportedTargets) {
    rmSync(join(root, 'src/bin/' + target + '.gz'), { force: true });
    if (target !== current) rmSync(join(root, 'src/bin/' + target + '.br'), { force: true });
  }
}
publish('src/THIRD-PARTY.md', [...licenses].join('\n\n'));
publish('ui-build.json', JSON.stringify({ fingerprint: fingerprint() }) + '\n');
console.log('已构建离线资源', [...entries, manifest.main].filter(Boolean).join('、'));
