import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addVisibleCheck,
  asAsset,
  checkScript,
  credentialURL,
  editForm,
  editScript,
  emptyForm,
  example,
  exportFile,
  importText,
  makeRequest,
  missingAssertion,
  newDraft,
  plan,
  readLimit,
  toYaml,
} from '../ui/core/trial.ts';
import { attachRun, blank, consume, fromCase, startTicket, validateDraft } from '../ui/core/project.ts';
import { checkPreview, checkRun, failureSummary } from '../ui/core/client.ts';
import { sampleCode } from './fixture.mjs';
const url = 'https://example.invalid/cart?a=1,2&b=3#list';
const draft = () => ({ ...newDraft(), form: { ...example } });
test('入口、显式预期与手填条件独立，搜索内容中的网址保持原样', () => {
  const p = plan({ ...emptyForm, prompt: '打开 ' + url + '，搜索网页\n点击确认提交，验证页面显示「提交成功」' });
  assert.equal(p.issue, '');
  assert.equal(p.input.url, url);
  assert.equal(p.input.steps, '搜索网页\n点击确认提交');
  assert.equal(p.input.expected, '页面显示「提交成功」');
  assert.equal(plan({ ...emptyForm, prompt: 'visit ' + url + ', click Submit, verify success' }).input.expected, 'success');
  assert.equal(plan({ ...example, prompt: '点击按钮并验证出现按钮', outcome: '我的条件' }).input.expected, '我的条件');
  assert.equal(
    plan({ ...example, prompt: '搜索 https://other.invalid，确认提交' }).input.steps,
    '搜索 https://other.invalid，确认提交',
  );
  assert.match(plan({ ...example, prompt: '新增记录', outcome: '' }).input.expected, /缺少明确证据/);
  assert.match(plan({ ...example, prompt: '打开 https://other.invalid，提交' }).issue, /入口/);
  assert.match(plan({ ...example, prompt: '{{step:login}}' }).issue, /公共步骤/);
});
test('不合法的入口不能运行，带用户名、密码的 URL 不写草稿', () => {
  for (const address of [
    '',
    'file:///tmp/x',
    'https://u:p@x.invalid',
    'https://@x.invalid',
    'http:///host',
    'foo',
    'https://x.in valid',
    'https://user%40company.com:p@local/',
    'https://name@example.org',
    'javascript:void(0)',
  ]) {
    const d = draft();
    d.form.address = address;
    assert.ok(plan(d.form).issue, address);
    assert.throws(() => makeRequest(d, false));
    if (credentialURL(address)) assert.throws(() => validateDraft(d));
  }
  assert.throws(() => importText('打开 https://test:fake@localhost，点击按钮', example));
  assert.deepEqual(importText('打开 ' + url + '，点击按钮，验证成功', example), {
    ...example,
    address: url,
    prompt: '点击按钮',
    outcome: '成功',
  });
});
test('跟随项目、省略上限与主动不限有不同请求，始终只有一条、一个 worker 和原址', () => {
  const d = draft();
  const request = makeRequest(d, false);
  assert.equal(request.workers, 1);
  assert.equal(request.environmentID, 'original');
  assert.deepEqual(Object.keys(request).sort(), ['browser', 'environmentID', 'screenshotPolicy', 'trial', 'workers']);
  assert.equal(Object.hasOwn(request.trial, 'replanningLimit'), false);
  assert.equal(readLimit({ ...example, planning: 'unlimited' }), 0);
  for (const rounds of ['0', '', '1e2', '2.0', '-1', ' 3', '9007199254740992'])
    assert.equal(readLimit({ ...example, planning: 'custom', rounds }), null);
  assert.equal(readLimit({ ...example, planning: 'custom', rounds: '57' }), 57);
});
test('脚本断言补入时保持字面量，未转换的操作禁止复跑', () => {
  const text = '金额 "$&" \n 元';
  const result = addVisibleCheck('await page.title()\n' + missingAssertion, text);
  assert.ok(result.includes(JSON.stringify(text)));
  assert.equal(checkScript(result), '');
  assert.ok(checkScript('// expect(test)'));
  assert.ok(checkScript(missingAssertion));
  assert.match(checkScript("throw new Error('请补充点击')\n" + result), /未转换/);
  assert.equal(addVisibleCheck(result, ' '), result);
  const d = draft();
  d.name = '带"引号"/名称';
  d.script.text = result;
  const file = exportFile(asAsset(d));
  assert.match(file.name, /\.spec\.ts$/);
  assert.doesNotMatch(file.name, /[/"]/);
  assert.ok(file.text.includes(JSON.stringify(d.name)));
  assert.ok(file.text.includes(result));
  assert.equal(file.text.match(/page\.goto/g).length, 1);
  const yaml = toYaml('用例', { url, steps: '点击按钮\n\n填写 "A"', expected: '显示\n完成' });
  assert.equal(yaml.match(/aiAct:/g).length, 2);
  assert.ok(yaml.includes(JSON.stringify('显示\n完成')));
});
test('只有同一入口、模型模式、浏览器和单行的宿主预览可被确认', () => {
  const request = makeRequest(draft(), false);
  const preview = {
    previewId: 'p',
    screenshotPolicy: 'all',
    total: 1,
    script: false,
    plan: {
      screenshotPolicy: 'all',
      workers: 1,
      browser: 'headed',
      model: 'local',
      cases: [{ url: example.address, login: false, usesAI: true, mode: 'ai', version: '1' }],
    },
  };
  checkPreview(preview, request);
  for (const change of [
    { workers: 2 },
    { screenshotPolicy: 'failure' },
    { model: '' },
    { cases: [{ ...preview.plan.cases[0], version: '' }] },
    { modelIssue: '没有配置模型' },
    { browser: 'headless' },
    { cases: [{ ...preview.plan.cases[0], login: true }] },
    { cases: [{ ...preview.plan.cases[0], url: 'https://other.invalid' }] },
  ])
    assert.throws(() => checkPreview({ ...preview, plan: { ...preview.plan, ...change } }, request));
  assert.throws(() => checkRun({ runId: 'wrong', status: 'passed', rows: [] }, 'expected'));
});
function result(id, mode = 'ai', status = 'passed') {
  return {
    runId: id,
    name: '原始提示词',
    status,
    browser: 'headed',
    started: 2026,
    duration: 1820,
    model: 'provider',
    error: '原始错误',
    rows: [{ mode, rowId: 'row', index: 0, status, category: '断言失败：敏感信息' }],
  };
}
test('AI 试跑和 V1 的复跑分别记账。编辑使 V2 待复跑，修改任务使来源失效', () => {
  const project = { ...blank(), draft: draft() };
  const ai = consume(attachRun(project, startTicket(project.draft, false), 'a'), result('a'));
  const code = editScript(ai.draft.script, sampleCode);
  ai.draft = { ...ai.draft, script: code };
  const request = makeRequest(ai.draft, true);
  assert.equal(request.trial.trialRunID, 'a');
  const checked = consume(attachRun(ai, startTicket(ai.draft, true), 'b'), result('b', 'script'));
  assert.equal(checked.history.length, 2);
  assert.equal(checked.history[0].sourceId, 'a');
  assert.equal(checked.draft.script.verifiedBy, 'b');
  const changed = editScript(checked.draft.script, sampleCode + '\n// change');
  assert.equal(changed.version, 2);
  assert.equal(changed.verifiedBy, undefined);
  assert.equal(editScript(changed, sampleCode).version, 2);
  for (const patch of [{ address: url }, { prompt: '改变操作' }, { outcome: '不同预期' }, { browser: 'headless' }]) {
    const modified = editForm(checked.draft, patch);
    assert.equal(modified.script.source, undefined);
    assert.equal(modified.script.verifiedBy, undefined);
    assert.throws(() => makeRequest(modified, true));
  }
  const asset = { ...asAsset(checked.draft), id: 'asset' };
  assert.equal(fromCase({ asset, script: checked.draft.script, browser: 'headed' }).script.verifiedBy, 'b');
  assert.equal(
    fromCase({ asset: { ...asset, script: 'other code' }, script: checked.draft.script, browser: 'headed' }).script
      .verifiedBy,
    undefined,
  );
});
test('失败、超时、停止、迟到成功、异批次结果都不能授权生成或验证', () => {
  for (const status of ['canceled', 'failed', 'timedOut', 'interrupted', 'stopped', 'passed']) {
    const p = { ...blank(), draft: draft() };
    const ticket = startTicket(p.draft, false);
    const started = attachRun(p, { ...ticket, stopping: status === 'passed' }, 'a');
    assert.equal(consume(started, result('other')), started);
    const terminal = consume(started, result('a', 'ai', status));
    assert.equal(terminal.draft.script.source, undefined);
    assert.notEqual(terminal.latest.status, 'passed');
    assert.equal(consume(terminal, result('a')), terminal);
  }
  const p = { ...blank(), draft: draft() };
  const started = attachRun(p, startTicket(p.draft, false), 'a');
  assert.throws(() => consume(started, { ...result('a'), rows: [] }));
});
test('失败摘要仅包含白名单标签及数值，原始文本不会带到聊天', () => {
  const run = result('secret-run', 'script', 'failed');
  const summary = failureSummary(run, 3);
  assert.doesNotMatch(summary, /原始|secret|敏感|provider/);
  assert.match(summary, /第 3 步/);
});

test('注释和字符串中的 expect 无法作为验证依据，排除不属于本次试跑的报告内容', () => {
  for (const line of [
    "const example = 'expect(page)'",
    'await page.title() // expect(title)',
    "/* await expect(page).toHaveTitle('title') */",
  ]) {
    assert.match(checkScript(line), /缺少断言/);
  }
  assert.equal(checkScript("await expect.poll(async()=>page.title()).toBe('Test')"), '');
  const run = result('row');
  run.rows[0].capture = { data: 'unrelated' };
  run.profiles = ['not-needed'];
  const checked = checkRun(run);
  assert.equal(checked.profiles, undefined);
  assert.equal(checked.rows[0].capture, undefined);
  assert.throws(() => checkRun({ ...run, total: 2 }));
  assert.throws(() => checkRun({ ...run, rows: [{ ...run.rows[0], index: 1 }] }));
});

test('错误截图策略独立传给 AI 试跑与脚本复跑，并保留在草稿中', () => {
  const d = draft();
  assert.equal(makeRequest(d, false).screenshotPolicy, 'all');
  d.form.screenshotPolicy = 'failure';
  assert.equal(makeRequest(d, false).screenshotPolicy, 'failure');
  d.script = { text: 'await expect(page).toHaveTitle("完成")', version: 1,
    source: { runId: 'source', rowId: 'row', input: plan(d.form).input } };
  assert.equal(makeRequest(d, true).screenshotPolicy, 'failure');
});
