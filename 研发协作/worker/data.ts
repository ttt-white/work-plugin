import { project, type Kind } from '../shared/protocol.ts';
import { TapdError, requestError } from './errors.ts';
export type Raw = Record<string, unknown>;
export const record = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
export function value(v: unknown, limit = 256) {
  return typeof v === 'string'
    ? v.trim().slice(0, limit)
    : typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : '';
}
export function rows(input: unknown, envelope: string): Raw[] {
  const data = Array.isArray(input) ? input : record(input).data;
  if (!Array.isArray(data)) throw new TapdError('没有收到有效的 TAPD 列表，请检查项目权限或重新连接。');
  return data.map((row) => {
    const raw = record(record(row)[envelope] ?? row);
    if (raw.workspace_id != null && String(raw.workspace_id) !== project.id) throw new TapdError('返回的项目不匹配。');
    return raw;
  });
}
export const validId = (id: string) => /^1168905005\d{9}$/.test(id);
export function totalCount(input: unknown) {
  const count = record(input).count,
    meta = record(count);
  if (meta.status !== undefined && ![1, '1', true, 200, '200'].includes(meta.status as number))
    throw requestError([meta.status, meta.info, meta.message].join(' '));
  const raw = record(meta.data).count ?? meta.count ?? count;
  const total = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : null;
}
export const workspace_id = Number(project.id);
export const entity = (kind: Kind) => (kind === 'story' ? { entity_type: 'stories' } : {});
export const people = (v: unknown) =>
  value(v, 50000)
    .split(/[;,；，、|\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
export const formatPeople = (v: unknown) => people(v).join('、');
export const roles = {
  story: ['owner', 'developer', 'creator', 'cc', 'participator'],
  bug: ['current_owner', 'de', 'reporter', 'cc', 'participator'],
};
export function related(raw: Raw, kind: Kind, currentUser: string) {
  return !!currentUser && roles[kind].some((k) => people(raw[k]).includes(currentUser));
}
export const priorities: Record<string, string> = {
  urgent: '紧急',
  high: '高',
  middle: '中',
  medium: '中',
  low: '低',
  'nice to have': '无关紧要',
  insignificant: '无关紧要',
};
export const severities: Record<string, string> = {
  fatal: '致命',
  serious: '严重',
  normal: '一般',
  prompt: '提示',
  advice: '建议',
};
export function label(map: Record<string, string>, v: unknown) {
  const name = value(v);
  return Object.hasOwn(map, name.toLowerCase()) ? map[name.toLowerCase()]! : name;
}
const date = (d: Date) =>
  [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
export function calendar(now = new Date()) {
  const at = (months: number, day: number) => date(new Date(now.getFullYear(), now.getMonth() + months, day, 12));
  return { today: date(now), start: at(-3, 1), end: at(2, 0), startdate: '<' + at(2, 1), enddate: '>' + at(-3, 0) };
}
export function searchOptions(q: string, kind: Kind): Raw {
  const s = q.trim();
  if (!s) return {};
  let id = s.match(/^#?(\d{1,24})$/)?.[1];
  if (/^https?:\/\//i.test(s)) {
    const url = URL.parse(s);
    if (!url || !url.pathname.split('/').includes(project.id)) throw new TapdError('仅支持 CPS项目汇总的工单链接。');
    id = url.pathname.match(/\/(?:view|(?:story|bug)\/detail)\/(\d+)(?:\/|$)/)?.[1]
      ?? url.searchParams.get('workitemId') ?? '';
    if (!id) throw new TapdError('未识别工单链接，请输入工单编号。');
  }
  if (!id) return { [kind === 'story' ? 'name' : 'title']: '%' + s + '%' };
  if (id.length <= 9) id = '11' + project.id + id.padStart(9, '0');
  if (!validId(id)) throw new TapdError('仅支持 CPS项目汇总的工单编号。');
  return { id };
}
export function trimCache<T>(map: Map<string, T>, max: number) {
  while (map.size > max) map.delete(map.keys().next().value!);
}
export const codePattern = /^[a-zA-Z0-9_]+$/;
