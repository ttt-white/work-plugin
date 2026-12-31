import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './harness.mjs';
async function layout(f, stage) {
  const over = await f.locator('body').evaluate((b) => {
    const names =
      '.page-shell,.page-toolbar,.panel-shell,.panel-nav,.panel-status,.page,.page-head,.collection,.task-collection,.task-list,.document,.preferences,.task-detail,[role=dialog],.pref-group,.pref-row,.task-row,.message-row,.task-filters,.target-picker,.dialog-content,.tabs,.customer-data,.properties,.person-row,.detail,.scroll-pane,.welcome,.preview-rows,.empty,.task-inline,.original,.review-rules,[role=dialog] footer,.mode-picker,.field,.status-link,[data-sheet-values],[data-sheet-values] dd';
    return [...b.querySelectorAll(names)]
      .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
      .map((n) => [n.className, n.scrollWidth, n.clientWidth, n.tagName]);
  });
  assert.deepEqual(over, [], stage);
}
test('Work 收到资料并自动生成待办，双入口保持同步', async (t) => {
  const { open, snapshot, ledger, home, methods } = await launch(t);
  const { f, btn, click, shot } = await open();
  assert.ok(await f.locator('h1').filter({ hasText: '钉钉待办' }).isVisible());
  const side = await open({ id: 'inbox', width: 355, scheme: 'dark' });
  await side.btn('粘贴消息').waitFor();
  await btn('启动监听').first().click();
  await f.locator('.status-link').filter({ hasText: '监听中' }).waitFor();
  assert.equal(await f.getByRole('dialog').count(), 0, '启动监听不应二次确认');
  await f.locator('.customer-data').getByText('ke@example.com').waitFor();
  await side.f.locator('.message-row').nth(1).waitFor();
  const s = await snapshot();
  assert.equal(s.tasks.length, 1);
  assert.equal(s.messages.length, 2);
  assert.equal(s.tasks[0].draft.title, '安排企业版的续费演示');
  assert.equal(s.tasks[0].draft.priority, 30);
  const due = new Date(s.tasks[0].draft.due);
  assert.equal(due.getHours(), 16);
  assert.equal(due.getMinutes(), 30);
  assert.ok(!existsSync(join(home, 'tasks.json')));
  await layout(f, '监听结果');
  await shot('received');
  await side.click('已转待办');
  await side.f.locator('.message-row').click();
  await side.f.locator('.customer-data').getByText('郑可').waitFor();
  await side.shot('side');
  await side.f.locator('.task-inline button:not(.task-check)').click();
  await side.click('编辑待办');
  await side.f.getByLabel('待办标题').fill('安排客户续费演示');
  await side.click('保存修改');
  await f.locator('.task-detail h2').filter({ hasText: '安排客户续费演示' }).waitFor();
  await click('同步到钉钉');
  const confirm = await f.getByRole('dialog').innerText();
  assert.ok(!confirm.includes('ke@example.com'));
  await click('取消');
  assert.ok(!existsSync(join(home, 'tasks.json')));
  await click('停止监听');
  await side.btn('启动监听').waitFor();
  assert.equal((await snapshot()).running, false);
  await f.locator('.task-detail [role=checkbox]').click();
  await f.locator('.task-row').waitFor({ state: 'detached' });
  await click('已完成');
  await f.locator('.task-row [role=checkbox]').click();
  await f.locator('.task-row').waitFor({ state: 'detached' });
  assert.equal((await snapshot()).tasks[0].done, false);
  assert.equal(ledger().filter((v) => v.includes('+listen-im')).length, 1);
  assert.ok(!methods.includes('desk.revision'), '正常推送时不轮询');
});
test('启动监听直接执行，未启用规则时引导配置', async (t) => {
  const { open, snapshot, ledger } = await launch(t);
  for (const surface of ['page', 'panel']) {
    const { f, click, btn } = await open({ surface, width: surface === 'page' ? 1100 : 420 });
    await click('监听规则');
    const rule = f.getByRole('switch', { name: '启用 群里 @我的消息' });
    await rule.click();
    await f.getByText(/已启用 0 条规则/).waitFor();
    await btn('启动监听').first().click();
    await f.getByText('请启用至少一条监听规则', { exact: true }).waitFor();
    assert.equal((await snapshot()).running, false);
    assert.equal(await f.getByRole('dialog').count(), 0);
    await rule.click();
    await f.getByText(/已启用 1 条规则/).waitFor();
    await btn('启动监听').first().click();
    await f.locator('.status-link').filter({ hasText: '监听中' }).waitFor();
    assert.equal((await snapshot()).running, true);
    assert.equal(await f.getByRole('dialog').count(), 0);
    await click('停止监听');
    await btn('启动监听').first().waitFor();
  }
  assert.equal(ledger().filter((args) => args.includes('+listen-im')).length, 2);
});

test('钉钉待办直接完成及恢复，逐条锁定并行处理且失败隔离', async (t) => {
  for (const surface of ['page', 'panel']) {
    for (const mode of ['concurrent', 'concurrent-fail']) {
      await t.test(surface + ' ' + mode, async (t) => {
        const { open, snapshot, call, ledger, home } = await launch(t);
        const { f, click, shot } = await open({ surface, width: surface === 'page' ? 850 : 420 });
        const profile = (await snapshot()).profile;
        const ids = [];
        for (const title of ['并行待办一', '并行待办二', '其他待办']) {
          const id = await call('saveTask', profile, '', '', 0, { title, priority: 20, due: 0, note: '' });
          ids.push(id);
          if (ids.length < 3) {
            const item = (await snapshot()).tasks.find((task) => task.id === id);
            await call('apply', profile, id, item.revision, 'publish', true);
          }
        }
        await f.locator('.task-row').nth(2).waitFor();
        await click('全部');
        writeFileSync(join(home, 'mode'), mode);
        const check = (title, done = false) => f.locator('.task-list').getByRole('checkbox', { name: (done ? '重新打开 ' : '完成 ') + title, exact: true });
        const first = check('并行待办一');
        const second = check('并行待办二');
        await first.evaluate((el) => { el.click(); el.click(); });
        await t.waitFor(async () => assert.ok(await first.isDisabled()));
        const firstLoading = f.getByRole('status', { name: '正在处理 并行待办一', exact: true });
        const secondLoading = f.getByRole('status', { name: '正在处理 并行待办二', exact: true });
        await firstLoading.waitFor();
        assert.equal(await secondLoading.count(), 0);
        assert.equal(await second.isDisabled(), false, '另一条待办仍可操作');
        await second.click();
        await t.waitFor(() => {
          assert.ok(existsSync(join(home, 'started-remote-1')));
          assert.ok(existsSync(join(home, 'started-remote-2')));
        });
        assert.equal((await snapshot()).tasks.filter((task) => task.sync === 'pending').length, 2);
        assert.equal(await f.getByRole('dialog').count(), 0);
        assert.equal(await check('其他待办').isDisabled(), false);
        await secondLoading.waitFor();
        await shot('todo-loading-' + surface + '-' + mode);
        writeFileSync(join(home, 'release-remote-1'), '');
        await t.waitFor(async () => assert.equal((await snapshot()).tasks.find((task) => task.id === ids[0]).sync, mode === 'concurrent' ? 'synced' : 'uncertain'));
        if (mode === 'concurrent-fail') await f.getByRole('alert').filter({ hasText: '权限' }).waitFor();
        await firstLoading.waitFor({ state: 'hidden' });
        assert.ok(await secondLoading.isVisible(), '其他待办仍显示处理中');
        assert.equal(await second.isDisabled(), true, '第二条保持独立处理中');
        writeFileSync(join(home, 'release-remote-2'), '');
        await check('并行待办二', true).waitFor();
        await t.waitFor(async () => assert.equal(await check('并行待办二', true).isDisabled(), false));
        await secondLoading.waitFor({ state: 'hidden' });
        const state = await snapshot();
        assert.equal(state.tasks.find((task) => task.id === ids[0]).done, mode === 'concurrent');
        assert.equal(state.tasks.find((task) => task.id === ids[1]).done, true);
        assert.equal(ledger().filter((args) => args.includes('done')).length, 2, '重复点击只提交一次');
        await check('并行待办二', true).click();
        await check('并行待办二').waitFor();
        await t.waitFor(async () => assert.equal(await check('并行待办二').isDisabled(), false));
        assert.equal((await snapshot()).tasks.find((task) => task.id === ids[1]).done, false);
        assert.equal(await f.getByRole('dialog').count(), 0, '重新打开也直接执行');
      });
    }
  }
});

