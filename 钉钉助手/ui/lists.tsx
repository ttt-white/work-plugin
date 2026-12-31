import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button as Control } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldLabel } from '@/components/ui/field';
import mark from '../src/assets/icon.png';
import { SheetValues } from './sheet-values';
import { WorkActions } from './work-actions';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  CheckCheck,
  ChevronRight,
  CircleCheckBig,
  ClipboardPaste,
  Cloud,
  CloudDownload,
  CloudUpload,
  FilePenLine,
  FileSpreadsheet,
  Inbox,
  Link2,
  ListChecks,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Sparkles,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react';
import { Service, type Task, type Message, type Matches } from '@/service';
import {
  accountLabel,
  clock,
  errorText,
  dateLabel,
  dayKey,
  dueText,
  has,
  personKey,
  priorityName,
  scopeName,
  shortTime,
  syncLabel,
  toggleTask,
  useDesk,
} from './desk';
import {
  Avatar,
  Button,
  CheckCircle,
  Due,
  Empty,
  IconButton,
  PageHeader,
  Priority,
  SearchBox,
  Select,
  Tabs,
} from './controls';

function useWidePanel(minimum: number) {
  const query = '(min-width:' + minimum + 'px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return wide;
}

function Welcome({ tasks = false }: { tasks?: boolean }) {
  const d = useDesk();
  const { state: s, open, listen, online } = d;
  const rules = s.rules.filter((r) => r.enabled);
  if (s.running)
    return (
      <Empty icon={Radio} title="正在等待新消息" detail="启动后收到的匹配消息会显示在这里。最小化窗口后仍可继续监听。">
        <Button onClick={() => open('rules')}>查看连接状态</Button>
      </Empty>
    );
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <img src={mark} alt="" className="size-10" />
        <h2 className="text-base font-semibold">{tasks ? '从钉钉消息生成待办' : '把钉钉消息整理成待办'}</h2>
        <p className="text-form leading-relaxed text-muted-foreground">
          {tasks
            ? '识别用户资料、需求和截止时间，默认仅保存在本机。'
            : '自动识别请求、截止时间和优先级，保留原消息方便回看。'}
        </p>
        <Card size="sm" className="preview-rows w-full gap-0 divide-y py-0">
          <Control type="button" variant="ghost" size="toolbar" onClick={() => open('settings')}>
            <UsersRound data-icon="inline-start" aria-hidden />
            钉钉账号<span>{online ? accountLabel(s) : '选择账号'}</span>
            <ChevronRight data-icon="inline-end" aria-hidden />
          </Control>
          <Control type="button" variant="ghost" size="toolbar" onClick={() => open('rules')}>
            <AtSign data-icon="inline-start" aria-hidden />
            监听范围
            <span>
              {rules.length === 1 ? scopeName(rules[0]!) : rules.length ? rules.length + ' 条规则' : '添加规则'}
            </span>
            <ChevronRight data-icon="inline-end" aria-hidden />
          </Control>
          <Control type="button" variant="ghost" size="toolbar" onClick={() => open('settings')}>
            <ListChecks data-icon="inline-start" aria-hidden />
            新待办<span>{s.prefs.autoSync ? '自动同步到钉钉' : '仅保存在本机'}</span>
            <ChevronRight data-icon="inline-end" aria-hidden />
          </Control>
        </Card>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="solid" onClick={listen} icon={Play}>
            {online ? (rules.length ? '启动监听' : '配置监听规则') : '连接钉钉账号'}
          </Button>
          <Button variant="border" icon={ClipboardPaste} onClick={() => d.show({ kind: 'collect' })}>
            粘贴消息
          </Button>
        </div>
        <Control type="button" variant="ghost-muted" size="toolbar" onClick={d.demoMode}>
          先看看示例 <ArrowRight data-icon="inline-end" aria-hidden />
        </Control>
      </div>
    </div>
  );
}
function Split({
  left,
  children,
  selected,
  back,
}: {
  left: ReactNode;
  children: ReactNode;
  selected: boolean;
  back: () => void;
}) {
  return (
    <div className="split" data-selected={selected}>
      <div className="collection">{left}</div>
      <div className="detail">
        {selected && (
          <Button className="return-list" compact variant="plain" icon={ArrowLeft} onClick={back}>
            返回列表
          </Button>
        )}
        {children}
      </div>
    </div>
  );
}
function SourceLine({ m }: { m: Message }) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="truncate">{m.origin}</span>
      <span>·</span>
      <span className="shrink-0">
        {dateLabel(m.time)} {clock(m.time)}
      </span>
    </div>
  );
}
function messageMap(list: Message[]) {
  return new Map(list.map((m) => [m.id, m]));
}
function CustomerDetails({ m, full = false }: { m: Message; full?: boolean }) {
  const details = m.details?.filter((x) => full || !['事项', '截止', '优先级'].includes(x.label));
  if (!details?.length) return null;
  return (
    <section className="customer-data">
      <h3 className="section-label mb-3">消息中的用户信息</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 pointer-fine:gap-x-3 gap-y-1.5 text-form leading-5">
        {details.map((item, index) => (
          <div className="contents" key={index}>
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="selectable">{item.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function Article({ m, tasks }: { m: Message; tasks: Task[] }) {
  const d = useDesk();
  const { show, open, run, state: s } = d;
  const remove = () =>
    show({
      kind: 'confirm',
      title: '删除这条消息？',
      body: '只删除本机收件箱里的原文。已生成的待办仍会保留，钉钉中的消息不会改变。',
      verb: '删除消息',
      danger: true,
      submit: () => Service.removeMessage(s.profile, m.id),
      success: '本机消息已删除',
    });
  return (
    <article className="document">
      <div className="flex items-center gap-3">
        <Control
          type="button"
          variant="plain"
          className="flex min-w-0 items-center gap-3 text-left"
          aria-label={'查看联系人 ' + m.sender}
          onClick={() => open('people', personKey(m))}
        >
          <Avatar name={m.sender} id={m.person} size={43} />
          <div className="min-w-0">
            <h2 className="mb-1 truncate text-base font-semibold">{m.sender}</h2>
            <SourceLine m={m} />
          </div>
        </Control>
        <div className="ml-auto flex items-center gap-1">
          {!m.read && (
            <IconButton
              label="本机标为已读"
              icon={CheckCheck}
              onClick={() => void run(() => Service.read(s.profile, m.id))}
            />
          )}
          <IconButton icon={Trash2} label="删除消息" onClick={remove} />
        </div>
      </div>
      {m.details?.length >= 2 ? (
        <>
          <CustomerDetails m={m} full />
          <Collapsible className="body-source">
            <CollapsibleTrigger asChild>
              <Control type="button" variant="ghost-muted" size="xs" className="group">
                <ChevronRight className="size-3 transition-transform group-aria-expanded:rotate-90" aria-hidden />{' '}
                查看消息原文
              </Control>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p className="selectable mt-2 text-sm leading-6">{m.body}</p>
            </CollapsibleContent>
          </Collapsible>
        </>
      ) : (
        <p className="selectable my-7 text-sm leading-6">{m.body}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
        {m.rule && (
          <span className="flex items-center gap-1.5">
            <Radio className="size-3.5" />
            {m.rule}
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <Sparkles className="size-3.5" />
          {m.reason}
        </span>
      </div>
      <WorkActions message={m} />
      <div className="my-5 border-t border-border" />
      <div className="mb-3 flex items-center justify-between">
        <h3 className="section-label">关联待办 {tasks.length || ''}</h3>
        <Button compact variant="plain" icon={Plus} onClick={() => show({ kind: 'task', message: m })}>
          {tasks.length ? '添加待办' : '转为待办'}
        </Button>
      </div>
      {tasks.length ? (
        tasks.map((t) => <TaskRow key={t.id} t={t} />)
      ) : (
        <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-form text-muted-foreground">
          这条消息暂时没有关联待办。
        </div>
      )}
    </article>
  );
}
// The initial snapshot includes recent messages and all task sources. Search
// older records on demand without pulling the entire inbox into the panel.
function useHistory(q: string, focus?: string, person?: string) {
  const { state: s, active, loadMore, toast } = useDesk();
  const term = q.trim();
  const [limit, setLimit] = useState(350);
  const [extra, setExtra] = useState<{ key: string; data: Matches }>();
  const key = JSON.stringify([s.profile, term, focus, person]);
  const lookup = s.more && (!!term || !!person || (!!focus && !s.messages.some((m) => m.id === focus)));
  const newest = s.messages[0]?.id;
  useEffect(() => {
    if (!active || !lookup) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void Service.history(s.profile, term, focus || '', term ? '' : person || '', limit, {
          signal: controller.signal,
        })
          .then((data) => {
            if (!controller.signal.aborted) setExtra({ key, data });
          })
          .catch((error) => {
            if (!controller.signal.aborted) toast(errorText(error), true);
          });
      },
      term ? 140 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, lookup, s.profile, term, focus, person, key, limit, s.total, s.unread, newest, toast]);
  const fetched = lookup && extra?.key === key ? extra.data : undefined;
  const messages = useMemo(() => {
    if (!fetched) return s.messages;
    const merged = messageMap(fetched.messages);
    for (const m of s.messages) merged.set(m.id, m);
    return [...merged.values()].sort((a, b) => b.time - a.time);
  }, [fetched, s.messages]);
  const specific = lookup && (!!term || !!person);
  return {
    messages,
    more: specific ? !!fetched?.more : s.more,
    load: specific ? () => setLimit((v) => v + 500) : loadMore,
  };
}
export function InboxView() {
  const d = useDesk();
  const { state: s, route, run, show } = d;
  const [q, search] = useState('');
  const [tab, setTab] = useState(route.filter || 'all');
  const [id, pick] = useState(route.id);
  const wide = useWidePanel(640);
  const bySource = useMemo(() => {
    const bind = new Map<string, Task[]>();
    for (const t of s.tasks)
      if (t.source) {
        const items = bind.get(t.source) || [];
        items.push(t);
        bind.set(t.source, items);
      }
    return bind;
  }, [s.tasks]);
  const history = useHistory(q, q.trim() ? undefined : id);
  const list = history.messages
    .filter(
      (m) => has(q, m.sender, m.origin, m.rule, m.body) && (tab === 'all' || (tab === 'linked') === bySource.has(m.id)),
    )
    .sort((a, b) => b.time - a.time);
  const sel = list.find((m) => m.id === id) || list[0];
  const unread = s.unread;
  return (
    <>
      <PageHeader title="消息收件箱">
        {!!s.messages.length && (
          <>
            <SearchBox value={q} onChange={search} hint="搜索消息或联系人" />
            <IconButton
              icon={CheckCheck}
              label="本机全部标为已读"
              disabled={!unread}
              onClick={() => void run(() => Service.read(s.profile, ''), '本机消息已全部标为已读')}
            />
          </>
        )}
        {s.messages.length || s.running || d.demo ? (
          <Button
            icon={ClipboardPaste}
            aria-label="收集消息"
            title="收集消息"
            variant="solid"
            onClick={() => show({ kind: 'collect' })}
          >
            <span className="action-caption">收集消息</span>
          </Button>
        ) : (
          <Button variant="plain" icon={FilePenLine} onClick={() => show({ kind: 'collect', trial: true })}>
            本地自测
          </Button>
        )}
      </PageHeader>
      {!s.messages.length && !d.demo ? (
        <Welcome />
      ) : (
        <Split
          selected={!!id && id === sel?.id}
          back={() => pick(undefined)}
          left={
            <>
              <Tabs
                label="消息筛选"
                options={[
                  ['all', '全部'],
                  ['linked', '已转待办'],
                  ['other', '未转待办'],
                ]}
                value={tab}
                change={setTab}
              />
              <div className="scroll-list">
                {list.map((m) => (
                  <Control
                    type="button"
                    variant="plain"
                    className="message-row"
                    data-message={m.id}
                    key={m.id}
                    aria-current={(wide ? sel?.id : id) === m.id}
                    onClick={() => {
                      pick(m.id);
                      if (!m.read) void run(() => Service.read(s.profile, m.id));
                    }}
                  >
                    <span className="relative">
                      <Avatar name={m.sender} id={m.person} />
                      {!m.read && <i className="unread-mark" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <strong className="truncate text-sm font-semibold">{m.sender}</strong>
                        <span className="truncate text-xs text-muted-foreground">{m.origin}</span>
                        <time className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                          {shortTime(m.time)}
                        </time>
                      </div>
                      <p className="mt-1 line-clamp-2 wrap-anywhere text-form leading-[1.55] text-secondary-foreground">
                        {customer(m) ? [customer(m), detailValue(m, '事项') || '用户资料'].join(' · ') : m.body}
                      </p>
                      {bySource.has(m.id) && (
                        <span className="message-task">
                          <CircleCheckBig />
                          {bySource.get(m.id)!.every((t) => t.done) ? '已完成' : bySource.get(m.id)!.length + ' 条待办'}
                        </span>
                      )}
                    </div>
                  </Control>
                ))}
                {history.more && (
                  <Button onClick={history.load} variant="plain" className="w-full">
                    加载更早消息
                  </Button>
                )}
                {!list.length && <p className="mt-10 text-center text-sm text-muted-foreground">没有匹配的消息</p>}
              </div>
            </>
          }
        >
          {sel ? (
            <Article key={sel.id} m={sel} tasks={bySource.get(sel.id) || []} />
          ) : (
            <Empty title="没有可显示的消息" icon={Inbox} />
          )}
        </Split>
      )}
    </>
  );
}
function TaskRow({ t }: { t: Task }) {
  const d = useDesk();
  return (
    <div className="task-inline">
      <CheckCircle task={t} action={() => toggleTask(d, t)} />
      <Control
        type="button"
        variant="plain"
        onClick={() => d.open('tasks', t.id, 'all')}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <div className="min-w-0 flex-1">
          <div
            className={
              'wrap-anywhere text-sm leading-6 font-medium ' + (t.done ? 'text-muted-foreground line-through' : '')
            }
          >
            {t.draft.title}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 pointer-fine:gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <Due task={t} />
            <Priority rank={t.draft.priority} />
            <span>{syncLabel(t)}</span>
          </div>
        </div>
        <ChevronRight className="size-4 text-muted-foreground" />
      </Control>
    </div>
  );
}
function detailValue(m: Message, label: string) {
  return m.details?.find((v) => v.label === label)?.value || '';
}
function customer(m: Message) {
  return detailValue(m, '联系人') || detailValue(m, '公司');
}
export function PeopleView() {
  const wide = useWidePanel(640);
  const { state: s, route, open, show } = useDesk();
  const [tab, switchTab] = useState('senders');
  const cards = tab === 'cards';
  const [id, pick] = useState(route.id);
  const [q, search] = useState('');
  const history = useHistory(q, undefined, cards ? undefined : route.id);
  const label = (m: Message) => (cards ? customer(m) : m.sender);
  const subtitle = (m: Message) =>
    cards ? [detailValue(m, '公司'), m.sender + ' 提供'].filter((t) => t && t !== customer(m)).join(' · ') : m.origin;
  const people = new Map<string, Message[]>();
  for (const m of history.messages) {
    if (cards && !customer(m)) continue;
    const key = cards ? m.id : personKey(m);
    const list = people.get(key) || [];
    list.push(m);
    people.set(key, list);
  }
  const all = [...people]
    .filter(([, ms]) => ms.some((m) => has(q, m.sender, m.origin, ...(m.details || []).map((field) => field.value))))
    .sort((a, b) => (cards ? b[1][0]!.time - a[1][0]!.time : label(a[1][0]!).localeCompare(label(b[1][0]!), 'zh')));
  const active = all.find(([key]) => key === id) || all[0];
  const msgs = active?.[1] || [];
  const current = msgs[0];
  const sourceIDs = new Set(msgs.map((m) => m.id));
  const tasks = s.tasks.filter((t) => sourceIDs.has(t.source));
  const origins = [...new Set(msgs.map((m) => m.origin))];
  return (
    <>
      <PageHeader title="联系人">
        {!!s.messages.length && <SearchBox hint="搜索联系人或群聊" value={q} onChange={search} />}
      </PageHeader>
      {!s.messages.length ? (
        <Empty icon={UsersRound} title="还没有联系人" detail="这里按发送人整理已收集的消息和相关待办。">
          <Button onClick={() => open('messages')}>前往收件箱</Button>
        </Empty>
      ) : (
        <Split
          selected={!!id && id === active?.[0]}
          back={() => pick(undefined)}
          left={
            <>
              <Tabs
                label="查看资料"
                options={[
                  ['senders', '消息发送人'],
                  ['cards', '用户资料'],
                ]}
                value={tab}
                change={(name) => {
                  switchTab(name);
                  pick(undefined);
                  search('');
                }}
              />
              <div className="scroll-list">
                {all.map(([key, ms]) => (
                  <Control
                    type="button"
                    variant="plain"
                    key={key}
                    aria-current={(wide ? active?.[0] : id) === key}
                    className="person-row"
                    onClick={() => pick(key)}
                  >
                    <Avatar name={label(ms[0]!)} id={key} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{label(ms[0]!)}</div>
                      <div className="truncate text-xs text-muted-foreground">{subtitle(ms[0]!)}</div>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {cards ? shortTime(ms[0]!.time) : ms.length + ' 条'}
                    </span>
                  </Control>
                ))}
                {!all.length && (
                  <p className="mt-5 px-2 text-center text-xs leading-5 text-muted-foreground">
                    {q
                      ? '没有匹配的资料'
                      : cards
                        ? '收集带有姓名、联系人或公司字段的消息后，可在这里查看资料。'
                        : '还没有联系人'}
                  </p>
                )}
                {history.more && (
                  <Button className="w-full" variant="plain" onClick={history.load}>
                    加载更早消息
                  </Button>
                )}
              </div>
            </>
          }
        >
          {current ? (
            <article className="document" key={current.id}>
              <div className="flex items-center gap-4 pointer-fine:gap-3">
                <Avatar name={label(current)} id={active?.[0]} size={50} />
                <div className="min-w-0">
                  <h2 className="wrap-anywhere text-lg font-semibold">{label(current)}</h2>
                  <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">
                    {cards ? '由 ' + current.sender + ' 提供于' : '最近联系于'} {dateLabel(current.time)}{' '}
                    {clock(current.time)}
                  </p>
                </div>
              </div>
              <p className="my-5 flex flex-wrap gap-1.5">
                {origins.map((x) => (
                  <Badge key={x} variant="secondary" className="max-w-full">
                    <span className="truncate">{x}</span>
                  </Badge>
                ))}
              </p>
              {cards && <CustomerDetails m={current} full />}
              <div className="my-3 flex items-center justify-between">
                <h3 className="section-label">关联待办 · {tasks.length}</h3>
                {cards && (
                  <Button icon={Plus} variant="plain" compact onClick={() => show({ kind: 'task', message: current })}>
                    添加待办
                  </Button>
                )}
              </div>
              {tasks.map((t) => (
                <TaskRow key={t.id} t={t} />
              ))}
              {!tasks.length && <p className="text-sm text-muted-foreground">暂无关联待办</p>}
              <h3 className="section-label mt-8 mb-2">收到的消息 · {msgs.length}</h3>
              {msgs.map((m) => (
                <Control
                  type="button"
                  variant="plain"
                  key={m.id}
                  className="source-quote"
                  onClick={() => open('messages', m.id)}
                >
                  <SourceLine m={m} />
                  <p>{m.body}</p>
                </Control>
              ))}
            </article>
          ) : (
            <Empty
              title={cards ? '没有匹配的用户资料' : '没有匹配的联系人'}
              detail={cards ? '收集包含“联系人”“姓名”或“公司”等字段的消息后，可以在这里查看。' : undefined}
              icon={UsersRound}
            />
          )}
        </Split>
      )}
    </>
  );
}

function TaskDetails({ t, m, close }: { t: Task; m?: Message; close: () => void }) {
  const d = useDesk();
  const { show, run, open, state: s, online } = d;
  const local = t.sync === 'local' || t.sync === 'failed';
  const publish = () =>
    show({
      kind: 'confirm',
      title: '同步到钉钉个人待办？',
      body:
        accountLabel(s) +
        '\n\n' +
        t.draft.title +
        '\n' +
        dueText(t.draft.due) +
        ' · ' +
        priorityName(t.draft.priority) +
        '优先级\n\n仅为你本人创建。不会上传备注、完整会话或向发送人发消息。',
      verb: '同步到钉钉',
      submit: () => Service.apply(s.profile, t.id, t.revision, 'publish', true),
      success: '已创建并核对钉钉个人待办',
    });
  const check = () => void run(() => Service.apply(s.profile, t.id, t.revision, 'check', false), '已核对钉钉任务');
  const remove = () =>
    show({
      kind: 'confirm',
      title: '从本机移除待办？',
      presentation: 'dialog',
      body: '将从本机移除「' + t.draft.title + '」。钉钉端的任务和原消息会保留。',
      danger: true,
      verb: '移除',
      submit: () => Service.deleteTasks(s.profile, [{ id: t.id, revision: t.revision }]),
      success: '待办已从本机移除',
    });
  const reset = () =>
    show({
      kind: 'confirm',
      title: '已确认钉钉里没有这条待办？',
      body: '请先到钉钉核对「' + t.draft.title + '」。恢复后可重新手动同步，如果钉钉里已有同名任务，可能产生重复。',
      verb: '确认未创建，恢复本地',
      submit: () => Service.apply(s.profile, t.id, t.revision, 'reset', true),
    });
  return (
    <article className="document task-paper">
      <div className="mb-5 flex items-center gap-1">
        <span className="section-label">待办详情</span>
        <div className="flex-1" />
        {local && <IconButton icon={Pencil} label="编辑待办" onClick={() => show({ kind: 'task', task: t })} />}
        <IconButton icon={Trash2} disabled={t.sync === 'pending' || d.pendingTasks.has(t.id)} label="移除待办" onClick={remove} />
        <IconButton icon={X} label="关闭详情" onClick={close} />
      </div>
      <div className="flex items-start gap-3">
        <CheckCircle task={t} action={() => toggleTask(d, t)} />
        <h2
          className={
            'selectable leading-snug font-semibold ' + (t.done ? 'text-muted-foreground line-through' : '')
          }
        >
          {t.draft.title}
        </h2>
      </div>
      <dl className="properties">
        <dt>截止时间</dt>
        <dd className={!t.done && !!t.draft.due && t.draft.due < d.now ? 'text-destructive' : ''}>{dueText(t.draft.due)}</dd>
        <dt>优先级</dt>
        <dd>
          <Priority rank={t.draft.priority} />
        </dd>
        <dt>创建时间</dt>
        <dd>
          {dateLabel(t.created, false)} {clock(t.created)}
        </dd>
        <dt>同步状态</dt>
        <dd>
          <StatusBadge
            label={syncLabel(t)}
            tone={t.sync === 'synced' ? 'success' : t.sync === 'failed' ? 'danger' : t.sync === 'uncertain' ? 'warning' : 'neutral'}
          />
        </dd>
      </dl>
      <WorkActions task={t} />
      {t.spreadsheet && (
        <div className="mb-5 min-w-0 rounded-lg border border-border p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-medium">
            <FileSpreadsheet className="size-3.5" />
            来源表格
          </div>
          <p className="selectable text-form leading-5 wrap-anywhere">{t.spreadsheet.file}</p>
          <p className="selectable mt-1 text-xs leading-5 wrap-anywhere text-muted-foreground">
            {t.spreadsheet.sheet} · 第 {t.spreadsheet.row} 行
            {t.spreadsheet.reference ? ' · ' + t.spreadsheet.reference : ''}
          </p>
          <p className="selectable text-xs leading-5 wrap-anywhere text-muted-foreground">
            {[t.spreadsheet.assignee, t.spreadsheet.status].filter(Boolean).join(' · ')}
          </p>
          <SheetValues source={t.spreadsheet} />
        </div>
      )}
      {m && <CustomerDetails m={m} />}
      {t.draft.note && <p className="selectable mb-5 text-sm leading-6 text-secondary-foreground">{t.draft.note}</p>}
      {t.problem && (
        <Alert variant="destructive" className="mb-3">
          <AlertDescription>{t.problem}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {local && !t.test && !t.done && (
          <Button disabled={d.busy} icon={CloudUpload} onClick={online ? publish : () => open('settings')}>
            {online ? '同步到钉钉' : '连接钉钉账号'}
          </Button>
        )}
        {online && (t.sync === 'uncertain' || t.sync === 'synced') && (
          <Button disabled={d.busy} icon={RefreshCw} onClick={check}>
            核对钉钉状态
          </Button>
        )}
        {t.sync === 'uncertain' && !t.remote && <Button onClick={reset}>恢复为本地</Button>}
      </div>
      {m && (
        <>
          <h3 className="section-label mt-7 mb-3 flex items-center gap-1.5">
            <Link2 className="size-3.5" />
            来源消息
          </h3>
          <Control type="button" variant="plain" className="original" onClick={() => open('messages', m.id)}>
            <div className="flex items-center gap-2">
              <Avatar name={m.sender} id={m.person} size={24} />
              <span className="truncate font-medium">{m.sender}</span>
              <span className="truncate text-xs text-muted-foreground">{m.origin}</span>
              <ArrowUpRight className="ml-auto size-4 text-muted-foreground" />
            </div>
            <p className="mt-3 line-clamp-6 text-form leading-6 wrap-anywhere text-secondary-foreground">{m.body}</p>
          </Control>
        </>
      )}
    </article>
  );
}
export function TasksView() {
  const d = useDesk();
  const { state: s, route, show, online, run, toast, now } = d;
  const [q, search] = useState('');
  const [tab, setTab] = useState(route.filter || 'active');
  const [id, pick] = useState(route.id);
  const [sort, order] = useState('due');
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const sources = messageMap(s.messages);
  const active = s.tasks.filter((t) => !t.done);
  const today = active.filter((t) => t.draft.due && dayKey(t.draft.due) === dayKey(now));
  const rows = s.tasks
    .filter((t) => {
      const m = sources.get(t.source);
      if (
        !has(
          q,
          t.draft.title,
          t.draft.note,
          t.spreadsheet?.file || '',
          t.spreadsheet?.sheet || '',
          t.spreadsheet?.reference || '',
          t.spreadsheet?.assignee || '',
          t.spreadsheet?.status || '',
          t.spreadsheet?.current || '',
          t.spreadsheet?.proposed || '',
          m?.sender || '',
          m?.origin || '',
          m?.body || '',
        )
      )
        return false;
      switch (tab) {
        case 'active':
          return !t.done;
        case 'today':
          return today.includes(t);
        case 'done':
          return t.done;
        case 'cloud':
          return !!t.remote;
        default:
          return true;
      }
    })
    .sort((a, b) => {
      if (a.done !== b.done) return Number(a.done) - Number(b.done);
      if (sort === 'rank' && a.draft.priority !== b.draft.priority) return b.draft.priority - a.draft.priority;
      if (sort === 'due' && !a.done && a.draft.due !== b.draft.due)
        return (a.draft.due || Infinity) - (b.draft.due || Infinity);
      return b.created - a.created;
    });
  const wide = useWidePanel(900);
  const sel = selecting ? undefined : rows.find((t) => t.id === id) ?? (wide && id !== '' ? rows[0] : undefined);
  const eligible = (t: Task) => t.sync !== 'pending' && !d.pendingTasks.has(t.id);
  const selectable = rows.filter(eligible);
  const chosen = selectable.filter((t) => selected.has(t.id));
  const selectTask = (t: Task) => {
    if (!eligible(t)) return;
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(t.id)) next.delete(t.id);
      else next.add(t.id);
      return next;
    });
  };
  const removeSelected = () => {
    if (!chosen.length) return;
    const tasks = chosen.map(({ id, revision }) => ({ id, revision }));
    show({
      kind: 'confirm',
      presentation: 'dialog',
      title: '删除所选 ' + tasks.length + ' 条待办？',
      body: '将从本机移除所选待办。钉钉端的任务和原消息会保留。',
      danger: true,
      verb: '确认删除',
      submit: async () => {
        await Service.deleteTasks(s.profile, tasks);
        setSelected(new Set());
        setSelecting(false);
        pick('');
      },
      success: '已从本机删除 ' + tasks.length + ' 条待办',
    });
  };
  const pull = () =>
    void run(async () => {
      const r = await Service.pull(s.profile);
      toast(
        '已拉取 ' +
          r.count +
          ' 条未完成待办' +
          (r.skipped ? '，有 ' + r.skipped + ' 条信息不全' : '') +
          (!r.complete ? '，列表可能不完整' : ''),
        !r.complete || !!r.skipped,
      );
      setTab('cloud');
      search('');
    });
  const add = () => show({ kind: 'task' });
  function label(t: Task) {
    if (t.done) return '已完成';
    if (sort !== 'due') return '';
    if (!t.draft.due) return '未设置截止时间';
    if (t.draft.due < now) return '已逾期';
    const day = dateLabel(t.draft.due);
    return ['今天', '明天'].includes(day) ? day : '稍后';
  }
  return (
    <>
      <PageHeader title="钉钉待办">
        {(!!s.tasks.length || q) && <SearchBox value={q} onChange={(value) => { search(value); setSelected(new Set()); }} hint="搜索待办或联系人" />}
        {online && <IconButton label="拉取我的未完成钉钉待办" icon={CloudDownload} disabled={d.busy} onClick={pull} />}
        <Button variant="solid" icon={Plus} aria-label="新建待办" title="新建待办" onClick={add}>
          <span className="action-caption">新建待办</span>
        </Button>
      </PageHeader>
      <div className="tasks-page">
        <div className="task-collection">
          {(!!s.tasks.length || q || tab !== 'active') && (
            <div className="task-filters">
              <Tabs
                label="待办筛选"
                options={
                  [
                    ['active', '待办', active.length],
                    ['today', '今天', today.length],
                    ['done', '已完成'],
                    ...(online ? [['cloud', '钉钉'] as const] : []),
                    ['all', '全部'],
                  ] as const
                }
                value={tab}
                change={(value) => { setTab(value); setSelected(new Set()); }}
              />
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Select
                  label="排序"
                  value={sort}
                  change={order}
                  options={[
                    ['due', '截止时间'],
                    ['rank', '优先级'],
                    ['new', '最新创建'],
                  ]}
                />
                {!selecting && (
                  <Button compact icon={ListChecks} disabled={!selectable.length} onClick={() => { setSelecting(true); setSelected(new Set()); }}>
                    批量删除
                  </Button>
                )}
              </div>
            </div>
          )}
          {selecting && (
            <div role="group" aria-label="批量删除待办" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b py-3 text-xs">
              <FieldLabel className="flex min-w-0 cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  aria-label="选择当前筛选结果"
                  disabled={!selectable.length}
                  checked={!chosen.length ? false : chosen.length === selectable.length ? true : 'indeterminate'}
                  onCheckedChange={(checked) => setSelected(new Set(checked === true ? selectable.map((t) => t.id) : []))}
                />
                全选
              </FieldLabel>
              <span role="status" className="text-muted-foreground">已选 {chosen.length} 项</span>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button compact variant="danger" icon={Trash2} disabled={!chosen.length} onClick={removeSelected}>删除所选</Button>
                <Button compact variant="plain" onClick={() => { setSelecting(false); setSelected(new Set()); }}>取消选择</Button>
              </div>
            </div>
          )}
          {!s.tasks.length && !q && tab === 'active' && !d.demo ? (
            s.running ? (
              <Empty title="正在等待任务" icon={Radio} detail="收到符合规则的请求后，会自动整理到这里。">
                <Button icon={ClipboardPaste} onClick={() => show({ kind: 'collect' })}>
                  粘贴消息
                </Button>
              </Empty>
            ) : (
              <Welcome tasks />
            )
          ) : !rows.length ? (
            <Empty
              title={
                q
                  ? '没有匹配的待办'
                  : tab === 'active'
                    ? '暂无待办'
                    : tab === 'today'
                      ? '今天没有待办'
                      : '这里还没有记录'
              }
              icon={CircleCheckBig}
              detail={q ? '试试其他搜索词。' : '可以从消息或表格收集待办，也可以手动添加。'}
            >
              {online && (
                <Button icon={CloudDownload} onClick={pull} disabled={d.busy}>
                  拉取钉钉待办
                </Button>
              )}
              <Button icon={Plus} onClick={add}>
                新建待办
              </Button>
            </Empty>
          ) : (
            <div className="task-list">
              {rows.map((t, i) => {
                const group = label(t);
                const m = sources.get(t.source);
                return (
                  <div key={t.id}>
                    {group && (!i || label(rows[i - 1]!) !== group) && (
                      <h3 className={'group-label ' + (group === '已逾期' ? 'text-destructive' : '')}>{group}</h3>
                    )}
                    <div className="task-row" data-active={selecting ? eligible(t) && selected.has(t.id) : sel?.id === t.id}>
                      {selecting ? (
                        <Checkbox
                          className="mt-1 shrink-0"
                          aria-label={'选择 ' + t.draft.title}
                          checked={eligible(t) && selected.has(t.id)}
                          disabled={!eligible(t)}
                          onCheckedChange={() => selectTask(t)}
                        />
                      ) : <CheckCircle task={t} action={() => toggleTask(d, t)} />}
                      <Control
                        type="button"
                        variant="plain"
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        disabled={selecting && !eligible(t)}
                        aria-pressed={selecting ? eligible(t) && selected.has(t.id) : undefined}
                        onClick={() => selecting ? selectTask(t) : pick(t.id)}
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className={
                              'line-clamp-2 text-sm leading-6 font-medium wrap-anywhere ' +
                              (t.done ? 'text-muted-foreground line-through' : '')
                            }
                          >
                            {t.draft.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {m ? (
                              <span className="flex max-w-full items-center gap-1.5 truncate">
                                <MessageSquare className="size-3.5 shrink-0" />
                                {customer(m) ? customer(m) + ' · ' : ''}
                                {m.sender} · {m.origin}
                              </span>
                            ) : t.spreadsheet ? (
                              <span className="flex min-w-0 max-w-full items-center gap-1.5" title={t.spreadsheet.file}>
                                <FileSpreadsheet className="size-3.5 shrink-0" />
                                <span className="truncate">{t.spreadsheet.file}</span>
                                <span className="shrink-0">· 第 {t.spreadsheet.row} 行</span>
                              </span>
                            ) : (
                              <span>{t.remote ? '钉钉任务' : '手动添加'}</span>
                            )}
                            <Due task={t} />
                            {(t.problem || t.remote || t.sync === 'pending') && (
                              <span className={'flex items-center gap-1 ' + (t.problem ? 'text-destructive' : '')}>
                                <Cloud className="size-3.5" />
                                {syncLabel(t)}
                              </span>
                            )}
                          </div>
                        </div>
                        <Priority rank={t.draft.priority} />
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      </Control>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {sel && (
          <div className="task-detail" key={sel.id}>
            <Button variant="plain" className="return-list" compact icon={ArrowLeft} onClick={() => pick(undefined)}>
              返回待办列表
            </Button>
            <TaskDetails t={sel} m={sources.get(sel.source)} close={() => pick('')} />
          </div>
        )}
      </div>
    </>
  );
}
