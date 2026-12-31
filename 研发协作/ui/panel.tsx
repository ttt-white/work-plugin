import { Maximize2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { getPanelAPI } from '../src/sdk.ts';
import { project } from '../shared/protocol.ts';
import { message } from './bridge.ts';
import { Alert, Mark } from './controls.tsx';
import { PanelHeading, PanelSurface, PanelToolbar } from './panel-layout';
import { useHostMethod } from './use-data.ts';
import type { CommentDrafts } from './comment-drafts.ts';
import { mountTapd, useWorkbench } from './workbench.tsx';
import './theme.css';
import './style.css';

// Only this entry may request its registered page. The host checks the active
// iframe and the user's click, and owns all routing and permission decisions.
function OpenPage({ drafts, report }: { drafts: CommentDrafts; report: (error: string) => void }) {
  const { host, surface } = getPanelAPI();
  const [opening, setOpening] = useState(false);
  const available = useHostMethod('work.openPage');
  if (surface === 'page' || !available) return null;
  async function open() {
    const pending = drafts.pendingIssue();
    if (pending) {
      report('工单 #' + pending + ' 有未处理的评论，请先核对、提交或清空草稿。');
      return;
    }
    setOpening(true);
    report('');
    try {
      const result = await host.call('work.openPage');
      if (!result?.opened) throw new Error('未能打开 TAPD 整页，请重试。');
    } catch (error) {
      report(message(error));
    } finally {
      setOpening(false);
    }
  }
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="icon-toolbar"
      aria-label="打开 TAPD 整页"
      title="打开 TAPD 整页"
      disabled={opening}
      onClick={() => void open()}
    >
      <Maximize2 data-icon="inline-start" />
    </Button>
  );
}

function QuickPanel() {
  const view = useWorkbench();
  const [pageError, report] = useState('');
  return (
    <PanelSurface data-surface="panel" className="relative">
      <PanelToolbar inert={view.overlay} className="flex-nowrap">
        <Mark />
        <PanelHeading className="flex items-center gap-2">
          TAPD
          <span className="hidden truncate text-xs font-normal text-muted-foreground min-[390px]:inline" title={project.name}>
            {project.name}
          </span>
        </PanelHeading>
        {view.actions}
        <OpenPage drafts={view.drafts} report={report} />
      </PanelToolbar>
      {pageError && <Alert close={() => report('')}>{pageError}</Alert>}
      {view.messages}
      <section inert={view.overlay} aria-label="工单浏览" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col gap-3 border-b px-5 py-3">
          <div className="flex min-w-0 items-center gap-1">{view.categories}</div>
          <div className="@container">{view.filters}</div>
        </div>
        {view.results}
      </section>
      {view.detail}
      {view.drawers}
    </PanelSurface>
  );
}

mountTapd(<QuickPanel />);
