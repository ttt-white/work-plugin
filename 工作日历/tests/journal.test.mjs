import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createJournal, isDirty, modelKey } from '../ui/journal.ts';
import { offset } from '../ui/dates.ts';

function fixture() {
  const edits = [];
  const days = new Map();
  const calls = [];
  const model = { agent: 'demo', model: 'chosen', label: '测试模型', default: false };
  const storage = new Map([['model', modelKey(model)]]);
  function read(date) {
    if (!days.has(date)) days.set(date, { date, revision: 0, notes: '', summary: '', preview: '', edited: false, entries: [] });
    return days.get(date);
  }
  const api = {
    async day(date) {
      return structuredClone(read(date));
    },
    async month(month) {
      return { cards: [...days.values()].filter((day) => day.date.startsWith(month)), warning: '' };
    },
    async models() {
      return [{ ...model, model: 'fallback', default: true }, model];
    },
    async edit(change) {
      edits.push(change);
      const day = read(change.date);
      if (day.revision !== change.revision) throw new Error('已在别处修改，请重新加载');
      if (change.notes !== undefined) day.notes = change.notes;
      if (change.summary !== undefined) {
        day.summary = change.summary;
        day.edited = true;
      }
      if (change.decision === 'accept') {
        day.summary = day.preview;
        day.edited = false;
      }
      if (change.decision) day.preview = '';
      day.revision++;
      return structuredClone(day);
    },
    async generate(date, agent, model) {
      calls.push([date, agent, model]);
      const day = read(date);
      if (day.edited) day.preview = '新总结';
      else day.summary = '新总结';
      day.revision++;
      return structuredClone(day);
    },
  };
  const journal = createJournal(api, {
    get: async (key) => storage.get(key),
    set: async (key, value) => storage.set(key, value),
  });
  const { today } = journal.snapshot();
  read(today).entries.push({ id: 'task-1', title: '梳理计划' });
  return { api, journal, today, edits, calls, read, storage, snapshot: journal.snapshot };
}

test('输入法组字期间不提交，连续修改仅写入最新变更，切日前等待保存', async () => {
  const { journal, today, edits, api, snapshot } = fixture();
  const tomorrow = offset(today, 1);
  const first = Promise.withResolvers();
  const edit = api.edit;
  api.edit = async (change) => {
    await first.promise;
    return edit(change);
  };
  await journal.openDate(today);
  journal.input('notes', 'gong', true);
  assert.equal(await journal.save(), false);
  assert.equal(await journal.openDate(tomorrow), false);
  assert.equal(snapshot().day.date, today);
  journal.input('notes', '工');
  journal.input('notes', '工作');
  journal.input('notes', '工作记录');
  const switching = journal.openDate(tomorrow);
  assert.equal(snapshot().saving, true);
  first.resolve();
  assert.equal(await switching, true);
  assert.deepEqual(edits, [
    { date: today, revision: 0, notes: '工' },
    { date: today, revision: 1, notes: '工作记录' },
  ]);
  assert.equal(snapshot().day.date, tomorrow);
  await journal.openDate(today);
  assert.deepEqual(snapshot().draft, { notes: '工作记录', summary: '' });
});

test('保存失败保留草稿，重试成功后才可切日', async () => {
  const { journal, today, api, snapshot, read } = fixture();
  const yesterday = offset(today, -1);
  await journal.openDate(today);
  const edit = api.edit;
  api.edit = async () => {
    throw new Error('无法写入');
  };
  journal.input('notes', '我的草稿');
  assert.equal(await journal.openDate(yesterday), false);
  assert.equal(snapshot().error, true);
  assert.equal(snapshot().conflict, false);
  assert.equal(snapshot().draft.notes, '我的草稿');
  assert.ok(isDirty(snapshot()));
  api.edit = edit;
  assert.equal(await journal.openDate(yesterday), true);
  assert.equal(snapshot().day.date, yesterday);
  assert.equal(read(today).notes, '我的草稿');
});

