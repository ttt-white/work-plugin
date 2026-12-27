import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createWorklog, markdown, models, prefix } from './preview/worklog.ts';
import { getPanelAPI } from '../src/sdk.ts';

const date = '2026-12-31';
function fixture() {
  const map = new Map();
  let now = date;
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, value) => map.set(k, value) };
  const log = createWorklog(storage, () => now);
  return {
    log,
    storage,
    map,
    rollover: () => {
      now = '2027-01-01';
    },
  };
}

test('示例仅在今天显示，跨月不回填，查看日期不写入浏览器', () => {
  const { log, map, storage, rollover } = fixture();
  assert.deepEqual(
    log.day(date).entries.map((e) => e.kind),
    ['workbench', 'orchestration', 'automation'],
  );
  assert.equal(log.month('2026-12').cards.length, 1);
  assert.deepEqual(log.day('2026-12-30').entries, []);
  assert.equal(map.size, 0);
  storage.setItem(prefix + 'examples', 'off');
  assert.deepEqual(log.month('2026-12').cards, []);
  assert.throws(() => log.generate(date, models[0].agent, models[0].model), /没有示例/);
  storage.setItem(prefix + 'examples', 'on');
  log.edit({ date, revision: 0, notes: '年终记录' });
  assert.doesNotMatch(storage.getItem(prefix + 'day:' + date), /entries|示例记录/);
  rollover();
  assert.deepEqual(log.month('2026-12').cards, [{ date, notes: true, count: 0, preview: false, text: '年终记录' }]);
  assert.equal(log.month('2027-01').cards[0].count, 3);
});

test('预览按天持久化，拒绝冲突和超限写入，保留损坏的原值', () => {
  const { log, storage } = fixture();
  const saved = log.edit({ date, revision: 0, notes: '文'.repeat(16 * 1024) });
  assert.equal(saved.revision, 1);
  assert.deepEqual(createWorklog(storage, () => date).day(date), saved);
  assert.throws(() => log.edit({ date, revision: 0, notes: '旧版本' }), /重新加载/);
  assert.throws(() => log.edit({ date, revision: 1, notes: saved.notes + 'x' }), /48 KiB/);
  assert.throws(() => log.edit({ date, revision: 1, summary: '\0' }), /内容无效/);
  assert.throws(() => log.day('2026-02-30'), /日期无效/);
  assert.throws(() => log.month('2026-00'), /月份无效/);
  assert.deepEqual(log.day(date), saved);
  storage.setItem(prefix + 'day:' + date, '{');
  assert.match(log.month('2026-12').warning, /1 天/);
  assert.throws(() => log.edit({ date, revision: 1, notes: '不能覆盖' }), /原数据已保留/);
  assert.equal(storage.getItem(prefix + 'day:' + date), '{');
  const full = createWorklog({
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
  });
  assert.throws(() => full.edit({ date, revision: 0, notes: '草稿' }), /剩余空间/);
});

test('模拟总结只读任务，保护手改的段落，导出排除未采纳的版本', () => {
  const { log } = fixture();
  const generate = (i) => log.generate(date, models[i].agent, models[i].model);
  const notes = '仅本人可见的补充';
  const summary = '我确认的原文';
  log.edit({ date, revision: 0, notes });
  assert.throws(() => log.generate(date, '外部', '模型'), /本地模拟/);
  const first = generate(0);
  assert.ok(first.summary && !first.summary.includes(notes));
  log.edit({ date, revision: first.revision, summary });
  const next = generate(1);
  assert.equal(next.summary, summary);
  assert.ok(next.edited && next.preview && !next.preview.includes(notes) && !next.preview.includes(summary));
  const file = markdown(next);
  assert.ok(file.includes(notes) && file.includes(summary) && !file.includes(next.preview));
  assert.match(file, /工作台[\s\S]*编排[\s\S]*自动化/);
  assert.doesNotMatch(file, /preview-|\bundefined\b/);
  const dismissed = log.edit({ date, revision: next.revision, decision: 'dismiss' });
  assert.deepEqual([dismissed.edited, dismissed.preview, dismissed.summary], [true, '', summary]);
  assert.throws(() => log.edit({ date, revision: dismissed.revision, decision: 'accept' }), /预览已失效/);
  const again = generate(1);
  const adopted = log.edit({ date, revision: again.revision, decision: 'accept' });
  assert.deepEqual([adopted.edited, adopted.preview, adopted.summary, adopted.notes], [false, '', again.preview, notes]);
  assert.equal(generate(0).summary, first.summary);
});

test('生产 SDK 仍要求宿主，离线资源不含浏览器工具栏、调试接口或示例', () => {
  assert.throws(() => getPanelAPI(), /Work 桌面端/);
  for (const name of ['page', 'panel']) {
    for (const ext of ['js', 'css', 'html']) {
      const content = readFileSync(new URL('../src/' + name + '.' + ext, import.meta.url), 'utf8');
      assert.doesNotMatch(
        content,
        /work-calendar:preview:|calendar:ready|预览工具栏|本地模拟|preview-report|@vite\/client|127\.0\.0\.1:5173/,
      );
    }
  }
});
