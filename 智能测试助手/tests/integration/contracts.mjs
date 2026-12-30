// Run from a checkout of the four plugins. The standalone package has no
// runtime dependency on these sibling projects or on their host permissions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runContract, runSamples } from '../../../shared/contracts/runs.ts';
import { assetContract, assetSamples } from '../../../shared/contracts/assets.ts';
import { desktopSamples, hostContract, hostSamples } from '../../../shared/contracts/host.ts';
import { replayContract, broken, mixed, todo } from '../../../shared/contracts/replay.ts';
import { failureIndex, readReplay, statusText, timing } from '../../../shared/replay/index.ts';
import { launchRejected, nextComponent } from '../../ui/core/client.ts';

test('与网页、接口和本机测试统一使用 Work 测试协议 1', () => {
  assert.deepEqual(
    [runContract, assetContract, hostContract, replayContract],
    ['runs', 'assets', 'host', 'replay'].map((kind) => 'work.testing/' + kind + '/1'),
  );
  assert.equal(nextComponent(runSamples.runtime, 'headed'), '');
  for (const examples of [runSamples, assetSamples, hostSamples]) {
    assert.equal(launchRejected(examples.denied.error), true);
    assert.equal(launchRejected(examples.cancelled.error), true);
    if (examples.timeout) assert.equal(launchRejected(examples.timeout.error), false);
  }
});
async function inspect(page, ref) {
  const requested = [];
  const row = await readReplay(
    {
      list: async (q) => {
        requested.push(q);
        return page;
      },
      image: assert.fail,
      video: assert.fail,
    },
    ref,
  );
  assert.equal(requested.length, 1);
  assert.equal(requested[0].rowId, ref.rowId);
  assert.equal(row.items.length, page.items.length);
  return row;
}
test('网页原始批次行与 AI 详情分别选择，证据缺失时保留说明', async () => {
  const { runId, rows } = runSamples.detail;
  const empty = await inspect(runSamples.missingEvidence, { runId, rowId: rows[0].rowId });
  assert.equal(empty.error, '未保存截图');
  assert.equal(failureIndex(empty), -1);
  for (const page of [todo, ...mixed, broken]) {
    const row = await inspect(page, { runId: page.runId, rowId: page.rowId });
    assert.equal(row.items[0].source, page.items[0].source);
  }
});
test('HTTP 成功、超时、跳过和缺失用例仅读事件，不启动采集或媒体', async () => {
  for (const [which, page] of Object.entries(assetSamples.events)) {
    const row = await inspect(page, assetSamples.read);
    assert.equal(failureIndex(row), { timeout: 0, extractFailed: 1 }[which] ?? -1);
    assert.ok(row.items.every((item) => item.source === 'http' && !item.image));
  }
});
test('本机文字回放区分完成、失败、停止及未确认，无时钟时按顺序播放', async () => {
  for (const [which, page] of Object.entries(desktopSamples)) {
    const row = await inspect(page, { runId: page.runId, rowId: page.rowId });
    assert.equal(timing(row.items), false);
    assert.ok(row.items.every((item) => item.source === 'desktop' && !item.image));
    const step = { passed: 4, failed: 2, stopped: 1, unconfirmed: 3 }[which];
    assert.equal(
      statusText(row.items[step].status),
      { passed: '通过', failed: '失败', stopped: '已停止', unconfirmed: '未确认' }[which],
    );
  }
});
