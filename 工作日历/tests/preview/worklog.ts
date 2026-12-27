import type { WorklogCard, WorklogDay, WorklogEdit, WorklogEntry, WorklogModel } from '../../src/sdk.ts';
import { calendar, localDate, localDay } from '../../ui/dates.ts';

export const prefix = 'work-calendar:preview:v1:';
const dayPrefix = prefix + 'day:';
export const models: WorklogModel[] = [
  { agent: '本地模拟', model: 'brief', label: '简报', default: true },
  { agent: '本地模拟', model: 'details', label: '分项', default: false },
];
export const sources = { workbench: '工作台', orchestration: '编排', automation: '自动化' };
export const statuses: Record<string, string> = { completed: '已完成', running: '进行中', failed: '失败' };

// Fixtures are virtual. Viewing another date never inserts a record or modifies the diary.
function examples(date: string): WorklogEntry[] {
  const time = (hour: number, minute: number) => localDay(date).setHours(hour, minute, 0, 0);
  return [
    {
      id: 'preview-review',
      kind: 'workbench',
      project: '工作日历',
      at: time(16, 20),
      status: 'completed',
      title: '优化日历的窄屏布局',
      request: '让小屏上也能直接记录当天的工作。',
      result: '将月历收起为周视图，保留日期切换和速记入口。',
    },
    {
      id: 'preview-check',
      kind: 'orchestration',
      project: '插件市场',
      at: time(13, 40),
      status: 'running',
      title: '核对插件安装流程',
      request: '分别检查从文件夹安装、启用和更新三个步骤。',
    },
    {
      id: 'preview-report',
      kind: 'automation',
      project: '发布检查',
      at: time(9, 15),
      status: 'completed',
      title: '汇总夜间测试结果',
      request: '整理昨晚的回归结果并标出需要复查的场景。',
      result: '48 个用例通过，2 个跳过，已整理跳过原因。',
    },
  ];
}

function empty(date: string): WorklogDay {
  return { date, revision: 0, summary: '', notes: '', edited: false, preview: '', entries: [] };
}

// Keep the same conflict and hand-edit protection rules as Work. Only the editable sections are stored.
export function createWorklog(storage: Storage, today = localDate) {
  function day(date: string): WorklogDay {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || localDate(localDay(date)) !== date) throw new Error('日期无效');
    const raw = storage.getItem(dayPrefix + date);
    let value = empty(date);
    if (raw !== null) {
      try {
        value = JSON.parse(raw);
        if (
          value.date !== date ||
          !Number.isSafeInteger(value.revision) ||
          value.revision < 0 ||
          typeof value.edited !== 'boolean' ||
          [value.summary, value.preview, value.notes].some((v) => typeof v !== 'string')
        )
          throw new Error();
      } catch {
        throw new Error(date + ' 的浏览器预览日志无法读取，原数据已保留。');
      }
    }
    value.entries = date === today() && storage.getItem(prefix + 'examples') !== 'off' ? examples(date) : [];
    return value;
  }
  function month(key: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) throw new Error('月份无效');
    const cards: WorklogCard[] = [];
    let unavailable = 0;
    for (const date of calendar(key)) {
      if (!date.startsWith(key)) continue;
      try {
        const d = day(date);
        const text = d.summary.trim() || d.notes.trim() || d.entries[0]?.title || '';
        if (text || d.preview)
          cards.push({
            date,
            count: d.entries.length,
            notes: !!d.notes,
            preview: !!d.preview,
            text: Array.from(text.replace(/\s+/g, ' ')).slice(0, 95).join(''),
          });
      } catch {
        unavailable++;
      }
    }
    return { cards, warning: unavailable ? '有 ' + unavailable + ' 天的预览日志无法读取，原数据已保留。' : '' };
  }
  function write(d: WorklogDay) {
    d.revision++;
    try {
      storage.setItem(dayPrefix + d.date, JSON.stringify({ ...d, entries: undefined }));
    } catch {
      throw new Error('无法保存预览日志，请检查浏览器存储权限和剩余空间。');
    }
    return d;
  }
  function edit(change: WorklogEdit) {
    const d = day(change.date);
    if (change.revision !== d.revision) throw new Error('日志已在其他窗口更新，请保留草稿并重新加载');
    for (const value of [change.notes, change.summary]) {
      if (
        value !== undefined &&
        (typeof value !== 'string' || value.includes('\0') || new TextEncoder().encode(value).length > 48 * 1024)
      )
        throw new Error('内容无效或单个分区超过 48 KiB');
    }
    if (change.notes !== undefined) d.notes = change.notes;
    if (change.summary !== undefined && change.summary !== d.summary) {
      d.summary = change.summary;
      d.edited = true;
    }
    if (change.decision) {
      if (!d.preview || change.summary !== undefined || !['accept', 'dismiss'].includes(change.decision))
        throw new Error('新版预览已失效');
      if (change.decision === 'accept') {
        d.summary = d.preview;
        d.edited = false;
      }
      d.preview = '';
    }
    return write(d);
  }
  function generate(date: string, agent: string, model: string) {
    const d = day(date);
    if (!d.entries.length) throw new Error('当天没有示例工作记录');
    if (!models.some((item) => item.agent === agent && item.model === model)) throw new Error('请选择本地模拟模型');
    const next = summarize(d.entries, model);
    if (d.edited) d.preview = next;
    else d.summary = next;
    return write(d);
  }
  return { day, month, edit, generate };
}

// Never pass notes, existing summaries or any browser data to a model or an external service.
function summarize(entries: WorklogEntry[], model: string) {
  if (model === 'details')
    return entries
      .map((e) => '· ' + e.title + '（' + (statuses[e.status] ?? e.status) + '）\n  ' + (e.result || e.request || ''))
      .join('\n');
  const done = entries.filter((e) => e.status === 'completed').map((e) => e.title);
  const open = entries.filter((e) => e.status !== 'completed').map((e) => e.title);
  return [done.length && '已完成' + done.join('和') + '。', open.length && '正在跟进' + open.join('、') + '。']
    .filter(Boolean)
    .join('\n');
}

export function markdown(d: WorklogDay) {
  let text = '# ' + d.date + ' 工作日志\n';
  if (d.summary) text += '\n## AI 总结\n\n' + d.summary + '\n';
  if (d.notes) text += '\n## 手写补充\n\n' + d.notes + '\n';
  if (d.entries.length) text += '\n## 工作记录\n\n';
  for (const e of d.entries) {
    const time = new Date(e.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    text += '- ' + [time, sources[e.kind], e.project, statuses[e.status] ?? e.status].join(' · ') + ' — ' + e.title + '\n';
    if (e.result) text += '  - ' + e.result + '\n';
  }
  return text;
}