test('删除待办在整页使用右侧确认面板，取消保留记录，确认只移除本机待办', async (t) => {
  for (const surface of ['page', 'panel']) {
    await t.test(surface, async (t) => {
      const { open, snapshot, call, home } = await launch(t);
      const { f, click, btn, shot } = await open({ surface, width: 1100 });
      const profile = (await snapshot()).profile;
      const id = await call('saveTask', profile, '', '', 0, { title: '删除确认测试', due: 0, priority: 20, note: '' });
      const task = (await snapshot()).tasks.find((task) => task.id === id);
      await call('apply', profile, id, task.revision, 'publish', true);
      await f.locator('.task-detail h2').filter({ hasText: '删除确认测试' }).waitFor();
      await f.locator('.task-detail').getByText('已同步', { exact: true }).waitFor();
      const remoteBefore = readFileSync(join(home, 'tasks.json'), 'utf8');
      await btn('移除待办').focus();
      await btn('移除待办').press('Enter');
      const dialog = f.getByRole('dialog', { name: '从本机移除待办？' });
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('data-slot'), surface === 'page' ? 'sheet-content' : 'dialog-content');
      assert.equal(await dialog.getAttribute('data-side'), surface === 'page' ? 'right' : null);
      await dialog.evaluate(async (el) => { await Promise.allSettled(el.getAnimations().map((a) => a.finished)); });
      const bounds = await dialog.boundingBox();
      assert.ok(bounds);
      if (surface === 'page') {
        assert.equal(Math.round(bounds.x + bounds.width), 1100);
        assert.equal(Math.round(bounds.width), 560);
      } else assert.ok(Math.abs(bounds.x + bounds.width / 2 - 550) < 2);
      await f.locator('[role=dialog] button:focus').filter({ hasText: '取消' }).waitFor();
      await shot('delete-confirm-' + surface);
      await dialog.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await f.locator('[aria-label="移除待办"]:focus').waitFor();
      assert.equal((await snapshot()).tasks.length, 1);
      await btn('移除待办').click();
      await dialog.getByRole('button', { name: '移除', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal((await snapshot()).tasks.length, 0);
      assert.equal(readFileSync(join(home, 'tasks.json'), 'utf8'), remoteBefore);
    });
  }
});

test('批量删除支持筛选全选、取消、冲突保护，并跳过同步中的待办', async (t) => {
  for (const surface of ['page', 'panel']) {
    await t.test(surface, async (t) => {
      const { open, snapshot, call, home } = await launch(t);
      const { f, click, shot, resize } = await open({ surface, width: surface === 'page' ? 1100 : 360, scheme: surface === 'panel' ? 'dark' : 'light' });
      const profile = (await snapshot()).profile;
      const ids = [];
      for (const title of ['清理合同一', '清理合同二', '保留报表', '同步中的待办']) {
        const id = await call('saveTask', profile, '', '', 0, { title, due: 0, priority: 20, note: '' });
        ids.push(id);
        if (ids.length === 2 || ids.length === 4) {
          let task = (await snapshot()).tasks.find((task) => task.id === id);
          await call('apply', profile, id, task.revision, 'publish', true);
          if (ids.length === 2) {
            task = (await snapshot()).tasks.find((task) => task.id === id);
            await call('apply', profile, id, task.revision, 'done', true);
          }
        }
      }
      await f.locator('.task-filters').waitFor();
      await click('全部');
      await f.locator('.task-row').nth(3).waitFor();
      writeFileSync(join(home, 'mode'), 'concurrent');
      const pending = (await snapshot()).tasks.find((task) => task.id === ids[3]);
      const inFlight = call('apply', profile, pending.id, pending.revision, 'done', true);
      void inFlight.catch(() => {});
      await t.waitFor(() => assert.ok(existsSync(join(home, 'started-remote-2'))));
      await f.locator('.task-list').getByRole('status', { name: '正在处理 同步中的待办', exact: true }).waitFor();
      const remoteBefore = readFileSync(join(home, 'tasks.json'), 'utf8');
      await click('批量删除');
      const selection = f.getByRole('group', { name: '批量删除待办', exact: true });
      assert.equal(await f.getByRole('checkbox', { name: '选择 同步中的待办', exact: true }).isDisabled(), true);
      assert.equal(await f.locator('.task-detail').count(), 0);
      await f.getByRole('checkbox', { name: '选择 保留报表', exact: true }).click();
      await selection.getByText('已选 1 项').waitFor();
      const search = f.getByLabel('搜索待办或联系人');
      await search.fill('清理合同');
      await selection.getByText('已选 0 项').waitFor();
      const all = f.getByRole('checkbox', { name: '选择当前筛选结果', exact: true });
      await all.focus();
      await all.press('Space');
      await selection.getByText('已选 2 项').waitFor();
      await f.getByRole('checkbox', { name: '选择 清理合同一', exact: true }).click();
      assert.equal(await all.getAttribute('aria-checked'), 'mixed');
      await all.click();
      await selection.getByText('已选 2 项').waitFor();
      await layout(f, surface + '批量选择');
      await shot('batch-selection-' + surface);
      if (surface === 'panel') {
        await resize(200, 640);
        await layout(f, '200px批量选择');
        await resize(360, 710);
      }
      await click('删除所选');
      const dialog = f.getByRole('dialog', { name: '删除所选 2 条待办？', exact: true });
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('data-slot'), surface === 'page' ? 'sheet-content' : 'dialog-content');
      await layout(f, surface + '批量确认');
      await shot('batch-confirm-' + surface);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal((await snapshot()).tasks.length, 4);
      await click('删除所选');
      const changed = (await snapshot()).tasks.find((task) => task.id === ids[0]);
      await call('changeTask', profile, changed.id, changed.revision, 'done');
      await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
      await dialog.getByRole('alert').filter({ hasText: '账号或记录已变化' }).waitFor();
      assert.equal((await snapshot()).tasks.length, 4, '冲突时整批保留');
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await click('删除所选');
      await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual((await snapshot()).tasks.map((task) => task.draft.title).sort(), ['保留报表', '同步中的待办'].sort());
      assert.equal(readFileSync(join(home, 'tasks.json'), 'utf8'), remoteBefore);
      await search.fill('');
      await f.locator('.task-row').nth(1).waitFor();
      assert.equal(await selection.count(), 0);
      writeFileSync(join(home, 'release-remote-2'), '');
      await inFlight;
    });
  }
});

test('本人发送的关键词消息自动生成本地待办，重复推送只保留一条', async (t) => {
  const { open, snapshot, ledger } = await launch(t, 'self-message');
  const { f, click } = await open();
  await click('监听规则');
  await f.getByRole('switch', { name: '启用 群里 @我的消息' }).click();
  await f.getByText(/已启用 0 条规则/).waitFor();
  await click('新建规则');
  await f.getByRole('option', { name: /客户反馈群/ }).click();
  await f.getByLabel('规则名称').fill('本人消息');
  await f.getByLabel('关键词').fill('看一下');
  await click('创建规则');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  await click('启动监听');
  await f.locator('.message-row').waitFor();
  await click('钉钉待办');
  await f.locator('.task-row').filter({ hasText: '看一下 cps 的 工位为啥不能 创建成功' }).waitFor();
  const state = await snapshot();
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].person, 'self-open');
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].source, state.messages[0].id);
  assert.equal(state.tasks[0].sync, 'local');
  assert.ok(ledger().every((args) => !args.includes('create') && !args.includes('messages-send')));
  await click('停止监听');
});

test('监听编辑使用右侧面板，整页和侧栏保持各自布局', async (t) => {
  const { open, snapshot } = await launch(t);
  for (const surface of ['page', 'panel']) {
    const { f, click, btn, resize, shot } = await open({ surface, width: 1100, height: 780, scheme: surface === 'panel' ? 'dark' : 'light' });
    assert.equal(await f.locator('.page-shell').count(), surface === 'page' ? 1 : 0);
    assert.equal(await f.locator('[data-panel-surface=sidebar]').count(), surface === 'panel' ? 1 : 0);
    if (surface === 'panel') {
      const toolbar = f.locator('.panel-shell > [data-panel-header]');
      const style = await toolbar.evaluate(el => ({ height: el.getBoundingClientRect().height, padding: getComputedStyle(el).paddingLeft, title: getComputedStyle(el.querySelector('[data-panel-heading]')).fontSize }));
      assert.equal(style.height, 56);
      assert.equal(style.padding, '20px');
      assert.equal(style.title, '14px');
    }
    await click('设置');
    await shot('settings-' + surface);
    await click('监听规则');
    const status = await f.locator('.panel-status').boundingBox();
    assert.ok(status && (surface === 'page' ? status.y < 5 : status.y > 700));
    await btn('编辑 群里 @我的消息').focus();
    await btn('编辑 群里 @我的消息').press('Enter');
    const editor = f.getByRole('dialog', { name: '编辑监听规则' });
    assert.equal(await editor.getAttribute('data-slot'), 'sheet-content');
    assert.equal(await editor.getAttribute('data-side'), 'right');
    await editor.evaluate(async (el) => { await Promise.allSettled(el.getAnimations().map((a) => a.finished)); });
    const bounds = await editor.boundingBox();
    assert.ok(bounds);
    assert.equal(Math.round(bounds.x + bounds.width), 1100);
    assert.equal(Math.round(bounds.y), 0);
    assert.equal(Math.round(bounds.height), 780);
    assert.equal(Math.round(bounds.width), 560);
    const spacing = await editor.evaluate((el) => {
      const css = (selector) => getComputedStyle(el.querySelector(selector));
      return {
        title: css('h2').fontSize,
        header: css('[data-panel-header]').paddingLeft,
        body: css('[data-panel-body]').paddingLeft,
        footer: css('[data-panel-footer]').paddingRight,
      };
    });
    assert.deepEqual(spacing, { title: '14px', header: '20px', body: '20px', footer: '20px' });
    await f.getByRole('combobox', { name: '监听范围' }).click();
    await f.getByRole('option', { name: '指定群聊', exact: true }).click();
    await f.getByRole('option', { name: /客户反馈群/ }).click();
    await f.getByLabel('关键词').fill('看一下');
    await layout(f, surface + '右侧编辑面板');
    await shot('rule-panel-' + surface);
    await resize(355, 590);
    const narrow = await editor.boundingBox();
    assert.ok(narrow && Math.round(narrow.x) === 0 && Math.round(narrow.width) === 355);
    const footer = await editor.locator('footer').boundingBox();
    const header = await editor.locator('[data-panel-header]').boundingBox();
    await editor.locator('[data-panel-body]').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    assert.deepEqual(await editor.locator('footer').boundingBox(), footer);
    assert.deepEqual(await editor.locator('[data-panel-header]').boundingBox(), header);
    assert.ok(footer && Math.round(footer.y + footer.height) === 590);
    await layout(f, surface + '窄屏规则编辑');
    await shot('rule-panel-' + surface + '-narrow');
    await click('取消');
    await editor.waitFor({ state: 'hidden' });
    await f.locator('[aria-label="编辑 群里 @我的消息"]:focus').waitFor();
    assert.equal((await snapshot()).rules[0].keywords, '');
    await click('编辑 群里 @我的消息');
    await f.getByLabel('关键词').fill('看一下');
    await click('保存修改');
    await editor.waitFor({ state: 'hidden' });
    assert.equal((await snapshot()).rules[0].keywords, '看一下');
    await click('编辑 群里 @我的消息');
    await f.getByLabel('关键词').fill('');
    await click('保存修改');
    await editor.waitFor({ state: 'hidden' });
  }
});

