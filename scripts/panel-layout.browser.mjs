import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { plugins, root } from './build.mjs';

// Render every independently bundled copy with its own plugin stylesheet.
// Check computed geometry so local CSS cannot silently undo the panel layout.
const { chromium, webkit } = createRequire(join(root, '钉钉助手/package.json'))('playwright');
const output = join(root, '.artifacts/panel-unification');
mkdirSync(output, { recursive: true });
const browsers = await Promise.all([chromium.launch(), webkit.launch()]);
let checks = 0;
try {
  for (const plugin of plugins.filter(p => !process.argv[2] || p === process.argv[2])) {
    const dir = join(root, plugin);
    const require = createRequire(join(dir, 'package.json'));
    const { build } = await import(pathToFileURL(require.resolve('vite')));
    const entry = join(dir, '.panel-preview.tsx');
    const source = `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { Button } from '@/components/ui/button';
      import { SheetTrigger } from '@/components/ui/sheet';
      import { TooltipProvider } from '@/components/ui/tooltip';
      import { Panel, PanelContent, PanelHeader, PanelTitle, PanelDescription, PanelBody, PanelFooter, PanelSurface, PanelToolbar, PanelHeading } from '@/panel-layout';
      import '${plugin === '钉钉助手' ? '@/panel.css' : '@/theme.css'}';
      function Preview() {
        const [open, setOpen] = useState(false);
        const [wide, setWide] = useState(false);
        const body = <PanelBody><section style={{minHeight: 1600, overflowWrap: 'anywhere'}}>长内容与长路径 /project/documentation/业务规则/文档.md</section></PanelBody>;
        const footer = <PanelFooter><Button variant="outline" onClick={()=>setOpen(false)}>取消</Button><Button>保存修改</Button></PanelFooter>;
        return <Panel open={open} onOpenChange={setOpen}><PanelSurface><PanelToolbar><PanelHeading>插件面板</PanelHeading>
          <Button size="toolbar" variant="ghost" aria-pressed={wide} onClick={()=>setWide(!wide)}>并排对照</Button>
          <SheetTrigger asChild><Button aria-label="打开编辑" size="icon-toolbar">＋</Button></SheetTrigger></PanelToolbar>{body}{footer}</PanelSurface>
          <PanelContent wide={wide}><PanelHeader><PanelTitle>编辑设置</PanelTitle><PanelDescription>核对资料与设置</PanelDescription></PanelHeader>{body}{footer}</PanelContent></Panel>;
      }
      createRoot(document.getElementById('root')).render(<TooltipProvider><Preview/></TooltipProvider>);
    `;
    const result = await build({
      root: dir, configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
      resolve: { alias: { '@': join(dir, 'ui') } },
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      plugins: [(await import(pathToFileURL(require.resolve('@tailwindcss/vite')))).default(), {
        name: 'panel-preview', resolveId: id => id === entry ? id : undefined,
        load: id => id === entry ? source : undefined,
      }],
      build: { write: false, lib: { entry, name: 'PanelPreview', formats: ['iife'] } },
    });
    const assets = Array.isArray(result) ? result.flatMap(r => r.output) : result.output;
    const css = assets.filter(a => a.fileName.endsWith('.css')).map(a => a.source).join('\n');
    const js = assets.find(a => a.type === 'chunk').code.replaceAll('</script', '<\/script');
    for (let engine = 0; engine < browsers.length; engine++) {
      const page = await browsers[engine].newPage({ reducedMotion: 'reduce' });
      page.on('pageerror',error=>console.error(plugin,engine,error));
      try {
        for (const scheme of ['light', 'dark']) for (const width of [320, 560, 1280]) {
          await page.setViewportSize({ width, height: 720 });
          const background = scheme === 'light' ? '#ffffff' : '#18181b';
          await page.setContent(`<html class="${scheme}" style="color-scheme:${scheme};--work-background:${background};--work-foreground:${scheme === 'light' ? '#18181b' : '#fafafa'}"><head><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`);
          await page.locator('[data-panel-heading]').waitFor({timeout:5000});
          for (const kind of ['sidebar', 'drawer', 'wide']) {
            if (kind === 'wide') await page.getByRole('button', { name: '并排对照' }).click();
            if (kind !== 'sidebar') await page.getByRole('button', { name: '打开编辑' }).click();
            const panel = page.locator('[data-panel-surface=' + (kind === 'sidebar' ? 'sidebar' : 'drawer') + ']');
            await panel.evaluate(async el => { await Promise.allSettled(el.getAnimations().map(a => a.finished)); });
            const geometry = await panel.evaluate(el => {
              const header = el.querySelector('[data-panel-header]'), body = el.querySelector('[data-panel-body]'), footer = el.querySelector('[data-panel-footer]');
              const title = header.querySelector('[data-panel-heading],[data-slot=sheet-title]');
              const css = getComputedStyle;
              return { width: Math.round(el.getBoundingClientRect().width), right: Math.round(el.getBoundingClientRect().right), height: Math.round(el.getBoundingClientRect().height), header: [css(header).paddingLeft, css(header).paddingRight], body: css(body).paddingLeft, footer: css(footer).paddingRight, title: [css(title).fontSize, css(title).fontWeight], overflow: el.scrollWidth > el.clientWidth + 1, background: css(el).backgroundColor };
            });
            const label = [plugin, engine, scheme, width, kind].join(' ');
            assert.equal(geometry.width, kind === 'sidebar' || width < 640 ? width : Math.min(width, kind === 'wide' ? 800 : 560), label);
            assert.equal(geometry.right, width, label);
            assert.equal(geometry.height, 720, label);
            assert.deepEqual(geometry.header, ['20px', '20px'], label);
            assert.equal(geometry.body, '20px', label);
            assert.equal(geometry.footer, '20px', label);
            assert.deepEqual(geometry.title, ['14px', '600'], label);
            assert.equal(geometry.overflow, false, label);
            assert.equal(geometry.background, scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(24, 24, 27)', label);
            const header = await panel.locator('[data-panel-header]').boundingBox(), footer = await panel.locator('[data-panel-footer]').boundingBox();
            await panel.locator('[data-panel-body]').evaluate(el => { el.scrollTop = 1000; });
            assert.deepEqual(await panel.locator('[data-panel-header]').boundingBox(), header, label);
            assert.deepEqual(await panel.locator('[data-panel-footer]').boundingBox(), footer, label);
            checks++;
            if (engine === 0 && width === 320) await page.screenshot({ path: join(output, plugin + '-' + scheme + '-' + kind + '.png') });
            if (kind !== 'sidebar') {
              await page.keyboard.press('Escape');
              await panel.waitFor({ state: 'hidden' });
              await page.locator('[aria-label=打开编辑]:focus').waitFor();
            }
          }
        }
      } finally { await page.close(); }
    }
    console.log(plugin + '：侧栏与抽屉在 Chromium / WebKit、明暗主题及 3 种宽度下通过');
  }
  console.log('通过 ' + checks + ' 项面板布局校验');
} finally { await Promise.all(browsers.map(b => b.close())); }
