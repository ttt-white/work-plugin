// Bundle the locked SDK for offline use. No npm install is needed at runtime.
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname, relative, sep } from 'node:path';
const root = import.meta.dirname;
const require = createRequire(import.meta.url);
const read = (path) => readFileSync(path, 'utf8');
const pkg = JSON.parse(read(join(root, 'package.json')));
const files = {};
for (const name of ['playwright', 'playwright-core']) {
  const dir = dirname(require.resolve(name + '/package.json'));
  if (JSON.parse(read(join(dir, 'package.json'))).version !== pkg.devDependencies[name]) throw Error('请安装锁定版本的 ' + name);
  const copy = (path) => { files[name + '/' + path] = read(join(dir, path)); };
  for (const path of ['package.json', 'index.js', 'LICENSE', 'NOTICE', 'ThirdPartyNotices.txt']) copy(path);
  if (name === 'playwright-core') {
    for (const path of ['browsers.json', 'cli.js','lib/bootstrap.js','lib/coreBundle.js','lib/utilsBundle.js','lib/utilsBundle.js.LICENSE','lib/entry/oopBrowserDownload.js']) copy(path);
  } else {
    require('playwright/test');
    for (const file of Object.keys(require.cache)) {
      if (file.startsWith(dir + sep)) copy(relative(dir, file).split(sep).join('/'));
    }
  }
}
// Select Midscene's WASM image backend on every supported platform.
const photon = {
  name: 'portable-midscene',
  setup(ctx) {
    ctx.onLoad({ filter: /[\\/]@midscene[\\/]shared[\\/]dist[\\/]lib[\\/]img[\\/](transform|info|box-select|get-sharp|get-photon)\.js$/ }, ({ path }) => {
      if (path.endsWith('get-photon.js')) return { contents: 'module.exports = async () => require("@cf-wasm/photon");', resolveDir: root };
      if (path.endsWith('get-sharp.js')) return { contents: 'module.exports = null' };
      const source = read(path);
      if (!source.includes('external_utils_js_namespaceObject.ifInNode')) throw Error('请核对 Midscene 图像后端');
      return { contents: source.replaceAll('external_utils_js_namespaceObject.ifInNode', 'false') };
    });
  },
};
const result = await build({
  stdin: { resolveDir: root, contents: 'exports.PlaywrightAgent = require("@midscene/web/playwright/agent").PlaywrightAgent;' },
  bundle: true, write: false, platform: 'node', format: 'cjs', minify: true, keepNames: true, target: 'node22',
  // Midscene's separate TypeScript test runner lazily imports the esbuild CLI.
  // This plugin uses PlaywrightAgent directly and ships no native compiler.
  plugins: [photon], external: ['playwright', 'playwright-core', '@playwright/test', 'esbuild'],
  legalComments: 'eof', metafile: true,
});
files['midscene.cjs'] = result.outputFiles[0].text;
const licenses = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes('node_modules/')) continue;
  const base = input.slice(0, input.lastIndexOf('node_modules/') + 13);
  const name = input.slice(base.length).split('/').slice(0, input[base.length] === '@' ? 2 : 1).join('/');
  if (licenses.has(base + name) || !existsSync(base + name + '/package.json')) continue;
  const dir = base + name;
  const meta = JSON.parse(read(join(dir, 'package.json')));
  const license = readdirSync(dir).find((n) => /^licen[sc]e(\.(md|txt))?$/i.test(n));
  licenses.set(dir, [meta.name, meta.version, meta.license, license && read(join(dir, license))].filter(Boolean).join('\n'));
}
files['THIRD-PARTY-NOTICES.txt'] = [...licenses.values()].sort().join('\n\n');
files['versions.json'] = JSON.stringify({ playwright: pkg.devDependencies.playwright, midscene: pkg.devDependencies['@midscene/web'] });
const encoded = gzipSync(JSON.stringify(Object.fromEntries(Object.entries(files).sort(([a],[b])=>a < b ? -1 : a > b ? 1 : 0))), { level: 9 });
writeFileSync(join(root, 'src/native/engine.gz'), encoded);
console.log('已打包浏览器运行组件', encoded.length, 'bytes');
