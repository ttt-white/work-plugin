import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { plugins, root } from './build.mjs';

// In-memory fixtures use each plugin's own bundle. No SDK or user data is accessed.
const filters = process.argv.slice(2);
for (const plugin of filters) assert.ok(plugins.includes(plugin), '未知插件：' + plugin);
const selected = plugins.filter(plugin => !filters.length || filters.includes(plugin));
const { chromium, webkit } = createRequire(join(root, '钉钉助手/package.json'))('playwright');
const output = join(root, '.artifacts/ui-unification');
mkdirSync(output, { recursive: true });
const browsers = await Promise.all([chromium.launch(), webkit.launch()]);
const results = [];
const palettes = {
  light: { background: '#f4f7fb', foreground: '#203147', muted: '#e3eaf4', faint: '#405774', ring: '#6345b1', success: '#17643f', warning: '#75520d', danger: '#a5293b' },
  dark: { background: '#172432', foreground: '#e5edf5', muted: '#31445b', faint: '#b0c0d3', ring: '#c0a5ff', success: '#7fe0b0', warning: '#f6d17b', danger: '#ffacb8' },
};
const rgb = hex => 'rgb(' + [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';

try {
  for (const plugin of selected) {
    const dir = join(root, plugin);
    const require = createRequire(join(dir, 'package.json'));
    const { build } = await import(pathToFileURL(require.resolve('vite')));
    const entry = join(dir, '.plugin-ui-preview.tsx');
    const hasCommand = existsSync(join(dir, 'ui/components/ui/command.tsx'));
    const hasProgress = existsSync(join(dir, 'ui/components/ui/progress.tsx'));
    const source = `
      import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {SearchField} from '@/components/ui/search-field';
      import {EmptyState} from '@/components/ui/empty-state';
      import {StatusBadge} from '@/components/ui/status-badge';
      import {Button} from '@/components/ui/button';
      import {TooltipProvider} from '@/components/ui/tooltip';
      import {SheetTrigger} from '@/components/ui/sheet';
      import {Panel,PanelContent,PanelHeader,PanelTitle,PanelBody} from '@/panel-layout';
      import {FolderSearch, CheckCircle2, CircleAlert, LoaderCircle} from 'lucide-react';
      ${hasCommand ? "import {Command,CommandInput,CommandList,CommandItem} from '@/components/ui/command';" : ''}
      ${hasProgress ? "import {Progress} from '@/components/ui/progress';" : ''}
      import '@/theme.css';
      function Preview(){
        const [value,setValue]=useState('');
        const [searches,setSearches]=useState(0);
        const [escapes,setEscapes]=useState(0);
        const [created,setCreated]=useState(0);
        const [choice,setChoice]=useState('尚未选择');
        const [panelOpen,setPanelOpen]=useState(false);
        const [panelValue,setPanelValue]=useState('');
        return <main data-fixture className="mx-auto flex min-w-0 max-w-3xl flex-col gap-5 p-5 text-foreground" onKeyDown={event=>{if(event.key==='Escape')setEscapes(n=>n+1);}}>
          <SearchField label="搜索资料" value={value} change={setValue} shortcut="⌘ K" onSearch={()=>setSearches(n=>n+1)}/>
          <div className="flex min-w-0 flex-wrap gap-2 text-xs text-muted-foreground"><span data-fixture-value>{value||'空'}</span><span data-searches>{searches}</span><span data-escapes>{escapes}</span></div>
          <div className="flex min-w-0 flex-wrap gap-2">
            <StatusBadge label="已完成" tone="success" icon={<CheckCircle2/>}/>
            <StatusBadge label="待核对" tone="warning" icon={<CircleAlert/>}/>
            <StatusBadge label="执行中" tone="active" icon={<LoaderCircle/>}/>
          </div>
          <EmptyState icon={<FolderSearch/>} title={'尚无资料 · '+ '这是一段很长的中文标题'.repeat(7)} description={'/workspace/业务文档/'+ 'an_unbroken_document_path_'.repeat(16)+'.md'} action={<Button variant="outline" onClick={()=>setCreated(n=>n+1)}>添加资料</Button>}/>
          <span data-created>{created}</span>
          <SearchField label="只读搜索" value="只读资料" change={()=>{throw new Error('只读搜索不应改变');}} readOnly/>
          <SearchField label="停用搜索" value="停用资料" change={()=>{throw new Error('停用搜索不应改变');}} disabled/>
          ${hasProgress ? '<Progress value={67} variant="success" aria-label="资料核对进度"/>' : ''}
          ${hasCommand ? '<Command label="资料候选" shouldFilter={false} density="workspace"><CommandInput aria-label="搜索候选"/><CommandList><CommandItem value="中文候选" onSelect={setChoice}>中文候选</CommandItem><CommandItem value="英文记录" onSelect={setChoice}>英文记录</CommandItem></CommandList></Command>' : ''}
          <span data-choice>{choice}</span>
          <Panel open={panelOpen} onOpenChange={setPanelOpen}>
            <SheetTrigger asChild><Button variant="outline">打开搜索面板</Button></SheetTrigger>
            <PanelContent><PanelHeader><PanelTitle>搜索资料面板</PanelTitle></PanelHeader><PanelBody>
              <SearchField label="面板搜索" value={panelValue} change={setPanelValue}/>
            </PanelBody></PanelContent>
          </Panel>
        </main>;
      }
      createRoot(document.getElementById('root')).render(<TooltipProvider><Preview/></TooltipProvider>);
    `;
    const result = await build({
      root: dir, configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
      resolve: { alias: { '@': join(dir, 'ui') } },
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      plugins: [(await import(pathToFileURL(require.resolve('@tailwindcss/vite')))).default(), {
        name: 'plugin-ui-preview', resolveId: id => id === entry ? id : undefined,
        load: id => id === entry ? source : undefined,
      }],
      build: { write: false, lib: { entry, name: 'PluginUIPreview', formats: ['iife'] } },
    });
    const assets = Array.isArray(result) ? result.flatMap(result => result.output) : result.output;
    const css = assets.filter(asset => asset.fileName.endsWith('.css')).map(asset => asset.source).join('\n');
    const js = assets.find(asset => asset.type === 'chunk').code.replaceAll('</script', '<\\/script');
    for (let index = 0; index < browsers.length; index++) {
      const engine = ['chromium', 'webkit'][index];
      const page = await browsers[index].newPage({ reducedMotion: 'reduce' });
      const errors = [];
      let scenario = 'initial';
      page.on('pageerror', error => errors.push(error.message));
      await page.route(/^https?:/, route => route.abort('blockedbyclient'));
      try {
        for (const scheme of ['light', 'dark']) for (const width of [320, 560, 1280]) {
          const label = [plugin, engine, scheme, width].join(' ');
          scenario = scheme + '-' + width;
          const palette = palettes[scheme];
          const style = Object.entries({
            background: palette.background, foreground: palette.foreground, card: palette.background,
            'card-foreground': palette.foreground, popover: palette.background, 'popover-foreground': palette.foreground,
            primary: palette.foreground, 'primary-foreground': palette.background, secondary: palette.muted,
            'secondary-foreground': palette.foreground, muted: palette.muted, 'muted-foreground': palette.faint,
            accent: palette.muted, 'accent-foreground': palette.foreground, border: palette.faint, input: palette.faint,
            ring: palette.ring, 'status-success': palette.success, 'status-warning': palette.warning,
            'status-warning-text': palette.warning, destructive: palette.danger,
          }).map(([key, value]) => '--work-' + key + ':' + value).join(';');
          await page.setViewportSize({ width, height: 1000 });
          await page.setContent('<html class="' + scheme + '" style="color-scheme:' + scheme + ';' + style + '"><head><style>' + css + '</style></head><body><span tabindex="-1" data-tab-start></span><div id="root"></div><script>' + js + '</script></body></html>');
          const search = page.getByRole('textbox', { name: '搜索资料', exact: true });
          await search.waitFor({ timeout: 5000 });
          await page.locator('[data-tab-start]').focus();
          await page.keyboard.press('Tab');
          assert.equal(await search.evaluate(el => el === document.activeElement), true, label + ' Tab focus');
          const focus = await search.evaluate(el => { const css = getComputedStyle(el); return { visible: el.matches(':focus-visible'), border: css.borderTopColor, shadow: css.boxShadow, outline: css.outlineStyle }; });
          assert.equal(focus.visible, true, label + ' keyboard focus-visible');
          assert.equal(focus.border, rgb(palette.ring), label + ' host focus color');
          assert.ok(focus.shadow !== 'none' || focus.outline !== 'none', label + ' visible focus treatment');
          await search.fill('中文资料');
          assert.equal(await page.locator('[data-fixture-value]').textContent(), '中文资料', label + ' controlled value');
          await page.getByRole('button', { name: '清空搜索', exact: true }).first().click();
          assert.equal(await search.inputValue(), '', label + ' clear');
          assert.equal(await search.evaluate(el => el === document.activeElement), true, label + ' clear restores input focus');
          await search.fill('中文候选');
          await search.dispatchEvent('compositionstart', { data: '中文' });
          await page.keyboard.press('Escape');
          await page.keyboard.press('Enter');
          assert.equal(await search.inputValue(), '中文候选', label + ' IME Escape preserves query');
          assert.equal(await page.locator('[data-searches]').textContent(), '0', label + ' IME Enter does not search');
          assert.equal(await page.locator('[data-escapes]').textContent(), '0', label + ' IME Escape does not dismiss');
          await search.dispatchEvent('compositionend', { data: '中文' });
          await page.keyboard.press('Enter');
          assert.equal(await page.locator('[data-searches]').textContent(), '1', label + ' Enter searches after composition');
          await page.keyboard.press('Escape');
          assert.equal(await search.inputValue(), '', label + ' Escape clears');
          assert.equal(await page.locator('[data-escapes]').textContent(), '0', label + ' clearing Escape consumed');
          await page.keyboard.press('Escape');
          assert.equal(await page.locator('[data-escapes]').textContent(), '1', label + ' empty Escape reaches container');
          assert.equal(await page.getByRole('textbox', { name: '只读搜索' }).getAttribute('readonly'), '', label + ' read only field');
          assert.equal(await page.getByRole('textbox', { name: '停用搜索' }).isDisabled(), true, label + ' disabled field');
          assert.equal(await page.getByRole('textbox', { name: '只读搜索' }).locator('..').getByRole('button').count(), 0, label + ' no read only clear action');
          await page.getByRole('button', { name: '添加资料', exact: true }).click();
          assert.equal(await page.locator('[data-created]').textContent(), '1', label + ' empty state next action');
          for (const [tone, text] of [['success', '已完成'], ['warning', '待核对'], ['active', '执行中']]) {
            const badge = page.locator('[data-status-tone="' + tone + '"]');
            assert.equal((await badge.textContent()).trim(), text, label + ' visible status text');
            assert.equal(await badge.locator('[aria-hidden=true] svg').count(), 1, label + ' decorative status icon');
          }
          const geometry = await page.evaluate(() => {
            const css = getComputedStyle;
            const empty = document.querySelector('[data-empty-state]');
            const title = empty.querySelector('[data-slot=empty-title]');
            const description = empty.querySelector('[data-slot=empty-description]');
            // Resolve CSS color-mix/alpha through the browser, then compare the
            // rendered text with its actual composited surface using WCAG 2.
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            const raster = (color, background = css(document.body).backgroundColor) => {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = background;
              context.fillRect(0, 0, 1, 1);
              context.fillStyle = color;
              context.fillRect(0, 0, 1, 1);
              return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
            };
            const luminance = channels => channels.reduce((sum, value, index) => {
              const channel = value / 255;
              return sum + (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index];
            }, 0);
            const contrast = (text, background) => {
              const surface = raster(background);
              const foreground = raster(text, 'rgb(' + surface.join(',') + ')');
              const a = luminance(surface), b = luminance(foreground);
              return Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 100) / 100;
            };
            const background = css(document.body).backgroundColor;
            const contrasts = {
              text: contrast(css(document.querySelector('[data-fixture]')).color, background),
              secondary: contrast(css(description).color, background),
              ...Object.fromEntries(['success', 'warning', 'active'].map(tone => {
                const badge = css(document.querySelector('[data-status-tone=' + tone + ']'));
                return [tone, contrast(badge.color, badge.backgroundColor)];
              })),
            };
            return {
              overflow: document.documentElement.scrollWidth > innerWidth + 1,
              emptyOverflow: empty.scrollWidth > empty.clientWidth + 1,
              titleOverflow: title.scrollWidth > title.clientWidth + 1,
              descriptionOverflow: description.scrollWidth > description.clientWidth + 1,
              background: css(document.body).backgroundColor, foreground: css(document.querySelector('[data-fixture]')).color,
              faint: css(description).color, success: css(document.querySelector('[data-status-tone=success]')).color,
              reducedMotion: matchMedia('(prefers-reduced-motion:reduce)').matches,
              moving: [...document.querySelectorAll('*')].some(el => { const value = css(el); return value.animationName !== 'none' && value.animationDuration.split(',').some(duration => parseFloat(duration) > 0.001); }),
              contrasts,
            };
          });
          for (const key of ['overflow', 'emptyOverflow', 'titleOverflow', 'descriptionOverflow', 'moving']) assert.equal(geometry[key], false, label + ' ' + key);
          assert.equal(geometry.background, rgb(palette.background), label + ' custom host background');
          assert.equal(geometry.foreground, rgb(palette.foreground), label + ' custom host foreground');
          assert.equal(geometry.faint, rgb(palette.faint), label + ' custom host secondary text');
          assert.equal(geometry.success, rgb(palette.success), label + ' custom host success color');
          assert.equal(geometry.reducedMotion, true, label + ' reduced motion');
          for (const [role, ratio] of Object.entries(geometry.contrasts)) assert.ok(ratio >= 4.5, label + ' ' + role + ' contrast ' + ratio + ':1');
          if (hasProgress) {
            const progress = page.getByRole('progressbar', { name: '资料核对进度' });
            assert.equal(await progress.getAttribute('aria-valuenow'), '67', label + ' progress value');
            const indicator = await progress.locator('[data-slot=progress-indicator]').evaluate(el => ({ color: getComputedStyle(el).backgroundColor, duration: getComputedStyle(el).transitionDuration }));
            assert.equal(indicator.color, rgb(palette.success), label + ' progress semantic color');
            assert.ok(indicator.duration.split(',').every(duration => parseFloat(duration) <= 0.001), label + ' reduced progress motion');
          }
          if (hasCommand) {
            // cmdk names its combobox through the root's generated label.
            const input = page.getByRole('combobox');
            await input.focus();
            await page.getByRole('option', { name: '中文候选', exact: true }).waitFor();
            await input.dispatchEvent('compositionstart', { data: '中' });
            await page.keyboard.press('Enter');
            assert.equal(await page.locator('[data-choice]').textContent(), '尚未选择', label + ' IME Enter does not select command');
            await input.dispatchEvent('compositionend', { data: '中' });
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('Enter');
            assert.notEqual(await page.locator('[data-choice]').textContent(), '尚未选择', label + ' command keyboard selection');
          }
          const opener = page.getByRole('button', { name: '打开搜索面板', exact: true });
          await opener.click();
          const panel = page.getByRole('dialog', { name: '搜索资料面板', exact: true });
          const panelSearch = panel.getByRole('textbox', { name: '面板搜索', exact: true });
          await panelSearch.fill('面板中文候选');
          await panelSearch.dispatchEvent('compositionstart', { data: '中文' });
          await page.keyboard.press('Escape');
          assert.equal(await panel.isVisible(), true, label + ' IME Escape preserves panel');
          assert.equal(await panelSearch.inputValue(), '面板中文候选', label + ' IME Escape preserves panel search');
          await panelSearch.dispatchEvent('compositionend', { data: '中文' });
          await page.keyboard.press('Escape');
          assert.equal(await panel.isVisible(), true, label + ' clearing Escape preserves panel');
          assert.equal(await panelSearch.inputValue(), '', label + ' first Escape clears panel search');
          await page.keyboard.press('Escape');
          await panel.waitFor({ state: 'hidden' });
          assert.equal(await opener.evaluate(el => el === document.activeElement), true, label + ' second Escape restores panel trigger focus');
          assert.deepEqual(errors, [], label + ' browser errors');
          results.push({ plugin, engine, scheme, width, passed: true, command: hasCommand, progress: hasProgress, contrasts: geometry.contrasts });
          if (index === 0 && width === 320) await page.screenshot({ path: join(output, plugin + '-' + scheme + '.png'), fullPage: true });
        }
      } catch (error) {
        results.push({ plugin, engine, scenario, passed: false, error: error.message });
        await page.screenshot({ path: join(output, plugin + '-' + engine + '-' + scenario + '-failure.png'), fullPage: true }).catch(() => {});
        throw error;
      } finally { await page.close(); }
    }
    console.log(plugin + '：搜索、空状态、状态标签、主题和键盘在 Chromium / WebKit、明暗及三种宽度下通过');
  }
  console.log('通过 ' + results.length + ' 项统一组件浏览器场景');
} finally {
  writeFileSync(join(output, 'results' + (filters.length ? '-' + filters.join('-') : '') + '.json'), JSON.stringify(results, null, 2) + '\n');
  await Promise.all(browsers.map(browser => browser.close()));
}
