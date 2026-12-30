import { before, after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { openFrame } from './frames.mjs'
import { assetSamples as samples } from '../ui/shared/contracts/assets.ts'
import { blank, emptyLibrary } from '../ui/domain/model.ts'

for (const engine of [chromium, webkit])
  describe(engine.name() + ' · 动线和历史', () => {
    let browser
    before(async () => {
      browser = await engine.launch()
    })
    after(() => browser?.close())
    test('由 Work 统一审阅调试和批次，取消不重发，缺少站点映射时仍需选择', async (t) => {
      const suites = [{ id: 'one', name: '每日回归', browser: 'api', caseIDs: ['case-order'], workers: 1 }]
      let unmapped = []
      const host = {
        'testing.assets.list': () => ({ ...samples.assets, suites }),
        'testing.api.debug': () => { throw Error('已取消调试审阅') },
        'testing.jobs.get': () => {},
        'testing.jobs.cancel': () => {},
        'testing.runs.preview': () => ({
          previewId: 'first', total: 1, writes: 0,
          plan: { browser: 'api', cases: [{ id: 'case-order', name: '订单查询' }], workers: 1, unmapped },
        }),
        'testing.runs.start': () => { throw Error('已取消批次审阅') },
        'testing.runs.get': () => {},
        'work.setProjectSwitchBlocked': () => {},
      }
      const { f, action, visible, calls } = await openFrame(t, browser, { host, reviewsTestRuns: true })
      const count = (name) => calls.filter((c) => c.method === 'testing.' + name).length
      await action(/GET.*订单查询/).click()
      await action('调试').click()
      await visible(/已取消调试审阅/)
      assert.equal(count('api.debug'), 1)
      assert.equal(await f.getByRole('dialog').count(), 0)
      await action('回归套件').click()
      await action('运行套件').click()
      await visible(/已取消批次审阅/)
      assert.equal(count('runs.preview'), 1)
      assert.equal(count('runs.start'), 1)
      assert.equal(await f.getByRole('dialog').count(), 0)
      unmapped = ['https://example.invalid']
      await action('运行套件').click()
      await visible(/请逐项确认保留原址/)
      assert.equal(count('runs.preview'), 2)
      assert.equal(count('runs.start'), 1)
      assert.ok(await action('交给 Work 确认').isDisabled())
      assert.ok(calls.some((c) => c.method === 'work.setProjectSwitchBlocked' && c.input.blocked))
    })
    test('只编辑采集范围时，切换来源与离开整页均保护未保存内容', async (t) => {
      const a = { ...blank(), id: 'first', name: '下单', url: 'https://orders.example.test', script: 'await page.title()' }
      const b = { ...a, id: 'second', name: '退款' }
      const host = {
        'testing.assets.list': () => ({ ...emptyLibrary(), revision: '1', cases: [a, b] }),
        'testing.api.sites': () => {
          throw Error('不应写入')
        },
      }
      const { label, action, visible, choose, shot, calls, fits, f } = await openFrame(t, browser, { host, theme: 'dark' })
      await action('保存').waitFor()
      await action('调用动线').click()
      await action(/^采集范围/).click()
      const input = label('附加站点，每行一个')
      const site = 'https://api.example.test'
      await input.fill(site)
      await visible('未保存')
      await fits()
      await choose('选择来源用例', '退款')
      await visible('放弃来源修改？')
      await action('取消').click()
      assert.equal(await input.inputValue(), site)
      await action('项目资源').click()
      await visible('放弃尚未保存的动线修改？')
      await action('取消').click()
      assert.equal(await input.inputValue(), site)
      await action('保存采集范围').waitFor()
      assert.ok(await action('保存采集范围').isEnabled())
      await action(/^采集记录/).click()
      await action(/^来源用例/).click()
      await action(/^采集范围/).click()
      assert.equal(await input.inputValue(), site)
      await choose('选择来源用例', '退款')
      await action('放弃更改').click()
      await f.getByRole('dialog').waitFor({ state: 'detached' })
      assert.equal(await label('来源名称').inputValue(), '退款')
      await action(/^采集范围/).click()
      assert.equal(await input.inputValue(), '')
      await shot('source-scope')
      assert.deepEqual(
        calls.map((r) => r.method),
        ['testing.assets.list'],
      )
    })
    test('环境移除后禁止整条重跑，复看最近通过和录屏清单只读取原有证据', async (t) => {
      const target = structuredClone(samples.detail)
      target.environmentID = 'removed'
      const pass = {
        ...target,
        name: '上一次正常下单',
        runId: 'previous',
        status: 'passed',
        counts: { passed: 2 },
        rows: target.rows.map((r) => ({ ...r, status: 'passed' })),
      }
      const host = {
        'testing.assets.list': () => samples.assets,
        'testing.reports.list': () => samples.list,
        'testing.runs.get': ({ runId }) => (runId === pass.runId ? pass : target),
        'testing.runs.preview': () => {
          throw Error('不应准备重跑')
        },
        'testing.runs.start': () => {
          throw Error('不应重跑')
        },
        'testing.reports.diagnose': () => [
          {
            caseId: target.rows[0].rowId,
            lastPassedId: pass.runId,
            lastPassedAt: target.started - 10000,
            advice: '检查返回中的订单字段。',
            changed: true,
          },
        ],
        'testing.replay.list': ({ runId, rowId }) =>
          runId === pass.runId
            ? samples.events.passed
            : rowId === target.rows[0].rowId
              ? samples.events.extractFailed
              : samples.events.skipped,
        'testing.reports.recordings': ({ action }) => {
          assert.equal(action, 'preview')
          return { before: '100', usage: { eligible: 1, previewKey: 'key', reclaimable: 8192 } }
        },
      }
      const { action, visible, enable, f, label, calls, shot, fits } = await openFrame(t, browser, {
        host,
        width: 1330,
        height: 900,
      })
      await action('运行报告').click()
      await visible('动线时间轴')
      await visible(/检查返回中的订单字段/)
      await visible(/原批次的环境不可用/)
      assert.ok(await action('重跑整条动线').isDisabled())
      assert.equal(await action('单行复测').count(), 0)
      await label('回放位置').press('End')
      await visible('前序调用未通过，已跳过')
      await fits()
      await shot('flow-report')
      await action('最近通过').click()
      await visible('上一次正常下单')
      await visible('动线时间轴')
      assert.ok(calls.some((x) => x.method === 'testing.runs.get' && x.input.runId === pass.runId))
      await action('清理网页录屏').click()
      await visible(/可清理 1 个录屏/)
      await action('取消清理').click()
      await f.getByRole('dialog').waitFor({ state: 'detached' })
      await action('清理网页录屏').click()
      await visible(/可清理 1 个录屏/)
      await enable([])
      await f.getByRole('dialog').waitFor({ state: 'detached' })
      await visible('尚未连接测试服务')
      assert.equal(await action('交给 Work 确认').count(), 0)
      assert.equal(await f.getByText('上一次正常下单').count(), 0)
      assert.ok(
        !calls.some(
          (x) => x.method === 'testing.runs.start' || x.method === 'testing.runs.preview' || x.input?.action === 'remove',
        ),
      )
    })
  })
