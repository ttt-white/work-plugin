import { randomUUID } from 'node:crypto';
import {
  itemKey,
  type Changes,
  type Diff,
  type Field,
  type Form,
  type Identity,
  type Kind,
  type Review,
} from '../shared/protocol.ts';
import { entity, people, record, rows, trimCache, validId, value, workspace_id, type Raw } from './data.ts';
import { descriptionPreview } from './preview.ts';
import { markdownDocument } from './markdown.ts';
import { parseDescription } from './description.ts';
import { buildFields, normalized, rawValue, specs } from './fields.ts';
import { TapdError, requestError } from './errors.ts';
import type { Tool } from './mcp.ts';
import type { TapdReader } from './tapd.ts';

type Snapshot = { key: string; form: Form; raw: Raw; extra: string; expires: number };
type Pending = { base: Snapshot; patch: Record<string, string>; expires: number };
export const checks = {
  is_validate_workflow_transition: 1,
  is_validate_workflow_condition: 1,
  is_validate_workflow_required_fields: 1,
  is_validate_workflow_access: 1,
};
const expired = () => new TapdError('此草稿或确认已过期，请重新读取工单。');
const datePattern = /^\d{4}-\d\d-\d\d$/;
function validate(field: Field, input: string, form: Form) {
  const v = input.trim();
  const err = (why: string) => {
    throw new TapdError(field.label + ' · ' + why);
  };
  if (field.reason) err('只读，无法修改');
  if (field.required && !v) err('此项必填');
  if (input.includes('\0') || input.length > 16000) err('格式错误或内容过长');
  if (!v) return '';
  if (field.type === 'select' || field.type === 'multi') {
    const values = field.type === 'multi' ? v.split('|') : [v];
    if (values.some((s) => !field.options?.some((o) => o.value === s))) err('请选择有效的候选值');
  }
  if (field.type === 'number' || field.type === 'integer') {
    if (
      !/^-?\d+(?:\.\d+)?$/.test(v) ||
      !Number.isFinite(Number(v)) ||
      (field.type === 'integer' && !Number.isSafeInteger(Number(v))) ||
      (Number(v) < 0 && field.group !== 'custom')
    )
      err('请输入有效的数值');
  }
  if (field.type === 'date' || field.type === 'datetime') {
    const d = v.slice(0, 10);
    const date = new Date(d + 'T00:00:00Z');
    if (
      !datePattern.test(d) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== d ||
      (field.type === 'datetime' ? !/^\d{4}-\d\d-\d\d[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(v) : d !== v)
    )
      err('日期或时间无效');
    return normalized(v, field.type);
  }
  if (field.type === 'people') {
    const names = [...new Set(people(v))];
    if (!names.length || names.some((n) => !form.members.includes(n) && !people(field.value).includes(n)))
      err('请选择项目成员');
    return names.join(';');
  }
  return field.type === 'long' ? input : v;
}
function display(field: Field, v: string) {
  return field.options?.find((o) => o.value === v)?.label || v || '（空）';
}
export function makePatch(form: Form, raw: Raw, changes: Changes) {
  const patch: Record<string, string> = {},
    diff: Diff[] = [];
  for (const [key, input] of Object.entries(changes.fields)) {
    const f = form.fields.find((x) => x.key === key);
    if (!f || f.type === 'description') throw new TapdError('存在不允许修改的字段。');
    const v = validate(f, input, form);
    if (normalized(v, f.type) === normalized(f.value, f.type)) continue;
    patch[key] = v;
    diff.push({ label: f.label, before: display(f, f.value), after: display(f, v) });
  }
  if (changes.description !== undefined) {
    const f = form.fields.find((f) => f.type === 'description');
    if (!f || f.reason) throw new TapdError('当前描述无法修改。');
    const original = markdownDocument(raw.description);
    const next = original.patch(changes.description);
    if (next.html !== rawValue(raw, 'description')) {
      const preview = markdownDocument(next.html);
      patch.description = next.html;
      diff.push({
        label: '描述（Markdown）',
        before: original.markdown,
        after: preview.markdown,
        ...(next.normalized ? { note: '已按 Markdown 重新生成改动的内容。请核对格式、表格和原图位置。' } : {}),
      });
    }
  }
  if (!diff.length) throw new TapdError('还没有修改。');
  if (Buffer.byteLength(JSON.stringify(diff)) > 850000) throw new TapdError('变更内容过长，请分次修改。');
  const after = (k: string) =>
    patch[k] ?? (k === 'description' ? rawValue(raw, k) : (form.fields.find((f) => f.key === k)?.value ?? ''));
  if (
    patch.description !== undefined &&
    form.fields.find((f) => f.key === 'description')?.required &&
    !parseDescription(patch.description).description
  )
    throw new TapdError('描述 · 此项必填。');
  if (
    (patch.begin !== undefined || patch.due !== undefined) &&
    after('begin') &&
    after('due') &&
    after('begin') > after('due')
  )
    throw new TapdError('预计结束不能早于预计开始。');
  if (patch.status) {
    for (const key of form.required[patch.status] ?? []) {
      if (!(key === 'description' ? parseDescription(after(key)).description : after(key)).trim())
        throw new TapdError('状态流转需要填写' + (form.fields.find((f) => f.key === key)?.label || key) + '。');
    }
  }
  return { patch, diff };
}
export class Editor {
  private readonly forms = new Map<string, Snapshot>();
  private readonly pending = new Map<string, Pending>();
  private readonly call: Tool;
  private readonly reader: TapdReader;
  private readonly writes: Record<Kind, boolean>;
  private readonly saving = new Set<string>();
  constructor(reader: TapdReader, call: Tool, writes: Record<Kind, boolean>) {
    this.reader = reader;
    this.call = call;
    this.writes = writes;
  }
  // Bug field metadata lacks release choices. Query only the CPS release
  // catalogue, and skip editing if a catalogue cannot be read completely.
  private async releases(signal: AbortSignal) {
    const result: Record<string, string> = {};
    for (let page = 1; ; page++) {
      const batch = rows(
        await this.call(
          'get_release_info',
          { workspace_id, options: { fields: 'id,name,workspace_id', page, limit: 100 } },
          signal,
        ),
        'Release',
      );
      const before = Object.keys(result).length;
      for (const r of batch) {
        const id = value(r.id);
        if (validId(id) && value(r.name)) result[id] = value(r.name);
      }
      if (batch.length < 100) return result;
      if (before === Object.keys(result).length) throw new TapdError('发布计划分页重复。');
    }
  }
  async open(item: Identity, signal: AbortSignal): Promise<Form> {
    const { kind } = item,
      story = kind === 'story';
    if (!this.writes[kind]) throw new TapdError('当前 MCP 未提供此类工单的更新工具。');
    const optional = (p: Promise<unknown>) =>
      p.catch(() => {
        signal.throwIfAborted();
        return undefined;
      });
    const [configs, info, users, win, releases] = await Promise.all([
      optional(
        this.call(
          'get_entity_custom_fields',
          { workspace_id, options: { entity_type: story ? 'stories' : 'bugs' } },
          signal,
        ),
      ),
      story ? optional(this.call('get_stories_fields_info', { workspace_id }, signal)) : undefined,
      optional(this.call('get_workspace_users', { workspace_id, options: { fields: 'user,name' } }, signal)),
      this.reader.iterations(signal),
      !story ? optional(this.releases(signal)) : undefined,
    ]);
    const metadata = story ? record(record(info).data) : { release_id: { options: releases } };
    const custom = configs ? rows(configs, 'CustomFieldConfig') : [];
    const members = [
      ...new Set(
        (Array.isArray(users) ? users : Array.isArray(record(users).data) ? (record(users).data as unknown[]) : [])
          .map((v) => (typeof v === 'string' ? v : value(record(record(v).WorkspaceUser ?? v).user)))
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b, 'zh'));
    const extra =
      ',' +
      specs(kind, custom)
        .map((f) => f[0])
        .join(',');
    const raw = await this.reader.one(item, signal, extra);
    if (!value(raw.modified)) throw new TapdError('工单缺少修改时间，无法检查冲突。');
    const workitem_type_id = value(raw.workitem_type_id);
    const [res, map] = await Promise.all([
      optional(
        this.call(
          'get_workflows_all_transitions',
          { workspace_id, options: { system: kind, ...(story ? { workitem_type_id } : {}) } },
          signal,
        ),
      ),
      this.reader.statuses(kind, workitem_type_id, signal),
    ]);
    const list = record(res).data;
    const transitions = Array.isArray(list) ? list.map(record) : [];
    let markdown = '',
      mediaFingerprint = '',
      reason = '';
    let preview: Form['preview'];
    if (story) {
      preview = descriptionPreview(raw.description, (src, alt) => this.reader.media.inline(item, src, alt));
    } else {
      try {
        ({ markdown, mediaFingerprint } = markdownDocument(raw.description));
      } catch (e) {
        reason = e instanceof TapdError ? e.message : '无法安全转换描述，请在 TAPD 中编辑描述。';
      }
    }
    const { fields, required } = buildFields(kind, raw, metadata, custom, members, transitions, map, win, !!reason);
    const description = fields.find((f) => f.type === 'description');
    if (reason && description) description.reason = reason;
    const token = randomUUID();
    const form: Form = { fields, required, token, members, markdown, mediaFingerprint, preview };
    if (Buffer.byteLength(JSON.stringify(form)) > 850000) throw new TapdError('编辑内容过大，请在 TAPD 中编辑。');
    this.forms.set(token, { key: itemKey(item), form, raw, extra, expires: Date.now() + 3600000 });
    trimCache(this.forms, 12);
    return form;
  }
  review(item: Identity, token: string, changes: Changes): Review {
    const base = this.forms.get(token);
    if (!base || base.key !== itemKey(item) || base.expires < Date.now()) throw expired();
    for (const [k, p] of this.pending) if (p.base === base) this.pending.delete(k);
    if (item.kind === 'story' && (changes.description !== undefined || Object.hasOwn(changes.fields, 'description')))
      throw new TapdError('需求描述仅供预览，无法修改。');
    const { patch, diff } = makePatch(base.form, base.raw, changes);
    const id = randomUUID();
    this.pending.set(id, { base, patch, expires: Date.now() + 300000 });
    trimCache(this.pending, 12);
    return { token: id, changes: diff };
  }
  async save(item: Identity, token: string, signal: AbortSignal) {
    const p = this.pending.get(token);
    this.pending.delete(token);
    const key = itemKey(item);
    if (
      !p ||
      p.base.key !== key ||
      p.expires < Date.now() ||
      p.base.expires < Date.now() ||
      !this.writes[item.kind] ||
      !this.forms.has(p.base.form.token)
    )
      throw expired();
    if (this.saving.has(key)) throw new TapdError('该工单正在保存。');
    this.saving.add(key);
    try {
      const { base, patch } = p;
      const latest = await this.reader.one(item, signal, base.extra);
      if (
        rawValue(latest, 'modified') !== rawValue(base.raw, 'modified') ||
        ['status', ...Object.keys(patch)].some((k) => rawValue(latest, k) !== rawValue(base.raw, k))
      )
        throw new TapdError('工单已被其他人修改，本次未写入。请保留草稿并重新核对。');
      signal.throwIfAborted();
      try {
        await this.call(
          item.kind === 'story' ? 'update_story_or_task' : 'update_bug',
          { workspace_id, options: { id: item.id, ...entity(item.kind), ...checks, ...patch } },
          signal,
        );
      } catch (e) {
        const msg = requestError(e, signal).message;
        throw new TapdError(msg + ' 草稿已保留，请先核对 TAPD 当前值再重试。');
      }
      await this.reader.afterSave(item, [value(base.raw.iteration_id), patch.iteration_id ?? '']);
      this.forms.delete(base.form.token);
      const fresh = await this.reader.one(item, signal, base.extra).catch(() => undefined);
      const unmatched = Object.entries(patch)
        .filter(([k, v]) => {
          const f = base.form.fields.find((f) => f.key === k)!;
          return !fresh || normalized(rawValue(fresh, k), f.type) !== normalized(v, f.type);
        })
        .map(([k]) => base.form.fields.find((f) => f.key === k)!.label);
      return { verified: !unmatched.length, unmatched };
    } finally {
      this.saving.delete(key);
    }
  }
}
