import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const output = join(root, '.artifacts/icons');
const svg = readFileSync(join(root, 'src/test-web.svg'), 'utf8');
assert.doesNotMatch(svg, /<(script|image|style|foreignObject|text)|\bhref\s*=|\bon\w+=/i);

export const iconSizes = [16, 20, 24, 32, 36, 48, 64, 80, 128, 256, 512, 1024];

function exportMacIcon() {
  // Preserve the original raster at each Finder and Retina size.
  const temp = mkdtempSync(join(output, '.mac-'));
  try {
    const iconset = join(temp, 'test-web.iconset');
    mkdirSync(iconset);
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const name = 'icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png';
        copyFileSync(join(output, 'test-web-' + size * scale + '.png'), join(iconset, name));
      }
    }
    const result = join(temp, 'test-web.icns');
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', result, iconset]);
    assert.equal(readFileSync(result).subarray(0, 4).toString(), 'icns');
    renameSync(result, join(output, 'test-web.icns'));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function renderIcon(page, source, write = false) {
  if (write) {
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, 'test-web.svg'), svg);
  }
  const raster = await page.evaluate(
    async ({ url, sizes }) => {
      const art = new Image();
      art.src = url;
      await art.decode();
      await document.fonts.ready;
      return sizes.map((size) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(art, 0, 0, size, size);
        const pixels = ctx.getImageData(0, 0, size, size).data;
        let blue = 0,
          teal = 0,
          white = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const [r, g, b, a] = pixels.subarray(i, i + 4);
          if (a > 120) {
            if (b - r > 75 && b - g > 50) blue++;
            if (g - r > 75 && b - g < 50) teal++;
            if (Math.min(r, g, b) > 220) white++;
          }
        }
        return { size, blue, teal, white, corner: pixels[3], png: canvas.toDataURL().split(',')[1] };
      });
    },
    { url: source, sizes: iconSizes },
  );
  for (const row of raster) {
    assert.equal(row.corner, 0);
    assert.ok(row.blue > 0 && row.teal > 0 && row.white > 0, '缺少图形细节 ' + row.size);
    if (write) writeFileSync(join(output, 'test-web-' + row.size + '.png'), Buffer.from(row.png, 'base64'));
  }

  if (write && process.platform === 'darwin') exportMacIcon();
  return raster.map((row) => row.size);
}

export async function buildIcons() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    const sizes = await renderIcon(page, 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'), true);
    console.log(
      '已导出 test-web.svg' + (process.platform === 'darwin' ? '、test-web.icns' : '') + ' 和透明 PNG',
      sizes.join('、'),
    );
  } finally {
    await browser.close();
  }
}
if (import.meta.main) await buildIcons();
