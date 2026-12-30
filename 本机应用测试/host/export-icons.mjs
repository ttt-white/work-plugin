// The plugin uses an unframed vector. Only the optional macOS example gets a tile.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const folder = join(root, '.artifacts/icons');
mkdirSync(folder, { recursive: true });
const svg = readFileSync(join(root, 'src/test-desktop.svg'), 'utf8');
writeFileSync(join(folder, 'test-desktop.svg'), svg);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true });
  await page.setContent('<!doctype html><style>body{margin:0}img{display:block;width:100%;height:100%}</style><main></main>');
  const src = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  await page.evaluate(async (src) => {
    const icon = new Image();
    icon.src = src;
    await icon.decode();
    document.querySelector('main').append(icon);
  }, src);
  async function render(size, path) {
    await page.setViewportSize({ width: size, height: size });
    await page.screenshot({ path, omitBackground: true });
  }
  for (const size of [16, 20, 24, 32, 36, 48, 64, 80, 128, 256, 512, 1024]) {
    await render(size, join(folder, 'test-desktop-' + size + '.png'));
  }
  if (process.platform === 'darwin') {
    const temp = mkdtempSync(join(tmpdir(), 'desktop-icon-'));
    try {
      const tiles = join(temp, 'AppIcon.iconset');
      mkdirSync(tiles);
      await page.addStyleTag({
        content:
          'main{position:absolute;inset:10%;border-radius:23%;display:grid;place-items:center;' +
          'background:linear-gradient(#fff,#eff4ff);box-shadow:0 2vw 3vw #131b373b,inset 0 0 0 .35vw #b9c5de66}' +
          'img{width:79%;height:79%;transform:translateX(-1%)}',
      });
      for (const size of [16, 32, 128, 256, 512]) {
        const name = 'icon_' + size + 'x' + size;
        await render(size, join(tiles, name + '.png'));
        await render(size * 2, join(tiles, name + '@2x.png'));
      }
      execFileSync('iconutil', ['-c', 'icns', tiles, '-o', join(folder, 'DesktopExample.icns')]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
console.log('已从插件 SVG 生成图标', folder);
