import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { append, byteSize, changeRow, instruction, parsePlan, restore, sample, targetIssue, template } from '../ui/plan.ts';
import { desktopClient, normalizeRun, validateScheme } from '../ui/client.ts';
import { desktopSamples, hostSamples, sampleRun } from '../ui/shared/contracts/host.ts';
import { fingerprint } from '../check-ui.mjs';

test('v2 仅沙箱。两个安装包都包含离线页面和侧栏', () => {
  assert.equal(JSON.parse(readFileSync('ui-build.json')).fingerprint, fingerprint());
  for (const path of ['dist/test-desktop/', 'dist/editor/test-desktop/']) {
    const pkg = JSON.parse(readFileSync(path + 'work-plugin.json'));
    assert.equal(pkg.id, 'test-desktop');
    const panel = pkg.contributes.panels.find((p) => p.id === pkg.leftSidebar[0].panel);
    assert.equal(panel.icon, pkg.id);
    const icon = readFileSync(path + panel.icon + '.svg', 'utf8');
    assert.equal(icon, readFileSync('src/test-desktop.svg', 'utf8'));
    assert.doesNotMatch(icon, /<(?:script|foreignObject|image)|href=|onload=/i);
    const images = [pkg.cover, ...(pkg.screenshots ?? [])].filter(Boolean);
    assert.equal(images.length, path.includes('editor/') ? 0 : 3);
    for (const img of images) {
      assert.ok(img.alt && img.caption);
      assert.equal(readFileSync(path + img.path).toString('ascii', 1, 4), 'PNG');
    }
    assert.equal(pkg.manifestVersion, 2);
    assert.equal(pkg.execution, 'sandboxed-ui');
    assert.ok(!pkg.main);
    assert.equal(pkg.commands[0].slash, 'test-desktop');
    assert.equal(pkg.capabilities.includes('testing:desktop'), !path.includes('editor/'));
    assert.ok(!pkg.capabilities.includes('automation:write'));
    for (const entry of [pkg.leftSidebar[0], pkg.contributes.panels[0]]) {
      assert.equal(entry.frame, 'iframe');
      const html = readFileSync(path + entry.entry, 'utf8');
      assert.doesNotMatch(html, /https?:|<iframe/);
      for (const [, file] of html.matchAll(/(?:href|src)="\.\/([\w.]+)"/g)) assert.ok(readFileSync(path + file).length > 1000);
    }
  }
});
test('中文解析和原始行定位。验证与输入兼容 Test', () => {
  const plan = parsePlan(sample);
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(
    plan.steps.map((s) => s.action),
    ['fill', 'down', 'right', 'press', 'check'],
  );
  const other = parsePlan('在「测试名称」输入「样例」\r\n\r\n验证「操作通过」\n向上滚动\n向左滚动');
  assert.deepEqual(
    other.steps.map((s) => s.line),
    [1, 3, 4, 5],
  );
  assert.deepEqual(
    other.steps.map((s) => s.action),
    ['fill', 'check', 'up', 'left'],
  );
  assert.equal(parsePlan(sample + '\n\n键入「x」').issues[0].line, 7);
  assert.equal(parsePlan('点击「好」\n'.repeat(41)).issues[0].line, 41);
  assert.equal(parsePlan('在「甲」填写「' + '测'.repeat(1365) + 'x」').issues.length, 0);
  assert.equal(byteSize('测'.repeat(1365) + 'xx'), 4097);
  assert.match(parsePlan('在「甲」填写「' + '测'.repeat(1365) + 'xx」').issues[0].message, /4096/);
  for (const text of [
    '点击',
    '向上滚动「」',
    '点击「 」',
    '在「   」填写「x」',
    '检查「a\u2028b」',
    '点击「test\u0000」',
    '执行脚本',
    '点击「提交」\r点击「关闭」',
    '在「测试」填写「密码」点击「确定」',
  ])
    assert.ok(parsePlan(text).issues.length, text);
  for (const name of ['\n点击', '确认」\n点击「危险', '测试\r', '「提交」', 'x\u2029y'])
    assert.throws(() => instruction({ action: 'press', name }));
});
test('只能保存白名单字段，重开为空占位符。按行移动删除不丢空行', () => {
  const parsed = parsePlan(sample);
  const steps = template(parsed);
  assert.ok(!JSON.stringify(steps).includes('样例'));
  const reload = parsePlan(restore(steps));
  assert.equal(reload.issues[0].missing, true);
  assert.equal(reload.steps[0].value, '');
  assert.deepEqual(template(reload), steps);
  assert.throws(() => template(parsePlan('运行脚本')));
  const text = '点击「一」\n\n检查「二」';
  assert.equal(changeRow(text, 3, 'up'), '检查「二」\n\n点击「一」');
  assert.equal(changeRow(text, 1, 'delete'), '\n检查「二」');
  assert.equal(append('a\n', 'b'), 'a\nb');
});
test('禁止筛选后解除重名和截断限制。省略方向名称必须唯一', () => {
  const controls = [
    { kind: 'press', name: '提交' },
    { kind: 'press', name: '提交' },
    { kind: 'vertical', name: '滚动' },
  ];
  assert.match(targetIssue({ action: 'press', name: '提交' }, controls, false), /多个/);
  assert.match(targetIssue({ action: 'down', name: '滚动' }, controls, true), /完整/);
  assert.equal(targetIssue({ action: 'check', name: '提交' }, controls, true), '');
  assert.equal(targetIssue({ action: 'up', name: '' }, controls, false), '');
  assert.match(targetIssue({ action: 'left', name: '' }, controls, false), /滚动/);
});
test('四种脱敏回放逐行排序去重，不渲染宿主额外字段', () => {
  for (const replay of Object.values(desktopSamples)) {
    assert.equal(replay.items.length, 5);
    assert.equal(replay.hasVideo, false);
    assert.doesNotMatch(JSON.stringify(replay), /样例|窗口标题|测试名称/);
  }
  const run = sampleRun('unknown', 4);
  run.rows = [...run.rows.reverse(), { ...run.rows[0], title: 'private', value: 'private', category: 'private' }];
  const out = normalizeRun({ ...run, window: 'private' });
  assert.doesNotMatch(JSON.stringify(out), /private/);
  assert.deepEqual(
    out.rows.map((r) => r.seq),
    [1, 2, 3, 4, 5],
  );
  assert.throws(() => normalizeRun({ ...run, total: 41 }));
  assert.throws(() => validateScheme({ name: 'bad' }));
  assert.doesNotMatch(JSON.stringify(hostSamples.approval), /样例/);
});
test('旧版 Work 按项目保存，避免覆盖并发更改，未授权不走全局私有存储', async () => {
  let identity = 'project-1';
  const kv = new Map();
  const api = {
    host: { has: (name) => !name.startsWith('testing.'), call: async () => (identity ? { workspaceId: identity } : null) },
    storage: { get: async (key) => kv.get(key), set: async (k, v) => kv.set(k, v) },
  };
  const client = desktopClient(api);
  const plan = parsePlan(sample);
  const item = await client.save('提交表单', plan.steps);
  assert.doesNotMatch(JSON.stringify([...kv.values()]), /样例|value/);
  identity = 'project-2';
  assert.deepEqual(await client.schemes(), []);
  identity = 'project-1';
  const next = await client.save('提交表单', plan.steps, item);
  assert.equal(next.revision, 2);
  await assert.rejects(client.save('提交表单', plan.steps, item), /更改/);
  await assert.rejects(client.save('提交表单', plan.steps), /同名/);
  await assert.rejects(client.remove(item));
  await client.remove(next);
  assert.deepEqual(await client.schemes(), []);
  identity = '';
  await assert.rejects(client.schemes(), /项目/);
  assert.equal(kv.size, 1);
});
test('只向服务发送预览，拒绝超过 128 KiB 的正文和无效分页', async () => {
  let calls = 0;
  const client = desktopClient({
    host: {
      has: () => true,
      call: async (method) => {
        calls++;
        return method.endsWith('read') ? { window: 'w', truncated: false, controls: [], next: 1 } : hostSamples.preview;
      },
    },
  });
  await assert.rejects(
    client.preview('session', Array(40).fill({ name: 'field', action: 'fill', value: '测'.repeat(1365) })),
    /128/,
  );
  assert.equal(calls, 0);
  await assert.rejects(client.read('session'));
  assert.equal(calls, 1);
});

