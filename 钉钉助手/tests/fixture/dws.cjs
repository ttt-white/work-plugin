#!/usr/bin/env node
// Offline contract fixture, with all state confined to a temporary directory.
const fs = require('node:fs'),
  path = require('node:path');
const folder = process.env.DING_FIXTURE;
if (!folder || !path.isAbsolute(folder)) process.exit(44);
const args = process.argv.slice(2),
  flag = (k) => args[args.indexOf('--' + k) + 1];
const has = (k) => args.includes(k),
  answer = (data) => console.log(JSON.stringify({ ok: true, data })),
  result = (result) => console.log(JSON.stringify({ ok: true, result }));
const ledger = path.join(folder, 'ledger.ndjson');
fs.appendFileSync(ledger, JSON.stringify(args) + '\n');
const db = path.join(folder, 'tasks.json');
const read = () => (fs.existsSync(db) ? JSON.parse(fs.readFileSync(db, 'utf8')) : []);
const save = (list) => {
  const stage = db + '.' + process.pid;
  fs.writeFileSync(stage, JSON.stringify(list));
  fs.renameSync(stage, db);
};
const settings = () =>
  fs.existsSync(path.join(folder, 'mode')) ? fs.readFileSync(path.join(folder, 'mode'), 'utf8').trim() : '';
