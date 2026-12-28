import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, prior, compare, report, sample, max } from '../shared/model.ts';
const item = sample[0]!;
const row = {
  id: 42,
  name: 'Web',
  status: 'completed',
  conclusion: 'failure',
  created_at: '2026-12-17T01:02:03Z',
  head_branch: 'main',
  head_sha: 'a123',
  repository: { full_name: 'demo/app' },
  token: 'PRIVATE_DATA',
};
test('GitHub 只提取允许的字段，未知结论不作为成功处理', () => {
  const data = parse(JSON.stringify({ workflow_runs: [row, { ...row, id: 43, conclusion: 'neutral' }] }));
  assert.deepEqual(
    data.map((x) => x.state),
    ['失败', '未知'],
  );
  assert.ok(!JSON.stringify(data).includes('PRIVATE_DATA'));
});
test('GitLab 的对照跳过其他分支、项目、未结束记录和同时间记录', () => {
  const base = prior(sample, item)!;
  assert.equal(base.id, '346');
  assert.match(compare(item, base), /增加 78 秒/);
  assert.match(report(item, base), /420fe625ad/);
  for (const other of [
    { ...base, project: 'x' },
    { ...base, branch: 'x' },
    { ...base, name: 'x' },
    { ...base, time: item.time },
    { ...base, state: '运行中' as const },
  ])
    assert.equal(prior([other], item), undefined);
  assert.equal(prior(sample, { ...item, project: '' }), undefined);
});
test('格式、重复、控制字符和大小限制', () => {
  for (const v of [
    'bad',
    '[]',
    'null',
    ' '.repeat(max + 1),
    JSON.stringify({ workflow_runs: [row, row] }),
    JSON.stringify([{ ...row, ref: 'bad\nline' }]),
    JSON.stringify(Array(2001).fill(row)),
  ])
    assert.throws(() => parse(v));
});