test('分页读取项目方案并拒绝重复方案、循环游标和不安全名称', async () => {
  const item = (id) => ({ id, name: '方案 ' + id, revision: 1, updated: 1, steps: [{ action: 'press', name: '提交' }] });
  const pages = [
    { items: [item('p1')], total: 2, next: 1 },
    { items: [item('p2')], total: 2 },
  ];
  const client = desktopClient({ host: { has: () => true, call: async (_method, { cursor }) => pages[cursor] } });
  assert.deepEqual(
    (await client.schemes()).map((s) => s.id),
    ['p1', 'p2'],
  );
  pages[1].items = [item('p1')];
  await assert.rejects(client.schemes(), /刷新/);
  pages[0].items = [];
  await assert.rejects(client.schemes());
  await assert.rejects(client.save('名称「不合法」', parsePlan(sample).steps), /中文引号/);
  assert.throws(() => validateScheme({ ...item('p1'), name: '名称\n跨行' }));
  assert.equal(parsePlan('点击「坏\uFFFD」').issues.length, 1);
});
test('导入选区仅接受有限长度的正文，拒绝非文本、空白和过大选区', async () => {
  let value = { text: sample, other: 'private' };
  const client = desktopClient({ host: { has: () => true, call: async () => value } });
  assert.deepEqual(await client.importSelection(), { text: sample });
  for (const bad of [null, { text: 42 }, { text: '   ' }, { text: '测'.repeat(40961) }]) {
    value = bad;
    await assert.rejects(client.importSelection());
  }
});
