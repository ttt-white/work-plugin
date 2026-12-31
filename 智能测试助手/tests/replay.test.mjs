import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkedImage,
  cleanFrames,
  failureIndex,
  fromIndex,
  readReplay,
  timing,
  usage,
} from '../ui/shared/replay/timeline.ts';
import { damagedIndex, mixed, broken, http, desktop, todo } from '../ui/shared/contracts/samples.ts';
const ref = { runId: 'source', rowId: 'rowA' };
test('四类证据按原始行还原。重复分组保留最后修订，损坏不影响相邻行', () => {
  assert.equal(mixed[0].items.length, 2);
  assert.equal(mixed[0].items[0].source, 'playwright');
  assert.equal(mixed[1].items.length, 2);
  assert.equal(mixed[1].items[0].duration, 630);
  assert.equal(mixed[1].items[0].source, 'midscene');
  assert.deepEqual(fromIndex(ref, 1, damagedIndex, []).items, mixed[1].items);
  assert.equal(broken.items[0].source, 'playwright');
  assert.equal(broken.items[0].status, 'failed');
  assert.equal(timing(desktop.items), false);
  assert.equal(timing(todo.items), true);
  assert.equal(failureIndex(http), 2);
  assert.equal(failureIndex(desktop), 2);
  assert.equal(cleanFrames([{ ...todo.items[0], runId: 'another-project' }], ref).length, 0);
});
test('缺失用量、无时间戳和越界坐标不伪造数值', () => {
  assert.equal(usage([], 0), '用量未知');
  assert.equal(usage([{ tokens: 0 }]), '用量未知');
  assert.equal(usage([{ tokens: 23 }]), '23 Token');
  assert.match(usage([{ tokens: 23 }, {}]), /部分未知/);
  assert.equal(usage([{ tokens: 20 }, {}], 100), '100 Token');
  const item = cleanFrames([{ ...todo.items[0], imageRef: '../bad', image: false, x: -1, y: 28, at: 0, tokens: 0 }])[0];
  for (const key of ['at', 'tokens', 'x', 'imageRef']) assert.equal(item[key], undefined);
  for (const url of [
    'http://127.0.0.1/',
    'file:///test.png',
    'data:image/svg+xml;base64,AA',
    'data:text/html;base64,AA',
    '<img>',
  ])
    assert.throws(() => checkedImage(url));
  assert.equal(checkedImage('data:image/webp;base64,UklGRg=='), 'data:image/webp;base64,UklGRg==');
});
test('游标分页、乱序与重复步骤；未请求图片、录屏或执行接口', async () => {
  const [one, two, three] = todo.items;
  const calls = [];
  const data = await readReplay(
    {
      list: async (q) => {
        calls.push(q);
        return q.cursor === 0
          ? { items: [two, one], nextCursor: 'b' }
          : { items: [three, { ...two, title: '最新' }], nextCursor: null };
      },
    },
    ref,
  );
  assert.deepEqual(
    data.items.map((i) => i.seq),
    [1, 2, 3],
  );
  assert.equal(data.items[1].title, '最新');
  assert.deepEqual(
    calls.map((c) => c.cursor),
    [0, 'b'],
  );
  assert.ok(calls.every((c) => c.rowId === ref.rowId));
  const damaged = await readReplay(
    {
      list: async (q) => {
        if (q.cursor === 0) return { items: [one], total: 2 };
        throw Error('bad');
      },
    },
    ref,
  );
  assert.match(damaged.warning, /部分/);
  assert.equal(damaged.items.length, 1);
  const repeat = await readReplay({ list: async () => ({ items: [one], nextCursor: 0 }) }, ref);
  assert.match(repeat.warning, /分页/);
  await assert.rejects(readReplay({ list: async () => ({ items: [one], rowId: 'B' }) }, ref), /不符/);
});
