import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Editor, checks } from '../worker/editor.ts';
import { TapdReader } from '../worker/tapd.ts';
import { fallbackStatus, project, type Changes, type Kind, type Form } from '../shared/protocol.ts';
import { descriptionPreview } from '../worker/preview.ts';
import { reconcile } from '../ui/reconcile.ts';
import type { Raw } from '../worker/data.ts';
import type { Tool } from '../worker/mcp.ts';
const signal = new AbortController().signal;
const id = '1168905005000000001';
const iteration = '1168905005000000002';
const html =
  '<p>原文&amp;说明 <strong>重点</strong></p><img src="/tfl/captures/tapd_68905005_x.png" alt="截图"><p>末尾</p>';
function service(kind: Kind = 'story', allow = true) {
  const item = { id, kind, workspace: project.id };
  const raw: Raw = {
    id,
    name: '原始需求',
    title: '原始缺陷',
    workspace_id: project.id,
    description: html,
    status: 'new',
    priority_label: kind === 'story' ? 'High' : 'urgent',
    current_owner: '甲',
    owner: '甲;',
    created: '2026-12-23',
    modified: '2026-12-25 13:00:00',
    begin: '2026-12-24',
    due: '2026-12-28',
    size: '1',
    effort: '1.5',
    iteration_id: iteration,
    workitem_type_id: '1168905005001000402',
    custom_field_three: '甲|乙',
  };
  const updates: { method: string; options: Raw }[] = [];
  const fail = {
    requireDescription: false,
    deny: false,
    network: false,
    omit: false,
    readback: false,
    parallel: false,
  };
  const types = [
    'name',
    'owner',
    'description',
    'priority_label',
    'status',
    'developer',
    'cc',
    'begin',
    'due',
    'effort',
    'size',
    'iteration_id',
  ];
  const meta: Raw = Object.fromEntries(types.map((k) => [k, { readonly: '0' }]));
  meta.cc = { readonly: '1' };
  meta.size = { is_formula_field: '1' };
  meta.priority_label = { options: { High: 'High', Middle: 'Middle', 紧急插单: '紧急插单' } };
  const call: Tool = async (method, args) => {
    assert.equal(args.workspace_id, 68905005);
    const options = args.options as Raw;
    switch (method) {
      case 'get_release_info':
        return { data: [{ Release: { workspace_id: project.id, id: iteration, name: '模拟发布' } }] };
      case 'get_workspace_users':
        return ['甲', '乙', '丙'];
      case 'get_entity_custom_fields':
        return {
          data: [
            { custom_field: 'custom_field_one', name: '补充说明', type: 'textarea', enabled: '1', freeze: '0' },
            { custom_field: 'custom_field_two', type: 'integer', freeze: '1' },
            { custom_field: 'custom_field_three', type: 'multi_select', options: '["甲","乙","丙"]' },
            { custom_field: 'custom_field_bad', type: 'unrecognized' },
            { custom_field: 'created', type: 'text' },
          ].map((CustomFieldConfig) => ({ CustomFieldConfig })),
        };
      case 'get_stories_fields_info':
        return { data: meta };
      case 'get_iterations':
        return { data: [{ id: iteration, name: '当前', startdate: '1999-01-01', enddate: '2100-01-01' }] };
      case 'get_workflows_status_map':
        return { data: fallbackStatus[options.system as Kind] };
      case 'get_workflows_all_transitions':
        return {
          data: fail.parallel
            ? [{ StepPrevious: 'step_1', StepNext: 'step_2' }]
            : [
                {
                  StepPrevious: 'new',
                  StepNext: 'in_progress',
                  Appendfield: [
                    { FieldName: fail.requireDescription ? 'description' : 'custom_field_one', Notnull: '1' },
                  ],
                },
                {
                  StepPrevious: 'new',
                  StepNext: 'closed',
                  Appendfield: [{ FieldName: 'missing', Notnull: 1, FieldLabel: '额外审批' }],
                },
                { StepPrevious: 'in_progress', StepNext: 'resolved' },
              ],
        };
      case 'get_stories_or_tasks':
      case 'get_bug':
        if (fail.readback && updates.length) throw Error('network');
        return { data: [{ ...raw }] };
      case 'update_story_or_task':
      case 'update_bug': {
        updates.push({ method, options });
        if (fail.deny) throw Error('403 private text');
        if (fail.network) throw Error('timeout');
        if (!fail.omit)
          for (const [k, v] of Object.entries(options))
            if (!Object.hasOwn(checks, k) && k !== 'entity_type') raw[k] = v;
        return { status: 1 };
      }
      default:
        throw new Error('unexpected method');
    }
  };
  const reader = new TapdReader(call, 'https://www.tapd.cn');
  const editor = new Editor(reader, call, { story: allow, bug: allow });
  return { item, raw, updates, fail, editor, meta, open: () => editor.open(item, signal) };
}
function field(form: Form, key: string) {
  const f = form.fields.find((f) => f.key === key);
  assert.ok(f);
  return f;
}