test('无推送的可见面板使用版本号恢复', async (t) => {
  const { open, call, methods } = await launch(t);
  const { f } = await open({ push: false });
  await call('demo', true);
  await f.locator('.task-row').nth(3).waitFor();
  assert.ok(methods.includes('desk.revision'));
  await call('demo', false);
  await call('start', 'example:person');
  await f.locator('.customer-data').getByText('ke@example.com').waitFor();
  await call('stop', 'example:person');
});
test('左侧整页、浅深色主题、联系人、规则与示例空间', async (t) => {
  const { open, snapshot } = await launch(t);
  const { f, btn, click, shot, theme } = await open({ width: 1088, height: 680, deviceScaleFactor: 1.5 });
  await shot('welcome');
  await click('先看看示例');
  await btn('退出示例').waitFor();
  assert.ok((await snapshot()).tasks.every((t) => t.test));
  await f.locator('.task-row').filter({ hasText: '导出月报' }).locator('button:not(.task-check)').click();
  await f.locator('.customer-data').getByText('刘舟').waitFor();
  await layout(f, '宽屏待办');
  await shot('tasks');
  await click('关闭详情');
  await f.locator('.task-detail').waitFor({ state: 'detached' });
  await f.getByLabel('搜索待办或联系人').fill('刘舟');
  assert.equal(await f.locator('.task-row').count(), 1);
  await f.locator('.task-row button:not(.task-check)').first().click();
  await f.locator('.original').click();
  await f.locator('.customer-data').waitFor();
  await layout(f, '消息详情');
  await shot('inbox');
  await theme('dark');
  await shot('inbox-dark');
  await click('联系人');
  await click('用户资料');
  await f.locator('.person-row').filter({ hasText: '刘舟' }).click();
  await layout(f, '客户资料');
  await shot('contacts-dark');
  await theme('light');
  await shot('contacts');
  await click('监听规则');
  await layout(f, '示例规则');
  await shot('rules');
  await click('设置');
  await layout(f, '示例设置');
  await click('退出示例');
  await btn('粘贴消息').waitFor();
  assert.equal((await snapshot()).tasks.length, 0);
});
test('收集文本、编辑规则、切换账号和个人待办同步确认', async (t) => {
  const { open, snapshot, ledger } = await launch(t);
  const { f, btn, click, shot } = await open({ width: 420, height: 670 });
  await click('粘贴消息');
  await f.getByLabel('发送人').fill('周宁');
  await f
    .getByLabel('消息内容')
    .fill(
      '姓名：郑可\n单位：星海设计（示例）\n邮箱：ke@example.com\n需求：请安排企业版的续费演示\n回访时间：明天下午四点半\n优先级：高',
    );
  await click('收集并识别');
  await f.locator('.message-row').click();
  await f.locator('.customer-data').getByText('郑可').waitFor();
  await click('返回列表');
  await click('联系人');
  await click('用户资料');
  await f.locator('.person-row').click();
  await f.locator('.customer-data').getByText('星海设计（示例）').waitFor();
  await f.locator('.task-inline button:not(.task-check)').click();
  await click('同步到钉钉');
  await f.getByRole('dialog').getByRole('button', { name: '同步到钉钉', exact: true }).click();
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await snapshot()).tasks[0].sync, 'synced');
  assert.ok(ledger().every((args) => !args.join(' ').includes('ke@example.com')));
  await click('返回待办列表');
  await click('监听规则');
  await click('新建规则');
  await f.getByRole('option', { name: /客户反馈群/ }).click();
  await f.getByLabel('规则名称').fill('客户工单');
  await f.getByLabel('关键词').fill('报错，故障');
  await click('每条生成待办');
  await shot('rule-edit');
  await click('创建规则');
  await btn('编辑 客户工单').waitFor();
  assert.equal((await snapshot()).rules.length, 2);
  await click('设置');
  await f.getByRole('combobox', { name: '钉钉账号' }).click();
  await f.getByRole('option', { name: /李欣/ }).click();
  await f.getByText('李欣', { exact: true }).first().waitFor();
  assert.equal((await snapshot()).tasks.length, 0);
  await click('检查登录');
  await f.getByText('已核实当前账号的登录状态').waitFor();
  const toggle = f.getByRole('switch', { name: '自动同步到钉钉' });
  await toggle.click();
  await click('取消');
  assert.equal((await snapshot()).prefs.autoSync, false);
  await click('钉钉待办');
  await click('新建待办');
  await f.getByLabel('待办标题').fill('核实合同签收');
  await click('明天');
  await click('创建待办');
  await btn('编辑待办').waitFor();
  await click('移除待办');
  await click('移除');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await snapshot()).tasks.length, 0);
});
test('窄侧栏与整页尺寸适配、返回列表和弹窗', async (t) => {
  const { open } = await launch(t);
  const { f, btn, click, shot, resize, theme } = await open({ width: 360, height: 680 });
  const problems = [];
  const check = async (width, stage) => {
    try {
      await layout(f, width + ' ' + stage);
    } catch (e) {
      problems.push([width, stage, e.actual]);
      await shot('size-' + width + stage);
    }
  };
  // Exercise the uncached picker first at a width where the results move the dialog footer.
  const sizes = [450, 200, 220, 250, 280, 315, 320, 360, 390, 420, 520, 640, 768, 900, 1300];
  for (const width of sizes) {
    await resize(width, width === 280 ? 420 : 640);
    await check(width, '初始待办');
    await click('新建待办');
    await check(width, '新待办');
    await click('取消');
    await click('设置');
    await check(width, '设置');
    await click('监听规则');
    await check(width, '规则');
    await click('新建规则');
    const cancel = btn('取消');
    const before = await cancel.boundingBox();
    await f.getByText('共 2 个群', { exact: true }).waitFor();
    const loaded = await cancel.boundingBox();
    assert.ok(before && loaded && Math.abs(before.y - loaded.y) < 2, width + 'px 群列表加载时移动了取消按钮');
    await check(width, '规则详情');
    await click('取消');
    await f.getByRole('dialog').waitFor({ state: 'hidden' });
    await click('钉钉待办');
  }
  await click('先看看示例');
  await btn('退出示例').waitFor();
  for (const width of sizes) {
    await resize(width, width === 280 ? 390 : 665);
    if ([220, 360, 640].includes(width)) await theme('dark');
    else await theme('light');
    await click('钉钉待办');
    await f.locator('.task-row').first().waitFor();
    await check(width, '任务列表');
    if ([200, 280, 360, 640].includes(width)) await shot('tasks-' + width);
    await f.locator('.task-row').filter({ hasText: '导出月报' }).locator('button:not(.task-check)').click();
    await check(width, '任务详情');
    if (width < 640) await click('返回待办列表');
    else await click('关闭详情');
    await click('消息收件箱');
    await check(width, '收件箱');
    await f.locator('.message-row').filter({ hasText: '刘舟' }).click();
    await check(width, '消息详情');
    if (width < 640) await click('返回列表');
    await click('联系人');
    await click('用户资料');
    await check(width, '资料列表');
    await f.locator('.person-row').first().click();
    await check(width, '资料详情');
    if (width < 640) await click('返回列表');
    await click('监听规则');
    await check(width, '规则组');
  }
  assert.deepEqual(problems, []);
});
test('登录可取消、权限错误可见、停止后可重新连接', async (t) => {
  const { open, home, snapshot, ledger } = await launch(t, 'login-wait');
  const { f, click, btn } = await open({ width: 365, height: 590 });
  await click('设置');
  await click('登录钉钉');
  await click('打开浏览器授权');
  await btn('取消登录').waitFor();
  for (let i = 0; i < 60 && !existsSync(join(home, 'login.pid')); i++)
    await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(existsSync(join(home, 'login.pid')));
  await click('取消登录');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  writeFileSync(join(home, 'mode'), 'fail');
  await click('监听规则');
  await click('启动监听');
  await f.locator('.status-link').filter({ hasText: '监听中断' }).waitFor();
  await f.getByRole('alert').filter({ hasText: '权限' }).getByRole('button', { name: '查看监听规则' }).click();
  await f.getByRole('heading', { name: '监听规则', exact: true }).waitFor();
  assert.equal((await snapshot()).running, false);
  writeFileSync(join(home, 'mode'), 'card');
  await click('启动监听');
  await f.locator('.status-link').filter({ hasText: '监听中' }).waitFor();
  await f.locator('.message-row').nth(1).waitFor();
  await click('停止监听');
  await f.locator('.panel-status .btn').filter({ hasText: '启动监听' }).waitFor();
  assert.equal((await snapshot()).running, false);
  assert.equal(ledger().filter((args) => args.includes('login')).length, 1);
});
test('显式开启自动同步，只创建本人任务，通知不含客户资料', async (t) => {
  const { open, snapshot, ledger, notifications } = await launch(t);
  const { f, click } = await open({ width: 890, height: 650 });
  await click('设置');
  await f.getByRole('switch', { name: '新待办通知' }).click();
  await f.locator('button[role=switch][aria-label="新待办通知"][aria-checked=true]').waitFor();
  await f.getByRole('switch', { name: '自动同步到钉钉' }).click();
  await click('开启自动同步');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  await click('钉钉待办');
  await f.locator('.panel-status .btn').click();
  await f.locator('.task-row').filter({ hasText: '已同步' }).waitFor();
  assert.equal((await snapshot()).tasks.filter((t) => t.remote).length, 1);
  const writes = ledger().filter((args) => args.includes('create'));
  assert.equal(writes.length, 1);
  assert.equal(writes[0][writes[0].indexOf('--executors') + 1], 'person');
  assert.ok(!/郑可|ke@example.com|星海设计/.test(JSON.stringify(writes)));
  // The worker coalesces notifications on a different channel from the
  // task snapshot. A fast sync may complete before the host receives it.
  await t.waitFor(() => assert.ok(notifications.length > 0), { timeout: 3000 });
  assert.deepEqual(notifications, [{ title: '钉钉任务待办', body: '从新消息中整理出 1 条待办。' }]);
  await click('停止监听');
  await f.locator('.panel-status .btn').filter({ hasText: '启动监听' }).waitFor();
});
test('未登录仍可整理用户资料，示例不会覆盖本机记录', async (t) => {
  const { open, snapshot, ledger } = await launch(t, 'signed-out');
  const { click, btn, f } = await open({ width: 360, height: 620 });
  await btn('连接钉钉').waitFor();
  await click('粘贴消息');
  await f.getByLabel('发送人').fill('测试同事');
  await f.getByLabel('消息内容').fill('联系人：杨可\n邮箱：yang@example.com');
  await click('收集并识别');
  await f.locator('.message-row').waitFor();
  await click('钉钉待办');
  await f.locator('.task-row').getByText('跟进客户资料').click();
  await f.locator('.customer-data').getByText('杨可').waitFor();
  assert.equal(await btn('同步到钉钉').count(), 0);
  await click('设置');
  await click('查看示例');
  await btn('退出示例').waitFor();
  assert.ok((await snapshot()).tasks.every((task) => task.test));
  await click('退出示例');
  await f.locator('.message-row').filter({ hasText: '测试同事' }).waitFor();
  const s = await snapshot();
  assert.equal(s.profile, '@local');
  assert.equal(s.tasks.length, 1);
  assert.equal(s.tasks[0].draft.title, '跟进客户资料');
  assert.ok(ledger().every((args) => args.includes('profile') && args.includes('list')));
});
test('超过 1 MiB 的中文历史能够在真实面板中解码和查找', async (t) => {
  const { call, open, methods } = await launch(t);
  await call('refreshAccounts');
  const text = '示例资料🌿'.repeat(1270);
  for (let i = 0; i < 60; i++) await call('collect', 'example:person', '测试人员', text + ' 归档' + i + '结束', false);
  const { f } = await open({ id: 'inbox', width: 1024, height: 680 });
  await f.locator('.message-row').nth(59).waitFor();
  assert.ok(methods.filter((name) => name === 'desk.next').length >= 2);
  await f.getByLabel('搜索消息或联系人').fill('归档27结束');
  await f.locator('.message-row').click();
  assert.equal(await f.locator('.document .selectable').first().textContent(), text + ' 归档27结束');
  await layout(f, '长消息');
});

