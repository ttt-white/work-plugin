import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { orders } from '../../examples/orders.mjs';
import { prepare, createClient } from './service.mjs';
import { orderExample } from '../../ui/web/model.ts';

test('ego lite · 在一个独立任务空间查询本机订单并回收', { timeout: 130000 }, async (t) => {
  const env = await prepare(t);
  const site = await orders();
  site.fix();
  t.after(() => site.close());
  // The external ego command uses the user's installed app, while all test
  // assets stay in the disposable project passed to the sidecar.
  const service = await env.start({ HOME: homedir() });
  const { client, save, run } = createClient(service.call);
  const a = await client.open();
  assert.equal((await client.call('runtime.status', {})).ego, true, '缺少 ego-browser');
  const item = await save('save', {
    case: { ...orderExample(a.projects[0]?.id), url: site.url, script: 'throw Error("不得运行 Playwright 脚本")' },
  });
  const b = await run({ caseIDs: [item.id], browser: 'ego', workers: 1 });
  t.diagnostic(JSON.stringify({ result: b.status, counts: b.counts, error: b.error }));
  for (const row of b.rows) {
    const replay = await client.call('replay.list', { runId: b.runId, rowId: row.rowId });
    if (row.status !== 'passed') t.diagnostic((replay.error || row.status).slice(0, 700));
    assert.equal(row.status, 'passed');
    assert.ok(replay.screenshot);
    assert.ok(replay.items.some((x) => x.source === 'ego'));
  }
  assert.deepEqual(b.counts, { passed: 2 });
  assert.equal(b.error, '');
  assert.deepEqual(
    site.log.map((x) => x.order),
    ['01', '02'],
  );
});
