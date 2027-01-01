import {
  project,
  itemKey,
  type IssueComment,
  fallbackStatus,
  shortId,
  type Connection,
  type Item,
  type Kind,
  type ListQuery,
  type Timesheet,
} from '../shared/protocol.ts';
const names = [
  '消息列表支持按未读和提及筛选',
  '优化项目切换时的加载体验',
  '新增多选工单批量导出功能',
  '搜索结果展示匹配的上下文',
  '工作台支持跟随系统切换深色模式',
  '优化通知中心的已读标记',
  '同步配置时保留本地草稿',
  '列表筛选增加字段选择',
  '更新需求详情的附件预览',
  '支持跨月迭代的工时统计',
];
const itNames = [
  'CPS-9.3.12',
  'FMS 业务线',
  'PROJ26-12-28~01-01',
  'PROJ26-12-21~12-25',
  'PROJ26-12-14~12-18',
  'PROJ26-12-07~12-11',
  'CPS-9.3.11',
  'CPS-9.3.10',
];
export const iterations = itNames.map((name, i) => ({
  id: '116890500500000010' + i,
  name,
  start: [
    '2026-12-01',
    '2026-11-01',
    '2026-12-28',
    '2026-12-21',
    '2026-12-14',
    '2026-12-07',
    '2026-11-02',
    '2026-08-01',
  ][i]!,
  end: ['2026-12-31', '2026-12-31', '2027-01-01', '2026-12-25', '2026-12-18', '2026-12-11', '2026-11-30', '2026-11-30'][
    i
  ]!,
  current: i < 2,
}));
export function row(kind: Kind, index: number, workspace: string = project.id): Item {
  const iteration = iterations[(index + 3) % 8]!;
  return {
    kind,
    workspace,
    id: '11' + workspace + String(1012481 - index).padStart(9, '0'),
    title:
      kind === 'bug'
        ? '切换工作区后，搜索条件未重置'
        : names[index % names.length]! + (index >= 10 ? ' · ' + (index + 1) : ''),
    status: kind === 'bug' ? '接受/处理' : ['开发', '需求', '测试', '完成'][index % 4]!,
    priority: ['高', '中', '低', '紧急'][index % 4]!,
    owner: ['示例用户', '示例成员甲', '示例成员乙', '示例成员丙'][index % 4]!,
    modified: '2026-12-' + String(26 - (index % 24)).padStart(2, '0') + ' 11:32:08',
    iterationId: iteration.id,
    iterationName: iteration.name,
  };
}
export const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
export function fixture() {
  const storage = new Map<string, unknown>();
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const switches = {
    failConnect: false,
    denyPage: false,
    commentDisabledReason: '',
    relatedDisabledReason: '',
    timesheetAvailable: true,
    timesheetReadOnly: false,
    failTimesheets: false,
    denyTimesheet: false,
    unknownTimesheet: false,
    applyUnknownTimesheet: false,
    slowTimesheet: false,
    manyTimesheets: false,
    denyComment: false,
    slowPost: false,
    unknownPost: false,
    delayPostReadback: false,
    failProgress: false,
    failWindow: false,
    failDetail: false,
    failSave: false,
    failPins: false,
    failBug: false,
    bugCount: 1,
    failMore: false,
    detailUpdated: false,
    deny: false,
    conflict: false,
    image: false,
    failImage: false,
    commentImage: false,
    failComments: false,
    readOnlyDescription: false,
    failCommentsPage: 0,
    slowComments: false,
    manyComments: false,
    repeatComments: false,
    picture: image,
  };
  const added = new Map<string, IssueComment[]>();
  const timeRecords = new Map<string, Timesheet[]>();
  let sequence = 0;
  let edited = '',
    draft = '',
    descriptionDraft: string | undefined,
    markdown =
      '### 场景与目标\n\n原文 · 快速筛选消息，并保留当前项目。\n\n![示意图](tapd-image-1)\n\n### 验收条件\n\n| 筛选 | 范围 | 未读数 | 空列表 |\n| --- | --- | --- | --- |\n| 全部 | 当前项目 | 显示 | 提示暂无消息 |\n| 提及我 | 我的消息 | 显示 | 提示暂无提及 |\n| 未读 | 未读消息 | 实时更新 | 提示已读完 |';
  async function respond(name: string, input: Record<string, unknown>) {
    calls.push({ name, input });
    if (name === 'storage.keys') return [...storage.keys()];
    if (name === 'storage.get') {
      if (switches.failPins && input.key === 'pinned.iterations.v1') throw Error('读取置顶失败');
      return storage.get(String(input.key)) ?? null;
    }
    if (name === 'storage.set') {
      if (switches.failSave) throw Error('收藏写入失败');
      storage.set(String(input.key), input.value);
      return null;
    }
    if (name === 'tapd.connect') {
      if (switches.failConnect) throw Error('没有找到已启用的 TAPD MCP');
      return {
        projects: [project],
        writes: { story: true, bug: true },
        commentDisabledReason: switches.commentDisabledReason,
        relatedDisabledReason: switches.relatedDisabledReason,
        timesheets: switches.timesheetAvailable,
        session: 'local-session',
        source: 'codex',
        transport: 'stdio',
      } satisfies Connection;
    }
    if (name === 'work.openPage') {
      if (switches.denyPage) throw Error('请在可见的插件面板中点击打开页面');
      return { opened: true };
    }
    if (name === 'task.openDraft') return { opened: true };
    const { workspace, kind, page, query, related, statuses, iteration } = input as ListQuery;
    if (workspace !== project.id) throw Error('项目范围错误');
    if (name === 'tapd.iterations' && switches.failWindow) throw Error('迭代刷新失败');
    if (name === 'tapd.progress' && switches.failProgress) throw Error('TAPD 请求过于频繁（429）');
    if (name === 'tapd.iterations')
      return { iterations, today: '2026-12-27', start: '2026-09-01', end: '2027-01-31', statuses: fallbackStatus };
    if (name === 'tapd.progress')
      return Object.fromEntries(
        iterations.map((it, i) => [
          it.id,
          { done: [63, 38, 0, 42, 77, 69, 16, 458][i], total: [87, 94, 6, 94, 110, 83, 47, 472][i] },
        ]),
      );
    function get(i: number) {
      const v = row(kind, i, workspace);
      if (edited && i === 0) v.title = edited;
      return v;
    }
    if (name === 'tapd.list') {
      if (kind === 'bug' && switches.failBug) throw Error('Bug 暂时无法加载');
      if (page > 1 && switches.failMore) throw Error('下一页暂时不可用');
      if (query === 'slow') await new Promise((r) => setTimeout(r, 650));
      let items = Array.from({ length: kind === 'story' ? 48 : switches.bugCount }, (_, i) => get(i)).filter(
        (r, i) =>
          (!related || i < 10) &&
          (!statuses.length || statuses.some((c) => fallbackStatus[kind][c] === r.status)) &&
          (r.title.includes(query) || r.id.includes(query) || query === '#' + shortId(r.id)) &&
          (iteration === 'all' || iteration === r.iterationId || (iteration === '0' && i === 0)),
      );
      if (iteration === '0') items = items.map((v) => ({ ...v, iterationId: '0', iterationName: '待规划' }));
      return { items: items.slice((page - 1) * 20, page * 20), total: items.length, hasMore: items.length > page * 20 };
    }
    if (name === 'tapd.batch')
      return (input.ids as string[]).map((id) => ({ ...get(1012481 - Number(id.slice(-9))), status: '已上线' }));
    const item = get(1012481 - Number(String(input.id).slice(-9)));
    if (name === 'tapd.detail') {
      if (switches.failDetail) throw Error('详情刷新失败');
      const text = '用户可以通过顶部筛选快速查找未读消息，或定位与自己相关的讨论。';
      const acceptance = '验收条件\n• 切换筛选后保留当前项目。\n• 未读条数随消息状态实时更新。';
      return {
        ...item,
        ...(switches.detailUpdated ? { status: '已上线', owner: '新处理人' } : {}),
        creator: '示例成员丁',
        created: '2026-12-20 07:25:00',
        due: '2026-12-30',
        severity: kind === 'story' ? '' : '一般',
        developer: '示例用户',
        cc: '示例成员甲',
        description: text + '\n' + acceptance,
        blocks: [
          { type: 'text', value: text },
          ...(switches.image ? [{ type: 'image', key: 'fake', alt: '示意图' }] : []),
          { type: 'text', value: acceptance },
        ],
        attachments: [],
        link:
          'https://www.tapd.cn/' +
          workspace +
          '/' +
          (kind === 'story' ? 'prong/stories' : 'bugtrace/bugs') +
          '/view/' +
          item.id,
      };
    }
    function recorded() {
      const key = itemKey(item);
      if (!timeRecords.has(key)) timeRecords.set(key, item.kind === 'story' && item.id === row('story', 0).id
        ? Array.from({ length: switches.manyTimesheets ? 25 : 2 }, (_, i) => ({
          id: '116890500500105' + String(i).padStart(4, '0'), owner: i % 2 ? '示例成员甲' : '示例用户',
          date: '2026-12-' + String(20 - i % 18).padStart(2, '0'), duration: i % 2 ? '0.5' : '1.5',
          memo: '历史花费记录 ' + (i + 1), modified: '2026-12-20 11:00:00',
        })) : []);
      return timeRecords.get(key)!;
    }
    if (name === 'tapd.timesheetForm') return { members: ['示例用户', '示例成员甲'], defaultOwner: '示例用户',
      create: !switches.timesheetReadOnly, update: !switches.timesheetReadOnly,
      disabledReason: switches.timesheetReadOnly ? '当前 MCP 未提供花费工时填写工具，可以查看已有记录。' : '',
    };
    if (name === 'tapd.timesheets') {
      if (switches.failTimesheets) throw Error('花费记录读取失败');
      const found = recorded().filter((r) => (!input.date || r.date === input.date) && (!input.owner || r.owner === input.owner))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
      return { records: found.slice((page - 1) * 20, page * 20), hasMore: found.length > page * 20, updatedAt: Date.now() };
    }
    if (name === 'tapd.saveTimesheet') {
      if (switches.slowTimesheet) await new Promise((r) => setTimeout(r, 500));
      if (switches.denyTimesheet) return { status: 'failed', message: 'TAPD 拒绝访问，请检查花费填写权限。' };
      const records = recorded();
      const existing = records.find((r) => r.owner === input.owner && r.date === input.date);
      const reference = input.record as { id: string; modified: string } | undefined;
      if (existing && (!reference || existing.id !== reference.id || existing.modified !== reference.modified))
        return { status: 'conflict', record: existing, message: '该日期已有花费记录，请核对后更新。' };
      if (!switches.unknownTimesheet || switches.applyUnknownTimesheet) {
        const updated: Timesheet = { id: existing?.id ?? '116890500500109' + String(++sequence).padStart(4, '0'),
          owner: String(input.owner), date: String(input.date), duration: String(input.duration), memo: String(input.memo), modified: '2026-12-30 12:00:00' };
        if (existing) Object.assign(existing, updated); else records.unshift(updated);
        if (!switches.unknownTimesheet) return { status: 'saved', record: updated };
      }
      return { status: 'unknown', message: '未能确认花费是否保存成功，请先核对提交结果。' };
    }
    if (name === 'tapd.addComment') {
      if (switches.slowPost) await new Promise((r) => setTimeout(r, 550));
      if (!input.confirm || !String(input.text).trim() || !input.submissionId || switches.commentDisabledReason)
        throw Error('提交参数有误');
      if (switches.denyComment) return { status: 'failed', message: 'TAPD 拒绝访问，请检查评论权限。' };
      if (switches.unknownPost) return { status: 'unknown', message: '提交结果未知，请检查 TAPD。' };
      const comment: IssueComment = {
        id: '116890500500005' + String(++sequence).padStart(4, '0'),
        author: '示例成员',
        created: '2026-12-27 10:00:00',
        remark: false,
        blocks: [{ type: 'text', value: String(input.text) }],
        truncated: false,
      };
      const key = itemKey(item);
      added.set(key, [comment, ...(added.get(key) ?? [])]);
      return { status: 'posted', comment };
    }
    if (name === 'tapd.comments') {
      if (switches.failComments || switches.failCommentsPage === page) throw Error('评论读取权限不足');
      if (switches.slowComments && item.id === row('story', 0).id) await new Promise((r) => setTimeout(r, 500));
      const comments =
        item.id === row(kind, 0).id
          ? [
              {
                id: '1168905005000040002',
                author: '示例成员甲',
                created: '2026-12-26 14:26:00',
                remark: kind === 'bug',
                truncated: false,
                blocks: [
                  {
                    type: 'text',
                    value:
                      kind === 'story'
                        ? '请补充空列表场景。切换到「提及我」时，应保留当前项目。'
                        : '切回原工作区时也要清除搜索条件。',
                  },
                  ...(switches.commentImage ? [{ type: 'image', key: 'comment-demo', alt: '评论示意图' }] : []),
                ],
              },
              {
                id: '1168905005000040001',
                author: '示例成员丁',
                created: '2026-12-25 10:16:00',
                remark: false,
                truncated: false,
                blocks: [{ type: 'text', value: '已和设计确认，未读数为零时隐藏角标。' }],
              },
            ]
          : [];
      if (switches.manyComments && comments.length) {
        const offset = switches.repeatComments ? 0 : (page - 1) * 10;
        return {
          comments: Array.from({ length: Math.min(10, 23 - offset) }, (_, i) => ({
            ...comments[0],
            id: String(500 - offset - i),
            blocks: [{ type: 'text', value: '测试评论 ' + (offset + i + 1) }],
          })),
          hasMore: offset < 20,
        };
      }
      return {
        comments: [...(switches.delayPostReadback ? [] : (added.get(itemKey(item)) ?? [])), ...comments],
        hasMore: false,
      };
    }
    if (name === 'tapd.image') {
      if (switches.failImage) throw Error('图片暂时不可用');
      return { data: switches.picture, mime: 'image/png', next: null };
    }
    if (name === 'tapd.form')
      return {
        token: 'form',
        members: ['示例成员甲', '示例用户'],
        fields: [
          { key: 'name', label: '标题', value: item.title, type: 'text', group: 'main', required: true },
          { key: 'owner', label: '处理人', value: item.owner, type: 'people', group: 'main' },
          {
            key: 'status',
            label: '状态',
            value: item.status === '开发' ? 'in_progress' : 'new',
            type: 'select',
            options: [
              { label: '需求', value: 'new' },
              { label: '开发', value: 'in_progress' },
            ],
            group: 'main',
          },
          {
            key: 'iteration_id',
            label: '所属迭代',
            value: item.iterationId,
            type: 'select',
            group: 'main',
            options: iterations.map((i) => ({ value: i.id, label: i.name })),
          },
          { key: 'due', label: '预计结束', value: '2026-12-30', type: 'date', group: 'main' },
          {
            key: 'description',
            label: '描述',
            type: 'description',
            value: '',
            group: 'main',
            reason: kind === 'story' ? '需求描述仅供预览' : switches.readOnlyDescription ? '描述为只读字段' : undefined,
          },
          { key: 'id', label: '工单编号', value: item.id, type: 'text', group: 'system', reason: '系统字段，只读' },
          { key: 'cc', label: '抄送人', value: '示例成员甲', type: 'people', group: 'main', reason: '项目配置为只读' },
          { key: 'version', label: '版本', value: 'v1', type: 'text', group: 'more', reason: '当前账号无权编辑' },
          { key: 'custom_field_locked', label: '冻结字段', value: '只读值', type: 'text', group: 'custom', reason: '项目配置为冻结' },
          { key: 'custom_field_note', label: '补充说明', value: '', type: 'text', group: 'custom' },
        ],
        markdown: kind === 'bug' ? markdown : '',
        preview:
          kind === 'story'
            ? {
                truncated: false,
                nodes: [
                  { type: 'element', tag: 'h3', children: ['场景与目标'] },
                  { type: 'element', tag: 'p', children: ['原文 · 快速筛选消息，并保留当前项目。'] },
                  { type: 'image', key: 'preview', alt: '示意图' },
                  { type: 'element', tag: 'h3', children: ['验收条件'] },
                  {
                    type: 'element',
                    tag: 'table',
                    children: [
                      {
                        type: 'element',
                        tag: 'tbody',
                        children: [
                          ['筛选', '范围', '未读数', '空列表'],
                          ['全部', '当前项目', '显示', '提示暂无消息'],
                          ['提及我', '我的消息', '显示', '提示暂无提及'],
                          ['未读', '未读消息', '实时更新', '提示已读完'],
                        ].map((row, i) => ({
                          type: 'element',
                          tag: 'tr',
                          children: row.map((cell) => ({ type: 'element', tag: i ? 'td' : 'th', children: [cell] })),
                        })),
                      },
                    ],
                  },
                ],
              }
            : undefined,
        mediaFingerprint: 'mock',
        required: {},
      };
    if (name === 'tapd.review') {
      const changes = input.changes as { fields: Record<string, string>; description?: string };
      if (kind === 'story' && changes.description !== undefined) throw Error('只读');
      draft = changes.fields.name ?? item.title;
      descriptionDraft = changes.description;
      return {
        token: 'review',
        changes: [
          ...Object.entries(changes.fields).map(([key, after]) => ({
            label: key === 'name' ? '标题' : key,
            before: key === 'name' ? item.title : '',
            after,
          })),
          ...(descriptionDraft !== undefined
            ? [{ label: '描述（Markdown）', before: markdown, after: descriptionDraft }]
            : []),
        ],
      };
    }
    if (name === 'tapd.save') {
      if (!input.confirm || input.token !== 'review') throw Error('未确认');
      if (switches.deny) throw Error('TAPD 拒绝访问');
      if (switches.conflict) throw Error('工单已被其他人修改');
      edited = draft;
      if (descriptionDraft !== undefined) markdown = descriptionDraft;
      return { verified: true, unmatched: [] };
    }
    if (name === 'tapd.open') return true;
    throw Error('unexpected method ' + name);
  }
  return { storage, calls, switches, respond };
}
