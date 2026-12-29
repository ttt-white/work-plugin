import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Boxes, FlaskConical, History, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { AssetsPage } from './assets.tsx';
import { Client, desktop } from './client.ts';
import { Dialogs } from './dialogs.tsx';
import { Editor, Recording } from './editor.tsx';
import { Inspector, Queue } from './inspector.tsx';
import { Blank, IconButton, Problem, Tabs, type Props } from './kit.tsx';
import { HistoryPage, QualityPage } from './reports.tsx';
import { Tree } from './tree.tsx';
import { Workspace, dirty } from './workspace.ts';
import webIcon from '../src/test-web.svg?inline';
import './theme.css';
import './workspace.css';

const views = [
  { id: 'editor', label: '用例', icon: FlaskConical },
  { id: 'assets', label: '资产', icon: Boxes },
  { id: 'history', label: '历史', icon: History },
  { id: 'quality', label: '质量', icon: Activity },
] as const;
function Topbar({ s, d }: Props) {
  return (
    <header className="topbar flex shrink-0 items-center gap-2 border-b px-2 sm:gap-4 sm:px-4">
      <div className="brand flex shrink-0 items-center gap-2">
        <img src={webIcon} className="size-5" alt="" />
        <span className="text-[14px] font-semibold">网页自动化测试</span>
      </div>
      <nav aria-label="网页测试导航" className="flex h-full min-w-0 items-stretch gap-0.5 sm:gap-1">
        {views.map((v) => (
          <Button
            variant="plain"
            key={v.id}
            aria-current={s.view === v.id ? 'page' : undefined}
            className={cn(
              'top-tab hover:text-foreground flex min-w-0 items-center justify-center gap-1.5 px-2 text-[13px] whitespace-nowrap sm:px-3',
              s.view === v.id ? 'tab-active text-foreground font-medium' : 'text-muted-foreground',
            )}
            onClick={() => d.changeView(v.id)}
          >
            <v.icon data-icon="inline-start" className="size-3.5" />
            {v.label}
          </Button>
        ))}
      </nav>
      <div className="ml-auto flex min-w-0 items-center gap-0.5 sm:gap-1.5">
        <span role="status" className="hint top-message min-w-0 truncate">
          {s.notice || (s.view === 'editor' ? '' : d.client.display)}
        </span>
        {!s.loading && !d.client.needsProject && !d.client.canRun && (
          <Button
            variant="secondary"
            size="xs"
            className="rounded-md"
            title={d.client.unavailable}
            onClick={() => d.show({ kind: 'unavailable' })}
          >
            {d.client.source === 'local' ? '本地编辑' : d.client.source === 'memory' ? '临时编辑' : '仅编辑'}
          </Button>
        )}
        <IconButton
          icon={RefreshCw}
          label="同步测试库"
          className="top-refresh"
          disabled={s.busy || s.loading}
          onClick={() => {
            d.patch({ error: '' });
            void d.refresh();
          }}
        />
        <IconButton icon={Settings2} label="测试设置" onClick={() => d.show({ kind: 'settings', revision: s.assets.revision })} />
      </div>
    </header>
  );
}
export function WorkPage() {
  const [d] = useState(() => new Workspace(new Client(desktop())));
  const s = useSyncExternalStore(d.subscribe, d.snapshot);
  useEffect(d.start, [d]);
  const blocked = !!s.jobId || !!s.modal || s.busy || Object.keys(s.drafts).some((id) => dirty(s, id));
  useEffect(() => {
    const host = d.client.work?.host;
    if (s.visible && host?.has('work.setProjectSwitchBlocked'))
      void host.call('work.setProjectSwitchBlocked', { blocked }).catch(() => {});
  }, [d, s.visible, blocked]);
  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.key === 'Process' ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey
      )
        return;
      const state = d.snapshot();
      if (state.modal || state.view !== 'editor' || !state.visible || state.loading || state.busy || d.client.needsProject) return;
      if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty(state, state.focus)) d.save();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        d.previewCases();
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [d]);
  if (d.client.needsProject && !s.loading) {
    return (
      <main className="work-web flex h-dvh flex-col">
        <div className="scrollbar-sleek grid min-h-0 flex-1 place-items-center overflow-auto p-4">
          <Blank
            title="选择并授权工作区项目"
            icon={ShieldCheck}
            action={
              <Button size="sm" disabled={s.busy} onClick={d.chooseProject} aria-label="切换工作区项目" aria-haspopup="dialog">
                选择并授权项目
              </Button>
            }
          >
            每个项目都有独立的用例库。在 Work 中点「允许当前项目」后，将自动加载用例。
          </Blank>
        </div>
        {s.error && <Problem message={s.error} dismiss={() => d.patch({ error: '' })} />}
      </main>
    );
  }
  return (
    <main className="work-web flex h-dvh min-h-0 flex-col overflow-hidden" data-zone={s.zone}>
      <Topbar d={d} s={s} />
      <Recording s={s} d={d} />
      {s.notice && (
        <div className="small-message hint border-b px-3 py-1.5" role="status">
          {s.notice}
        </div>
      )}
      {s.syncIssue && (
        <div className="px-2 py-1">
          <Problem
            message={s.syncIssue}
            action={
              <>
                {d.client.has('runtime.status') && /组件|运行包/.test(s.syncIssue) && (
                  <Button size="xs" variant="outline" onClick={() => d.show({ kind: 'runtime' })}>
                    准备运行组件
                  </Button>
                )}
                <Button size="xs" variant="outline" onClick={() => void d.refresh()}>
                  重新读取
                </Button>
              </>
            }
          />
        </div>
      )}
      {s.error && !s.modal && (
        <div className="scrollbar-sleek max-h-28 overflow-y-auto px-2 py-1">
          <Problem message={s.error} dismiss={() => d.patch({ error: '' })} />
        </div>
      )}
      {s.loading ? (
        <div className="hint flex h-full items-center justify-center gap-2" role="status">
          <Spinner />
          正在读取用例库…
        </div>
      ) : s.view === 'editor' ? (
        <>
          <div className="zone-nav shrink-0 border-b px-2 py-1.5">
            <Tabs
              label="工作区域"
              value={s.zone}
              options={[
                { id: 'tree', label: '用例库' },
                { id: 'edit', label: '编辑' },
                { id: 'inspect', label: '检查' },
                { id: 'queue', label: '队列' },
              ]}
              change={(zone) => d.patch({ zone })}
            />
          </div>
          <section className="desk min-h-0 flex-1">
            <Tree d={d} s={s} />
            <Editor d={d} s={s} />
            <Inspector d={d} s={s} />
            <Queue d={d} s={s} />
          </section>
        </>
      ) : (
        <div className="min-h-0 flex-1">
          {s.view === 'assets' ? (
            <AssetsPage d={d} s={s} />
          ) : s.view === 'history' ? (
            <HistoryPage key={d.client.generation} d={d} s={s} />
          ) : (
            <QualityPage key={d.client.generation} d={d} s={s} />
          )}
        </div>
      )}
      {s.modal && <Dialogs key={s.modal.kind} d={d} s={s} />}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<WorkPage />);
