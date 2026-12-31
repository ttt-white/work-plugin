import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { renderIcon } from '../../host/icons.mjs';
import tailwind from '@tailwindcss/vite';
import { chromium, webkit } from 'playwright';
const plugin = resolve(import.meta.dirname, '../..');
const host = resolve(process.env.WORK_ROOT || join(plugin, '../../应用/chat'));
const dist = join(plugin, 'dist'),
  check = join(plugin, '.artifacts/checks');
const manifest = JSON.parse(readFileSync(join(dist, 'work-plugin.json'), 'utf8'));
const panel = manifest.contributes.panels.find((item) => item.id === manifest.leftSidebar[0].panel);
assert.equal(panel.icon, 'test-web');
const icon = panel.icon + '.svg',
  svg = readFileSync(join(plugin, 'src', icon), 'utf8');
assert.equal(readFileSync(join(host, 'src/chat/icons', icon), 'utf8'), svg);
assert.equal(readFileSync(join(dist, icon), 'utf8'), svg);
assert.doesNotMatch(svg, /<(script|image|style|foreignObject|text)|\bhref\s*=|\bon\w+=/i);
mkdirSync(check, { recursive: true });
const entry = join(host, 'src/chat/plugins/web-brand-check.tsx');
const result = await build({
  root: host,
  configFile: false,
  envDir: false,
  publicDir: false,
  logLevel: 'error',
  resolve: { alias: { '@': join(host, 'src') } },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    tailwind(),
    {
      name: 'preview-work-web-icon',
      resolveId(id) {
        if (id === entry) return entry;
      },
      load(id) {
        if (id !== entry) return;
        return `import {createRoot} from 'react-dom/client';
 import {resolvePanelIcon,PanelIcon} from './appearance/icons';
 import {PluginMark} from './market/market-artwork';
 import '../../styles/index.css';
 const name=${JSON.stringify(panel.icon)}, Icon=resolvePanelIcon(name);
 const items=[{kind:'panels',icon:name}];
 const listing=(listed)=>({types:['panel'],categories:['panels'],palettes:[],row:{release:{manifest:listed?{listing:{contributes:items},items:[]}:{items}}}});
 createRoot(document.querySelector('main')).render(['light','dark'].map(theme=><section key={theme} className={theme}>
   <PluginMark entry={listing(false)} large/>
   <header><strong>${manifest.name}</strong><span>test-web</span></header>
   <span className="app-rail-button" data-active="true"><Icon/></span>
   <span className="app-right-activity-icon"><PanelIcon name={name} manifest={{items}}/></span>
   <Icon size={20}/><Icon size={24}/><Icon size={32}/><PluginMark entry={listing(true)}/>
 </section>));`;
      },
    },
  ],
  build: { write: false, lib: { entry, name: 'WebIcon', formats: ['iife'] } },
});
const { output } = Array.isArray(result) ? result[0] : result;
const js = output.find((f) => f.type === 'chunk').code,
  css = output.find((f) => f.fileName.endsWith('.css')).source;
for (const engine of [chromium, webkit])
  test(engine.name() + ' · Work 菜单、侧栏、市场及详情使用同一个矢量图标', async (t) => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 580, height: 260 }, deviceScaleFactor: 2, locale: 'zh-CN' });
    page.setDefaultTimeout(5000);
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));
    await page.route('**/*', (route) => {
      issues.push('unexpected network');
      return route.abort();
    });
    await page.setContent('<!doctype html><meta charset=utf-8><main></main>');
    await page.addStyleTag({ content: css });
    await page.addStyleTag({
      content: `body{margin:0}section{display:flex;align-items:center;justify-content:space-between;gap:12px;height:130px;padding:0 26px;color:var(--foreground);background:var(--background);--background:#fff;--foreground:#18181b}section.dark{--background:#18181b;--foreground:#fafafa}header{margin-right:14px;display:grid;gap:4px}strong{font:600 16px/1.4 system-ui}header span{opacity:.68;font:13px/1.4 system-ui}`,
    });
    await page.addScriptTag({ content: js });
    const marks = page.locator('svg[data-brand="test-web"][aria-hidden="true"]');
    await marks.first().waitFor();
    const sizes = await marks.evaluateAll((items) =>
      items.map((icon) => {
        const { width, height } = icon.getBoundingClientRect();
        return width === height ? width : 0;
      }),
    );
    const expected = [80, 16, 16, 20, 24, 32, 36];
    assert.deepEqual(sizes, [...expected, ...expected]);
    const refs = await marks.locator('image').evaluateAll((images) => images.map((item) => item.href.baseVal));
    assert.equal(refs.length, sizes.length);
    assert.equal(new Set(refs).size, 1);
    assert.match(refs[0], /^data:image\/svg\+xml/);
    await renderIcon(page, refs[0], engine === chromium);
    await page.screenshot({ path: join(check, 'icon-' + engine.name() + '.png') });
    assert.deepEqual(issues, []);
  });
