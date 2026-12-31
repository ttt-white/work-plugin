import { test } from './scheduled'

import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { saveTraffic, type Traffic } from './api-flow'
import { configureAgent } from './agent'
import type { Observation } from './draft'
import { connectEgo, egoAgent } from './ego'
import { credentialStore } from './login'
import { type NativeChoice } from './native-select'
import { saveDraft } from './record'
import { isTodoExample } from './todo'
import { runYamlSteps, type CompletedYamlStep } from './yaml'

const dir = process.env.WB_DIR!
type Case = {
  sites?: string[]
  id: string
  name: string
  url: string
  mode: string
  steps: string
  expected: string
  yaml: string
  egoScript: string
  hasLogin?: boolean
  data?: string
}
const rows: Case[] = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'))

async function selfCheck(client: Awaited<ReturnType<typeof connectEgo>>) {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html;charset=UTF-8')
    res.end(`<!doctype html><meta charset="UTF-8"><title>ego lite 浏览器自检</title>
       <style>body{display:grid;place-items:center;height:100vh;margin:0;background:#f5f5fc;color:#292953;font:20px system-ui}main{background:white;padding:36px;border-radius:20px}input,button{font:inherit;padding:8px;border:1px solid #ddd;border-radius:6px}button{background:#155ed5;color:white}output{display:block;color:green;margin-top:18px}</style>
       <main><small>Test · ego lite</small><h1>浏览器自检</h1><input aria-label="任务名称"><button>添加</button><output></output></main>
       <script>document.querySelector('button').onclick=()=>{document.querySelector('output').textContent='已添加 '+document.querySelector('input').value}</script>`)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('无法启动本机自检页面')
    await test.step('在独立空间打开本机测试页', () => client.call('open', { url: 'http://127.0.0.1:' + addr.port + '/' }))
    if (process.env.WB_VIDEO !== 'off') await client.call('record').catch(() => {})
    await test.step('输入文字，点击添加并验证结果', () =>
      client.call('script', {
        code: `
        await page.snapshot()
        await page.fill('input','Test')
        await page.click('button')
        await page.waitForFunction(()=>document.querySelector('output').textContent==='已添加 Test')
        assert.equal(await page.evaluate(()=>document.querySelector('output').textContent),'已添加 Test')`,
      }))
    await client.screenshot()
    const png = readFileSync(client.shotPath)
    const size = await client.call<{ width: number; height: number }>('size')
    await test.step('验证视口和截图尺寸 ' + size.width + ' × ' + size.height, async () => {
      if (png.readUInt32BE(16) !== size.width || png.readUInt32BE(20) !== size.height) throw Error('截图尺寸与视口不匹配')
    })
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

// Use only Playwright Test's scheduling, timeout and reporting facilities.
// No browser/context/page fixture is requested. ego lite owns the actual tab.
for (const [index, row] of rows.entries()) {
  const title = String(index + 1) + ' · ' + row.name
  test(title, async () => {
    const info = test.info()
    const client = await connectEgo(info.parallelIndex, join(dir, 'case-' + index), (title) => {
      void test.step(title, async () => {}).catch(() => {})
    })
    let completed = false
    let opened = false
    let observing = false
    let observingActions = false
    const yaml: CompletedYamlStep[] = []
    async function watch() {
      return (
        process.env.WB_API_FLOW === '1' &&
        client.call<boolean>('watchCalls', { url: row.url, sites: row.sites }).catch(() => false)
      )
    }
    let agent: ReturnType<typeof egoAgent> | undefined
    try {
      if (row.mode === 'smoke') return await selfCheck(client)
      // Load the SDK before starting the video. Its first synchronous import
      // otherwise blocks frame handling on every worker at once.
      if (row.mode !== 'script') {
        agent = egoAgent(client, index, title)
        configureAgent(
          agent,
          (request) => client.call<NativeChoice | null>('select', request),
          (request) => client.call<boolean>('reveal', request),
        )
      }
      if (!row.hasLogin) observing = await watch()
      const isolated = isTodoExample(row)
      const titlePrefix = isolated ? '使用独立待办列表打开 ' : '打开 '
      await test.step(titlePrefix + row.url, () => client.call('open', { url: row.url, isolated }))
      if (row.hasLogin) {
        await test.step('网站登录 · 使用本机' + credentialStore, () =>
          client.call('login', { socket: process.env.WB_LOGIN_SOCKET, id: row.id, url: row.url, index }),
        )
        observing = await watch()
      }
      opened = true
      observingActions = await client.call<boolean>('watchActions', { captureTargets: !!agent }).catch(() => false)
      if (!observingActions) await test.step('当前 ego lite 无法监听实际滚动，将保留 SDK 记录', async () => {})
      if (process.env.WB_VIDEO !== 'off') await client.call('record').catch(() => {})
      if (!agent) {
        const code = stripTypeScriptTypes(row.egoScript)
        await test.step('执行 ego lite 脚本及断言', () =>
          client.call('script', { code, data: row.data ? JSON.parse(row.data) : undefined }))
        completed = true
        return
      }
      const activeAgent = agent
      if (row.mode === 'yaml') {
        await runYamlSteps(
          row.yaml,
          row.data,
          (text, run) => test.step(text, run),
          (source) => activeAgent.runYaml(source),
          yaml,
        )
      } else {
        for (const step of row.steps
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean))
          await test.step(step, () => activeAgent.act(step))
        await test.step('验证 · ' + row.expected, () => activeAgent.assert(row.expected))
      }
      completed = true
    } finally {
      try {
        const events = observingActions ? await client.call<Observation[]>('finishActions').catch(() => []) : []
        if (agent) {
          if (opened) {
            try {
              saveDraft(dir, index, agent, events, completed && row.mode === 'ai' ? row.expected : '', yaml)
            } catch {
              await test.step('脚本草稿保存失败，将尝试从回放恢复', async () => {})
            }
          }
          await agent.destroy()
          if (agent.reportFile) info.annotations.push({ type: 'MIDSCENE_DUMP_ANNOTATION', description: agent.reportFile })
        }
      } finally {
        if (observing) saveTraffic(dir, index, await client.call<Traffic>('finishCalls').catch(() => undefined))
        if (opened && (process.env.WB_SCREENSHOT_POLICY !== 'failure' || !completed)) await client.screenshot().catch(() => {})
        const videoStarted = await client.close()
        if (videoStarted) info.annotations.push({ type: 'workbench:video-start', description: String(videoStarted) })
        else if (process.env.WB_VIDEO !== 'off' && (opened || row.mode === 'smoke'))
          await test.step('未生成连续录屏，请检查 FFmpeg 或 ego lite 录屏支持', async () => {})
      }
    }
  })
}
