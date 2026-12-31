import { expect } from '@playwright/test'
import { join } from 'node:path'
import { test } from './scheduled'

test('1 · 浏览器自检', async ({ page }) => {
  await test.step('打开本地测试页，无需网络或模型密钥', async () => {
    await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Test · 浏览器自检</title>
  <style>body{background:#f6f7fc;color:#1b2337;font:18px system-ui;display:grid;place-items:center;height:100vh;margin:0}main{background:white;padding:42px;border:1px solid #d9dfee;border-radius:24px;width:440px;max-width:70vw}small{color:#155ed5;font-weight:600}input,button{font:inherit;padding:10px 18px;border-radius:10px;border:1px solid #dddfed}button{background:#155ed5;color:white}p{color:#008355}</style>
  <main><small>Test / Playwright</small><h1>浏览器自检</h1><input aria-label="任务名称"><button>添加</button><p role="status"></p><div></div></main>
  <script>document.querySelector('button').onclick=()=>{document.querySelector('p').textContent='✓ 已添加 '+document.querySelector('input').value}
  document.querySelector('div').textContent=innerWidth+' × '+innerHeight+' · DPR '+devicePixelRatio</script></html>`)
  })
  await test.step('输入文字，点击添加并检查结果', async () => {
    await page.getByRole('textbox').fill('Test')
    await page.getByRole('button', { name: '添加' }).click()
    await expect(page.getByRole('status')).toHaveText('✓ 已添加 Test')
  })
  const dimensions = await page.evaluate(() => [
    window.innerWidth,
    window.innerHeight,
    screen.width,
    screen.height,
    devicePixelRatio,
  ])
  const png = await page.screenshot({ path: join(process.env.WB_DIR!, 'case-0.png') })
  const pixels = [png.readUInt32BE(16), png.readUInt32BE(20)]
  await test.step(`视口 ${dimensions[0]}×${dimensions[1]} · 屏幕 ${dimensions[2]}×${dimensions[3]} · DPR ${dimensions[4]} · 截图 ${pixels.join('×')}`, async () => {
    if (process.env.WB_HEADLESS === 'true') {
      expect(dimensions).toEqual([1920, 1080, 1920, 1080, 1])
      expect(pixels).toEqual([1920, 1080])
    } else {
      expect(pixels[0]).toBeGreaterThan(0)
      expect(pixels[1]).toBeGreaterThan(0)
    }
  })
})