test('shadcn 监听范围支持键盘和 Esc。指定群可即时过滤、多选、修改和清空', async (t) => {
  const { open, snapshot, ledger } = await launch(t);
  const { page, f, click, btn, shot, theme, resize } = await open({ width: 1088, height: 802, deviceScaleFactor: 1.5 });
  await click('监听规则');
  await click('新建规则');
  const scope = f.getByRole('combobox', { name: '监听范围' });
  const dialog = f.getByRole('dialog');
  const picker = f.locator('[data-target-kind=group]');
  const search = picker.locator('input');
  const options = picker.getByRole('option');
  await options.nth(1).waitFor();
  // Radix creates an aria-hidden, off-screen form mirror inside forms.
  assert.equal(await dialog.locator('select:not([aria-hidden=true])').count(), 0);
  assert.equal(await scope.getAttribute('data-slot'), 'select-trigger');
  assert.equal(await scope.evaluate((el) => el.tagName), 'BUTTON');
  assert.equal(await btn('查找').count(), 0);
  await scope.click();
  const popup = f.locator('[data-slot=select-content]');
  await popup.getByRole('option', { name: '全部群聊' }).waitFor();
  await shot('scope');
  await page.keyboard.press('Escape');
  await popup.waitFor({ state: 'hidden' });
  assert.ok(await dialog.isVisible());
  await scope.focus();
  await page.keyboard.press('Enter');
  // Radix moves focus asynchronously. Confirm the highlighted option before pressing Enter.
  const focused = popup.locator('[role=option]:focus');
  await focused.filter({ hasText: '指定群聊' }).waitFor();
  await page.keyboard.press('ArrowDown');
  await focused.filter({ hasText: '指定联系人' }).waitFor();
  await page.keyboard.press('Enter');
  await f.locator('[data-target-kind=sender]').waitFor();
  await scope.click();
  await popup.getByRole('option', { name: '指定群聊' }).click();
  await options.nth(1).waitFor();
  await search.fill('客户');
  assert.deepEqual(await options.allTextContents().then((rows) => rows.map((r) => r.slice(0, 5))), ['客户反馈群']);
  await options.first().click();
  await btn('移除 客户反馈群').waitFor();
  assert.ok(await btn('创建规则').isEnabled());
  await search.fill('ＧＲＯＵＰ-２');
  assert.equal(await options.count(), 1);
  assert.match(await options.innerText(), /研发协作群/);
  await page.keyboard.press('Enter');
  await btn('移除 研发协作群').waitFor();
  await f.getByText('已选 2 个群', { exact: false }).waitFor();
  await click('清空群聊搜索');
  assert.equal(await options.count(), 2);
  assert.equal(await picker.locator('[aria-checked=true]').count(), 2);
  await shot('groups');
  await theme('dark');
  await resize(365, 690);
  await layout(f, '多群窄面板');
  await shot('groups-dark');
  await search.fill('并不存在的群');
  await f.getByText('没有匹配的群聊').waitFor();
  await page.waitForTimeout(415);
  assert.equal(ledger().filter((args) => args.includes('+chat-search')).length, 1);
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isVisible());
  assert.equal(await options.count(), 2);
  await f.getByLabel('规则名称').fill('项目协作');
  await click('创建规则');
  await btn('编辑 项目协作').waitFor();
  const saved = (await snapshot()).rules[1];
  assert.deepEqual(
    saved.groups.map((g) => g.id),
    ['group-1', 'group-2'],
  );
  assert.equal(saved.target, '');
  await click('编辑 项目协作');
  await btn('移除 研发协作群').waitFor();
  await click('移除 客户反馈群');
  await click('保存修改');
  await dialog.waitFor({ state: 'hidden' });
  const last = (await snapshot()).rules[1];
  assert.equal(last.target, 'group-2');
  assert.equal(last.label, '研发协作群');
  assert.equal(last.id, saved.id);
  await click('编辑 项目协作');
  await click('清空');
  assert.ok(await btn('保存修改').isDisabled());
  await click('取消');
  assert.equal(ledger().filter((args) => args.includes('+my-groups')).length, 1);
});

test('联系人即时筛选并单选，缓存仅在当前账号复用', async (t) => {
  const { open, ledger, snapshot } = await launch(t);
  const { f, click, btn } = await open({ width: 475, height: 760 });
  const contacts = async () => {
    await click('监听规则');
    await click('新建规则');
    await f.getByRole('combobox', { name: '监听范围' }).click();
    await f.getByRole('option', { name: '指定联系人' }).click();
  };
  await contacts();
  const list = f.locator('[data-target-kind=sender]');
  const options = list.getByRole('option');
  await options.nth(1).waitFor();
  const input = list.locator('input');
  await input.fill('袁');
  assert.equal(await options.count(), 1);
  await options.first().click();
  await btn('移除 袁可').waitFor();
  await input.fill('person02');
  await options.first().click();
  await btn('移除 陈默').waitFor();
  assert.equal(await btn('移除 袁可').count(), 0);
  await click('创建规则');
  await btn('编辑 陈默').waitFor();
  assert.equal((await snapshot()).rules[1].target, 'person02');
  assert.equal(ledger().filter((a) => a.includes('search')).length, 0);
  await click('设置');
  await f.getByRole('combobox', { name: '钉钉账号' }).click();
  await f.getByRole('option', { name: /李欣/ }).click();
  await f.getByText('李欣', { exact: true }).first().waitFor();
  await contacts();
  await options.nth(1).waitFor();
  assert.deepEqual(
    ledger()
      .filter((a) => a.includes('+friend-list'))
      .map((a) => a[a.indexOf('--profile') + 1]),
    ['example:person', 'example:second'],
  );
  await click('取消');
});

