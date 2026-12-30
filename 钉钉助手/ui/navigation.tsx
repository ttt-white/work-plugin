import { PanelToolbar, PanelHeading } from './panel-layout';
import { Button as Control } from '@/components/ui/button';
import mark from '../src/assets/icon.png';
import {
  ArrowLeft,
  CircleCheckBig,
  Maximize2,
  ContactRound,
  FileSpreadsheet,
  Inbox,
  Play,
  Settings2,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { useState } from 'react';
import { getPanelAPI } from '../src/sdk.ts';
import { Badge } from '@/components/ui/badge';
import { accountLabel, connection, errorText, useDesk } from './desk';
import { Button } from './controls';

function OpenPage() {
  const api = getPanelAPI();
  const { toast } = useDesk();
  const [opening, setOpening] = useState(false);
  if (api.surface === 'page' || !api.host.has('work.openPage')) return null;
  async function open() {
    setOpening(true);
    try {
      await api.host.call('work.openPage');
    } catch (error) {
      toast('无法打开整页，' + errorText(error), true);
    } finally {
      setOpening(false);
    }
  }
  return (
    <Control
      size="icon-toolbar"
      variant="ghost-muted"
      type="button"
      aria-label="打开待办整页"
      title="打开待办整页"
      disabled={opening}
      onClick={() => void open()}
    >
      <Maximize2 className="size-3.5" aria-hidden />
    </Control>
  );
}

export function Navigation({ entry }: { entry: 'page' | 'panel' | 'inbox' }) {
  const { route, open, state: s, listen, demo, online, demoMode, busy } = useDesk();
  const active = s.tasks.filter((t) => !t.done).length;
  const status = connection(s);
  const actions = [
    ['tasks', '待办', '钉钉待办', CircleCheckBig, active],
    ['messages', '消息', '消息收件箱', Inbox, s.unread],
    ['people', '联系人', '联系人', ContactRound, 0],
    ['rules', '规则', '监听规则', SlidersHorizontal, 0],
    ['sheets', '表格', '表格收集', FileSpreadsheet, 0],
    ['settings', '设置', '设置', Settings2, 0],
  ] as const;
  const title = demo ? '示例空间' : s.running || status.issue ? status.text : online ? '未启动' : '本机空间';
  const account = s.accounts.find((a) => a.id === s.profile);
  const label = s.stopping ? '停止中' : s.running ? '停止监听' : online ? '启动监听' : '连接钉钉';
  return (
    <>
      {entry !== 'page' && <PanelToolbar>
        <img src={mark} alt="" className="size-5 shrink-0" />
        <PanelHeading>{entry === 'inbox' ? '钉钉消息' : '钉钉助手'}</PanelHeading>
        {entry === 'panel' && <OpenPage />}
      </PanelToolbar>}
      <nav aria-label="钉钉助手" className="panel-nav" data-entry={entry}>
        {actions.map(([id, caption, name, Icon, count]) => (
          <Control
            type="button"
            variant="plain"
            key={id}
            aria-current={route.page === id ? 'page' : undefined}
            aria-label={name}
            aria-description={count ? count + ' 条' : undefined}
            title={name + (count ? ' · ' + count : '')}
            onClick={() => open(id)}
          >
            <span className="relative">
              {id === 'tasks' ? <img src={mark} alt="" className="size-4" /> : <Icon aria-hidden="true" />}
              {count > 0 && <b aria-hidden="true">{count > 99 ? '99+' : count}</b>}
            </span>
            {entry === 'page' ? (
              <>
                <span className="lg:hidden">{caption}</span>
                <span className="hidden lg:inline">{name}</span>
              </>
            ) : (
              caption
            )}
            {count > 0 && (
              <Badge variant="secondary" className="panel-count" aria-hidden="true">
                {count > 99 ? '99+' : count}
              </Badge>
            )}
          </Control>
        ))}
      </nav>
      <footer className="panel-status">
        <Control
          type="button"
          variant="plain"
          className="status-link"
          title={status.issue?.problem || accountLabel(s)}
          onClick={() => open(s.running || status.issue ? 'rules' : 'settings')}
        >
          <i className={'dot ' + (status.ready ? 'live' : status.issue ? 'issue' : '')} />
          <span className="shrink-0">{title}</span>
          {account && <span className="truncate">{account.name}</span>}
        </Control>
        {demo ? (
          <Button compact variant="plain" icon={ArrowLeft} onClick={demoMode} disabled={busy}>
            退出示例
          </Button>
        ) : (
          <Button
            compact
            variant={s.running ? 'border' : 'solid'}
            icon={s.running ? Square : Play}
            onClick={listen}
            disabled={s.stopping || busy}
          >
            {label}
          </Button>
        )}
      </footer>
    </>
  );
}
