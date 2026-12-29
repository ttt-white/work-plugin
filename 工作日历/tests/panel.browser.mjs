// Run the installed documents in Work's opaque iframe. Only the host API is simulated.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { localDate } from '../ui/dates.ts';
import { createWorklog, markdown, models } from './preview/worklog.ts';

const read = (name) => readFileSync(new URL('../dist/work-calendar/' + name, import.meta.url), 'utf8');
const manifest = JSON.parse(read('work-plugin.json'));
const entries = { panel: manifest.contributes.panels[0].entry, page: manifest.leftSidebar[0].entry };

function install(surface, available, methods) {
  const listeners = new Set();
  window.changed = () => listeners.forEach((listener) => listener());
  window.work = {
    api: { major: 1, minor: 0 },
    locale: 'zh-CN',
    surface,
    host: {
      has: (name) => available && methods.includes(name),
      call: (name, input) => window.dispatchWork(name, input),
    },
    storage: {
      get: (key) => window.dispatchWork('storage.get', { key }),
      set: (key, value) => window.dispatchWork('storage.set', { key, value }),
    },
    on(name, listener) {
      if (name !== 'worklog.changed') throw Error('不支持的事件 ' + name);
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
}

async function fixture(t, browser) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1190, height: 770 } });
  context.setDefaultTimeout(6000);
  const errors = [],
    calls = [],
    store = new Map(),
    frames = [];
  const log = createWorklog({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
  const result = { calls, log, denied: false, exported: '', opened: [] };
  const host = {
    'worklog.day': ({ date }) => log.day(date),
    'worklog.month': ({ month }) => log.month(month),
    'worklog.edit': (change) => log.edit(change),
    'worklog.models': () => models,
    'model.pick': () => result.choice ?? null,
    'worklog.generate': ({ date, agent, model }) => log.generate(date, agent, model),
    'worklog.openSource': ({ date, id }) => {
      assert.ok(log.day(date).entries.some((entry) => entry.id === id));
      result.opened.push(id);
      return { opened: true };
    },
    'worklog.export': ({ date }) => {
      result.exported = markdown(log.day(date));
      return { saved: true };
    },
    'storage.get': ({ key }) => store.get(key) ?? null,
    'storage.set': ({ key, value }) => {
      store.set(key, value);
    },
    'work.openPage': () => ({ opened: true }),
  };
  await context.route('**/*', (route) => {
    errors.push('意外网络请求 ' + route.request().url().slice(0, 80));
    return route.abort();
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  result.notify = () => Promise.all(frames.map((frame) => frame.locator('html').evaluate(() => window.changed())));
  result.open = async (surface, available = true) => {
    const page = await context.newPage();
    if (surface === 'panel') await page.setViewportSize({ width: 326, height: 670 });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    const methods = Object.keys(host).filter((name) => name !== 'work.openPage' || surface === 'panel');
    await page.exposeFunction('dispatchWork', (method, input) => {
      calls.push({ method, input, surface });
      assert.ok(available && methods.includes(method), method);
      if (result.denied) throw Error('请在插件详情中授权工作日志');
      return host[method](input);
    });
    const setup = '(' + install + ')(...' + JSON.stringify([surface, available, methods]) + ');';
    const doc = read(entries[surface])
      .replace(
        '<link rel="stylesheet" href="./' + surface + '.css" />',
        () => '<style>' + read(surface + '.css') + '</style>',
      )
      .replace(
        '<script src="./' + surface + '.js"></script>',
        () => '<script>' + read(surface + '.js').replaceAll('</script', '<\\/script') + '</script>',
      );
    assert.doesNotMatch(doc, /<script src=|<link rel="stylesheet"/);
    const html =
      '<!doctype html><html class="' +
      (surface === 'panel' ? 'dark' : 'light') +
      '"><head><script>' +
      setup +
      '</script></head>' +
      doc +
      '</html>';
    await page.setContent(
      '<!doctype html><style>body{margin:0}iframe{width:100vw;height:100vh;border:0;display:block}</style><iframe sandbox="allow-scripts"></iframe>',
    );
    await page.locator('iframe').evaluate((el, src) => {
      el.srcdoc = src;
    }, html);
    const frame = page.locator('iframe').contentFrame();
    frames.push(frame);
    return frame;
  };
  return result;
}

for (const engine of [webkit, chromium]) {
  describe(engine.name() + ' 安装包', () => {
    let browser;
    before(async () => {
      browser = await engine.launch();
    });
    after(async () => {
      await browser?.close();
    });

    test('缺少日志接口时不读任何数据，拒绝授权时显示错误，授权后可以重试', async (t) => {
      const host = await fixture(t, browser);
      const page = await host.open('page', false);
      await page.getByText('工作日历暂不可用').waitFor();
      assert.deepEqual(host.calls, []);
      host.denied = true;
      const panel = await host.open('panel');
      await panel.getByText(/请在插件详情中授权工作日志/).waitFor();
      assert.equal(await panel.locator('#notes').count(), 0);
      assert.deepEqual(
        host.calls.map((c) => c.method),
        ['worklog.day'],
      );
      host.denied = false;
      await panel.getByRole('button', { name: '重新读取' }).click();
      await panel.locator('#notes').waitFor();
    });

    test('日历整页和今日工作面板离线显示同一个内嵌图标', async (t) => {
      const host = await fixture(t, browser);
      const sources = [];
      for (const surface of ['page', 'panel']) {
        const frame = await host.open(surface);
        const icon = frame.locator('h1 img[alt=""]');
        await icon.waitFor();
        const src = await icon.evaluate(async (image) => {
          await image.decode();
          return image.currentSrc;
        });
        assert.match(src, /^data:image\/svg\+xml/);
        sources.push(src);
      }
      assert.equal(sources[0], sources[1]);
    });

    test('面板先保存再打开整页，两个入口共享日志，跨窗口更新不覆盖未保存的草稿', async (t) => {
      const host = await fixture(t, browser);
      const date = localDate();
      const panel = await host.open('panel');
      const note = '只在面板输入的进展';
      await panel.locator('#notes').fill(note);
      await panel.getByRole('button', { name: '打开工作日历' }).click();
      const writes = host.calls.filter((c) => c.method !== 'worklog.day');
      assert.deepEqual(
        writes.map((c) => c.method),
        ['worklog.edit', 'work.openPage'],
      );
      assert.deepEqual(writes[0].input, { date, revision: 0, notes: note });
      assert.equal(writes[1].input, undefined);
      assert.equal(await panel.locator('#grid,#model,#summary').count(), 0);
      const page = await host.open('page');
      await page.locator('#grid').waitFor();
      assert.equal(await page.locator('#notes').inputValue(), note);
      await page.locator('#summary').fill('整页手写总结');
      await page.getByText('已自动保存', { exact: true }).waitFor();
      await host.notify();
      await panel.getByText('整页手写总结').waitFor();
      const day = host.log.day(date);
      host.log.edit({ date, revision: day.revision, summary: '来自另一个窗口' });
      await panel.locator('#notes').fill('有冲突的面板速记');
      await panel.locator('#conflict').waitFor();
      assert.ok(await panel.getByRole('button', { name: '打开工作日历' }).isDisabled());
      await panel.locator('#merge').click();
      await panel.getByText('来自另一个窗口').waitFor();
      assert.equal(host.log.day(date).notes, '有冲突的面板速记');
      assert.equal(host.log.day(date).summary, '来自另一个窗口');
      for (const frame of [page, panel]) {
        assert.ok(await frame.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      }
    });

    test('总结选模调用 Work 共用入口，推理强度随生成提交，关闭不改变选择', async (t) => {
      const host = await fixture(t, browser);
      const page = await host.open('page');
      host.choice = { agent: models[1].agent, model: models[1].model, effort: 'high' };
      await page.locator('#model').click();
      await page.locator('#model').filter({hasText: models[1].label}).waitFor();
      assert.equal(host.calls.filter(c => c.method === 'worklog.generate').length, 0);
      const pick = host.calls.find(c => c.method === 'model.pick');
      assert(pick.input.anchor.width > 0 && pick.input.anchor.x >= 0);
      host.choice = null;
      await page.locator('#model').click();
      await page.locator('#model:not([disabled])').waitFor();
      await page.locator('#generate').click();
      await page.getByText('总结已保存', {exact:true}).waitFor();
      assert.deepEqual(host.calls.filter(c => c.method === 'worklog.generate').at(-1).input,
        {date:localDate(),agent:models[1].agent,model:models[1].model,effort:'high'});
    });

    test('生成只传日期和模型，保护手改总结，导出排除预览，三类来源按 ID 跳转', async (t) => {
      const host = await fixture(t, browser);
      const page = await host.open('page');
      const date = localDate();
      await page.locator('#notes').fill('手写区标记');
      await page.locator('#summary').fill('保留手动总结');
      await page.locator('#generate').click();
      const preview = await page.locator('#preview').innerText();
      assert.equal(await page.locator('#summary').inputValue(), '保留手动总结');
      assert.deepEqual(
        host.calls.filter((c) => c.method === 'worklog.generate').map((c) => c.input),
        [{ date, agent: models[0].agent, model: models[0].model }],
      );
      await page.locator('#export').click();
      await page.getByText('Markdown 已导出', { exact: true }).waitFor();
      assert.ok(
        host.exported.includes('手写区标记') &&
          host.exported.includes('保留手动总结') &&
          !host.exported.includes(preview),
      );
      await page.locator('#accept').click();
      await page.getByText('已采用新版', { exact: true }).waitFor();
      assert.equal(await page.locator('#summary').inputValue(), preview);
      const entries = host.log.day(date).entries;
      for (const { kind } of entries) await page.locator('[data-kind="' + kind + '"]').click();
      await page.getByText('已打开来源', { exact: true }).waitFor();
      assert.deepEqual(
        host.opened,
        entries.map(({ id }) => id),
      );
      assert.deepEqual(
        host.calls.filter((c) => c.method === 'worklog.openSource').map((c) => c.input),
        entries.map(({ id }) => ({ date, id })),
      );
    });
  });
}