test('Work 任务草稿按点击目标传递待办或消息，过滤联系人资料与备注，拒绝后可重试', async (t) => {
  const { open, call, snapshot, ledger } = await launch(t);
  await call('refreshAccounts');
  await call(
    'collect',
    'example:person',
    '测试同事',
    '姓名：顾舟\n联系方式：user@example.com\n需求：请下周确认材料',
    false,
  );
  const drafts = [];
  const { f, click } = await open({
    openTask(params) {
      drafts.push(params);
      if (drafts.length === 1) throw Error('任务授权已取消');
      return { opened: true };
    },
  });
  await click('编辑待办');
  await f.getByLabel('备注', { exact: true }).fill('这条备注不属于任务草稿');
  await f.getByLabel('待办标题').press('Control+Enter');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await snapshot()).tasks[0].draft.note, '这条备注不属于任务草稿');
  assert.deepEqual(drafts, []);
  await click('工作台');
  await f.getByRole('alert').filter({ hasText: '任务授权已取消' }).waitFor();
  await click('关闭提示');
  for (const [name, destination] of [
    ['工作台', 'workbench'],
    ['编排', 'orchestration'],
    ['自动化', 'automation'],
  ]) {
    if (name === '编排') await f.locator('.original').click();
    const size = drafts.length;
    await click(name);
    await f
      .getByRole('group', { name: '在 Work 中处理' })
      .getByRole('button', { name, exact: true })
      .and(f.locator(':enabled'))
      .waitFor();
    assert.equal(drafts.length, size + 1);
    const { input, ...target } = drafts.at(-1);
    assert.deepEqual(target, { command: 'follow-up', destination });
    assert.match(input, /确认材料/);
    assert.match(input, destination === 'workbench' ? /钉钉待办/ : /钉钉消息/);
    assert.doesNotMatch(input, /顾舟|user@example.com|example:person|测试同事|备注/);
  }
  assert.deepEqual(drafts[0], drafts[1]);
  assert.ok(ledger().every((args) => args.includes('profile') && args.includes('list')));
});

test('未提供任务接口时可选中并复制待办或消息草稿，不依赖剪贴板权限', async (t) => {
  const { open, call, ledger } = await launch(t);
  await call('refreshAccounts');
  await call(
    'collect',
    'example:person',
    '测试同事',
    '姓名：顾舟\n联系方式：user@example.com\n需求：请下周确认材料',
    false,
  );
  const { f, click, shot } = await open({ width: 1030, height: 710 });
  for (const [name, hint] of [
    ['工作台', '工作台新建对话'],
    ['编排', '编排'],
    ['自动化', '/ding-task'],
  ]) {
    if (name === '编排') await f.locator('.original').click();
    await click(name);
    const dialog = f.getByRole('dialog', { name: '复制任务草稿' });
    await dialog.waitFor();
    assert.ok((await dialog.innerText()).includes(hint));
    assert.equal(await dialog.getAttribute('data-side'), 'right');
    const text = dialog.getByRole('textbox', { name: '任务草稿', exact: true });
    assert.doesNotMatch(await text.inputValue(), /顾舟|user@example.com|example:person/);
    assert.match(await text.inputValue(), /确认材料/);
    assert.ok(
      await text.evaluate((el) => el.readOnly && el.selectionStart === 0 && el.selectionEnd === el.value.length),
    );
    if (name === '自动化') await shot('copy-draft');
    await click('关闭');
  }
  assert.ok(ledger().every((a) => a.includes('profile') && a.includes('list')));
});

test('部分目录先过滤，未命中时防抖补查，取消过期请求', async (t) => {
  const { open, ledger, methods } = await launch(t, 'partial');
  const { page, f, click } = await open({ width: 390, height: 710 });
  await click('监听规则');
  await click('新建规则');
  const pick = f.locator('[data-target-kind=group]');
  const input = pick.locator('input');
  const options = pick.getByRole('option');
  const remote = () =>
    ledger()
      .filter((a) => a.includes('+chat-search'))
      .map((a) => a[a.indexOf('--query') + 1]);
  await options.filter({ hasText: '已知客户群' }).waitFor();
  await input.fill('已知');
  await page.waitForTimeout(420);
  assert.deepEqual(remote(), []);
  await input.fill('消');
  await input.fill('消失');
  await input.fill('延迟');
  for (let i = 0; i < 80 && !remote().length; i++) await page.waitForTimeout(35);
  assert.deepEqual(remote(), ['延迟']);
  await input.fill('联调');
  await options.filter({ hasText: '联调项目群' }).waitFor();
  assert.deepEqual(remote(), ['延迟', '联调']);
  assert.ok(methods.includes('desk.cancel'));
  await options.first().click();
  await input.fill('已知');
  await options.filter({ hasText: '已知客户群' }).click();
  await click('清空群聊搜索');
  assert.equal(await options.count(), 2);
  await input.fill('空列表');
  await f.getByText('没有匹配的群聊').waitFor();
  await input.fill('联调');
  await options.filter({ hasText: '联调项目群' }).waitFor();
  await input.fill('空列表');
  await page.waitForTimeout(420);
  assert.deepEqual(remote(), ['延迟', '联调', '空列表']);
  await click('清空群聊搜索');
  assert.equal(await pick.locator('[aria-checked=true]').count(), 2);
  await click('取消');
});

test('目录权限错误可以重试，长群名窄屏回显且提交前提示来源上限', async (t) => {
  const { home, open } = await launch(t, 'directory-denied');
  const { f, click, btn, resize } = await open({ width: 320, height: 590 });
  await click('监听规则');
  await click('新建规则');
  await f.getByRole('alert').filter({ hasText: '权限' }).waitFor();
  writeFileSync(join(home, 'mode'), 'long-groups');
  await click('重试');
  const pick = f.locator('[data-target-kind=group]');
  const options = pick.getByRole('option');
  await options.nth(33).waitFor({ state: 'attached' });
  await options.first().click();
  await layout(f, '长群名');
  await resize(215, 525);
  await layout(f, '长群名小屏幕');
  await resize(860, 800);
  for (let i = 1; i < 32; i++) await options.nth(i).click();
  await f.getByRole('alert').filter({ hasText: '最多同时监听 32 个来源' }).waitFor();
  assert.ok(await btn('创建规则').isDisabled());
  await options.nth(31).click();
  assert.ok(await btn('创建规则').isEnabled());
  await click('取消');
});

test('在面板多选两个群后仅订阅选中群，分群去重并分别生成待办', async (t) => {
  const { open, ledger, snapshot } = await launch(t, 'groups');
  const { f, click, btn, shot } = await open({ width: 1088, height: 774, deviceScaleFactor: 1.5 });
  await click('监听规则');
  const initial = f.getByRole('switch').first();
  assert.equal(await initial.getAttribute('aria-checked'), 'true');
  await initial.click();
  await f.getByText(/已启用 0 条规则/).waitFor();
  await click('新建规则');
  const picker = f.locator('[data-target-kind=group]');
  const names = ['客户反馈群', '研发协作群'];
  for (const name of names) {
    await picker.locator('input').fill(name);
    await picker.getByRole('option').filter({ hasText: name }).click();
    await btn('移除 ' + name).waitFor();
  }
  await f.getByLabel('规则名称').fill('指定项目群');
  await click('创建规则');
  await f.getByText('已启用 1 条规则，监听来源 2 / 32。只收集启动后的消息。').waitFor();
  await btn('启动监听').first().click();
  await f.locator('.message-row').nth(3).waitFor();
  await click('监听规则');
  for (const name of names)
    await f
      .locator('.rule-row p')
      .filter({ hasText: name + ' · 已连接 · 已收 2 条' })
      .waitFor();
  assert.ok(await btn('编辑 指定项目群').isDisabled());
  await shot('groups-running');
  const subscriptions = ledger().filter((a) => a.includes('+listen-im'));
  assert.deepEqual(
    subscriptions.map((a) => a[a.indexOf('--kind') + 1]),
    ['group', 'group'],
  );
  assert.deepEqual(subscriptions.map((a) => a[a.indexOf('--chat-id') + 1]).sort(), ['group-1', 'group-2']);
  const state = await snapshot();
  assert.equal(state.messages.length, 4);
  assert.equal(state.tasks.length, 2);
  assert.equal(
    state.tasks.every((t) => t.draft.title.includes('确认订单')),
    true,
  );
  assert.deepEqual(
    state.tasks.map((task) => state.messages.find((m) => m.id === task.source).origin).sort(),
    names.slice().sort(),
  );
  assert.ok(ledger().every((a) => !a.includes('todo') && !a.includes('messages-reply') && !a.includes('+chat-search')));
  await click('停止监听');
  await btn('启动监听').first().waitFor();
  assert.equal((await snapshot()).running, false);
  await click('钉钉待办');
  await f.locator('.task-row').nth(1).waitFor();
  await layout(f, '双群待办');
});

async function groupDialog(t, mode, size = { width: 600, height: 870 }) {
  const env = await launch(t, mode);
  const ui = await env.open(size);
  await ui.click('监听规则');
  await ui.click('新建规则');
  const pick = ui.f.locator('[data-target-kind=group]');
  const requests = (name = '+my-groups') => env.ledger().filter((args) => args.includes(name));
  return {
    ...env,
    ...ui,
    pick,
    requests,
    options: pick.getByRole('option'),
    input: pick.locator('input'),
    mode: (v) => writeFileSync(join(env.home, 'mode'), v),
  };
}