const profiles = [
  { profile: 'example:person', isOrgCurrent: true, userName: '程安', corpName: '远舟工作室', status: 'active' },
  { profile: 'example:second', isOrgCurrent: false, userName: '李欣', corpName: '远舟工作室', status: 'active' },
];
if (has('auth') && has('login')) {
  if (settings() === 'login-wait') {
    fs.writeFileSync(path.join(folder, 'login.pid'), String(process.pid));
    setTimeout(() => answer({ success: true }), 15000);
  } else answer({ success: true });
} else if (has('auth') && has('status')) {
  answer({ authenticated: settings() !== 'expired' });
} else if (has('profile') && has('list')) {
  console.log(
    JSON.stringify({
      success: true,
      profiles:
        settings() === 'signed-out'
          ? []
          : settings() === 'multi'
            ? profiles.map((p) => ({ ...p, isOrgCurrent: false }))
            : profiles,
    }),
  );
} else if (!has('--profile') || !profiles.some((a) => a.profile === flag('profile'))) process.exit(4);
else if (settings().startsWith('sheets')) {
  const mode = settings();
  const recent = new Date(Date.now() - 86400000).toISOString();
  const old = new Date(Date.now() - 45 * 86400000).toISOString();
  const next = has('--cursor') ? flag('cursor') : '';
  const page = (key, values, cursor = '') =>
    answer({
      [key]: values,
      nextCursor: cursor,
      hasMore: !!cursor,
      complete: !cursor,
      stopReason: cursor ? 'page_limit' : 'source_complete',
    });
  const deny = () => {
    console.error('permission denied secret-never-expose');
    process.exit(9);
  };
  if (mode === 'sheets-offline') deny();
  if (!has('drive')) process.exit(45);
  if (has('+recent')) {
    if (flag('operate-type') !== '0' || flag('limit') !== '20') process.exit(46);
    const row = (nodeId, name, accessTime = recent) => ({
      nodeId,
      name,
      accessTime,
      contentType: 'OTHER',
      nodeType: 'file',
    });
    const issues = row('issues', '新版体验问题汇总.XLSX');
    const oldVisit = { ...row('old', '已过期.xlsx', old), modifyTime: recent, createTime: recent, creatorId: 'person' };
    if (mode === 'sheets-wait') setTimeout(() => page('items', []), 30000);
    else if (mode === 'sheets-loop') page('items', [issues], 'same');
    else if (mode === 'sheets-empty') page('items', []);
    else if (mode === 'sheets-no-issues') page('items', [row('extra', '客户回访数据')]);
    else if (mode === 'sheets-newest-empty')
      page('items', [issues, row('extra', '客户回访数据', Date.now() - 3600000)]);
    else if (mode === 'sheets-unvisited')
      page('items', [
        oldVisit,
        { ...row('unknown', '无访问时间.xlsx', ''), modifyTime: recent, operateTime: recent, createTime: recent },
        row('invalid', '无效日期.xlsx', 'yesterday'),
        row('future', '未来记录.xlsx', Date.now() + 60000),
        { ...row('folder', '文件夹.xlsx'), nodeType: 'folder' },
        { ...row('online', '浏览过的在线表格'), contentType: 'ALIDOC' },
      ]);
    else if (mode === 'sheets-types')
      page('items', [
        row('mismatch', '文件标识异常.xlsx'),
        row('missing', '未返回文件标识.xlsx'),
        row('no-ext', '无类型.xlsx'),
        row('macro', '宏表格.xlsx'),
        row('doc', '通知.xlsx'),
        issues,
      ]);
    else if (mode === 'sheets-edge')
      page('items', [
        row('issues', '新版体验问题汇总.XLSX', '2026-11-27 00:00:00'),
        row('before', '早一毫秒.xlsx', '2026-11-26 23:59:59.999'),
        row('after', '晚一毫秒.xlsx', '2026-12-27 15:00:00.084'),
        row('extra', '客户回访数据', '2026-12-27 15:00:00.083'),
      ]);
    else if (mode === 'sheets-partial') {
      console.log(
        JSON.stringify({ error: { details: { partialResult: { items: [issues, oldVisit], complete: false } } } }),
      );
      process.exitCode = 10;
    } else if (!next)
      page('items', [issues, { ...row('online', '审批流程'), contentType: 'ALIDOC' }, oldVisit], 'page-2');
    else if (next === 'page-2') page('items', [], 'page-3');
    else if (next === 'page-3')
      page('items', [
        row('drive', '体验改进建议', Date.now() - 2 * 86400000),
        row('doc', '通知'),
        row('extra', '客户回访数据', Date.now() - 3 * 86400000),
        row('issues', '旧文件名', Date.now() - 3 * 86400000),
        row('copy', '相同的副本.xlsx', Date.now() - 4 * 86400000),
      ]);
    else process.exit(49);
  } else if (has('+inspect')) {
    const id = flag('node');
    if (!['issues', 'drive', 'extra', 'copy', 'doc', 'macro', 'mismatch', 'missing', 'no-ext'].includes(id))
      process.exit(59);
    const extension = { issues: '.XLSX', doc: 'docx', macro: 'xlsm', 'no-ext': '' }[id] ?? 'xlsx';
    const fileId = id === 'mismatch' ? 'different' : id === 'missing' ? undefined : id;
    answer({ complete: true, data: { file: { fileId, extension, modifyTime: recent } } });
  } else if (has('+download')) {
    const id = flag('node');
    if (mode === 'sheets-fail' && id === 'drive') deny();
    if (flag('output') !== 'source.xlsx' || !path.basename(process.cwd()).startsWith('dingtalk-xlsx-'))
      process.exit(48);
    const base = { issues: 'issues', drive: 'drive', extra: 'empty', copy: 'issues' }[id];
    if (!base) process.exit(60);
    fs.copyFileSync(path.join(__dirname, base + '.xlsx'), flag('output'));
    answer({ success: true, sizeBytes: fs.statSync(flag('output')).size, nodeId: id });
  } else process.exit(47);
} else if (has('get-self'))
  result([
    {
      orgEmployeeModel: {
        userId: settings() === 'wrong' ? 'other' : flag('profile').split(':')[1],
        corpId: 'example',
        openDingTalkId: 'self-open',
      },
    },
  ]);
