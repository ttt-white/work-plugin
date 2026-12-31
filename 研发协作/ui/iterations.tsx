import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/class-names';
import { getPanelAPI } from '../src/sdk.ts';
import { CalendarDays, Check, Inbox, Layers3, PanelLeftClose, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useProgress } from './progress.ts';
import { usePanelVisible } from './use-data.ts';
import type { WindowInfo } from '../shared/protocol.ts';
import { PanelBody, PanelHeading, PanelToolbar } from './panel-layout';
import { Busy, RefreshButton } from './controls.tsx';

export function usePins() {
  const visible = usePanelVisible();
  const [pinned, setPinned] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [pending, block] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    if (!visible) return;
    const { storage } = getPanelAPI();
    let latest = 0;
    function reload() {
      const revision = ++latest;
      void storage
        .get('pinned.iterations.v1')
        .then((v) => {
          if (revision !== latest) return;
          setPinned(Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : []);
          setReady(true);
          fail('');
        })
        .catch(() => {
          if (revision !== latest) return;
          setReady(false);
          fail('无法读取置顶迭代，已暂停写入。请重新打开面板。');
        });
    }
    const subscription = storage.onDidChange(({ key }) => {
      if (key === 'pinned.iterations.v1') reload();
    });
    reload();
    return () => {
      latest++;
      subscription.dispose();
    };
  }, [visible]);
  async function pin(id: string) {
    if (!ready || pending) return;
    const next = pinned.includes(id) ? pinned.filter((x) => x !== id) : [id, ...pinned];
    block(true);
    try {
      await getPanelAPI().storage.set('pinned.iterations.v1', next);
      setPinned(next);
      fail('');
    } catch {
      fail('置顶保存失败，请重试');
    } finally {
      block(false);
    }
  }
  return { pinned, pin, error, pending: pending || !ready };
}
export function Iterations({
  drawer,
  info,
  session,
  revision,
  refresh,
  refreshing,
  selected,
  select,
  pins,
  close,
  refreshError,
}: {
  drawer: boolean;
  info?: WindowInfo;
  session: string;
  revision: string;
  refresh: () => void;
  refreshing: boolean;
  selected: string;
  select: (id: string) => void;
  pins: ReturnType<typeof usePins>;
  close: () => void;
  refreshError?: string;
}) {
  const progress = useProgress(session, revision);
  const Body = drawer ? PanelBody : 'div';
  const ordered = [...(info?.iterations ?? [])].sort(
    (a, b) => Number(pins.pinned.includes(b.id)) - Number(pins.pinned.includes(a.id)),
  );
  return (
    <nav className={cn('flex h-full min-h-0 flex-col', !drawer && 'iteration-nav')} aria-label="迭代导航">
      <PanelToolbar className="flex-nowrap border-border bg-transparent">
        <CalendarDays aria-hidden className="size-4 text-muted-foreground" />
        <PanelHeading as="h2">迭代</PanelHeading>
        <RefreshButton
          label="刷新迭代和状态"
          stamp={info?.updatedAt}
          disabled={!session}
          loading={refreshing}
          refresh={refresh}
        />
        <Button variant="ghost-muted" size="icon-toolbar" aria-label="收起迭代" title="收起迭代" onClick={close}>
          <PanelLeftClose data-icon="inline-start" />
        </Button>
      </PanelToolbar>
      <div className={cn('flex flex-col gap-0.5 py-2', drawer ? 'px-5' : 'px-2.5')}>
        {['all', '0'].map((id) => (
          <Button
            key={id}
            variant="plain"
            className="browse-row flex h-8 pointer-fine:h-7 w-full items-center gap-2 px-2.5"
            aria-pressed={selected === id}
            onClick={() => select(id)}
          >
            {id === 'all' ? <Layers3 data-icon="inline-start" className="size-4" /> : <Inbox data-icon="inline-start" className="size-4" />}
            <span className="flex-1">{id === 'all' ? '全部迭代' : '待规划'}</span>
            {id === 'all' && (
              <span className="text-xs text-muted-foreground tabular-nums">{info?.iterations.length ?? '—'}</span>
            )}
            {selected === id && <Check data-icon="inline-end" aria-hidden="true" className="size-4" />}
          </Button>
        ))}
      </div>
      <Separator />
      {pins.error && (
        <p role="alert" className="mx-3 mt-2 text-xs text-status-warning-text">
          {pins.error}
        </p>
      )}
      {refreshError && (
        <p role="alert" className="mx-3 mt-2 text-xs text-muted-foreground">
          {refreshError}
        </p>
      )}
      {progress.error && (
        <p role="alert" className="mx-3 mt-2 text-xs text-muted-foreground">
          进度更新暂停。{progress.error}
        </p>
      )}
      <Body ref={progress.list} className={cn('scroll flex flex-col gap-0.5 pt-0 pb-2 pointer-fine:gap-0.5', !drawer && 'px-2.5')}>
        {info && (
          <div className="px-2.5 pt-3 pb-1 text-[11px] text-muted-foreground tabular-nums">
            {info.start} 至 {info.end}
          </div>
        )}
        {!info ? (
          <Busy>正在读取迭代…</Busy>
        ) : !ordered.length ? (
          <p className="p-2 text-xs text-muted-foreground">此范围内暂无迭代</p>
        ) : (
          ordered.map((i) => {
            const count = progress.counts[i.id];
            const percent = count?.total ? Math.round((100 * count.done) / count.total) : 0;
            const pinned = pins.pinned.includes(i.id);
            const active = i.id === selected;
            return (
              <div key={i.id} data-progress={i.id} className="group relative shrink-0">
                <Button
                  onClick={() => select(i.id)}
                  aria-pressed={active}
                  aria-label={'查看迭代 ' + i.name}
                  variant="plain"
                  className="browse-row flex w-full flex-col gap-1 px-2.5 py-2"
                >
                  <span className="flex w-full items-center gap-1 pr-12 font-medium">
                    <span className="line-clamp-2 min-w-0 wrap-anywhere" title={i.name}>
                      {i.name}
                    </span>
                    {active && <Check data-icon="inline-end" aria-hidden="true" className="size-4" />}
                  </span>
                  <span className="flex w-full flex-wrap items-center gap-x-2 text-[11px] leading-4 text-muted-foreground tabular-nums">
                    <span>
                      {i.start} 至 {i.end}
                    </span>
                    {i.current && (
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-status-success" />
                        当前
                      </span>
                    )}
                  </span>
                  <span className="flex w-full items-center gap-2 text-[11px] leading-4 text-muted-foreground tabular-nums">
                    <span className="min-w-7">{count ? percent + '%' : '—'}</span>
                    <Progress
                      variant={i.current || (count?.total && count.done >= count.total) ? 'success' : 'muted'}
                      value={count ? percent : undefined}
                      aria-label={i.name + ' 完成进度'}
                      className="h-1 flex-1"
                    />
                    <span>{count ? count.done + ' / ' + count.total : '— / —'}</span>
                  </span>
                </Button>
                <div className="iteration-refresh absolute top-1 right-8">
                  <RefreshButton
                    label={'刷新进度 ' + i.name}
                    loading={progress.loading.includes(i.id)}
                    refresh={() => progress.refresh(i.id)}
                  />
                </div>
                <Button
                  variant="ghost-muted"
                  size="icon-toolbar"
                  className={cn(
                    'absolute top-1 right-1',
                    !pinned && 'opacity-60 group-hover:opacity-100 group-focus-within:opacity-100',
                  )}
                  aria-pressed={pinned}
                  disabled={pins.pending}
                  aria-label={(pinned ? '取消置顶 ' : '置顶 ') + i.name}
                  title={pinned ? '取消置顶' : '星标置顶'}
                  onClick={() => void pins.pin(i.id)}
                >
                  <Star data-icon="inline-start" className={cn(pinned && 'fill-current text-status-warning-text')} />
                </Button>
              </div>
            );
          })
        )}
      </Body>
    </nav>
  );
}