test('自动翻页读取 1207 个群，末页群支持本地过滤、键盘多选、刷新与编辑回显', async (t) => {
  const { page, pick, requests, click, options, input, f, btn, snapshot, shot, resize } = await groupDialog(
    t,
    'pages-many',
    { width: 1030, height: 855, deviceScaleFactor: 1.5 },
  );
  await pick.getByText('共 1207 个群', { exact: true }).waitFor();
  assert.equal(requests().length, 9);
  assert.deepEqual(
    requests().map((a) => (a.includes('--cursor') ? a[a.indexOf('--cursor') + 1] : '')),
    [
      '',
      'opaque+page=/2',
      'opaque+page=/3',
      'after-200',
      'after-400',
      'after-600',
      'after-800',
      'after-1000',
      'after-1200',
    ],
  );
  assert.equal(await options.first().getAttribute('aria-setsize'), '1207');
  const firstBatch = await options.count();
  assert.ok(firstBatch >= 200 && firstBatch < 1207, 'only mount the first batch');
  await options.first().click();
  const list = pick.locator('[cmdk-list]');
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await options.nth(firstBatch).waitFor({ state: 'attached' });
  // Scrolling alone can reach the very end without a keyword or a new request.
  for (let i = firstBatch * 2; i < 1207; i += firstBatch) {
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await options.nth(i).waitFor({ state: 'attached' });
  }
  await options.nth(1206).scrollIntoViewIfNeeded();
  assert.match(await options.nth(1206).innerText(), /最后一页的项目群/);
  assert.equal(requests().length, 9);
  await input.fill('ＴＥＡＭ-１２０７');
  await options.filter({ hasText: '最后一页的项目群' }).waitFor();
  assert.equal(await options.count(), 1);
  await page.keyboard.press('Enter');
  await btn('移除 最后一页的项目群').waitFor();
  await input.fill('最后一页');
  await pick.getByText('匹配 1 个 · 共 1207 个群', { exact: true }).waitFor();
  assert.equal(await options.first().getAttribute('aria-checked'), 'true');
  await shot('group-last');
  await click('刷新群列表');
  await pick.getByText('匹配 1 个 · 共 1207 个群', { exact: true }).waitFor();
  assert.equal(requests().length, 18);
  assert.equal(await input.inputValue(), '最后一页');
  await btn('移除 协作群 1').waitFor();
  await btn('移除 最后一页的项目群').waitFor();
  await click('清空群聊搜索');
  await shot('group-directory');
  await resize(265, 620);
  await layout(f, '上千个群');
  await resize(650, 820);
  await f.getByLabel('规则名称').fill('跨页协作');
  await click('创建规则');
  await click('编辑 跨页协作');
  assert.deepEqual(
    (await snapshot()).rules[1].groups.map((g) => g.id),
    ['team-1', 'team-1207'],
  );
  await btn('移除 最后一页的项目群').waitFor();
  await input.fill('team-1207');
  assert.equal(await options.first().getAttribute('aria-checked'), 'true');
  await input.fill('不存在的群');
  await pick.getByText('没有匹配的群聊').waitFor();
  await page.waitForTimeout(450);
  assert.equal(requests('+chat-search').length, 1);
  assert.equal(requests().length, 18);
  await click('取消');
  await click('设置');
  await f.getByRole('combobox', { name: '钉钉账号' }).click();
  await f.getByRole('option', { name: /李欣/ }).click();
  await f.getByRole('combobox', { name: '钉钉账号' }).filter({ hasText: '李欣' }).waitFor();
  await click('监听规则');
  await click('新建规则');
  await options.filter({ hasText: '另一个账号的群' }).waitFor();
  await pick.getByText('共 1 个群', { exact: true }).waitFor();
  await input.fill('team-1207');
  await pick.getByText('没有匹配的群聊').waitFor();
  assert.equal(requests().length, 19);
  await click('取消');
});

test('目录续读遇到网络错误保留已选群，重试从失败页继续，空页后仍有结果', async (t) => {
  const { pick, requests, click, options, mode, btn, input, shot } = await groupDialog(t, 'pages-fail');
  await pick.getByRole('alert').filter({ hasText: '网络' }).waitFor();
  assert.equal(await options.count(), 2);
  await options.first().click();
  await shot('group-retry');
  mode('pages-recovered');
  await click('重试');
  await pick.getByText('共 3 个群', { exact: true }).waitFor();
  await btn('移除 协作群 1').waitFor();
  assert.equal(await options.count(), 3);
  assert.equal(await options.first().getAttribute('aria-checked'), 'true');
  await input.fill('协作群 3');
  await options.first().click();
  await btn('移除 协作群 3').waitFor();
  assert.deepEqual(
    requests().map((a) => (a.includes('--cursor') ? a[a.indexOf('--cursor') + 1] : '')),
    ['', 'opaque+page=/2', 'opaque+page=/2', 'opaque+page=/3'],
  );
  assert.equal(requests('+chat-search').length, 0);
  await click('取消');
});

test('分页时可边选边搜，关闭面板取消请求，重开后续读且不额外查找', async (t) => {
  const { pick, requests, click, options, mode, btn, input, page, methods } = await groupDialog(t, 'pages-slow');
  await pick.getByText(/已加载 2 个群，继续加载中/).waitFor();
  await options.first().click();
  await btn('移除 协作群 1').waitFor();
  await input.fill('协作群 3');
  await page.waitForTimeout(430);
  assert.equal(requests('+chat-search').length, 0);
  assert.equal(requests().length, 2);
  await click('取消');
  mode('pages-live');
  await click('新建规则');
  await pick.getByText(/已加载 2 个群，继续加载中/).waitFor();
  await input.fill('协作群 3');
  await options.filter({ hasText: '协作群 3' }).waitFor();
  await pick.getByText('匹配 1 个 · 共 3 个群', { exact: true }).waitFor();
  assert.ok(methods.includes('desk.cancel'));
  assert.equal(requests('+chat-search').length, 0);
  assert.equal(requests().length, 4);
  await click('取消');
});

test('游标循环停止自动翻页，明确提示不完整，可重新获取群列表', async (t) => {
  const { pick, requests, click, options, mode } = await groupDialog(t, 'pages-loop');
  await pick.getByRole('alert').filter({ hasText: '未加载完整' }).waitFor();
  assert.equal(await options.count(), 3);
  assert.equal(requests().length, 3);
  mode('pages-recovered');
  await click('刷新群列表');
  await pick.getByText('共 3 个群', { exact: true }).waitFor();
  assert.equal(requests().length, 6);
  assert.equal(await pick.getByRole('alert').count(), 0);
  await click('取消');
});

test('缺少群 ID 不会误报完整，保留无名称群和后续页，排除单聊', async (t) => {
  const { pick, options, requests, click } = await groupDialog(t, 'pages-missing-id');
  await pick.getByRole('alert').filter({ hasText: '缺少有效群 ID' }).waitFor();
  await pick.getByText('已加载 2 个群', { exact: true }).waitFor();
  assert.equal(await options.count(), 2);
  assert.match(await options.first().innerText(), /id-only/);
  assert.match(await options.last().innerText(), /协作群 2/);
  assert.equal(requests().length, 2);
  await click('取消');
});

test('大目录补查读取全部搜索页，合并后保留超过 1000 条的原始群', async (t) => {
  const { pick, requests, click, options, input, btn, page } = await groupDialog(t, 'pages-partial');
  await pick.getByRole('alert').filter({ hasText: '未加载完整' }).waitFor();
  await input.fill('最新');
  await options.filter({ hasText: '最新补查二' }).click();
  await btn('移除 最新补查二').waitFor();
  assert.equal(await options.count(), 2);
  assert.equal(requests('+chat-search').length, 2);
  await input.fill('最后一页');
  await options.filter({ hasText: '最后一页的项目群' }).click();
  await btn('移除 最后一页的项目群').waitFor();
  await pick.getByText('匹配 1 个 · 已加载 1209 个群').waitFor();
  await page.waitForTimeout(450);
  assert.equal(requests('+chat-search').length, 2);
  assert.equal(requests().length, 9);
  await click('取消');
});

test('补查中断时保留已返回的选项和重试入口', async (t) => {
  const { pick, requests, click, options, input, mode } = await groupDialog(t, 'pages-search-fail');
  await pick.getByRole('alert').filter({ hasText: '未加载完整' }).waitFor();
  await input.fill('新群');
  await pick.getByRole('alert').filter({ hasText: '网络' }).waitFor();
  await options.filter({ hasText: '新群补查部分' }).waitFor();
  await options.filter({ hasText: '新群补查一' }).waitFor();
  mode('pages-partial');
  await click('重试');
  await options.filter({ hasText: '新群补查二' }).waitFor();
  assert.equal(requests('+chat-search').length, 4);
  await click('取消');
});

test('刷新失败仍保留上次完整目录和选择，恢复后更新群数', async (t) => {
  const { pick, options, mode, input, btn, click, requests } = await groupDialog(t, 'pages-recovered');
  await pick.getByText('共 3 个群', { exact: true }).waitFor();
  await options.last().click();
  await btn('移除 协作群 3').waitFor();
  mode('pages-fail');
  await click('刷新群列表');
  await pick.getByRole('alert').filter({ hasText: '网络' }).waitFor();
  assert.equal(await options.count(), 3);
  await input.fill('协作群 3');
  assert.equal(await options.first().getAttribute('aria-checked'), 'true');
  mode('pages-many');
  await click('重试');
  await pick.getByText(/共 1207 个群/).waitFor();
  await btn('移除 协作群 3').waitFor();
  assert.equal(requests('+chat-search').length, 0);
  await click('取消');
});

