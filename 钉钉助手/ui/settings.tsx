import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import { version } from '../src/work-plugin.json';
import type { ReactNode } from 'react';
import {
  AtSign,
  Bell,
  Check,
  ChevronRight,
  CircleAlert,
  CloudUpload,
  ContactRound,
  Database,
  FilePenLine,
  FolderClock,
  Info,
  MessagesSquare,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Terminal,
  Trash2,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { Service, type Rule } from '@/service';
import {
  accountLabel,
  clock,
  connection,
  modeName,
  ruleFeeds,
  scopeName,
  subscriptionCount,
  updatePreferences,
  useDesk,
} from './desk';
import { Avatar, Button, Empty, IconButton, PageHeader, Select, Toggle } from './controls';

function RuleIcon({ kind }: { kind: string }) {
  const Icon =
    kind === 'at-me' ? AtSign : kind === 'sender' ? ContactRound : kind === 'all-direct' ? MessagesSquare : UsersRound;
  return (
    <span className="square-mark">
      <Icon />
    </span>
  );
}
export function RulesView() {
  const { state: s, demo, show, busy, route, run } = useDesk();
  const status = connection(s);
  const count = s.rules.filter((r) => r.enabled).length;
  const remove = (r: Rule) =>
    show({
      kind: 'confirm',
      title: '删除监听规则？',
      body: '将移除「' + r.name + '」。已经收集的消息和待办会保留。',
      verb: '删除规则',
      danger: true,
      submit: () => Service.deleteRule(s.profile, r.id),
    });
  const disable = s.running || busy;
  return (
    <>
      <PageHeader title="监听规则">
        <Button icon={FilePenLine} variant="plain" onClick={() => show({ kind: 'collect', trial: true })}>
          本地自测
        </Button>
        <Button disabled={disable} icon={Plus} variant="solid" onClick={() => show({ kind: 'rule' })}>
          新建规则
        </Button>
      </PageHeader>
      <div className="scroll-pane">
        <div className="preferences">
          <div className="flex flex-wrap items-center justify-between gap-4 pointer-fine:gap-3 pb-6">
            <div>
              <h2>
                <StatusBadge label={demo ? '示例模式' : status.text} tone={status.issue ? 'warning' : status.ready ? 'success' : 'neutral'} />
              </h2>
              <p className="mt-1.5 text-form leading-5 text-muted-foreground">
                {s.running
                  ? '关闭面板后仍会监听。更改规则前请先停止监听。'
                  : demo
                    ? '示例空间不会启动实际订阅。'
                    : '已启用 ' +
                      count +
                      ' 条规则，监听来源 ' +
                      subscriptionCount(s.rules) +
                      ' / ' +
                      s.streamLimit +
                      '。只收集启动后的消息。'}
              </p>
            </div>
          </div>
          {s.rules.length > 0 ? (
            <section className="pref-group">
              {s.rules.map((r) => {
                const feeds = ruleFeeds(r, s);
                return (
                  <div key={r.id} className={'pref-row rule-row ' + (route.id === r.id ? 'highlighted' : '')}>
                    <RuleIcon kind={r.kind} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="wrap-anywhere font-medium">{r.name}</h3>
                        <Badge variant="secondary">{modeName(r)}</Badge>
                      </div>
                      <p className="mt-1 text-xs leading-5 wrap-anywhere text-muted-foreground">
                        {scopeName(r)} · {r.keywords ? '包含 ' + r.keywords : '不限关键词'}
                      </p>
                      {r.enabled &&
                        feeds.map((feed) => (
                          <p
                            key={feed.scope}
                            className={
                              'mt-1 text-xs wrap-anywhere ' + (feed.problem ? 'text-destructive' : 'text-muted-foreground')
                            }
                          >
                            {feeds.length > 1 && feed.name + ' · '}
                            {feed.problem ||
                              (feed.state === 'starting'
                                ? '正在连接…'
                                : (feed.state === 'ready' ? '已连接' : '已停止') +
                                  ' · 已收 ' +
                                  feed.received +
                                  ' 条' +
                                  (feed.skipped ? ' · 已过滤 ' + feed.skipped + ' 条' : '') +
                                  (feed.last ? ' · 最近 ' + clock(feed.last) : ''))}
                          </p>
                        ))}
                    </div>
                    <div className="flex items-center gap-1">
                      <IconButton
                        icon={Pencil}
                        label={'编辑 ' + r.name}
                        onClick={() => show({ kind: 'rule', rule: r })}
                        disabled={disable}
                      />
                      <IconButton icon={Trash2} label={'删除 ' + r.name} disabled={disable} onClick={() => remove(r)} />
                    </div>
                    <Toggle
                      checked={r.enabled}
                      label={'启用 ' + r.name}
                      disabled={disable}
                      change={() => void run(() => Service.saveRule(s.profile, { ...r, enabled: !r.enabled }))}
                    />
                  </div>
                );
              })}
            </section>
          ) : (
            <Empty title="还没有规则" icon={Radio} detail="选择要收集的联系人、群聊或 @我的消息。" />
          )}
          <div className="info-note mt-4">
            <Info />
            <p>
              包含本人发送的消息，同一条消息只收集一次。优先匹配指定联系人、指定群聊，再匹配较宽的范围。同一来源优先匹配带关键词的规则。
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
function Row({
  icon: Icon,
  title,
  detail,
  children,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="pref-row">
      <Icon />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {detail && <p className="mt-1 text-xs leading-5 wrap-anywhere text-muted-foreground">{detail}</p>}
      </div>
      {children}
    </div>
  );
}
export function SettingsView() {
  const { state: s, run, open, online, demo, demoMode, busy, show } = useDesk();
  const p = s.prefs;
  const selected = s.accounts.find((a) => a.id === s.profile);
  const auto = () => {
    if (p.autoSync) {
      void run(() => updatePreferences(s, { autoSync: false }));
      return;
    }
    show({
      kind: 'confirm',
      title: '自动创建钉钉个人待办？',
      body:
        '以后启动监听时，将把新消息生成的待办同步给 ' +
        accountLabel(s) +
        ' 本人。\n\n会传入任务标题、截止时间和优先级。标题可能包含消息原文。手动收集、自测和历史待办不会自动上传。\n\n确认后此设置会保留，可随时关闭。',
      verb: '开启自动同步',
      submit: () => updatePreferences(s, { autoSync: true }, true),
    });
  };
  const days = (v: string) => {
    const n = Number(v);
    const save = () => updatePreferences(s, { days: n });
    if (n && (!p.days || n < p.days))
      show({
        kind: 'confirm',
        title: '缩短消息保留时间？',
        body: '将立即清理 ' + n + ' 天前未关联待办的本机消息，操作无法撤销。已关联的原文会保留。',
        verb: '确认并清理',
        danger: true,
        submit: save,
      });
    else void run(save);
  };
  const clear = () =>
    show({
      kind: 'confirm',
      title: '清空本机收件箱？',
      body: '将删除当前账号已收集的全部消息原文，包括关联待办的来源和联系人记录。任务本身和钉钉里的消息不变。此操作无法撤销。',
      danger: true,
      verb: '清空收件箱',
      submit: () => Service.removeMessage(s.profile, ''),
      success: '收件箱已清空',
    });
  return (
    <>
      <PageHeader title="设置" />
      <div className="scroll-pane">
        <div className="preferences">
          <h2>钉钉账号</h2>
          <section className="pref-group">
            <div className="pref-row">
              <Avatar name={demo ? '示例' : selected?.name || '本机'} size={37} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{demo ? '示例空间' : selected?.name || '本机空间'}</p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {demo ? '不连接真实账号' : selected?.org || '可以粘贴消息或手动新建待办'}
                </p>
              </div>
              {!demo && (
                <>
                  <Select
                    options={[
                      ['@local', '仅使用本机'],
                      ...s.accounts.map((x) => [x.id, x.name + ' · ' + x.org] as const),
                      ...(!online && s.profile !== '@local' ? [[s.profile, '原账号已离线'] as const] : []),
                    ]}
                    value={s.profile}
                    label="钉钉账号"
                    disabled={busy || s.running}
                    change={(id) => void run(() => Service.choose(id), '已切换本机工作空间')}
                  />
                  <IconButton
                    label="刷新账号"
                    disabled={busy || s.running}
                    icon={RefreshCw}
                    onClick={() => void run(() => Service.refreshAccounts())}
                  />
                </>
              )}
            </div>
            {!demo && (
              <Row icon={Terminal} title="钉钉命令行工具" detail={s.cli || '未检测到 dws'}>
                {s.cli ? (
                  <>
                    <Check className="size-4 text-status-success" />
                    {online && (
                      <Button
                        compact
                        disabled={busy || s.running}
                        onClick={() => void run(() => Service.checkLogin(s.profile), '已核实当前账号的登录状态')}
                      >
                        检查登录
                      </Button>
                    )}
                    <Button compact disabled={busy || s.running} onClick={() => show({ kind: 'login' })}>
                      登录钉钉
                    </Button>
                  </>
                ) : (
                  <CircleAlert className="size-4 text-destructive" />
                )}
              </Row>
            )}
          </section>
          {!demo && (s.warning || !online || selected?.status === 'expired') && (
            <div className="info-note mt-3">
              <Info />
              <p>
                {s.warning ||
                  (selected?.status === 'expired'
                    ? '本机授权已过期，点击「检查登录」尝试续期。'
                    : '请在上方选择已登录的账号，或点击「登录钉钉」。')}
                {!s.cli && ' 安装钉钉命令行工具后，请刷新账号。'}
              </p>
            </div>
          )}
          {!demo && !s.running && (
            <Button className="mt-3" variant="muted" onClick={demoMode}>
              查看示例
            </Button>
          )}
          <h2>消息与待办</h2>
          <section className="pref-group">
            <Row icon={Radio} title="监听规则" detail="选择群聊、联系人、关键词和待办生成方式。">
              <Button compact variant="plain" onClick={() => open('rules')}>
                管理规则 <ChevronRight />
              </Button>
            </Row>
            <Row icon={CloudUpload} title="自动同步到钉钉" detail="仅将监听时新生成的任务创建为自己的钉钉待办。">
              <Toggle
                checked={p.autoSync}
                disabled={busy || (!online && !p.autoSync)}
                label="自动同步到钉钉"
                change={auto}
              />
            </Row>
            <Row icon={Bell} title="新待办通知" detail="显示本机桌面通知，隐藏消息正文。">
              <Toggle
                checked={p.notify}
                label="新待办通知"
                change={() => void run(() => updatePreferences(s, { notify: !p.notify }))}
              />
            </Row>
          </section>
          <h2>本地数据</h2>
          <section className="pref-group">
            <Row icon={FolderClock} title="消息保留时间" detail="自动清理未关联待办的旧消息。保留待办及其来源。">
              <Select
                label="消息保留时间"
                options={[
                  ['7', '7 天'],
                  ['30', '30 天'],
                  ['90', '90 天'],
                  ['0', '永久保留'],
                ]}
                value={String(p.days)}
                change={days}
              />
            </Row>
            <Row icon={Database} title="清空收件箱" detail="只清理当前账号的本机消息。">
              <Button compact icon={Trash2} disabled={s.running || busy || !s.messages.length} onClick={clear}>
                清空消息
              </Button>
            </Row>
          </section>
          <p className="mt-4 text-xs leading-5 text-muted-foreground">
            消息和待办保存在本机的 com.ttjl.chat.dingtalk 目录。卸载插件后仍会保留，可在停止插件后手动删除该目录。
          </p>
          <p className="mt-6 text-center text-xs text-muted-foreground">钉钉助手 {version} · Work 插件</p>
        </div>
      </div>
    </>
  );
}
