// Development only. The distributable under dist contains no host double.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fixture, methods, installApi, sampleCode } from '../fixture.mjs';
import { frameDocument, read } from '../sandbox.mjs';

export function previewDocument({ dark = false, previewOnly = false } = {}) {
  const theme = dark ? 'dark' : 'light';
  const available = methods.filter(
    (name) =>
      !['directory.select', 'directory.list', 'work.openTask', 'work.openPage'].includes(name) &&
      (!previewOnly || name !== 'plugin.request'),
  );
  const init = [
    'const methods=' + JSON.stringify(available) + ',sampleCode=' + JSON.stringify(sampleCode) + ';',
    'const demo=(' + fixture + ')({displayName:"本地演示"});',
    'const installed=(' + installApi + ')("page",methods,(method,params)=>demo.call(method,params));',
    'window.work=installed.api;demo.subscribe(installed.emit);',
  ].join('\n');
  const inner = frameDocument('page', theme, init).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const icon = Buffer.from(read('test-trial.svg')).toString('base64');
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI 测试助手 · 本地演示</title>' +
    `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${icon}">` +
    '<style>html{color-scheme:' +
    theme +
    '}body{margin:0;display:flex;flex-direction:column;height:100dvh;font:12px/1.6 system-ui}header{padding:5px 12px;text-align:center;background:color-mix(in srgb,CanvasText 5%,Canvas)}iframe{border:0;width:100%;flex:1}</style></head><body>' +
    '<header>开发预览 · 使用模拟数据，不访问目标网页或模型。刷新后重置。</header><iframe title="AI 测试助手" sandbox="allow-scripts" srcdoc="' +
    inner +
    '"></iframe></body></html>'
  );
}
export function previewServer() {
  const page = readFileSync(new URL('todo.html', import.meta.url));
  return createServer((req, res) => {
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (pathname === '/' || pathname === '/todo.html') res.end(page);
    else if (pathname === '/plugin')
      res.end(previewDocument({ dark: searchParams.has('dark'), previewOnly: searchParams.has('previewOnly') }));
    else res.writeHead(404).end();
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--offline')) {
    mkdirSync(new URL('../../.artifacts/', import.meta.url), { recursive: true });
    writeFileSync(new URL('../../.artifacts/preview.html', import.meta.url), previewDocument());
    console.log('已生成本地演示 .artifacts/preview.html');
  } else {
    const port = Number(process.env.PORT || 4173);
    previewServer().listen(port, '127.0.0.1', () => {
      console.log('插件演示  http://127.0.0.1:' + port + '/plugin');
      console.log('待办示例  http://127.0.0.1:' + port + '/');
    });
  }
}
