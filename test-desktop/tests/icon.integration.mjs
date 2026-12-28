// Render Work's actual icon resolver, marketplace components and shell styles offline.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { chromium, webkit } from 'playwright';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '..');
const host = resolve(process.env.WORK_ROOT || join(root, '../../应用/chat'));
const dir = join(root, 'dist/test-desktop');
const checks = join(root, 'dist/previews');
const manifest = JSON.parse(readFileSync(join(dir, 'work-plugin.json'), 'utf8'));
const panel = manifest.contributes.panels.find((p) => p.id === manifest.leftSidebar[0].panel);
assert.equal(panel.icon, 'test-desktop');
const icon = panel.icon + '.svg';
const master = readFileSync(join(root, 'src', icon));
for (const path of [dir, join(root, 'dist/editor/test-desktop'), join(host, 'src/chat/icons')]) {
  assert.deepEqual(readFileSync(join(path, icon)), master);
}
mkdirSync(checks, { recursive: true });

const entry = join(host, 'src/chat/plugins/test-desktop-icon-check.tsx');
const result = await build({
  root: host,
  configFile: false,
  envDir: false,
  publicDir: false,
  logLevel: 'error',
  resolve: { alias: { '@': join(host, 'src') } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  plugins: [
    tailwindcss(),
    {
      name: 'desktop-icon-check',
      resolveId(id) {
        if (id === entry) return id;
      },
      load(id) {
        if (id !== entry) return;
        return `
        import { createRoot } from 'react-dom/client';
        import { resolvePanelIcon, PanelIcon } from './icons';
        import { PluginMark } from './market-artwork';
        import '../../styles/index.css';
        const name = ${JSON.stringify(panel.icon)};
        const title = ${JSON.stringify(manifest.name)};
        const Icon = resolvePanelIcon(name);
        const items = [{kind:'panels', icon:name}];
        const entry = manifest => ({ row:{release:{manifest}}, categories:['panels'], types:['panel'], palettes:[] });
        createRoot(document.querySelector('main')).render(['light','dark'].map(theme =>
          <section key={theme} className={theme}>
            <div><span className="app-rail-button" data-active="true"><Icon/></span>{title}</div>
            <span className="app-right-activity-icon"><PanelIcon name={name}/></span>
            <Icon size={20}/><Icon size={24}/>
            <PluginMark entry={entry({items:[],listing:{contributes:items}})}/>
            <PluginMark large entry={entry({items})}/>
          </section>));
      `;
      },
    },
  ],
  build: { write: false, lib: { entry, name: 'WorkDesktopIcon', formats: ['iife'] } },
});
const { output } = Array.isArray(result) ? result[0] : result;
const code = output.find((file) => file.type === 'chunk').code;
const styles = output.find((file) => file.fileName.endsWith('.css')).source;
for (const engine of [chromium, webkit]) {
  test(engine.name() + ' · Work 菜单、侧栏、市场列表及详情离线显示专属图标', async (t) => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 520, height: 256 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      if (/^https?:/i.test(req.url())) errors.push(req.url());
    });
    await page.setContent(`<!doctype html><meta charset="utf-8"><main></main>`);
    await page.addStyleTag({ content: styles });
    await page.addStyleTag({
      content: `
      section {display:flex;align-items:center;justify-content:space-between;height:128px;padding:0 30px;
        background:var(--background);color:var(--foreground);--background:#fff;--foreground:#18181b}
      section.dark {--background:#18181b;--foreground:#fafafa}
      section div {display:flex;align-items:center;gap:9px;font-size:14px;font-weight:600}
    `,
    });
    await page.addScriptTag({ content: code });
    const marks = page.locator('svg[data-brand="test-desktop"][aria-hidden="true"]');
    await marks
      .first()
      .waitFor()
      .catch((err) => {
        throw errors.length ? Error(errors.join(' ')) : err;
      });
    const sizes = await marks.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { width, height } = node.getBoundingClientRect();
        return width === height ? width : null;
      }),
    );
    const expected = [16, 16, 20, 24, 36, 80];
    assert.deepEqual(sizes, [...expected, ...expected]);
    const sources = await marks.locator('image').evaluateAll((nodes) => nodes.map((n) => n.href.baseVal));
    assert.equal(sources.length, sizes.length);
    assert.equal(new Set(sources).size, 1);
    assert.match(sources[0], /^data:image\/svg\+xml/);
    const pixels = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      await document.fonts.ready;
      const canvas = document.createElement('canvas');
      canvas.height = canvas.width = 16;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;
      let blue = 0,
        white = 0,
        green = 0;
      for (let p = 0; p < data.length; p += 4) {
        if (data[p + 3] < 200) continue;
        const [r, g, b] = data.slice(p, p + 3);
        if (b > g + 55 && b > r + 80) blue++;
        if (r > 210 && g > 210 && b > 210) white++;
        if (g > r + 90 && g > 125 && b < 200) green++;
      }
      return { blue, white, green, corner: data[3] };
    }, sources[0]);
    assert.equal(pixels.corner, 0);
    assert.ok(pixels.blue >= 60 && pixels.white >= 4 && pixels.green >= 5, JSON.stringify(pixels));
    await page.screenshot({ path: join(checks, 'icon-' + engine.name() + '.png') });
    assert.deepEqual(errors, []);
  });
}
