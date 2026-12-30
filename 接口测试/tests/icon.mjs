// Keep the vector source independent of any installed font, OS theme or network.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
const root = resolve(import.meta.dirname, '..')
const vector = readFileSync(join(root, 'src/test-api.svg'), 'utf8')
assert.doesNotMatch(vector, /<(?:image|script|foreignObject|text|style)|href=| on[a-z]+=|url[(](?!#)/i)
const output = join(root, '.artifacts/icons')
const sizes = [16, 20, 24, 32, 36, 48, 64, 80, 128, 256, 512, 1024]
export async function rasterize() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ offline: true })
    const images = await page.evaluate(
      async ({ vector, sizes }) => {
        const image = new Image()
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(vector)
        await image.decode()
        return sizes.map((size) => {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = size
          const ctx = canvas.getContext('2d')
          ctx.drawImage(image, 0, 0, size, size)
          return canvas.toDataURL().split(',')[1]
        })
      },
      { vector, sizes },
    )
    return new Map(sizes.map((size, i) => [size, Buffer.from(images[i], 'base64')]))
  } finally {
    await browser.close()
  }
}
if (import.meta.main && process.argv.includes('--export')) {
  mkdirSync(output, { recursive: true })
  mkdirSync(join(root, 'src/assets'), { recursive: true })
  writeFileSync(join(output, 'test-api.svg'), vector)
  for (const [size, bytes] of await rasterize()) {
    writeFileSync(join(output, 'test-api-' + size + '.png'), bytes)
    if (size === 512) writeFileSync(join(root, 'src/assets/icon.png'), bytes)
  }
  console.log('已输出透明背景的 SVG 和 ' + sizes.length + ' 种尺寸的 PNG', output)
}