test('群目录合并共同群和会话，找回外部评审群，已有匹配即时显示，零匹配自动补查', async (t) => {
  const { pick, input, options, btn, click, requests, page } = await groupDialog(t, 'external');
  await pick.getByText('共 6 个群', { exact: true }).waitFor();
  assert.equal(requests('search-common').length, 2);
  assert.equal(requests('list-all-conversations').length, 1);
  assert.equal(requests('+chat-list-mine').length, 1);
  assert.equal(await options.filter({ hasText: '单聊' }).count(), 0);
  assert.equal(await options.filter({ hasText: '已退群' }).count(), 0);
  await input.fill('9.3.10');
  await options.filter({ hasText: '9.3.10迭代需求评审' }).click();
  await btn('移除 9.3.10迭代需求评审').waitFor();
  await input.fill('外部群');
  await options.first().click();
  await btn('移除 新外部群').waitFor();
  await page.waitForTimeout(470);
  assert.equal(requests('+chat-search').length, 0);
  await input.fill('新项目');
  await options.filter({ hasText: '新项目讨论群' }).waitFor();
  assert.equal(requests('+chat-search').length, 1);
  await input.fill('9.3.10迭代需求评审');
  assert.equal(await options.first().getAttribute('aria-checked'), 'true');
  await click('取消');
});

test('补充群目录中断时仍可选择其他来源的群，重试恢复缺失项', async (t) => {
  const { pick, options, mode, click, btn } = await groupDialog(t, 'external-fail');
  await pick.getByRole('alert').filter({ hasText: '网络' }).waitFor();
  await options.filter({ hasText: '9.3.10迭代需求评审' }).click();
  mode('external');
  await click('重试');
  await pick.getByText('共 6 个群', { exact: true }).waitFor();
  await btn('移除 9.3.10迭代需求评审').waitFor();
  await click('取消');
});

async function checkSheetValues(f, stacked) {
  const values = f.locator('[data-sheet-values]');
  await values.locator('dd').nth(1).waitFor();
  assert.deepEqual(await values.locator('dt').allTextContents(), ['当前值', '建议值']);
  assert.deepEqual(await values.locator('dd').allTextContents(), ['全部月份，所有部门', '保留当前选中的月份和部门']);
  const [current, proposed] = await values
    .locator('div')
    .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
  if (stacked) {
    assert.ok(proposed.top >= current.bottom && proposed.left === current.left, '窄面板的对照需要上下排列');
  } else {
    assert.ok(proposed.left >= current.right && proposed.top === current.top, '宽面板的对照需要左右排列');
  }
}

test('表格收集按本人、状态与来源行核对，勾选加入、重复收集、查看原始位置和清除', async (t) => {
  const { open, ledger, snapshot } = await launch(t, 'sheets');
  const { f, click, btn, shot, resize, theme } = await open({ width: 1088, height: 800, deviceScaleFactor: 1.5 });
  await click('表格收集');
  await btn('收集最近一个月').waitFor();
  assert.equal(await f.getByRole('switch', { name: '自动加入本地待办' }).getAttribute('aria-checked'), 'true');
  await shot('sheets-entry');
  await click('收集最近一个月');
  await f.getByText('本次新增 2 条待办').waitFor({ timeout: 15000 });
  await f.getByText('3 份表格 · 5 条问题 · 3 条待确认').waitFor();
  assert.equal((await snapshot()).tasks.length, 2);
  const pick = f.getByRole('combobox', { name: '筛选表格问题' });
  assert.equal(await pick.getAttribute('data-slot'), 'select-trigger');
  await f.getByText('导出月报时丢失筛选条件', { exact: true }).waitFor();
  assert.equal(await f.getByText('复制链接时出现重复提示').count(), 0);
  assert.equal(await f.getByText('客户列表无法返回上一页').count(), 0);
  await checkSheetValues(f, false);
  const search = f.getByRole('textbox', { name: '搜索文件、工作表或问题' });
  for (const text of ['所有部门', '选中的月份']) {
    await search.fill(text);
    await checkSheetValues(f, false);
    assert.equal(await f.getByText('个人中心头像更新后仍显示旧图').count(), 0);
  }
  await search.clear();
  const checkbox = f.getByRole('checkbox', { name: '选择 个人中心头像更新后仍显示旧图' });
  await checkbox.click();
  await shot('sheets');
  await layout(f, '表格收集');
  await theme('dark');
  await resize(360, 760);
  await layout(f, '表格窄栏');
  await checkSheetValues(f, true);
  await shot('sheets-dark');
  await pick.click();
  await f.getByRole('option', { name: '待确认' }).click();
  await f.getByText('日期格式 · 统一报表中的日期格式', { exact: true }).waitFor();
  assert.equal(await f.getByText('导出月报时丢失筛选条件').count(), 0);
  await search.fill('APP-022');
  assert.equal(await checkbox.getAttribute('aria-checked'), 'true');
  await click('加入本地待办');
  await f.getByText(/2 条待确认/).waitFor();
  assert.equal((await snapshot()).tasks.length, 3);
  await click('重新收集');
  await btn('取消收集').waitFor();
  await btn('重新收集').waitFor({ timeout: 15000 });
  await f.getByText('3 份表格 · 5 条问题 · 2 条待确认').waitFor();
  assert.equal((await snapshot()).tasks.length, 3);
  await resize(1088, 810);
  await theme('light');
  await click('导出月报时丢失筛选条件');
  await f.getByText('来源表格', { exact: true }).waitFor();
  await f.getByText('问题清单 · 第 4 行 · APP-021', { exact: true }).waitFor();
  assert.equal(await f.locator('.task-row').filter({ hasText: '手动添加' }).count(), 0);
  await f.locator('.task-row').filter({ hasText: '新版体验问题汇总.XLSX' }).filter({ hasText: '第 4 行' }).waitFor();
  await checkSheetValues(f, true);
  await shot('sheet-task');
  const taskSearch = f.getByLabel('搜索待办或联系人');
  for (const text of ['全部月份', '保留当前选中']) {
    await taskSearch.fill(text);
    await f.locator('.task-row').filter({ hasText: '导出月报时丢失筛选条件' }).waitFor();
    assert.equal(await f.locator('.task-row').count(), 1);
  }
  await click('表格收集');
  await click('清除表格收集结果');
  await click('清除');
  await btn('收集最近一个月').waitFor();
  assert.equal((await snapshot()).tasks.length, 3);
  assert.ok(
    ledger().every(
      (a) => !a.includes('todo') && !a.includes('--yes') && !a.includes('export') && !a.includes('+listen-im'),
    ),
  );
});

test('表格只使用本人最近访问记录、别名、关闭自动加入、窄面板和账号隔离', async (t) => {
  const { open, ledger, snapshot } = await launch(t, 'sheets');
  const { f, click, btn, resize } = await open({ width: 355, height: 680 });
  await click('表格收集');
  await btn('收集最近一个月').waitFor();
  await f.getByRole('textbox', { name: /我的姓名或别名/ }).fill('安安');
  await f.getByText(/只下载你最近一个月访问过的 XLSX/).waitFor();
  assert.equal(await f.getByRole('switch', { name: '包括在线表格' }).count(), 0);
  await f.getByRole('switch', { name: '自动加入本地待办' }).click();
  await click('收集最近一个月');
  await f.getByText('3 份表格 · 6 条问题 · 3 条待确认').waitFor({ timeout: 15000 });
  assert.equal((await snapshot()).tasks.length, 0);
  for (const width of [240, 280, 320, 390, 465, 640, 710, 820, 860, 1010]) {
    await resize(width);
    await layout(f, '表格宽度' + width);
    if (width === 240) await checkSheetValues(f, true);
  }
  await f.getByRole('combobox', { name: '筛选表格问题' }).click();
  await f.getByRole('option', { name: '本人负责' }).click();
  await f.getByText('切换组织后列表未刷新', { exact: true }).waitFor();
  assert.equal(await f.getByText('补齐审批页的空状态说明', { exact: true }).count(), 0);
  const calls = ledger().filter((a) => a.includes('--profile'));
  assert.deepEqual(
    calls.filter((a) => a.includes('+recent')).map((a) => a[a.indexOf('--operate-type') + 1]),
    ['0', '0', '0'],
  );
  assert.ok(calls.every((a) => a.includes('drive') && ['+recent', '+inspect', '+download'].includes(a[3])));
  assert.ok(
    calls.every((a) => !a.some((x) => ['old', 'online', 'unknown', 'future', 'unrelated', 'search'].includes(x))),
  );
  assert.deepEqual(
    calls
      .filter((a) => a.includes('+download'))
      .map((a) => a[a.indexOf('--node') + 1])
      .sort(),
    ['copy', 'drive', 'extra', 'issues'],
  );
  await click('设置');
  await f.getByRole('combobox', { name: '钉钉账号' }).click();
  await f.getByRole('option', { name: /李欣/ }).click();
  await f.getByRole('combobox', { name: '钉钉账号' }).filter({ hasText: '李欣' }).waitFor();
  await click('表格收集');
  await btn('收集最近一个月').waitFor();
  assert.equal(await f.getByText('切换组织后列表未刷新').count(), 0);
});

test('表格收集没有访问记录时不查其他来源，访问记录无效时连文件详情也不读取', async (t) => {
  const { open, home, ledger, snapshot } = await launch(t, 'sheets-empty');
  const { f, click, btn } = await open({ width: 350, height: 655 });
  await click('表格收集');
  await click('收集最近一个月');
  await f.getByText('最近一个月没有访问过的 XLSX', { exact: true }).waitFor();
  writeFileSync(join(home, 'mode'), 'sheets-unvisited');
  await click('重新收集');
  await f.getByRole('alert').filter({ hasText: '缺少有效访问时间' }).waitFor();
  await btn('重新收集').waitFor();
  const calls = ledger().filter((a) => a.includes('--profile'));
  assert.equal(calls.length, 2);
  assert.ok(calls.every((a) => a[2] === 'drive' && a[3] === '+recent' && a[a.indexOf('--operate-type') + 1] === '0'));
  writeFileSync(join(home, 'mode'), 'sheets-no-issues');
  await click('重新收集');
  await f.getByText('1 份表格 · 0 条问题 · 0 条待确认', { exact: true }).waitFor();
  await f.getByText('客户回访数据.xlsx', { exact: true }).waitFor();
  await f.getByText(/^最近访问 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/).waitFor();
  assert.equal((await snapshot()).tasks.length, 0);
  await layout(f, '有访问记录但未发现问题的表格');
});

