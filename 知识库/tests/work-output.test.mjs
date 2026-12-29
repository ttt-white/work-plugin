import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPreview, visibleAnswer, workPrompt } from '../ui/lib/work-output.ts';

test('解析逐字返回、分裂的转义和引用，只显示和原文相同的前缀', () => {
  const quote = '工单开工 · 检查 "A" \\ B 🛠️';
  const first = { id: 1, line: 12, text: quote };
  const second = { id: 2, line: 3, text: '工位可用才能开工' };
  const body = JSON.stringify({ matches: [first, second], terms: [] }).replace('🛠', '\\ud83d\\udee0');
  const full = quote + ' [1]\n' + second.text + ' [2]';
  let last = '';
  const updates = new Set();
  for (let i=0; i<=body.length; i++) {
    const preview = readPreview(body.slice(0,i));
    if (!preview) continue;
    assert.equal(preview.matches[0].line, 12, 'incomplete number was used');
    const source = full.split('\n').slice(0,preview.matches.length).join('\n');
    const answer = visibleAnswer(source,preview.fragment);
    if (!answer) continue;
    assert(full.startsWith(answer) && answer.startsWith(last));
    assert(!/[\ud800-\udbff]$/.test(answer));
    updates.add(answer);
    last = answer;
  }
  assert.equal(last,full);
  assert(updates.has('工单') && updates.has(quote+' [1]\n工位'));
  assert.equal(visibleAnswer(full,'虚构 [1]'),undefined);
  assert.equal(visibleAnswer(full,second.text+' [3]'),undefined);
});

test('不展示工具、推理、残缺编号和扩展词，保留旧式行号输出兼容性', () => {
  for (const text of ['<think>内容', '操作完成', '{"matches":[{"id":1,"line":1',
    '{"matches":[{"id":2,"line":0}],"terms":["工单"]}', '{"tool":"demo"}']) assert.equal(readPreview(text),undefined);
  assert.deepEqual(readPreview('\x60\x60\x60json\n { "matches" : [ {"id":2,"line":3}'), {matches:[{id:2,line:3}]});
  const candidates = [{id:1,title:'主题',lines:['文字']}];
  assert.deepEqual(JSON.parse(workPrompt('问题', candidates, false).split('\n').at(-1)),{question:'问题', candidates});
  assert.match(workPrompt('问题', candidates,true),/只做检索/);
});