test('并发冲突按分区合并，也可选择载入外部版本', async () => {
  const { journal, today, edits, read, snapshot } = fixture();
  await journal.openDate(today);
  Object.assign(read(today), { summary: '外部更新', revision: 1 });
  journal.input('notes', '手写');
  assert.equal(await journal.save(), false);
  assert.equal(snapshot().conflict, true);
  await journal.reconcile(true);
  assert.deepEqual(edits.at(-1), { date: today, revision: 1, notes: '手写' });
  assert.deepEqual(snapshot().draft, { notes: '手写', summary: '外部更新' });
  journal.input('notes', 'lin', true);
  Object.assign(read(today), { notes: '来自其他窗口', revision: 3 });
  await journal.refresh();
  journal.input('notes', '临时草稿');
  assert.equal(snapshot().conflict, true);
  await journal.reconcile(false);
  assert.equal(snapshot().draft.notes, '来自其他窗口');
  assert.equal(snapshot().conflict, false);
  assert.equal(edits.length, 2);
});

test('手改总结仅生成预览，保留原文和采用新版都不触碰手写区', async () => {
  const { journal, today, calls, snapshot } = fixture();
  await journal.openDate(today);
  journal.input('notes', '仅供自己查看');
  journal.input('summary', '本人总结');
  await journal.save();
  await journal.generate();
  assert.deepEqual(calls, [[today, 'demo', 'chosen']]);
  assert.equal(snapshot().day.preview, '新总结');
  assert.equal(snapshot().day.summary, '本人总结');
  await journal.decide('dismiss');
  assert.equal(snapshot().day.preview, '');
  assert.equal(snapshot().day.edited, true);
  assert.deepEqual(snapshot().draft, { notes: '仅供自己查看', summary: '本人总结' });
  await journal.generate();
  await journal.decide('accept');
  assert.equal(snapshot().day.edited, false);
  assert.deepEqual(snapshot().draft, { notes: '仅供自己查看', summary: '新总结' });
});

test('跨午夜仍在编辑的日志不会跳日，迟到的生成结果不会改动其他日期', async () => {
  const { api, journal, snapshot, read, calls } = fixture();
  const end = '2026-12-31',
    next = '2027-01-01';
  read(end).entries.push({ id: 'last', title: '年末复盘' });
  const generate = api.generate;
  const gate = Promise.withResolvers();
  api.generate = async (...args) => {
    await gate.promise;
    return generate(...args);
  };
  journal.rollover(end);
  await journal.openDate(end);
  await setImmediate();
  const pending = journal.generate();
  await setImmediate();
  assert.ok(snapshot().pending.has(end));
  await journal.generate();
  journal.rollover(next);
  assert.equal(snapshot().today, next);
  assert.equal(snapshot().day.date, end);
  journal.input('notes', '年末手记');
  assert.equal(await journal.openDate(next), true);
  journal.input('notes', '新年计划');
  await journal.save();
  gate.resolve();
  await pending;
  assert.deepEqual(calls, [[end, 'demo', 'chosen']]);
  assert.equal(snapshot().pending.size, 0);
  assert.equal(snapshot().month, '2027-01');
  assert.equal(snapshot().day.date, next);
  assert.deepEqual(snapshot().draft, { notes: '新年计划', summary: '' });
  assert.equal(read(end).summary, '新总结');
  assert.equal(read(end).notes, '年末手记');
});

test('切换日期和月份时忽略延迟返回的旧请求', async () => {
  const { api, journal, snapshot, read } = fixture();
  const gate = Promise.withResolvers();
  const prev = '2026-12-01';
  api.day = (date) => (date === prev ? gate.promise : Promise.resolve(read(date)));
  const pending = journal.openDate(prev);
  await journal.openDate('2027-01-12');
  gate.resolve(read(prev));
  await pending;
  assert.equal(snapshot().day.date, '2027-01-12');
  assert.equal(snapshot().month, '2027-01');
});

