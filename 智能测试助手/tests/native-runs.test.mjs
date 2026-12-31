import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Runs } from '../src/native/runs.mjs';

function fixture(t) {
  const parent = resolve(import.meta.dirname, '../.artifacts');
  mkdirSync(parent, { recursive:true });
  const dir = mkdtempSync(join(parent, 'native-runs-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const executableCalls = [];
  const runtime = {
    status: () => ({ midscene:'1.21.2' }),
    executable: (...args) => { executableCalls.push(args); return 'chromium'; },
  };
  return { runs:new Runs(dir, runtime), executableCalls };
}
const request = (screenshotPolicy) => ({
  trial:{ url:'https://example.test/', steps:'点击提交', expected:'显示成功' },
  workers:1, browser:'headless', environmentID:'original',
  ...(screenshotPolicy === undefined ? {} : { screenshotPolicy }),
});

test('截图策略在预览中独立保存，默认保留全部，录屏设置保持原值', (t) => {
  const { runs, executableCalls } = fixture(t);
  for (const video of ['off','all','failed']) for (const policy of [undefined,'all','failure']) {
    const input = request(policy);
    const preview = runs.preview(input, { revision:'current', video }, 'test-model', 'owner');
    assert.equal(preview.video, video);
    assert.equal(preview.screenshotPolicy, policy ?? 'all');
    assert.equal(preview.plan.screenshotPolicy, policy ?? 'all');
    assert.equal(runs.previews.get(preview.previewId).request.screenshotPolicy, policy ?? 'all');
    assert.deepEqual(executableCalls.at(-1), ['headless', video]);
  }
});

test('预览确认后的截图策略和任务不受原请求修改影响', (t) => {
  const { runs } = fixture(t);
  const input = request('failure');
  const preview = runs.preview(input, { revision:'current', video:'all' }, 'test-model', 'owner');
  input.screenshotPolicy = 'all';
  input.trial.steps = '不同操作';
  input.browser = 'headed';
  const snapshot = runs.previews.get(preview.previewId).request;
  assert.equal(snapshot.screenshotPolicy, 'failure');
  assert.equal(snapshot.trial.steps, '点击提交');
  assert.equal(snapshot.browser, 'headless');
});

test('无效截图策略在启动浏览器前拒绝', (t) => {
  const { runs, executableCalls } = fixture(t);
  for (const policy of [null,'off','failed','always',true,1,{},[]])
    assert.throws(() => runs.preview(request(policy), { revision:'current', video:'off' }, 'test-model', 'owner'), /截图方式无效/);
  assert.equal(executableCalls.length, 0);
  assert.equal(runs.previews.size, 0);
});