else if (has('search-common') || has('list-all-conversations') || has('+chat-list-mine')) {
  const include = settings().startsWith('external') && flag('profile') === 'example:person';
  const cursor = has('--cursor') ? flag('cursor') : '';
  const review = {
    openConversationId: 'external',
    title: '9.3.10迭代需求评审',
    groupType: 'NEW_EXTERNAL_GROUP',
    singleChat: false,
  };
  if (has('search-common')) {
    if (flag('nicks') !== profiles.find((x) => x.profile === flag('profile')).userName) process.exit(56);
    if (include && settings() === 'external-fail') {
      console.error('network timeout');
      process.exit(3);
    }
    if (!include) result({ groups: [], hasMore: false });
    else if (!cursor)
      result({ groups: [review, { name: '同名不同群', conversationId: 'group-1' }], hasMore: true, nextCursor: 'c-2' });
    else if (cursor === 'c-2')
      result({ groups: [{ ...review, openConversationId: 'other-external', title: '新外部群' }], hasMore: false });
    else process.exit(57);
  } else if (has('list-all-conversations')) {
    result({
      conversations: include
        ? [
            review,
            { ...review, openConversationId: 'chat', title: '会话补回群' },
            { singleChat: true, openConversationId: 'p2p', title: '单聊' },
            { ...review, singleChat: false, left: true, openConversationId: 'left', title: '已退群' },
          ]
        : [],
      hasMore: false,
    });
  } else answer({ groups: include ? [{ name: '管理群', openConversationId: 'managed' }] : [] });
} else if (has('+chat-search') && (settings().startsWith('external') || flag('query').includes('不存在'))) {
  answer({
    chats: flag('query') === '新项目' ? [{ name: '新项目讨论群', openConversationId: 'found' }] : [],
    complete: true,
    hasMore: false,
  });
} else if ((has('+my-groups') || has('+chat-search')) && settings().startsWith('pages-')) {
  const mode = settings();
  const cursor = has('--cursor') ? flag('cursor') : '';
  const search = has('+chat-search');
  if (!has('--page-all') || flag('page-limit') !== '1' || flag('limit') !== (search ? '100' : '200')) process.exit(45);
  const group = (i) => ({ openConversationId: 'team-' + i, name: '协作群 ' + i, memberCount: 12 });
  const page = (groups, nextCursor, wait = 0) => {
    const send = () =>
      console.log(
        JSON.stringify({
          [search ? 'chats' : 'groups']: groups,
          nextCursor,
          hasMore: !!nextCursor,
          complete: !nextCursor,
          failures: [],
          failedCount: 0,
          truncated: !!nextCursor,
          truncatedByPageLimit: !!nextCursor,
          stopReason: nextCursor ? 'page_limit' : 'source_complete',
        }),
      );
    if (wait) setTimeout(send, wait);
    else send();
  };
  if (flag('profile') === 'example:second') page([{ name: '另一个账号的群', conversationId: 'second-group' }]);
  else if (search) {
    const q = flag('query');
    if (mode === 'pages-search-fail' && cursor) {
      console.log(
        JSON.stringify({
          ok: false,
          error: {
            message: 'timeout',
            partialResult: { chats: [{ name: q + '补查部分', conversationId: 'extra-part' }], complete: false },
          },
        }),
      );
      process.exitCode = 1;
    } else if (!cursor) page([{ name: '<em>' + q + '</em>补查一', conversationId: 'extra-1' }], 'search+/=');
    else if (cursor === 'search+/=') page([{ name: q + '补查二', conversationId: 'extra-2' }]);
    else process.exit(46);
  } else if (mode === 'pages-missing-id') {
    if (!cursor)
      page(
        [
          { name: '无群标识' },
          { conversationId: 'id-only' },
          { singleChat: true, name: '单聊', conversationId: 'single' },
        ],
        'next-good',
      );
    else page([group(2)]);
  } else if (mode === 'pages-loop') {
    if (!cursor) page([group(1)], 'cursor-a');
    else if (cursor === 'cursor-a') page([group(2)], 'cursor-b');
    else page([group(3)], 'cursor-a');
  } else if (mode === 'pages-repeated') page([group(1)], 'cursor-a');
  else if (mode === 'pages-failed-result') {
    console.log(
      JSON.stringify({
        groups: [group(1)],
        complete: false,
        hasMore: false,
        failures: [{ error: 'private-error' }],
        stopReason: 'pagination_error',
      }),
    );
    console.error('network failed: private-error');
    process.exitCode = 3;
  } else if (!cursor) page([group(1), group(1), group(2)], 'opaque+page=/2');
  else if (cursor === 'opaque+page=/2') {
    if (mode === 'pages-fail') {
      console.error('network timeout');
      process.exitCode = 1;
    } else page([], 'opaque+page=/3', mode === 'pages-slow' ? 3000 : mode === 'pages-live' ? 450 : 0);
  } else if (cursor === 'opaque+page=/3') {
    if (mode === 'pages-recovered' || mode === 'pages-live') page([group(2), group(3)]);
    else page([group(2), ...Array.from({ length: 198 }, (_, i) => group(i + 3))], 'after-200');
  } else if (/^after-\d+$/.test(cursor)) {
    const start = Number(cursor.slice(6));
    const end = Math.min(start + 200, 1207);
    const rows = Array.from({ length: end - start }, (_, i) => group(start + i + 1));
    if (end === 1207) rows.at(-1).name = '最后一页的项目群';
    if (end < 1207) page(rows, 'after-' + end);
    else if (mode === 'pages-partial' || mode === 'pages-search-fail')
      answer({ groups: rows, hasMore: true, complete: false });
    else page(rows);
  } else process.exit(47);
} else if (has('+my-groups') && settings() === 'directory-denied') {
  console.error('error: permission denied');
  process.exit(8);
} else if (has('+my-groups') && settings() === 'long-groups') {
  answer({
    groups: Array.from({ length: 34 }, (_, i) => ({
      name: '跨团队客户实施与研发协同项目工作群'.repeat(4) + (i + 1),
      conversationId: 'team-group-number-' + (100 + i),
      memberCount: 45,
    })),
    complete: true,
    hasMore: false,
  });
} else if (has('+my-groups') && settings() === 'partial') {
  answer({
    groups: [{ name: '已知客户群', conversationId: 'group-01', memberCount: 12 }],
    hasMore: true,
    complete: false,
  });
} else if (has('+chat-search') && settings() === 'partial') {
  const q = flag('query');
  const finish = () =>
    answer({
      groups:
        q === '空列表' ? [] : [{ name: '<em>' + q + '</em>项目群', conversationId: 'group-' + q, memberCount: 4 }],
      complete: true,
      hasMore: false,
    });
  if (q === '延迟') setTimeout(finish, 1700);
  else finish();
} else if (has('+my-groups') || has('+chat-search'))
  answer({
    groups: [
      { name: '客户反馈群', conversationId: 'group-1', memberCount: 16 },
      { name: '研发协作群', conversationId: 'group-2', memberCount: 20 },
    ],
    complete: true,
    hasMore: false,
  });
