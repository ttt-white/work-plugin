import { ArrowLeft, CircleCheckBig, ContactRound, FileSpreadsheet, Inbox, Play, Settings2, SlidersHorizontal, Square } from 'lucide-react';
import { Button as Control } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import { accountLabel, connection, useDesk } from './desk';
import { Button } from './controls';

export function Navigation({ entry }: { entry: 'page' | 'panel' | 'inbox' }) {
  const { route, open, state } = useDesk();
  const active = state.tasks.filter((task) => !task.done).length;
  const actions = [
    ['tasks', '待办', '钉钉待办', CircleCheckBig, active],
    ['messages', '消息', '消息收件箱', Inbox, state.unread],
    ['people', '联系人', '联系人', ContactRound, 0],
    ['rules', '规则', '监听规则', SlidersHorizontal, 0],
    ['sheets', '表格', '表格收集', FileSpreadsheet, 0],
    ['settings', '设置', '设置', Settings2, 0],
  ] as const;
  return (
    <nav aria-label="钉钉助手" className="panel-nav" data-entry={entry}>
      {actions.map(([id, caption, name, Icon, count]) => (
        <Control
          type="button"
          size="toolbar"
          variant={route.page === id ? 'secondary' : 'ghost-muted'}
          key={id}
          aria-current={route.page === id ? 'page' : undefined}
          aria-label={name}
          aria-description={count ? count + ' 条' : undefined}
          title={name + (count ? ' · ' + count : '')}
          onClick={() => open(id)}
        >
          <Icon data-icon="inline-start" aria-hidden />
          {entry === 'page' ? (
            <>
              <span className="lg:hidden">{caption}</span>
              <span className="hidden lg:inline">{name}</span>
            </>
          ) : caption}
          {count > 0 && (
            <Badge variant="outline" className="panel-count" aria-hidden>
              {count > 99 ? '99+' : count}
            </Badge>
          )}
        </Control>
      ))}
    </nav>
  );
}

export function AccountStatus() {
  const { open, state: s, listen, demo, online, demoMode, busy } = useDesk();
  const status = connection(s);
  const title = demo ? '示例空间' : s.running || status.issue ? status.text : online ? '未启动' : '本机空间';
  const account = s.accounts.find((a) => a.id === s.profile);
  const label = s.stopping ? '停止中' : s.running ? '停止监听' : online ? '启动监听' : '连接钉钉';
  return (
    <div className="panel-status">
      <Control
        type="button"
        variant="ghost-muted"
        size="toolbar"
        className="status-link min-w-0 shrink justify-start px-0.5"
        title={status.issue?.problem || accountLabel(s)}
        onClick={() => open(s.running || status.issue ? 'rules' : 'settings')}
      >
        <StatusBadge label={title} tone={status.issue ? 'warning' : status.ready ? 'success' : 'neutral'} className="shrink-0" />
        {account && <span className="truncate">{account.name}</span>}
      </Control>
      {demo ? (
        <Button compact variant="plain" icon={ArrowLeft} onClick={demoMode} disabled={busy}>
          退出示例
        </Button>
      ) : (
        <Button compact variant={s.running ? 'border' : 'solid'} icon={s.running ? Square : Play} onClick={listen} disabled={s.stopping || busy}>
          {label}
        </Button>
      )}
    </div>
  );
}
