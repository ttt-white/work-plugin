import { useSyncExternalStore } from 'react';
import { Separator } from '@/components/ui/separator';
import { project } from '../shared/protocol.ts';
import { Mark } from './controls.tsx';
import { mountTapd, useWorkbench } from './workbench.tsx';
import './theme.css';
import './style.css';

function atLeast(width: number) {
  const media = window.matchMedia('(min-width: ' + width + 'px)');
  const subscribe = (handle: () => void) => {
    media.addEventListener('change', handle);
    return () => media.removeEventListener('change', handle);
  };
  const read = () => media.matches;
  return function useWideView() {
    return useSyncExternalStore(subscribe, read);
  };
}
const useNavigation = atLeast(800);
const useSplitView = atLeast(990);

function FullPage() {
  const wide = useNavigation();
  const split = useSplitView();
  const view = useWorkbench({ wide, split });
  return (
    <main data-surface="page" className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden text-form leading-5">
      <header inert={view.overlay} className="flex min-h-14 shrink-0 items-center gap-2 border-b px-4 py-3 sm:gap-3 sm:px-5">
        <h1 className="flex shrink-0 items-center gap-2 text-base font-semibold tracking-tight">
          <Mark />
          TAPD
        </h1>
        <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center min-[380px]:block" />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="hidden truncate font-medium min-[380px]:inline" title={project.name}>{project.name}</span>
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">{project.id}</span>
        </div>
        {view.actions}
      </header>
      {view.messages}
      <div className="flex min-h-0 min-w-0 flex-1">
        {view.navigation && (
          <div inert={view.overlay} className="w-[clamp(224px,19vw,272px)] shrink-0 border-r border-(--sidebar-border)">
            {view.navigation}
          </div>
        )}
        <section
          inert={view.overlay}
          aria-label="工单浏览"
          className={view.detail && split
            ? 'flex min-h-0 w-[clamp(336px,32vw,480px)] shrink-0 flex-col border-r'
            : 'flex min-h-0 min-w-0 flex-1 flex-col'}
        >
          <div className="column-header px-3">{view.categories}</div>
          <div className="@container shrink-0 border-b px-3 py-2.5">{view.filters}</div>
          {view.results}
        </section>
        {view.detail}
      </div>
      {view.drawers}
    </main>
  );
}
mountTapd(<FullPage />);
