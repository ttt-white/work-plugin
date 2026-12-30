// Build a self-contained browser bundle. Work only loads local assets in the
// verified snapshot, and never resolves dependencies from a user's workspace.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';
import { checkUI, fingerprint, hasDeclarativeView, reactEntries, uiEntries } from './check-ui.mjs';

const root = import.meta.dirname;
await checkUI();
const entries = [
  ...uiEntries().map((name) => ({ name, path: name + '.html', react: false })),
  ...reactEntries().map((path) => ({ name: path.replace(/\.m?js$/, ''), path, react: true })),
];
if (!entries.length && !hasDeclarativeView()) throw new Error('请为 HTML 或 React 入口添加同名 ui/*.tsx 文件');
const manifest = JSON.parse(readFileSync(join(root, 'src/work-plugin.json'), 'utf8'));
const minimum = /(?:>=|\^)\s*(\d+)\.(\d+)/.exec(manifest.engines?.work ?? '');
const sharedLayers = minimum && (Number(minimum[1]) > 1 || (Number(minimum[1]) === 1 && Number(minimum[2]) >= 11));
const globals = {
  react: 'React',
  'react-dom': 'ReactDOM',
  'react/jsx-runtime': 'jsxRuntime',
  // Host menus and plugin dialogs need one focus/dismissal stack. Otherwise
  // independent Radix copies both consume Escape and restore body pointer locks.
  ...(sharedLayers && {
    '@radix-ui/react-focus-scope': 'ReactDOM.WorkFocusScope',
    '@radix-ui/react-dismissable-layer': 'ReactDOM.WorkDismissableLayer',
  }),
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
    plugins: [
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
    } else
      assets.set('src/' + name + (asset.type === 'chunk' ? '.js' : '.css'), asset.type === 'chunk' ? asset.code : asset.source);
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
for (const { path, react } of entries) {
  if (!react) continue;
  const alternate = path.endsWith('.mjs') ? path.slice(0, -4) + '.js' : path.slice(0, -3) + '.mjs';
  if (!entries.some((entry) => entry.path === alternate)) rmSync(join(root, 'src', alternate), { force: true });
}
if (entries.length) publish('src/THIRD-PARTY.md', [...licenses].join('\n\n') + '\n');
publish('ui-build.json', JSON.stringify({ fingerprint: fingerprint() }) + '\n');
console.log('已构建离线 shadcn 界面', entries.map(({ path }) => path).join('、'));
