import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjacentMonth, calendar, localDate, localDay, moveMonth, offset } from '../ui/dates.ts';

test('月历从周一开始，到周日结束，跨年显示完整一周', () => {
  assert.equal(moveMonth('2026-12', 1), '2027-01');
  assert.equal(moveMonth('2027-01', -1), '2026-12');
  const december = calendar('2026-12');
  assert.equal(december[0], '2026-11-30');
  assert.equal(december.at(-1), '2027-01-03');
  assert.equal(calendar('2026-11').length, 42);
  assert.equal(calendar('2021-02').length, 28);
});

test('闰年和非闰年都使用本机日历日期', () => {
  assert.equal(offset('2024-02-28', 1), '2024-02-29');
  assert.equal(offset('2024-02-29', 1), '2024-03-01');
  assert.equal(offset('2100-02-28', 1), '2100-03-01');
  assert.equal(localDate(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
});

test('夏令时切换不应漏掉或重复日期', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    assert.equal(offset('2026-03-07', 2), '2026-03-09');
    assert.equal(offset('2026-10-31', 2), '2026-11-02');
    for (let i = 0; i < 120; i++) {
      const month = moveMonth('2024-01', i);
      const cells = calendar(month);
      assert.equal(localDay(cells[0]).getDay(), 1);
      assert.equal(localDay(cells.at(-1)).getDay(), 0);
      assert.equal(cells.length % 7, 0);
      assert.equal(new Set(cells).size, cells.length);
      assert.equal(
        cells.filter((day) => day.startsWith(month)).length,
        localDay(offset(moveMonth(month, 1) + '-01', -1)).getDate(),
      );
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('月末跳转到有效日期，跨年和闰年都能直接编辑', () => {
  assert.equal(adjacentMonth('2026-01-31', 1), '2026-02-28');
  assert.equal(adjacentMonth('2024-03-31', -1), '2024-02-29');
  assert.equal(adjacentMonth('2026-12-31', 1), '2027-01-31');
  assert.equal(adjacentMonth('2026-03-24', -1), '2026-02-24');
});
