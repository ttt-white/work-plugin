import { after, before, describe, test } from 'node:test'
import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { openFrame } from './frames.mjs'
import { spec } from './service.mjs'
import { sampleRequest, emptyLibrary } from '../ui/domain/model.ts'
import { previewHTML } from './iframe.mjs'

for (const engine of [chromium, webkit])
  describe(engine.name() + ' · 实际安装包 iframe', () => {
    let browser
    before(async () => {
      browser = await engine.launch()
    })
    after(async () => await browser?.close())
    test('旧宿主无联网与持久化调用。临时编辑、中文组合键、快捷键、导出、放弃确认', async (t) => {
      const { action, label, visible, f, shot, fits, calls, page } = await openFrame(t, browser, { minor: 6 })
      await visible('临时库')
      await fits()
      await shot('empty')
      await action('填入订单示例').click()
      await fits()
      await shot('scratch')
      assert.equal(await action('调试').isDisabled(), true)
      assert.equal(await action('运行').isDisabled(), true)
      await label('用例名称').fill('中文订单查询')
      await label('用例名称').evaluate((el) => {
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
      })
      assert.ok(await action('暂存').isEnabled())
      await label('用例名称').press('Control+s')
      await visible(/已加入本页临时库/)
      await label('用例名称').fill('修改订单')
      await action('新建请求').click()
      await visible('放弃未保存的请求？')
      await page.keyboard.press('Escape')
      await f.getByRole('dialog').waitFor({ state: 'detached' })
      assert.equal(await label('用例名称').inputValue(), '修改订单')
      await action('新建请求').click()
      await action('放弃更改').click()
      assert.equal(await label('用例名称').inputValue(), '')
      await action('项目资源').click()
      await action('导出资产').click()
      await visible('导出项目资产')
      const backup = JSON.parse(await label('导出内容').inputValue())
      assert.deepEqual(
        backup.cases.map((c) => c.name),
        ['中文订单查询'],
      )
      await page.keyboard.press('Escape')
      await action('导入副本').click()
      await label('或粘贴 Test 资产 JSON').fill(JSON.stringify(backup))
      await action('预览副本').click()
      await action('导入 1 个副本').click()
      await visible('已导入 1 条用例副本')
      await fits()
      assert.equal(calls.length, 0)
    })
    test('导入文档、待补充、筛选、重复同步、用例与套件', async (t) => {
      const { action, label, f, visible, page, shot, fits, calls } = await openFrame(t, browser, { theme: 'dark' })
      const doc = spec('https://api.example.com')
      await action('导入接口文档').click()
      await label('接口文档 JSON').fill(JSON.stringify(doc))
      await action('预览文档').click()
      await visible('核对接口清单')
      await shot('import')
      await fits()
      await label('搜索名称或路径').fill('GET')
      assert.equal(await label('选择 POST /orders').count(), 0)
      await label('搜索名称或路径').fill('')
      await action('导入 2 项').click()
      await visible(/已新增 2 项/)
      await action(/GET.*查询订单/).click()
      await label('路径参数 1 值').fill('123')
      await action('暂存').click()
      await visible(/已加入本页临时库/)
      await action('导入接口文档').click()
      await action('本地文件').click()
      doc.paths['/orders/{id}'].get.parameters.push({ in: 'query', name: 'region', required: true, schema: { type: 'string' } })
      await label('选择文档文件').setInputFiles({
        name: 'test.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(doc)),
      })
      await action('预览文档').click()
      await visible('核对接口清单')
      assert.ok(await label('选择 GET /orders/{id}').isDisabled())
      await label('允许勾选已有用例更新契约').click()
      await label('选择 GET /orders/{id}').click()
      await action('查看差异 /orders/{id}').click()
      await visible('文档定义')
      await page.keyboard.press('Escape')
      await action('导入 1 项').click()
      await visible(/更新 1 项/)
      assert.equal(await label('路径参数 1 值').inputValue(), '123')
      assert.equal(await label('查询参数 1 名称').inputValue(), 'region')
      await label('查询参数 1 值').fill('北京')
      await action('暂存').click()
      await visible(/已加入本页临时库/)
      await shot('dark')
      await action('回归套件').click()
      await action('新建套件').click()
      await label('套件名称').fill('每日回归')
      await f.getByRole('checkbox', { name: '查询订单' }).click()
      await action('保存套件').click()
      await visible('每日回归')
      assert.ok(await action('运行套件').isDisabled())
      assert.deepEqual(calls, [])
    })
    test('360 像素导航、数据输入、各配置面板、网页来源与未保存确认', async (t) => {
      const { action, label, f, visible, shot, fits } = await openFrame(t, browser, { width: 360, height: 710 })
      await action('填入订单示例').click()
      await fits()
      await shot('narrow')
      for (const name of [/^参数/, /^请求头/, /^请求体/, /^认证/, /^断言/, /^数据/]) {
        await action(name).click()
        await fits()
      }
      await label('JSON 数据行').fill('')
      await label('JSON 数据行').fill('[{"id":"1"}]')
      await action('粘贴 CSV').click()
      await label('CSV 内容').fill('id\n111\n222')
      await action('转换并填入').click()
      assert.equal(JSON.parse(await label('JSON 数据行').inputValue()).length, 2)
      await action('打开测试导航').click()
      await fits()
      await shot('drawer')
      await action('调用动线').click()
      await action('导入来源').click()
      await fits()
      await label('网页用例 JSON').fill(
        JSON.stringify({
          name: '购物车',
          mode: 'script',
          url: 'https://example.com',
          script: "await page.locator('#buy').click()",
        }),
      )
      await action('载入为新草稿').click()
      await action('联合验证').click()
      await label('同站点路径').fill('/orders')
      await label('响应字段').fill('data.state')
      await label('页面元素选择器').fill('#state')
      await action('生成待审修改').click()
      await visible('替换为')
      await fits()
      await action('应用到脚本草稿').click()
      await action('打开测试导航').click()
      await action('接口覆盖').click()
      await visible('放弃尚未保存的动线修改？')
      await action('取消').click()
      assert.ok(
        await f
          .getByRole('textbox')
          .all()
          .then(async (fields) =>
            (await Promise.all(fields.map((x) => x.inputValue()))).some((x) => x.includes('waitForResponse')),
          ),
      )
      await action('打开测试导航').click()
      await action('独立接口').click()
      await action('放弃更改').click()
      await visible('未保存')
      assert.equal(await label('用例名称').inputValue(), '查询订单')
    })
    test('页面隐藏时暂停读取，授权变化后保留草稿并关闭发送入口', async (t) => {
      const c = { ...sampleRequest(''), id: 'a' }
      const host = {
        'testing.assets.list': () => ({ ...emptyLibrary(), revision: '1', cases: [c] }),
        'testing.assets.save': () => c,
        'testing.api.debug': () => {},
        'testing.jobs.get': () => {},
        'testing.jobs.cancel': () => {},
      }
      const { label, action, emit, enable, calls, methods, visible, shot } = await openFrame(t, browser, { host })
      await action(/GET.*查询订单/).waitFor()
      await label('用例名称').fill('未保存草稿')
      assert.ok(await action('调试').isEnabled())
      await action('调试').click()
      await visible('预览调试请求')
      await enable([])
      await visible(/请在 Work 的插件详情中授权/)
      assert.equal(await action('交给 Work 确认').count(), 0)
      assert.ok(await action('调试').isDisabled())
      assert.equal(await label('用例名称').inputValue(), '未保存草稿')
      await emit('visibility.changed', { visible: false })
      await enable(methods)
      assert.equal(calls.length, 1)
      await emit('visibility.changed', { visible: true })
      await action(/GET.*查询订单/).waitFor()
      assert.equal(await label('用例名称').inputValue(), '未保存草稿')
      assert.deepEqual(
        calls.map((c) => c.method),
        ['testing.assets.list', 'testing.assets.list'],
      )
      await shot('request')
    })
    test('侧栏进度、停止确认与打开整页开关', async (t) => {
      const run = {
        runId: 'r',
        name: '订单回归',
        total: 5,
        status: 'running',
        duration: 450,
        started: Date.now(),
        counts: { running: 1, passed: 2, failed: 1, queued: 1 },
      }
      const host = {
        'testing.reports.list': () => ({ total: 1, used: 1, limit: 2, items: [run] }),
        'testing.runs.stop': ({ runId }) => {
          assert.equal(runId, 'r')
          run.status = 'stopped'
          return true
        },
        'work.openPage': () => ({ opened: true }),
      }
      const { action, visible, enable, shot, calls, fits } = await openFrame(t, browser, {
        surface: 'panel',
        host,
        theme: 'dark',
        height: 410,
      })
      await visible('3 / 5 行')
      await visible('失败 1')
      await fits()
      await shot('panel')
      await action('停止').click()
      await action('继续运行').click()
      assert.equal(calls.filter((c) => c.method.endsWith('.stop')).length, 0)
      await action('停止').click()
      await action('确认停止').click()
      await visible('已停止')
      await action('打开接口测试整页').click()
      await enable(['testing.reports.list'])
      assert.equal(await action('打开接口测试整页').count(), 0)
      assert.equal(calls.filter((c) => c.method === 'work.openPage').length, 1)
    })
    test('独立预览无需宿主和网络', async (t) => {
      const page = await browser.newPage()
      t.after(() => page.close())
      page.setDefaultTimeout(4000)
      await page.setContent(previewHTML())
      await page.locator('iframe').contentFrame().getByText('临时库', { exact: true }).waitFor()
    })
  })