test('explicit locks, untyped/system fields, unavailable transitions and missing update support', async () => {
  const { open, fail, editor, item, updates } = service();
  const form = await open();
  for (const k of [
    'created',
    'modified',
    'workspace_id',
    'id',
    'workitem_type_id',
    'creator',
    'cc',
    'custom_field_two',
    'custom_field_bad',
    'size',
    'release_id',
  ]) {
    assert.ok(field(form, k).reason, k);
    assert.throws(() => editor.review(item, form.token, { fields: { [k]: 'value' } }), /只读/);
  }
  assert.deepEqual(
    field(form, 'status').options?.map((v) => v.value),
    ['new', 'in_progress'],
  );
  assert.ok(field(form, 'priority_label').options?.some((v) => v.value === '紧急插单'));
  assert.equal(field(form, 'custom_field_one').type, 'long');
  assert.equal(field(form, 'custom_field_three').type, 'multi');
  assert.deepEqual(
    field(form, 'iteration_id').options?.map((o) => o.value),
    ['0', iteration],
  );
  fail.parallel = true;
  assert.match(field(await open(), 'status').reason!, /并行/);
  await assert.rejects(service('story', false).open(), /未提供/);
  assert.equal(updates.length, 0);
});
test('field types and workflow requirements are validated before any write', async () => {
  const { open, editor, item, updates } = service();
  const form = await open();
  for (const [k, v] of Object.entries({
    name: '  ',
    owner: '不在项目里',
    priority_label: 'missing',
    status: 'closed',
    begin: '2026-02-29',
    due: '2026-12-01',
    effort: '-1',
    iteration_id: '1122222222000000001',
    custom_field_three: '乙|丁',
    description: '<img>',
    is_validate_workflow_access: '0',
  })) {
    assert.throws(() => editor.review(item, form.token, { fields: { [k]: v } }), Error, k);
  }
  assert.throws(() => editor.review(item, form.token, { fields: { status: 'in_progress' } }), /补充说明/);
  assert.throws(
    () => editor.review(item, form.token, { fields: { owner: '甲;', effort: '1.50', custom_field_three: '乙|甲' } }),
    /没有修改/,
  );
  assert.throws(
    () =>
      editor.review(item, form.token, {
        fields: {},
        description: form.markdown.replace('tapd-image-1', 'remove'),
      }),
    /仅供预览/,
  );
  assert.equal(updates.length, 0);
});
test('only reviewed changes cross the worker, with all four workflow checks and intact image markup', async () => {
  const { open, editor, item, updates, raw } = service();
  const form = await open();

  const review = editor.review(item, form.token, {
    fields: {
      name: '原始需求',
      status: 'in_progress',
      owner: '甲；乙，甲',
      priority_label: '紧急插单',
      custom_field_one: '已准备',
      custom_field_three: '乙|丙',
    },
  });
  assert.equal(updates.length, 0);
  assert.equal(review.changes.length, 5);
  assert.equal(review.changes[0]?.before, '需求');
  assert.equal(review.changes[0]?.after, '开发');
  assert.deepEqual(await editor.save(item, review.token, signal), { verified: true, unmatched: [] });
  assert.deepEqual(updates, [
    {
      method: 'update_story_or_task',
      options: {
        entity_type: 'stories',
        id,
        ...checks,
        owner: '甲;乙',
        priority_label: '紧急插单',
        status: 'in_progress',
        custom_field_one: '已准备',
        custom_field_three: '乙|丙',
      },
    },
  ]);
  assert.equal(raw.name, '原始需求');
  assert.equal(raw.description, html);
  await assert.rejects(editor.save(item, review.token, signal), /过期/);
  assert.throws(() => editor.review(item, form.token, { fields: { name: 'other' } }), /过期/);
  assert.equal(updates.length, 1);
});
test('bug uses update_bug and never accepts unsupported iteration or severity values', async () => {
  const { open, editor, item, updates } = service('bug');
  const form = await open();
  assert.match(field(form, 'iteration_id').reason!, /未声明/);
  assert.equal(field(form, 'release_id').options?.[0]?.label, '模拟发布');
  assert.ok(field(form, 'lastmodify').reason);
  assert.throws(() => editor.review(item, form.token, { fields: { severity: 'bad' } }));
  const reviewed = editor.review(item, form.token, {
    fields: { title: '模拟修复', severity: 'serious', de: '乙', current_owner: '丙' },
  });
  assert.ok((await editor.save(item, reviewed.token, signal)).verified);
  assert.deepEqual(updates, [
    {
      method: 'update_bug',
      options: { id, ...checks, title: '模拟修复', severity: 'serious', de: '乙', current_owner: '丙' },
    },
  ]);
});
test('a different item, expired preview, simultaneous change or double confirmation cannot reuse approval', async () => {
  const { open, editor, item, updates, raw } = service();
  const form = await open();
  const preview = () => editor.review(item, form.token, { fields: { name: '新值' } }).token;
  const other = { ...item, id: iteration };
  assert.throws(() => editor.review(other, form.token, { fields: { name: '新值' } }));
  await assert.rejects(editor.save(other, preview(), signal));
  const old = preview();
  const fresh = preview();
  await assert.rejects(editor.save(item, old, signal));
  raw.name = '同秒修改';
  await assert.rejects(editor.save(item, fresh, signal), /已被其他人/);
  raw.name = '原始需求';
  raw.modified = '2026-12-27 12:00:00';
  await assert.rejects(editor.save(item, preview(), signal), /已被其他人/);
  assert.equal(updates.length, 0);
  const again = await open();
  const token = editor.review(item, again.token, { fields: { name: '新值' } }).token;
  const responses = await Promise.allSettled([editor.save(item, token, signal), editor.save(item, token, signal)]);
  assert.equal(responses.filter((v) => v.status === 'fulfilled').length, 1);
  assert.equal(updates.length, 1);
});
test('permission failure and timeout retain draft, consume approval and never retry a write automatically', async () => {
  for (const mode of ['deny', 'network'] as const) {
    const { open, editor, item, updates, fail } = service();
    const form = await open();
    const preview = () => editor.review(item, form.token, { fields: { name: '新值' } }).token;
    const token = preview();
    fail[mode] = true;
    await assert.rejects(
      editor.save(item, token, signal),
      (e) => e instanceof Error && e.message.includes('草稿已保留') && !e.message.includes('private'),
    );
    await assert.rejects(editor.save(item, token, signal), /过期/);
    assert.equal(updates.length, 1);
    fail[mode] = false;
    assert.ok((await editor.save(item, preview(), signal)).verified);
  }
});
test('a successful response is verified against the saved fields, including the uncertain readback path', async () => {
  for (const mode of ['readback', 'omit'] as const) {
    const { open, editor, item, updates, fail } = service();
    const form = await open();
    fail[mode] = true;
    const { token } = editor.review(item, form.token, { fields: { name: '值' } });
    assert.deepEqual(await editor.save(item, token, signal), { verified: false, unmatched: ['标题'] });
    assert.equal(updates.length, 1);
    await assert.rejects(editor.save(item, token, signal));
  }
});
test('draft reconciliation preserves unrelated edits and requires review of overlapping fields', async () => {
  const { open, raw } = service('bug');
  const form = await open();
  const draft = {
    fields: { title: '来自草稿' },
    description: form.markdown.replace('重点', '更新'),
  };
  raw.title = '来自同事';
  raw.description = html.replace('末尾', '补充内容');
  const latest = await open();
  const result = reconcile(form, latest, draft);
  assert.deepEqual(result.overlaps, ['标题']);
  assert.deepEqual(result.changes.fields, draft.fields);
  assert.match(result.changes.description!, /补充内容$/);
  assert.match(result.changes.description!, /更新/);
  raw.description = html + '<ul><li>新增段落</li></ul>';
  const changed = await open();
  assert.match(reconcile(form, changed, draft).changes.description!, /更新[\s\S]*新增段落/);
  raw.description = html.replace('重点', '同一行的另一个修改');
  const conflict = await open();
  assert.throws(() => reconcile(form, conflict, draft), /同一位置/);
  raw.description = html.replace('x.png', 'z.png');
  const replaced = await open();
  assert.throws(() => reconcile(form, replaced, draft), /图片/);
  assert.match(draft.description, /末尾$/);
});

