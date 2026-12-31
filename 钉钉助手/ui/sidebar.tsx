import { Maximize2 } from 'lucide-react';
import { useState, type PropsWithChildren } from 'react';
import { Button } from '@/components/ui/button';
import { getPanelAPI } from '../src/sdk.ts';
import mark from '../src/assets/icon.png';
import { errorText, useDesk } from './desk';
import { AccountStatus, Navigation } from './navigation';
import { PanelSurface, PanelToolbar, PanelHeading } from './panel-layout';

function OpenPage() {
  const { canOpenPage, toast } = useDesk();
  const [opening, setOpening] = useState(false);
  if (!canOpenPage) return null;
  async function open() {
    setOpening(true);
    try {
      const { host } = getPanelAPI();
      if (!host.has('work.openPage')) throw Error('菜单入口已关闭');
      await host.call('work.openPage');
    } catch (error) {
      toast('无法打开整页，' + errorText(error), true);
    } finally {
      setOpening(false);
    }
  }
  return (
    <Button
      size="icon-toolbar"
      variant="ghost-muted"
      type="button"
      aria-label="打开待办整页"
      title="打开待办整页"
      disabled={opening}
      onClick={() => void open()}
    >
      <Maximize2 data-icon="inline-end" aria-hidden />
    </Button>
  );
}

export function Sidebar({ children, inbox = false }: PropsWithChildren<{ inbox?: boolean }>) {
  return (
    <PanelSurface as="div" className="panel-shell">
      <PanelToolbar>
        <img src={mark} alt="" className="size-5 shrink-0" />
        <PanelHeading>{inbox ? '钉钉消息' : '钉钉助手'}</PanelHeading>
        {!inbox && <OpenPage />}
      </PanelToolbar>
      <Navigation entry={inbox ? 'inbox' : 'panel'} />
      {children}
      <AccountStatus />
    </PanelSurface>
  );
}

export function InboxSidebar({ children }: PropsWithChildren) {
  return <Sidebar inbox>{children}</Sidebar>;
}
