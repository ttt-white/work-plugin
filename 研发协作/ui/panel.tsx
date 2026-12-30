import { Maximize2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { getPanelAPI } from '../src/sdk.ts';
import { message } from './bridge.ts';
import type { CommentDrafts } from './comment-drafts.ts';
import { mountTapd, Workbench } from './workbench.tsx';
import './theme.css';
import './style.css';

// Only this entry may request its registered page. The host checks the active
// iframe and the user's click, and owns all routing and permission decisions.
function OpenPage({ drafts, report }: { drafts: CommentDrafts; report: (error: string) => void }) {
  const { host, surface } = getPanelAPI();
  const [opening, setOpening] = useState(false);
  if (surface === 'page' || !host.has('work.openPage')) return null;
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

mountTapd(<Workbench surface="panel" pageAction={OpenPage} />);