test('a read-only story description remains visible as a structured preview and the Worker rejects edits even on a manually constructed draft', async () => {
  const { meta, editor, item, updates, open } = service();
  meta.description = { readonly: '1' };
  const form = await open();
  assert.ok(field(form, 'description').reason);
  assert.equal(form.markdown, '');
  assert.match(JSON.stringify(form.preview), /重点.*image/);
  assert.throws(() => editor.review(item, form.token, { fields: {}, description: form.markdown + '改动' }), /无法修改/);
  assert.equal(updates.length, 0);
});

test('a description-only update preserves images and unrelated fields, and permits clearing an optional text description', async () => {
  {
    const { editor, item, updates, open, raw } = service('bug');
    const form = await open();
    const description = form.markdown + '\n\n### 新章节\n\n1. 内容';
    const review = editor.review(item, form.token, { fields: {}, description });
    assert.equal(updates.length, 0);
    assert.equal(review.changes.length, 1);
    assert.match(review.changes[0]!.after, /tapd-image-1[\s\S]*### 新章节/);
    assert.ok((await editor.save(item, review.token, signal)).verified);
    assert.deepEqual(Object.keys(updates[0]!.options).sort(), ['id', ...Object.keys(checks), 'description'].sort());
    assert.ok(String(raw.description).includes('<h3>新章节</h3>'));
    raw.description = '<p>未带图的可选说明</p>';
    const empty = editor.review(item, (await open()).token, { fields: {}, description: '' });
    assert.ok((await editor.save(item, empty.token, signal)).verified);
    assert.equal(updates[1]!.options.description, '');
  }
});

test('需求描述始终只读，有描述可流转，空描述阻止必填流转，单独修改标题不回传描述', async () => {
  const { open, item, editor, raw, fail, updates } = service('story');
  fail.requireDescription = true;
  const form = await open();
  assert.match(field(form, 'description').reason!, /仅供预览/);
  assert.ok(field(form, 'status').options?.some((o) => o.value === 'in_progress'));
  const invalid: Changes[] = [
    { description: '改动', fields: { name: '其他' } },
    { description: '', fields: {} },
    { fields: { description: '改动' } },
  ];
  for (const changes of invalid) {
    assert.throws(() => editor.review(item, form.token, changes), /仅供预览/);
  }
  assert.equal(updates.length, 0);
  const review = editor.review(item, form.token, { fields: { status: 'in_progress', name: '其他标题' } });
  assert.ok((await editor.save(item, review.token, signal)).verified);
  assert.equal('description' in updates[0]!.options, false);
  assert.equal(raw.description, html);
  raw.description = '<p><br></p>';
  raw.status = 'new';
  const blank = await open();
  assert.deepEqual(blank.preview?.nodes, []);
  assert.ok(!field(blank, 'status').options?.some((o) => o.value === 'in_progress'));
});
test('需求预览保留标题、合并单元格、列表、原图句柄，过滤隐藏内容、签名和属性', async () => {
  const { open, raw } = service('story');
  raw.description =
    '<section><h2 style="color:red">第一节</h2><ol start="3"><li>说明</li></ol><img alt="图片" src="/tfl/pictures/tapd_68905005_1.png?signature=secret" onerror="unsafe()"><table><tr><td colspan="2">表格</td></tr></table><script>unsafe()</script><a href="https://file.tapd.cn/attachments/tmp_download/test?token=secret">链接文字</a></section>';
  const form = await open();
  const data = JSON.stringify(form.preview);
  assert.match(data, /h2.*第一节.*ol.*说明.*image.*key.*table.*tbody.*tr.*td.*表格.*colSpan.*链接文字/);
  assert.doesNotMatch(data, /onerror|secret|unsafe|tmp_download|tfl|https|style/);
  assert.equal(form.markdown, '');
  assert.ok(!form.preview?.truncated);
  const preview = descriptionPreview('## 示例\n\n|列|值|\n|---|---|\n|A|B|', () => ({
    type: 'image',
    key: 'demo',
    alt: '图片',
  }));
  assert.match(JSON.stringify(preview), /h2.*示例.*table.*列.*值/);
  raw.description = '长'.repeat(52000);
  assert.ok((await open()).preview?.truncated);
});