else if (has('+friend-list') || has('search'))
  answer({
    friends: [
      { nick: '袁可', openDingTalkId: 'person01' },
      { nick: '陈默', openDingTalkId: 'person02' },
    ],
    complete: true,
  });
else if (has('+listen-im')) {
  fs.writeFileSync(path.join(folder, 'listener.pid'), String(process.pid));
  const kind = flag('kind');
  const map = { 'at-me': 'at', sender: 'user', group: 'group', 'all-direct': 'o2o_all', 'all-group': 'group_all' };
  if (flag('format') !== 'ndjson' || flag('events') !== 'message' || !map[kind]) process.exit(7);
  if (settings() === 'early-error') {
    console.log('diagnostic-before-ready');
    console.error('error: not_logged_in');
    process.exit(7);
  }
  if (settings() === 'fail') {
    console.error('error: permission denied');
    process.exit(8);
  }
  let stopped = false;
  const stop = () => {
    if (!stopped) {
      stopped = true;
      fs.appendFileSync(path.join(folder, 'stops'), kind + '\n');
    }
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.stdin.resume();
  process.stdin.on('end', stop);
  const event = {
    type: 'user_im_message_receive_' + map[kind],
    conversation_id: kind === 'group' ? flag('chat-id') : 'group-1',
    sender_open_dingtalk_id: kind === 'sender' ? flag('open-dingtalk-id') : 'person01',
    message_id: 'original-' + kind,
    sender: '袁可',
    content: '紧急！请在明天下午三点前确认订单的交付时间。',
    create_time: Date.now(),
  };
  if (settings() === 'card') {
    event.conversation_name = '客户反馈群';
    event.content =
      '联系人：郑可\n公司：星海设计（示例）\n邮箱：ke@example.com\n需求：请安排企业版的续费演示\n回访时间：明天下午四点半\n优先级：高';
  }
  if (settings() === 'wait') {
    console.error('[event] subscription event_key=im subscribe_id=fake');
    console.log(JSON.stringify(event));
  } else {
    console.error('[event] ready event_key=' + event.type + ' bus_pid=10 subscribe_id=fixture');
    console.log('bad-json');
    if (settings() === 'self-message') {
      event.message_id = 'own-message';
      event.sender_open_dingtalk_id = 'self-open';
      event.sender = '程安';
      event.content = '@涂江林 看一下 cps 的 工位为啥不能 创建成功';
    }
    console.log(JSON.stringify(event));
    console.log(JSON.stringify(event));
    console.log(JSON.stringify({ ...event, message_id: 'reply-' + kind, content: '收到，谢谢！' }));
  }
} else if (has('todo') && has('create')) {
  if (flag('executors') !== flag('profile').split(':')[1]) process.exit(19);
  const items = read();
  const task = {
    taskId: 'remote-' + (items.length + 1),
    subject: flag('title'),
    priority: Number(flag('priority')),
    dueTime: has('--due') ? Date.parse(flag('due')) : 0,
    done: false,
  };
  items.push(task);
  save(items);
  if (settings() === 'delayed') {
    setTimeout(() => result({ taskId: task.taskId }), 15000);
  } else if (settings() === 'lost') {
    result({});
  } else result({ taskId: task.taskId });
} else if (has('todo') && has('get')) {
  const task = read().find((t) => t.taskId === flag('task-id'));
  if (settings() === 'changed') task.subject = '其他标题';
  result({ todoDetailModel: task });
} else if (has('todo') && has('done')) {
  const id = flag('task-id');
  const finish = () => {
    const lock = path.join(folder, 'tasks.lock');
    try {
      fs.mkdirSync(lock);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      setTimeout(finish, 10);
      return;
    }
    try {
      const items = read();
      const task = items.find((t) => t.taskId === id);
      if (!task) throw Error('Unknown fixture task ' + id);
      task.done = flag('status') === 'true';
      save(items);
    } finally {
      fs.rmdirSync(lock);
    }
    result({ success: true });
  };
  if (settings().startsWith('concurrent')) {
    fs.writeFileSync(path.join(folder, 'started-' + id), '');
    const wait = () => {
      if (!fs.existsSync(path.join(folder, 'release-' + id))) {
        setTimeout(wait, 20);
        return;
      }
      if (settings() === 'concurrent-fail' && id === 'remote-1') {
        console.error('permission denied');
        process.exit(9);
      }
      finish();
    };
    wait();
  } else finish();
} else if (has('+search')) answer({ complete: true, todos: read().filter((t) => t.subject === flag('query')) });
else if (has('+get-my-tasks'))
  answer({
    complete: true,
    todos: [
      ...read().filter((t) => !t.done),
      { taskId: 'import-test', subject: '确认项目里程碑', done: false, priority: 30 },
    ],
  });
else process.exit(66);
