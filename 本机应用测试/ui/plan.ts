// Keep the grammar in sync with Test's src/lib/computer.ts. Source line
// numbers include blank lines, so validation can select the exact input.
export const verbs = {
  press: '点击',
  fill: '填写',
  check: '检查',
  up: '向上滚动',
  down: '向下滚动',
  left: '向左滚动',
  right: '向右滚动',
} as const;
export type Action = keyof typeof verbs;
export type Kind = 'press' | 'fill' | 'text' | 'vertical' | 'horizontal';
export type Control = { name: string; role: string; kind: Kind };
export type Step = { action: Action; name: string; value: string; line: number };
export type Template = Pick<Step, 'action' | 'name'>;
export type Issue = { line: number; message: string; missing?: boolean };
export type Plan = { steps: Step[]; issues: Issue[]; count: number };
export const sample = [
  '在「测试名称」填写「样例」',
  '向下滚动「纵向滚动条」',
  '向右滚动「横向滚动条」',
  '点击「提交测试」',
  '检查「操作通过」',
].join('\n');
export const maxSteps = 40;
const encoder = new TextEncoder();
export const byteSize = (s: string) => encoder.encode(s).length;
const unsafe = /[「」\p{Cc}\p{Cf}\p{Cs}\u2028\u2029\uFFFD]/u;
export function validName(s: string) {
  return !!s.trim() && s === s.trim() && !unsafe.test(s) && byteSize(s) <= 512;
}
export const actions: Record<Kind, Action[]> = {
  press: ['press'],
  fill: ['fill'],
  text: ['check'],
  vertical: ['up', 'down'],
  horizontal: ['left', 'right'],
};
export const isScroll = (action: Action) => ['up', 'down', 'left', 'right'].includes(action);
export function instruction({ action, name }: Template, value = ''): string {
  if (!Object.hasOwn(verbs, action) || (!(isScroll(action) && name === '') && !validName(name)))
    throw Error('控件名称为空、过长或含特殊字符，无法加入步骤');
  const target = name ? '「' + name + '」' : '';
  if (action !== 'fill') return verbs[action] + target;
  if (unsafe.test(value) || byteSize(value) > 4096) throw Error('填写内容无效');
  return '在' + target + '填写「' + value + '」';
}
export function parsePlan(source: string): Plan {
  const plan: Plan = { steps: [], issues: [], count: 0 };
  // Accept editor CRLF, but never treat an embedded newline as a quoted value.
  for (const [offset, raw] of source.split(/\r?\n/).entries()) {
    const text = raw.trim();
    if (!text) continue;
    const line = offset + 1;
    const issue = (message: string, missing = false) => plan.issues.push({ line, message, missing });
    if (++plan.count > maxSteps) {
      if (plan.count === maxSteps + 1) issue('每次最多 40 步，请拆分方案');
      continue;
    }
    if (/[\r\u2028\u2029]/u.test(raw)) {
      issue('请将每个操作写在单独一行');
      continue;
    }
    const fill = text.match(/^在\s*「([^「」]*)」\s*(?:填写|输入)\s*「([^「」]*)」$/u);
    const simple = text.match(/^(点击|验证|检查|向[上下左右]滚动)\s*(?:「([^「」]*)」)?$/u);
    const verb = simple?.[1] === '验证' ? '检查' : simple?.[1];
    const action = fill ? 'fill' : (Object.keys(verbs) as Action[]).find((key) => verbs[key] === verb);
    if (!action) {
      issue('仅支持点击、填写、检查和四向滚动，请用「」括起名称');
      continue;
    }
    const name = fill?.[1] ?? simple?.[2];
    const value = fill?.[2] ?? '';
    if (!(name === undefined && isScroll(action)) && !validName(name ?? '')) {
      issue('请填写有效控件名，去掉首尾空格、换行和特殊字符');
      continue;
    }
    if (unsafe.test(value)) {
      issue('填写内容不能含换行或控制字符');
      continue;
    }
    if (byteSize(value) > 4096) {
      issue('填写内容超过 4096 个 UTF-8 字节');
      continue;
    }
    if (action === 'fill' && !value) issue('请补齐本次填写内容', true);
    plan.steps.push({ action, name: name ?? '', value, line });
  }
  return plan;
}

// Always whitelist what can cross the persistence boundary, even on import.
export function template(plan: Plan): Template[] {
  if (!plan.count || plan.issues.some((issue) => !issue.missing)) throw Error('请先修正步骤格式');
  return plan.steps.map(({ action, name }) => ({ action, name }));
}
export function restore(steps: Template[]) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps) throw Error('方案步骤数量无效');
  return steps.map(({ action, name }) => instruction({ action, name })).join('\n');
}
export function targetIssue(step: Template, controls: Control[], truncated: boolean) {
  if (step.action === 'check') return '';
  if (truncated) return '控件列表不完整，无法确认写入目标唯一。请缩小窗口内容后重新读取';
  const matches = controls.filter((c) => (!step.name || step.name === c.name) && actions[c.kind].includes(step.action));
  if (matches.length > 1) return '匹配到多个控件，请在应用中缩小范围或指定唯一名称';
  if (!step.name && matches.length !== 1) return '请指定滚动条名称，或先确认窗口中有唯一可用的对应滚动条';
  return '';
}
export function changeRow(source: string, line: number, op: 'up' | 'down' | 'delete') {
  const rows = source.split(/\r?\n/);
  const i = line - 1;
  if (!rows[i]?.trim()) return source;
  if (op === 'delete') rows.splice(i, 1);
  else {
    const dir = op === 'up' ? -1 : 1;
    let j = i + dir;
    while (rows[j] !== undefined && !rows[j]!.trim()) j += dir;
    if (rows[j] === undefined) return source;
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  }
  return rows.join('\n');
}
export function append(source: string, text: string) {
  return source.trim() ? source.trimEnd() + '\n' + text : text;
}