test('直接切日等待写入提交，读取期间不会把新日期的输入写到原日期', async () => {
  const { journal, api, snapshot, read, edits } = fixture();
  const first = '2026-08-21',
    second = '2026-08-22';
  await journal.openDate(first);
  const hold = Promise.withResolvers();
  const load = Promise.withResolvers();
  const oldEdit = api.edit;
  api.edit = async (p) => {
    await hold.promise;
    return oldEdit(p);
  };
  api.day = async (date) => {
    if (date === second) await load.promise;
    return structuredClone(read(date));
  };
  journal.input('notes', '即将保存');
  const request = journal.openDate(second);
  assert.equal(snapshot().saving, true);
  hold.resolve();
  await setImmediate();
  assert.equal(snapshot().loadingDate, second);
  journal.input('notes', '不应误写');
  load.resolve();
  assert.equal(await request, true);
  assert.equal(snapshot().day.date, second);
  assert.equal(snapshot().draft.notes, '');
  assert.deepEqual(edits, [{ date: first, revision: 0, notes: '即将保存' }]);
});

test('直接切日保留组字、冲突和保存失败的草稿，目标日期不可读时停留在原页', async () => {
  const { journal, today, api, snapshot, read } = fixture();
  const other = '2024-01-01';
  await journal.openDate(today);
  journal.input('notes', 'pin', true);
  assert.equal(await journal.openDate(other), false);
  const edit = api.edit;
  api.edit = async () => {
    throw new Error('写入失败');
  };
  journal.input('notes', '拼音');
  assert.equal(await journal.openDate(other), false);
  assert.equal(snapshot().draft.notes, '拼音');
  api.edit = edit;
  read(today).revision++;
  assert.equal(await journal.openDate(other), false);
  assert.equal(snapshot().conflict, true);
  assert.equal(snapshot().day.date, today);
  await journal.reconcile(true);
  api.day = async () => {
    throw new Error('无法读取指定日期');
  };
  assert.equal(await journal.openDate(other), false);
  assert.equal(snapshot().day.date, today);
  assert.equal(snapshot().draft.notes, '拼音');
  assert.equal(snapshot().loadingDate, '');
  assert.equal(snapshot().status, '无法读取指定日期');
});

test('连续切换已打开的日期只接受最后一次选择', async () => {
  const { journal, api, snapshot, read } = fixture();
  const slow = Promise.withResolvers();
  await journal.openDate('2026-01-01');
  api.day = async (date) => (date === '2026-01-02' ? slow.promise : structuredClone(read(date)));
  const request = journal.openDate('2026-01-02');
  await setImmediate();
  assert.equal(snapshot().loadingDate, '2026-01-02');
  assert.equal(await journal.openDate('2026-02-03'), true);
  slow.resolve(read('2026-01-02'));
  assert.equal(await request, false);
  assert.equal(snapshot().day.date, '2026-02-03');
  assert.equal(snapshot().month, '2026-02');
});


test('推理强度随选中模型保存并传给生成，移除模型后不复用旧强度', async () => {
  const { api, journal, today, storage, snapshot } = fixture();
  const requests = [];
  const original = api.generate;
  api.generate = async (...args) => { requests.push(args); return original(...args); };
  await journal.openDate(today);
  await setImmediate();
  const selected = snapshot().model;
  journal.selectModel(selected, 'xhigh');
  await journal.generate();
  assert.equal(requests[0][3], 'xhigh');
  assert.deepEqual(storage.get('model.effort'), {model: selected, effort: 'xhigh'});
  const reopened = createJournal(api, {get: async key => storage.get(key), set: async (key,value) => storage.set(key,value)});
  await reopened.openDate(today); await setImmediate();
  assert.equal(reopened.snapshot().effort, 'xhigh');
  api.models = async () => [{agent:'other',model:'new',label:'新模型',default:true}];
  const changed = createJournal(api, {get: async key => storage.get(key), set: async (key,value) => storage.set(key,value)});
  await changed.openDate(today); await setImmediate();
  assert.equal(changed.snapshot().effort, '');
});
