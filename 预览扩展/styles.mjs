// Build a self-contained browser bundle. Work only loads local assets in the
// verified snapshot, and never resolves dependencies from a user's workspace.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { build } from 'vite';
import { offlineOffice } from './offline-office.mjs';
import { checkUI, fingerprint, hasDeclarativeView, reactEntries, uiEntries } from './check-ui.mjs';

const root = import.meta.dirname;
await checkUI();
const entries = [
  ...uiEntries().map((name) => ({ name, path: name + '.html', react: false })),
  ...reactEntries().map((path) => ({ name: path.replace(/\.m?js$/, ''), path, react: true })),
];
if (!entries.length && !hasDeclarativeView()) throw new Error('请为 HTML 或 React 入口添加同名 ui/*.tsx 文件');
const globals = {
  react: 'React',
  'react-dom': 'ReactDOM',
  'react/jsx-runtime': 'jsxRuntime',
  // Host menus and plugin dialogs need one focus/dismissal stack. Otherwise
  // independent Radix copies both consume Escape and restore body pointer locks.
  '@radix-ui/react-focus-scope': 'ReactDOM.WorkFocusScope',
  '@radix-ui/react-dismissable-layer': 'ReactDOM.WorkDismissableLayer',
};
const assets = new Map();
const licenses = new Set();
for (const { name, path, react } of entries) {
  const file = basename(name);
  const result = await build({
    root,
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: 'warn',
    worker: {
      format: 'iife',
      plugins: () => [{
        name: 'work-inline-jxl', enforce: 'pre',
        resolveId(id) { if (id === 'virtual:jxl-decoder') return '\0' + id; },
        load(id) {
          if (id !== '\0virtual:jxl-decoder') return;
          const path = new URL(import.meta.resolve('@jsquash/jxl/codec/dec/jxl_dec.wasm'));
          return 'export default ' + JSON.stringify(readFileSync(path).toString('base64'));
        },
        transform(code, id) {
          if (id.endsWith('jxl_dec.js')) return code.replace('new URL("jxl_dec.wasm",import.meta.url).href', '"jxl_dec.wasm"');
        },
      }],
    },
    plugins: [
      offlineOffice(name),
      tailwindcss(),
      react && {
        name: 'work-host-react',
        enforce: 'pre',
        resolveId(id) {
          if (id === 'react-dom/client') throw new Error('React 入口请默认导出组件，由宿主挂载，无需 createRoot');
        },
      },
    ],
    resolve: { alias: { '@': join(root, 'ui') } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      target: 'es2022',
      rolldownOptions: {
        output: { codeSplitting: false },
        ...(react && {
          external: Object.keys(globals),
          output: { globals, exports: 'named' },
        }),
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
  const expected = [file + '.js', 'THIRD-PARTY.md'];
  const css = output.find((file) => file.fileName.endsWith('.css'));
  if (!react || css) expected.push(file + '.css');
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
    } else if (react) {
      if (asset.type !== 'chunk') continue;
      // One factory per instance. The plugin receives the host's actual React
      // dispatcher and JSX runtime, without dependencies on window globals.
      if (!asset.exports.includes('default')) throw new Error(name + ' 需要默认导出 React 组件');
      const styles = JSON.stringify(css ? Buffer.from(css.source).toString() : '');
      assets.set(
        'src/' + path,
        'export default function({React,ReactDOM,jsxRuntime}){\n' +
          asset.code +
          '\nreturn {Component: WorkPanel.default, css: ' +
          styles +
          '};\n}\n',
      );
    } else if (asset.type === 'chunk') {
      assets.set('src/' + name + '.js', pack(asset.code));
    } else {
      const key = 'src/preview.css';
      if (assets.has(key) && !Buffer.from(assets.get(key)).equals(Buffer.from(asset.source)))
        throw new Error('预览入口必须共用 preview.css');
      assets.set(key, asset.source);
    }
  }
}
// The host inlines scripts in srcdoc. A single gzip payload keeps NULs and
// literal HTML comment/script delimiters out of the HTML tokenizer. Only the
// selected entry is decompressed, without eval(), fetch(), or a service worker.
function pack(code) {
  const data = gzipSync(code, { level: 9 }).toString('base64');
  return '(' + unpack.toString() + ')(' + JSON.stringify(data) + ');';
}
async function unpack(data) {
  try {
    let bytes;
    if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(data);
    else {
      const raw = atob(data);
      bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const script = document.createElement('script');
    script.textContent = await new Response(stream).text();
    document.head.appendChild(script);
    script.remove();
  } catch {
    window.work.preview.fail('预览器无法解压，请升级系统 WebView 或重新安装预览扩展');
  }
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
// Vite's license report covers the main entry graph. The worker graphs and
// the Rust sidecars are separate builds; include their own license texts too.
const require = createRequire(import.meta.url);
for (const [name, parent] of [
  ['ag-psd'], ['base64-js', 'ag-psd'], ['pako', 'ag-psd'], ['tiff'],
  ['fflate', 'tiff'], ['iobuffer', 'tiff'], ['heic-to'], ['@jsquash/jxl'],
]) {
  const from = parent ? createRequire(import.meta.resolve(parent)) : require;
  const folder = from.resolve.paths(name).map(p => join(p, name)).find(p => existsSync(join(p, 'package.json')));
  if (!folder) throw new Error('未找到解码器许可：' + name);
  const pkg = JSON.parse(readFileSync(join(folder, 'package.json')));
  const license = readFileSync(join(folder, 'LICENSE'), 'utf8');
  licenses.add('## ' + name + ' - ' + pkg.version + ' (' + pkg.license + ')\n\n' + license);
}
for (const name of ['@silurus/ooxml', '@silurus/ooxml-legacy-office']) {
  licenses.add('## ' + name + ' — bundled WASM notices\n\n' + readFileSync(join(root, 'node_modules', name, 'THIRD_PARTY_NOTICES.md'), 'utf8'));
}
licenses.add('## Decoder sources\n\n' +
  'HEIF: https://github.com/hoppergee/heic-to (CSP build, LGPL-3.0-or-later), https://github.com/strukturag/libheif.\n\n' +
  'JPEG XL: https://github.com/jamsinclair/jSquash, https://github.com/libjxl/libjxl.\n\n' +
  'Media: https://github.com/Vanilagy/mediabunny (MPL-2.0).\n\n' +
  'Office: https://github.com/yukiyokotani/office-open-xml-viewer (adapted for offline workers).\n');
publish('src/THIRD-PARTY.md', [...licenses].join('\n\n') + '\n');
publish('ui-build.json', JSON.stringify({ fingerprint: fingerprint() }) + '\n');
console.log('已构建离线 shadcn 界面', entries.map(({ path }) => path).join('、'));