test('表格按访问时间排序，没有问题的新文件仍排在前面，默认展开第一份有问题的文件', async (t) => {
  const { open, snapshot } = await launch(t, 'sheets-newest-empty');
  const { f, click } = await open({ width: 810, height: 730 });
  await click('表格收集');
  await f.getByRole('switch', { name: '自动加入本地待办' }).click();
  await click('收集最近一个月');
  await f.getByText('导出月报时丢失筛选条件', { exact: true }).waitFor();
  const files = f.locator('section[aria-label$=".xlsx" i]');
  const order = async () => files.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  const expected = ['客户回访数据.xlsx', '新版体验问题汇总.XLSX'];
  assert.deepEqual(await order(), expected);
  const search = f.getByRole('textbox', { name: '搜索文件、工作表或问题' });
  await search.fill('xlsx');
  assert.deepEqual(await order(), expected);
  await search.clear();
  assert.deepEqual(await order(), expected);
  assert.equal((await snapshot()).tasks.length, 0);
});

test('表格读取失败可见，收集中途取消保留原报告', async (t) => {
  const { open, home } = await launch(t, 'sheets-fail');
  const { f, click, btn } = await open({ width: 393, height: 680 });
  await click('表格收集');
  await click('收集最近一个月');
  await f.getByText('读取异常', { exact: true }).waitFor({ timeout: 15000 });
  await f.getByRole('button', { name: /体验改进建议/ }).click();
  await f.getByRole('alert').filter({ hasText: '权限' }).waitFor();
  writeFileSync(join(home, 'mode'), 'sheets-wait');
  await click('重新收集');
  await click('取消收集');
  await f.getByRole('alert').filter({ hasText: '已取消收集' }).waitFor();
  await btn('重新收集').waitFor();
  await f.getByText('读取异常', { exact: true }).waitFor();
});

test('两处入口共用收集进度，清除预览时同步取消另一面板的勾选', async (t) => {
  const { open, snapshot } = await launch(t, 'sheets');
  const main = await open(),
    side = await open({ id: 'inbox', width: 348, scheme: 'dark' });
  await main.click('表格收集');
  await side.click('表格收集');
  await main.f.getByRole('switch', { name: '自动加入本地待办' }).click();
  await main.click('收集最近一个月');
  await side.btn('取消收集').waitFor();
  await main.click('联系人');
  await side.f.getByText('3 份表格 · 5 条问题 · 3 条待确认').waitFor({ timeout: 15000 });
  await side.btn('清除表格收集结果').waitFor({ timeout: 15000 });
  await side.f.getByRole('checkbox', { name: '选择 个人中心头像更新后仍显示旧图' }).click();
  await side.btn('加入本地待办').waitFor();
  await main.click('表格收集');
  await main.click('清除表格收集结果');
  await main.click('清除');
  await side.btn('收集最近一个月').waitFor();
  assert.equal(await side.btn('加入本地待办').count(), 0);
  assert.equal((await snapshot()).tasks.length, 0);
});

test('Work 协议 0 待办面板按能力打开自己的整页，拒绝时保留数据并可重试', async (t) => {
  const { open, snapshot, ledger } = await launch(t);
  const calls = [];
  const openPage = (params) => {
    calls.push(params);
    if (calls.length === 1) throw new Error('当前工作区已变化');
    return { opened: true };
  };
  const side = await open({ surface: 'panel', width: 350, height: 610, openPage });
  const main = await open({ surface: 'page', width: 1100, openPage });
  const inbox = await open({ id: 'inbox', width: 320, openPage });
  const unavailable = await open({ surface: 'panel', width: 320 });
  const label = '打开待办整页';
  for (const view of [main, inbox, unavailable]) assert.equal(await view.btn(label).count(), 0);
  assert.equal(await side.f.locator('nav').getAttribute('data-entry'), 'panel');
  assert.equal(await main.f.locator('nav').getAttribute('data-entry'), 'page');
  assert.equal(await inbox.f.locator('nav').getAttribute('data-entry'), 'inbox');
  assert.deepEqual(calls, []);
  const setPage = (enabled) => side.f.locator('html').evaluate((_, on) => window.setWorkMethod('work.openPage', on), enabled);
  await setPage(false);
  await side.btn(label).waitFor({ state: 'detached' });
  await setPage(true);
  await side.btn(label).waitFor();
  await side.click('新建待办');
  await side.f.getByLabel('待办标题').fill('在面板录入，整页继续处理');
  await side.click('创建待办');
  await main.f.locator('.task-row').filter({ hasText: '整页继续处理' }).waitFor();
  await side.click(label);
  await side.f.getByRole('alert').filter({ hasText: '当前工作区已变化' }).waitFor();
  assert.deepEqual(calls, [{}]);
  await side.f.locator('.task-detail').filter({ hasText: '整页继续处理' }).waitFor();
  await side.click('关闭提示');
  await side.click(label);
  await side.f.locator('[aria-label="打开待办整页"]:enabled').waitFor();
  assert.deepEqual(calls, [{}, {}]);
  assert.equal((await snapshot()).tasks.length, 1);
  for (const width of [200, 220, 280, 350, 450, 640, 1024]) {
    await side.resize(width, 590);
    await layout(side.f, '右侧打开整页 ' + width);
  }
  await side.resize(350, 610);
  await side.shot('quick-panel');
  assert.ok(ledger().every((a) => !a.includes('todo') && !a.includes('+listen-im')));
});

test('中文候选期间不会提交或关闭编辑框，Esc 返回后恢复键盘焦点', async (t) => {
  const { open, snapshot } = await launch(t);
  const { f, btn, page, click } = await open({ surface: 'panel', width: 380 });
  const trigger = btn('新建待办');
  await trigger.focus();
  await trigger.press('Enter');
  const field = f.getByLabel('待办标题');
  await field.fill('校对客户资料');
  await field.evaluate((input) => {
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '校' }));
    for (const key of ['Enter', 'Escape']) {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key,
          ctrlKey: true,
          isComposing: true,
          keyCode: 229,
        }),
      );
    }
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '校对' }));
  });
  assert.equal(await field.inputValue(), '校对客户资料');
  assert.equal((await snapshot()).tasks.length, 0);
  await page.keyboard.press('Escape');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  await f.locator('[aria-label="新建待办"]:focus').waitFor();
  await click('监听规则');
  await click('新建规则');
  const picker = f.locator('[data-target-kind=group]');
  const input = picker.locator('input');
  await picker.getByRole('option').first().waitFor();
  await input.fill('客户');
  await input.evaluate((field) => {
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  assert.equal(await btn('移除 客户反馈群').count(), 0);
  await input.press('Enter');
  await btn('移除 客户反馈群').waitFor();
  await click('取消');
  assert.equal((await snapshot()).rules.length, 1);
});

test('菜单缓存隐藏时暂停轮询，恢复后刷新列表并保留正在编辑的待办', async (t) => {
  const { open, methods, call, snapshot } = await launch(t);
  const { f, click, page } = await open({ push: false });
  const { profile } = await snapshot();
  await click('新建待办');
  const field = f.getByLabel('待办标题', { exact: true });
  await field.fill('未提交草稿');
  const visibility = (visible) => f.locator('html').evaluate((_, visible) => {
    window.postToPanel({ event: 'visibility.changed', payload: { visible } });
  }, visible);
  await visibility(false);
  await call('saveTask', profile, '', '', 0, { title: '来自侧栏的待办', priority: 20, due: 0, note: '' });
  const start = methods.length;
  await page.waitForTimeout(1700);
  assert.deepEqual(methods.slice(start), [], '隐藏期间不应轮询或获取快照');
  await visibility(true);
  await f.locator('.task-row').filter({ hasText: '来自侧栏的待办' }).waitFor();
  assert.equal(await field.inputValue(), '未提交草稿');
  await click('取消');
  assert.equal((await snapshot()).tasks.length, 1);
});

test('宿主切换任务或服务开关时，更新入口并保留当前操作', async (t) => {
  const { open, call, snapshot } = await launch(t);
  const sent = [];
  const { f, btn, click } = await open({ openTask(input) { sent.push(input); return { opened: true }; } });
  const { profile } = await snapshot();
  await call('saveTask', profile, '', '', 0, { title: '复核退货', priority: 20, due: 0, note: '' });
  const setMethod = (method, enabled) => f.locator('html').evaluate((_, args) => window.setWorkMethod(...args), [method, enabled]);
  await btn('工作台').waitFor();
  await setMethod('work.openTask', false);
  await f.locator('[aria-description="打开可以复制的任务草稿"]').first().waitFor();
  await click('工作台');
  await f.getByRole('dialog', { name: '复制任务草稿' }).waitFor();
  await click('关闭');
  assert.equal(sent.length, 0);
  await setMethod('work.openTask', true);
  await click('工作台');
  await t.waitFor(() => assert.equal(sent.length, 1));
  await setMethod('plugin.request', false);
  await f.getByRole('alert').filter({ hasText: '启动插件服务' }).waitFor();
  await setMethod('plugin.request', true);
  await f.getByRole('alert').filter({ hasText: '启动插件服务' }).waitFor({ state: 'hidden' });
  await f.locator('.task-detail h2').filter({ hasText: '复核退货' }).waitFor();
});
