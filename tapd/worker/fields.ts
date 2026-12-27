import type { Field, Form, Kind, Option, WindowInfo } from '../shared/protocol.ts';
import { parseDescription } from './description.ts';
import { formatPeople, priorities, record, severities, value, type Raw } from './data.ts';

type Spec = [string, string, Field['type']?, Field['group']?];
const system: Spec[] = [
  ['id', '工单编号'],
  ['workspace_id', '项目 ID'],
  ['created', '创建时间'],
  ['modified', '修改时间'],
];
const story: Spec[] = [
  ['owner', '处理人', 'people'],
  ['developer', '开发人员', 'people'],
  ['cc', '抄送人', 'people'],
  ['iteration_id', '所属迭代', 'select'],
  ['begin', '预计开始', 'date'],
  ['due', '预计结束', 'date'],
  ['effort', '预估工时', 'number'],
  ['effort_completed', '完成工时', 'number'],
  ['remain', '剩余工时', 'number'],
  ['exceed', '超出工时', 'number'],
  ['size', '规模', 'integer'],
  ['business_value', '业务价值', 'integer'],
  ['module', '模块'],
  ['version', '版本'],
  ['test_focus', '测试重点', 'long'],
  ['source', '来源'],
  ['type', '类型'],
  ['category_id', '需求分类', 'select'],
  ['release_id', '发布计划', 'select'],
  ['label', '标签'],
  ['creator', '创建人', 'text', 'system'],
  ['workitem_type_id', '需求类别', 'text', 'system'],
];
const bug: Spec[] = [
  ['severity', '严重程度', 'select'],
  ['current_owner', '处理人', 'people'],
  ['de', '开发人员', 'people'],
  ['cc', '抄送人', 'people'],
  ['participator', '参与人', 'people'],
  ['te', '测试人员', 'people'],
  ['iteration_id', '所属迭代', 'select'],
  ['begin', '预计开始', 'date'],
  ['due', '预计结束', 'date'],
  ['deadline', '解决期限', 'date'],
  ['effort', '预估工时', 'integer'],
  ['estimate', '预计解决时间', 'integer'],
  ['resolution', '解决方法'],
  ['module', '模块'],
  ['feature', '特性'],
  ['release_id', '发布计划', 'select'],
  ['baseline_find', '发现基线'],
  ['baseline_join', '合入基线'],
  ['baseline_test', '验证基线'],
  ['baseline_close', '关闭基线'],
  ['version_report', '发现版本'],
  ['version_test', '验证版本'],
  ['version_fix', '合入版本'],
  ['version_close', '关闭版本'],
  ['auditer', '审核人', 'people'],
  ['confirmer', '验证人', 'people'],
  ['fixer', '修复人', 'people'],
  ['closer', '关闭人', 'people'],
  ['os', '操作系统'],
  ['platform', '软件平台'],
  ['size', '规模'],
  ['testmode', '测试方式'],
  ['testphase', '测试阶段'],
  ['testtype', '测试类型'],
  ['source', '缺陷根源'],
  ['bugtype', '缺陷类型'],
  ['frequency', '重现规律'],
  ['originphase', '发现阶段'],
  ['sourcephase', '引入阶段'],
  ['in_progress_time', '接受处理时间', 'datetime'],
  ['verify_time', '验证时间', 'datetime'],
  ['reject_time', '拒绝时间', 'datetime'],
  ['lastmodify', '最后修改人', 'text', 'system'],
  ['label', '标签'],
  ['reporter', '创建人', 'text', 'system'],
];
const typeMap: Record<string, Field['type']> = {
  user_chooser: 'people',
  user: 'people',
  radio: 'select',
  select: 'select',
  multi_select: 'multi',
  checkbox: 'multi',
  text: 'text',
  input: 'text',
  textarea: 'long',
  date: 'date',
  datetime: 'datetime',
  integer: 'integer',
  float: 'number',
  number: 'number',
};
const unsupported = '该字段暂不支持通过当前更新接口安全修改';
const truth = (v: unknown) => ['1', 'yes', 'true'].includes(String(v).toLowerCase());
function options(raw: unknown, numbered = false): Option[] {
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = String(raw).split('|');
    }
  }
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(Array.isArray(raw) ? raw : record(raw))) {
    const name = value(record(v).label ?? record(v).name ?? v, 512);
    const key = value(record(v).value ?? (Array.isArray(raw) || (numbered && /^\d+$/.test(k)) ? name : k), 512);
    if (name && key) out.set(key, name);
  }
  return [...out].map(([value, label]) => ({ value, label }));
}
function priorityOptions(kind: Kind, meta: Raw) {
  const custom = options(meta.options);
  if (custom.length) return custom.map((v) => ({ ...v, label: priorities[v.label.toLowerCase()] || v.label }));
  return (
    kind === 'story' ? ['High', 'Middle', 'Low', 'Nice To Have'] : ['urgent', 'high', 'medium', 'low', 'insignificant']
  ).map((v) => ({ value: v, label: priorities[v.toLowerCase()]! }));
}
export function specs(kind: Kind, custom: Raw[]) {
  const fields: Spec[] = [
    [kind === 'story' ? 'name' : 'title', '标题'],
    ['description', '描述', 'description'],
    ['status', '状态', 'select'],
    ['priority_label', '优先级', 'select'],
    ...(kind === 'story' ? story : bug),
  ];
  const all: Spec[] = fields.map(([key, label, type, g], i) => [
    key,
    label,
    type,
    g ?? (i < (kind === 'story' ? 12 : 15) ? 'main' : 'more'),
  ]);
  for (const f of custom) {
    const key = value(f.custom_field);
    if (!/^custom_(?:plan_)?field_[a-zA-Z0-9_]+$/.test(key) || all.some((v) => v[0] === key)) continue;
    all.push([key, value(f.name) || key, typeMap[value(f.type)] ?? 'text', 'custom']);
  }
  for (const [k, l] of system) all.push([k, l, 'text', 'system']);
  return all;
}
export function rawValue(raw: Raw, key: string) {
  const v = raw[key];
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}
export function normalized(v: string, type: Field['type']) {
  if (type === 'people') return formatPeople(v).split('、').filter(Boolean).sort().join(';');
  if (type === 'multi') return v.split('|').filter(Boolean).sort().join('|');
  if (type === 'datetime') return v.replace('T', ' ').replace(/^(\d{4}-\d\d-\d\d \d\d:\d\d)$/, '$1:00');
  if ((type === 'integer' || type === 'number') && v !== '') return String(Number(v));
  return v.replaceAll('\r\n', '\n');
}
export function buildFields(
  kind: Kind,
  raw: Raw,
  metadata: Raw,
  custom: Raw[],
  members: string[],
  transitions: Raw[],
  statuses: Record<string, string>,
  window: WindowInfo,
  truncated: boolean,
) {
  const required: Form['required'] = {};
  const blockers = new Map<string, string>();
  const choices = transitions.filter(
    (t) => t.StepPrevious === raw.status && t.StepNext !== raw.status && Object.hasOwn(statuses, value(t.StepNext)),
  );
  const fields = specs(kind, custom).map(([key, label, type = 'text', group = 'main']): Field => {
    const cf = custom.find((r) => r.custom_field === key);
    const f = record(metadata[key] ?? cf);
    let v = rawValue(raw, key);
    let reason = '';
    let values: Option[] | undefined;
    if (group === 'system') reason = '系统字段，只读';
    else if (
      truth(f.readonly) ||
      truth(f.is_formula_field) ||
      truth(cf?.readonly) ||
      truth(cf?.freeze) ||
      (cf?.enabled != null && !truth(cf.enabled))
    )
      reason = '项目配置为只读、冻结或停用';
    else if (kind === 'story' && !Object.keys(f).length && !cf) reason = '当前项目未提供此字段配置';
    else if (cf && !Object.hasOwn(typeMap, value(cf.type))) reason = unsupported;
    if (key === 'description') {
      if (kind === 'story') reason = '需求描述仅供预览';
      else if (truncated) reason = '描述过长，请到 TAPD 编辑以保留完整内容';
      v = '';
    } else if (key === 'priority_label') values = priorityOptions(kind, f);
    else if (key === 'severity') values = options(severities);
    else if (key === 'iteration_id') {
      values = [{ value: '0', label: '待规划' }, ...window.iterations.map((i) => ({ value: i.id, label: i.name }))];
      if (kind === 'bug') reason = '当前 Bug 更新接口未声明迭代字段，请在 TAPD 调整';
    } else if (key === 'status') {
      values = [...new Set([v, ...choices.map((c) => value(c.StepNext))])].map((code) => ({
        value: code,
        label: statuses[code] || code,
      }));
      if (!choices.length)
        reason = transitions.some((t) => value(t.StepPrevious).startsWith('step_'))
          ? '当前流程使用并行节点，请在 TAPD 完成节点流转'
          : '未取得可用的后续流转目标';
    } else if (type === 'people') {
      v = formatPeople(v).replaceAll('、', ';');
      if (!members.length) reason = '未取得项目成员，无法验证人员';
    } else if (type === 'date' || type === 'datetime') {
      if (v.startsWith('0000-00-00')) v = '';
      if (type === 'date') v = v.slice(0, 10);
      else v = normalized(v, type);
    } else if (
      type === 'select' ||
      type === 'multi' ||
      ((f.html_type === 'select' || f.html_type === 'multi_select') && type === 'text')
    ) {
      if (f.html_type === 'multi_select') type = 'multi';
      values = options(f.options, !!cf && !metadata[key]);
      if (!values.length && cf) values = options(cf.options, true);
      if (type !== 'multi') type = 'select';
      if (!values.length) reason = '缺少可用的候选值';
    }
    if (v.length > 16000) {
      v = v.slice(0, 16000);
      reason = '字段过长，请在 TAPD 编辑';
    }
    const required =
      key === 'name' ||
      key === 'title' ||
      key === 'status' ||
      truth(f.required) ||
      truth(f.notnull) ||
      truth(cf?.required) ||
      truth(cf?.notnull);
    return { key, label: value(f.label) || label, type, value: v, options: values, group, reason, required };
  });
  for (const t of choices) {
    const next = value(t.StepNext);
    const req = Array.isArray(t.Appendfield) ? t.Appendfield.map(record).filter((v) => truth(v.Notnull)) : [];
    required[next] = req.map((v) => value(v.FieldName));
    for (const r of req) {
      const f = fields.find((f) => f.key === r.FieldName);
      const filled = f?.type === 'description' ? parseDescription(raw.description).description : f?.value;
      if (!f || (f.reason && !filled)) blockers.set(next, value(r.FieldLabel) || value(r.FieldName));
    }
  }
  const status = fields.find((f) => f.key === 'status')!;
  status.options = status.options?.filter((o) => !blockers.has(o.value));
  if (blockers.size && status.options?.length === 1)
    status.reason = '流转还需要在 TAPD 填写' + [...new Set(blockers.values())].join('、');
  return { fields, required };
}
