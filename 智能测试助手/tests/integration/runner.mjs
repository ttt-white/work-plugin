// Run the built iframe against Test's real Work service in an isolated test home.
// No installed Work data, account, website or paid model participates.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { fixture, methods } from '../fixture.mjs';
import { sandbox } from '../sandbox.mjs';

const root = resolve(import.meta.dirname, '../..');
const testRoot = resolve(process.env.TEST_ROOT || join(root, '../../应用/test'));
const dir = mkdtempSync(join(tmpdir(), 'trial-real-'));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^(MIDSCENE_|OPENAI_|WB_|WORKBENCH_|NODE_OPTIONS)/i.test(k)),
);
const html = readFileSync(join(root, 'tests/preview/todo.html'), 'utf8').replace(
  "entry.value='';",
  "if(title==='准备周报')fetch('/added');entry.value='';",
);
const counts = { visits: 0, added: 0, model: 0, plans: 0 };
const pendingVisit = Promise.withResolvers();
const web = createServer(async (req, res) => {
  if (req.url === '/pending') {
    pendingVisit.resolve();
    const timeout = setTimeout(() => res.writeHead(408).end(), 20000);
    res.once('close', () => clearTimeout(timeout));
    return;
  }
  if (req.url === '/') {
    counts.visits++;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
    return;
  }
  if (req.url === '/added') {
    counts.added++;
    res.end('ok');
    return;
  }
  if (req.url !== '/v1/chat/completions' || req.method !== 'POST') {
    res.writeHead(404).end();
    return;
  }
  counts.model++;
  let body = '';
  for await (const part of req) body += part;
  let content = '';
  if (body.includes('GUI click grounding')) content = '<|point|>[600,450]<|/point|>';
  else if (body.includes('<action-type>')) {
    counts.plans++;
    if (counts.plans === 1)
      content =
        '<planning>输入待办</planning><log>输入准备周报</log><action-type>Input</action-type><action-param-json>{"locate":{"prompt":"新增待办","point":[600,450]},"value":"准备周报"}</action-param-json>';
    else if (counts.plans === 2)
      content =
        '<planning>提交</planning><log>回车</log><action-type>KeyboardPress</action-type><action-param-json>{"keyName":"Enter"}</action-param-json>';
    else content = '<planning>Done</planning><complete success="true">Done</complete>';
  } else if (body.includes('StatementIsTruthy'))
    content = '<data-json>{"StatementIsTruthy":' + (counts.added === 1) + '}</data-json>';
  else {
    res.writeHead(400).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      id: 'local',
      object: 'chat.completion',
      model: 'deepseek-flash',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  );
});
function compile() {
  const backend = join(testRoot, 'backend');
  const replace = { [join(backend, 'trial_plugin_integration_test.go')]: join(import.meta.dirname, 'runner_test.go') };
  // The sidecar transport normally only builds alongside its dedicated main.
  // Include that transport in the test build with Test's own test helpers.
  const transport = join(backend, 'work_transport.go');
  const source = readFileSync(transport, 'utf8');
  if (source.startsWith('//go:build workrunner')) {
    const file = join(dir, 'transport.go');
    writeFileSync(file, source.replace('//go:build workrunner', ''));
    replace[transport] = file;
  }
  const overlay = join(dir, 'overlay.json');
  const binary = join(dir, 'runner.test');
  function build() {
    writeFileSync(overlay, JSON.stringify({ Replace: replace }));
    execFileSync('go', ['test', '-overlay=' + overlay, '-c', '-o', binary, './backend'], {
      cwd: testRoot,
      env,
      encoding: 'utf8',
    });
  }
  try {
    build();
  } catch (error) {
    // Only cover known compiler errors in the unfinished Test 0.4.0 checkout.
    // The video seek test exercises MediaURL. Asset import is outside this test.
    // Never change the external source tree or replace a working implementation.
    const diagnostics = [error.stdout, error.stderr].join('\n');
    const fixes = [
      [
        'work_runs.go',
        'not enough arguments in call to w.MediaURL',
        'w.MediaURL(r.ID,i)',
        'w.MediaURL(r.ID,"video",i)',
      ],
      ['work_actions.go', 'v.importAssets undefined', 'return v.importAssets(p,a)', 'return nil,workInvalid'],
    ];
    let patched = false;
    for (const [name, issue, old, patch] of fixes) {
      if (!diagnostics.split('\n').some((line) => line.includes(name + ':') && line.includes(issue))) continue;
      const file = join(backend, name),
        body = readFileSync(file, 'utf8');
      if (!body.includes(old)) throw error;
      console.warn('Temporary Go overlay for incomplete Test checkout:', name, issue);
      replace[file] = join(dir, name);
      writeFileSync(replace[file], body.replace(old, patch));
      patched = true;
    }
    if (!patched) throw error;
    build();
  }
  return binary;
}
function bridge(bin, origin) {
  const child = spawn(bin, ['-test.run=^TestTrialPluginRunner$', '-test.timeout=3m'], {
    cwd: testRoot,
    env: { ...env, TRIAL_FIXTURE: origin, TRIAL_NODE: process.execPath },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  const replies = new Map();
  let seq = 0;
  const output = createInterface({ input: child.stdout });
  output.on('line', (line) => {
    if (!line.startsWith('{')) {
      console.log(line);
      return;
    }
    const { Seq, Data, Error: issue } = JSON.parse(line);
    const task = replies.get(Seq);
    replies.delete(Seq);
    if (task) {
      if (issue) task.reject(Error(issue));
      else task.resolve(Data);
    }
  });
  output.on('close', () => {
    for (const task of replies.values()) task.reject(Error('Test service closed'));
  });
  function rpc(method, args = {}, approved = false, scope = 'a') {
    return new Promise((resolve, reject) => {
      const packet = {
        Seq: ++seq,
        Scope: scope.repeat(64),
        Kind: 'trial',
        Frame: 'trial_plugin_page',
        Method: method,
        Params: args,
        Approved: approved,
      };
      replies.set(seq, { resolve, reject });
      child.stdin.write(JSON.stringify(packet) + '\n');
    });
  }
  return {
    rpc,
    async close() {
      child.stdin.end();
      const [code] = await closed;
      assert.equal(code, 0);
    },
  };
}
const click = (frame, name) => frame.getByRole('button', { name, exact: true }).click();
const tab = (frame, name) => frame.getByRole('tab', { name }).click();
const visible = (frame, text) => frame.getByText(text, { exact: true }).first().waitFor({ timeout: 30000 });
async function exercise(browser, { rpc }, origin) {
  const allowed = new Set(
    [
      'runtime.status',
      'assets.list',
      'assets.save',
      'runs.preview',
      'runs.start',
      'runs.get',
      'runs.stop',
      'reports.list',
      'replay.list',
      'replay.image',
      'replay.openVideo',
      'drafts.generated',
    ].map((k) => 'testing.' + k),
  );
  const f = fixture({
    available: new Set(
      methods.filter((m) => !m.startsWith('testing.') || allowed.has(m) || m === 'testing.assets.export'),
    ),
  });
  const submitted = [];
  const video = Promise.withResolvers();
  f.intercept = async (method, args) => {
    if (!allowed.has(method)) return;
    if (method === 'testing.runs.preview') {
      assert.ok([origin + '/', origin + '/pending'].includes(args.request.trial.url));
      assert.equal(args.request.browser, 'headless');
    }
    let result = await rpc(method, args).catch((e) => {
      console.error(method, e.message);
      throw e;
    });
    if (result?.approval) {
      // Only the loopback task from this test may be acknowledged by the mock host.
      assert.ok(['testing.runs.start', 'testing.assets.save'].includes(method));
      assert.ok(result.approval.detail.includes(origin));
      result = await rpc(method, args, true).catch((e) => {
        console.error('after approval', method, e.message);
        throw e;
      });
    }
    if (method === 'testing.replay.openVideo') {
      // Stand in for the host media layer. Only a non-sensitive acknowledgement
      // ever crosses the sandbox boundary, never the ephemeral media URL.
      const url = new URL(result);
      assert.equal(url.hostname, '127.0.0.1');
      assert.equal(url.protocol, 'http:');
      const response = await fetch(url, { headers: { Range: 'bytes=0-31' }, redirect: 'error' });
      assert.equal(response.status, 206);
      assert.equal((await response.arrayBuffer()).byteLength, 32);
      video.resolve(args);
      return { opened: true };
    }
    if (method === 'testing.runs.start') submitted.push(result.runId);
    return result;
  };
  let ui = await sandbox(browser, f, { width: 1280, height: 900 });
  try {
    let frame = ui.frame;
    const runtime = await rpc('testing.runtime.status');
    assert.ok(runtime.tools && runtime.browsers?.['chromium-headless-shell'], JSON.stringify(runtime));
    console.log('Runtime', runtime.nodeVersion, runtime.playwright, runtime.midscene);
    await frame.locator('#address').fill(origin + '/');
    await frame.locator('#prompt').fill('在待办事项中添加「准备周报」，按回车提交。');
    await frame.locator('#outcome').fill('待办列表中出现「准备周报」');
    await frame.locator('#browser').click();
    await frame.getByRole('option', { name: '无头' }).click();
    await click(frame, '核对试跑');
    await visible(frame, '核对 AI 试跑');
    await ui.page.keyboard.press('Escape');
    const request = f.calls.find((c) => c.method === 'testing.runs.preview').args.request;
    for (const changes of [
      { url: origin.replace('://', '://example:invalid@') + '/' },
      { steps: '打开 http://127.0.0.1:1/，点击提交' },
    ]) {
      await assert.rejects(
        rpc('testing.runs.preview', {
          kind: 'trial',
          request: { ...request, trial: { ...request.trial, ...changes } },
        }),
      );
    }
    const firstPreview = await rpc('testing.runs.preview', { kind: 'trial', request });
    const notApproved = { previewId: firstPreview.previewId, requestId: 'unapproved_local_trial' };
    assert.ok((await rpc('testing.runs.start', notApproved)).approval);
    await assert.rejects(rpc('testing.runs.get', { requestId: notApproved.requestId }));
    await rpc('internal.detach');
    await assert.rejects(rpc('testing.runs.start', notApproved, true));
    assert.deepEqual(counts, { visits: 0, added: 0, model: 0, plans: 0 });
    await click(frame, '核对试跑');
    await click(frame, '确认试跑');
    await frame.getByText('运行中', { exact: true }).first().waitFor({ timeout: 13000 });
    await ui.close();
    ui = await sandbox(browser, f, { width: 1280, height: 900 });
    frame = ui.frame;
    await visible(frame, 'AI 试跑通过，V1 待复跑');
    assert.equal(submitted.length, 1);
    assert.equal(counts.added, 1);
    assert.ok(counts.plans >= 3 && counts.model > counts.plans);
    const first = { ...counts };
    const ai = await rpc('testing.runs.get', { runId: submitted[0] });
    const start = f.calls.find((c) => c.method === 'testing.runs.start');
    assert.equal((await rpc('testing.runs.start', start.args)).runId, ai.runId);
    assert.equal((await rpc('testing.runs.get', { requestId: start.args.requestId })).runId, ai.runId);
    await assert.rejects(rpc('testing.runs.get', { runId: ai.runId }, false, 'b'));
    const ref = { runId: ai.runId, rowId: ai.rows[0].rowId };
    const evidence = await rpc('testing.replay.list', ref);
    assert.ok(evidence.items.some((f) => f.source === 'midscene' && f.image));
    assert.equal(ai.rows[0].tokens, counts.model * 2);
    assert.ok(ai.rows[0].hasVideo);
    await frame.getByRole('region', { name: '步骤回放' }).getByRole('img').first().waitFor();
    await ui.shot('real-midscene');
    await click(frame, '播放');
    await click(frame, '暂停');
    await frame.getByRole('slider').press('End');
    await click(frame, '从此步播放视频');
    const location = await Promise.race([
      video.promise,
      new Promise((_, reject) => setTimeout(() => reject(Error('no video request')), 5500).unref()),
    ]);
    assert.equal(location.seq, evidence.items.at(-1).seq);
    assert.equal(location.runId, ai.runId);
    assert.equal(location.offsetMs, Math.max(0, evidence.items.at(-1).at - evidence.videoStarted));
    assert.deepEqual(counts, first);
    console.log('Midscene trial', first, 'frames', evidence.items.length);
    await tab(frame, /脚本草稿/);
    const editor = frame.locator('#scriptBody');
    const generated = await editor.inputValue();
    assert.match(generated, /准备周报/);
    assert.match(generated, /Enter/);
    if (generated.includes('请把上面的中文预期补充为 expect 断言')) {
      await frame.locator('#checkText').fill('准备周报');
      await click(frame, '补入断言');
    }
    const body = await editor.inputValue();
    assert.match(body, /await expect/);
    assert.doesNotMatch(body, /throw new Error/);
    const rerun = async () => {
      await click(frame, '复跑脚本');
      await frame.getByRole('checkbox').click();
      await click(frame, '确认复跑');
    };
    await rerun();
    await visible(frame, 'AI 试跑通过，V1 复跑通过');
    assert.equal(counts.model, first.model);
    assert.equal(counts.added, 2);
    await tab(frame, /脚本草稿/);
    await editor.fill(body + '\nawait expect(page.getByText("错误断言")).toBeVisible({timeout:500})');
    await rerun();
    await visible(frame, '定位失败');
    await click(frame, '定位失败');
    await visible(frame, 'AI 试跑通过，V2 复跑失败');
    await frame.getByRole('img', { name: '结尾截图' }).first().waitFor();
    await ui.shot('real-failed');
    assert.equal(counts.model, first.model);
    assert.equal(counts.added, 3);
    await tab(frame, /脚本草稿/);
    await editor.fill(body);
    await rerun();
    await visible(frame, 'AI 试跑通过，V3 复跑通过');
    assert.equal(counts.added, 4);
    assert.equal(counts.model, first.model);
    const reports = await rpc('testing.reports.list', {});
    assert.equal(reports.total, 4);
    assert.equal(new Set(submitted).size, 4);
    assert.deepEqual(
      reports.items.map((r) => r.status),
      ['passed', 'failed', 'passed', 'passed'],
    );
    await tab(frame, /脚本草稿/);
    await click(frame, '另存用例');
    await frame.locator('#saveName').fill('测试周报');
    await click(frame, '确认另存');
    await visible(frame, '已另存为新用例「测试周报」。');
    assert.equal((await rpc('testing.assets.list')).cases.length, 1);
    await click(frame, '导出');
    await click(frame, '选择保存位置');
    await visible(frame, '已导出测试文件。');
    assert.match(f.exported.text, /await page.goto/);
    assert.ok(f.exported.text.includes(origin + '/'));
    writeFileSync(join(dir, 'trial.spec.ts'), f.exported.text);
    symlinkSync(join(testRoot, 'node_modules'), join(dir, 'node_modules'), 'dir');
    const exported = spawn(
      process.execPath,
      [join(testRoot, 'node_modules/playwright/cli.js'), 'test', 'trial.spec.ts', '--reporter=line'],
      { cwd: dir, env, stdio: 'inherit' },
    );
    assert.equal((await once(exported, 'close'))[0], 0);
    assert.equal(counts.model, first.model);
    assert.equal(counts.added, 5);
    assert.deepEqual(ui.errors, []);
    assert.deepEqual(ui.network, []);
    console.log('Verified 4 separate records, saved copy and standalone exported spec', counts);
    await tab(frame, 'Midscene YAML');
    await click(frame, '另存用例');
    await click(frame, '确认另存');
    await visible(frame, '已另存为新用例「测试周报」。');
    const assets = (await rpc('testing.assets.list')).cases;
    assert.equal(assets.length, 2);
    assert.equal(new Set(assets.map((item) => item.id)).size, 2);
    assert.match(assets.find((row) => row.mode === 'yaml').yaml, /aiAssert:.*准备周报/);
    await click(frame, '新建试跑');
    await click(frame, '新建试跑');
    await frame.locator('#address').fill(origin + '/pending');
    await frame.locator('#prompt').fill('等待待办页面加载');
    await frame.locator('#browser').click();
    await frame.getByRole('option', { name: '无头' }).click();
    await click(frame, '核对试跑');
    await click(frame, '确认试跑');
    await Promise.race([
      pendingVisit.promise,
      new Promise((_, reject) => setTimeout(() => reject(Error('missing pending navigation')), 16000).unref()),
    ]);
    await click(frame, '停止');
    await visible(frame, '已取消');
    const canceled = await rpc('testing.runs.get', { runId: submitted.at(-1) });
    assert.equal(canceled.status, 'canceled');
    assert.equal(submitted.length, 5);
    await assert.rejects(rpc('testing.drafts.generated', { runId: canceled.runId, rowId: canceled.rows[0].rowId }));
    assert.equal(counts.model, first.model);
    assert.equal(counts.added, 5);
    assert.deepEqual(ui.errors, []);
    assert.deepEqual(ui.network, []);
    console.log('Verified approval invalidation, media seek, same-name YAML copy, and cancellation during navigation');

    // Remove only this temporary project's loopback counting model. Reopen the
    // saved Playwright copy in a fresh iframe with no provider configured.
    await visible(frame, '草稿已保存');
    await ui.close();
    const library = await rpc('testing.assets.list');
    assert.equal(library.providers.length, 1);
    const provider = library.providers[0];
    assert.equal(provider.baseURL, origin + '/v1');
    const remove = { revision: library.revision, id: provider.id };
    assert.ok((await rpc('testing.models.remove', remove)).approval);
    await rpc('testing.models.remove', remove, true);
    const withoutModel = await rpc('testing.assets.list');
    assert.equal(withoutModel.selected, 'env');
    assert.equal(withoutModel.providers?.length ?? 0, 0);
    ui = await sandbox(browser, f, { width: 1280, height: 900 });
    frame = ui.frame;
    await visible(frame, '未配置');
    await click(frame, '我的用例');
    await frame.getByRole('button', { name: /测试周报.*Playwright/ }).click();
    await click(frame, '打开副本');
    await visible(frame, 'V3 复跑通过');
    assert.equal(await frame.locator('#scriptBody').inputValue(), body);
    await click(frame, '核对试跑');
    await visible(frame, 'Midscene 测试模型');
    await click(frame, '完成');
    assert.equal(submitted.length, 5);
    await rerun();
    await visible(frame, 'AI 试跑通过，V3 复跑通过');
    assert.equal(submitted.length, 6);
    assert.equal(new Set(submitted).size, 6);
    assert.equal(counts.model, first.model);
    assert.equal(counts.added, 6);
    assert.deepEqual(ui.errors, []);
    assert.deepEqual(ui.network, []);
    console.log('Verified saved V3 in a fresh iframe with no model provider', counts);
  } catch (error) {
    console.error(
      (
        await ui.frame
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-1500),
      counts,
    );
    console.error(
      'Last calls:',
      f.calls.slice(-10).map((c) => c.method),
    );
    throw error;
  } finally {
    await ui.close();
  }
}
let service, browser;
try {
  const binary = compile();
  web.listen(0, '127.0.0.1');
  await once(web, 'listening');
  const origin = 'http://127.0.0.1:' + web.address().port;
  service = bridge(binary, origin);
  assert.equal((await service.rpc('hello')).protocol, 'work.testing/1');
  browser = await chromium.launch();
  await exercise(browser, service, origin);
} finally {
  try {
    await browser?.close();
    await service?.close();
  } finally {
    web.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
