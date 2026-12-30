import { PanelToolbar, PanelHeading } from '../panel-layout';
import { Button } from '@/components/ui/button';
import { Maximize2, Minimize2, X } from 'lucide-react';
import type { ReactNode } from 'react';

export type PanelControls = {
  expanded: boolean;
  toggleSize: () => void;
  close: () => void;
};

export function PanelHeader({
  title,
  controls,
  children,
  menu,
}: {
  title: string;
  controls: PanelControls;
  children?: ReactNode;
  menu?: ReactNode;
}) {
  return (
    <PanelToolbar className="flex-nowrap">
      <PanelHeading as="h2" className="truncate">{title}</PanelHeading>
      {children}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {menu}
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          aria-label={(controls.expanded ? '还原' : '展开') + title}
          className="@max-[45rem]/bot-page:hidden"
          onClick={controls.toggleSize}
        >
          {controls.expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          aria-keyshortcuts="Escape"
          aria-label={'关闭' + title}
          tooltip={'关闭' + title + ' (Esc)'}
          onClick={controls.close}
        >
          <X />
        </Button>
      </div>
    </PanelToolbar>
  );
}
