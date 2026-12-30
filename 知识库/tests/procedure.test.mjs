import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { symlinkSync } from 'node:fs';
import { syncIndex, sources } from '../src/core/corpus.mjs';
import { procedureIntent, readRecords } from '../src/core/procedure.mjs';
import { KnowledgeService } from '../src/core/service.mjs';
import { workPrompt } from '../ui/lib/work-output.ts';
import { fixture } from './fixtures.mjs';
import { guideFile, guideText, question } from './procedure-fixture.mjs';

function setup(t, local = false) {
  const f = fixture();
  f.write(guideFile, guideText);
  syncIndex(f.config);
  const service = new KnowledgeService(f.config, () => {}, local);
  t.after(async () => {
    await service.close();
    f.cleanup();
  });
  const run = (name, input) => service.request('kb.' + name, { query: question, ...input });
  return { ...f, run };
}

test('操作指南与任意 Markdown 均可收录但跳过符号链接，按资料范围检索，普通问题保持简答', async (t) => {
  const { docs, run, write } = setup(t);
  write('私有笔记.md', guideText);
  write('其它操作指南.md', '# OTHER 入场申请');
  symlinkSync(join(docs, guideFile), join(docs, '别名操作指南.md'));
  assert.deepEqual(
    sources(docs)
      .filter((r) => !r.path.includes('/'))
      .map((r) => r.path),
    [guideFile, '其它操作指南.md', '私有笔记.md'],
  );
  const p = await run('prepare');
  assert(p.procedure);
  assert(p.fallback.procedure.guide);
  assert.equal(p.candidates[0].title.startsWith('CPS / 操作指南'), true);
  assert(p.candidates.length > 3);
  assert(p.candidates.some((c) => c.lines.some((line) => line.includes('已核验'))));
  for (const test of [{ system: 'FMS' }, { layer: 'scan' }])
    assert(!(await run('prepare', test)).result.hits.some((h) => h.path === guideFile));
  for (const test of [{ query: '那需要什么？', history: [question] }, { searchOnly: true }, { structured: false }])
    assert(!(await run('prepare', test)).procedure);
  assert(!procedureIntent('请问工单开工条件？'));
  assert(procedureIntent('请梳理申请的操作流程'));
});

test('本机无模型也可以按章节显示可核对的步骤、条件、示例、状态和指南链接', async (t) => {
  const { run } = setup(t, true),
    answer = await run('ask');
  const { procedure, hits } = answer;
  assert.equal(procedure.title, '入场申请');
  assert.equal(hits[procedure.guide - 1].path, guideFile);
  assert(procedure.items.every((r) => hits[r.ref - 1]?.path === guideFile));
  assert.deepEqual(
    procedure.items.filter((r) => r.variant).map((r) => r.variant),
    ['个人', '团体'],
  );
  assert(procedure.items.some((r) => r.requires === 'PLAN'));
  assert(procedure.items.filter((r) => r.kind === 'step').length > 3);
  assert.equal(procedure.items.filter((r) => r.kind === 'example').length, 2);
  assert.deepEqual(
    procedure.items.filter((r) => r.kind === 'state').map((r) => r.text),
    ['待提交', '待核验', '已核验'],
  );
  assert(!JSON.stringify(procedure).includes('APS'));
});

test('Work 流程答复逐条核对出处，过滤无效引用、编造标题和指令，文件变化后停止', async (t) => {
  const { run, write } = setup(t);
  const p = await run('prepare');
  const prompt = workPrompt(question, p.candidates, false, p.procedure);
  assert.match(prompt, /JSON Lines/);
  assert(Buffer.byteLength(prompt) < 65536);
  assert(!prompt.includes(guideFile));
  const row = (kind, match) => {
    const c = p.candidates.find((item) => item.lines.some((line) => line.includes(match)));
    const line = c.lines.findIndex((s) => s.includes(match)) + 1;
    return { kind, id: c.id, line, text: c.lines[line - 1] };
  };
  const list = [
    row('intro', '通行管理'),
    row('check', '个人'),
    row('step', '选择可用园区'),
    row('step', '登记'),
    row('step', '保存信息'),
    row('step', '点击提交'),
    row('step', '通行记录'),
  ];
  const resolve = (lines, partial = false) =>
    run('resolve', { reply: { snapshot: p.snapshot, text: lines.map((x) => JSON.stringify(x)).join('\n'), partial } });
  const live = await resolve(list.slice(0, 1), true);
  assert.equal(live.procedure.items.length, 1);
  assert.doesNotMatch(live.answer, /待核验/);
  const bad = [
    { kind: 'check', id: 0, line: 1 },
    { ...list[0], id: 999 },
    { ...list[1], line: 0 },
    { ...list[1], kind: 'html' },
  ];
  assert.deepEqual(readRecords(bad.map((x) => JSON.stringify(x)).join('\n'), p.candidates), []);
  list[2].text = '伪造资格';
  list[2].title = '假标题';
  list[2].variant = '虚构分类';
  list[2].path = '/not/a/guide';
  const result = await resolve([...bad, ...list]);
  assert(result.procedure.items.some((item) => item.requires === 'PLAN'));
  assert.deepEqual(
    result.procedure.items.filter((item) => item.variant).map((item) => item.variant),
    ['个人', '团体'],
  );
  assert.equal(result.engine, 'work');
  assert(result.procedure.items.filter((item) => item.kind === 'step').length === 5);
  assert.match(result.answer, /选择可用园区/);
  assert.doesNotMatch(JSON.stringify(result), /伪造|假标题|虚构|not\/a\/guide/);
  write(guideFile, guideText + '\n已修订');
  await assert.rejects(resolve(list), /变化/);
});

test('没有现成指南时，以菜单上下文区分同名模块', async (t) => {
  const { run, config, write } = setup(t);
  for (const [module, name] of [
    ['a', '生产'],
    ['b', '测试'],
  ])
    write(
      'CPS/' + module + '/审批单.md',
      [
        '# 审批单',
        '',
        '**菜单** ' + name + '平台 → 审批单',
        '',
        '## 使用流程',
        '',
        '1. 进入' + name + '平台，打开审批单。',
        '2. 填写' + name + '信息并保存。',
        '3. 确认保存。',
      ].join('\n'),
    );
  syncIndex(config);
  const p = await run('prepare', { query: '测试平台审批单的操作流程' });
  assert.equal(p.result.hits[0].path, 'CPS/b/审批单.md');
  assert(!p.result.hits.some((h) => h.path === 'CPS/a/审批单.md'));
});
