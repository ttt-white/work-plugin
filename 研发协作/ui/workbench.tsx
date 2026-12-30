import { PanelToolbar } from './panel-layout';
import { getPanelAPI } from '../src/sdk.ts';
import type { ComponentType, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/class-names';
import {
  Bookmark,
  Bug,
  BookOpen,
  ChevronDown,
  Inbox,
  PanelLeftOpen,
  Plug,
  RefreshCw,
  Star,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  defaults,
  fallbackStatus,
  itemKey,
  kinds,
  project,
  shortId,
  type Item,
  type Saved,
  type Tab,
} from '../shared/protocol.ts';
import { CommentDrafts } from './comment-drafts.ts';
import { snapshot } from './bridge.ts';
import { Alert, Busy, RefreshButton, Mark, SearchBox, Settings, useEscape } from './controls.tsx';
import { Filters } from './filters.tsx';
import { Iterations, usePins } from './iterations.tsx';
import { DetailView, ItemRow } from './items.tsx';
import { DetailActions, PageDialog } from './layout.tsx';
import { useConnection, useIterations, useLibrary, useResults } from './use-data.ts';

const labels = { ...kinds, saved: '收藏' };
const tabs = { story: BookOpen, bug: Bug, saved: Star };
type WorkbenchProps = {
  surface: 'panel' | 'page';
  wide?: boolean;
  split?: boolean;
  pageAction?: ComponentType<{ drafts: CommentDrafts; report: (error: string) => void }>;
};
export function Workbench({ surface, wide = false, split = false, pageAction: PageAction }: WorkbenchProps) {
  const library = useLibrary(),
    { preferences, saved } = library;
  const { connection, error, reconnect } = useConnection(preferences?.source);
  const session = connection?.session ?? '';
  const drafts = useMemo(() => new CommentDrafts(), [session]);
  const [revision, refresh] = useState(0);
  const windowData = useIterations(session);
  const { info, key, error: iterationError } = windowData;
  const pins = usePins();
  const [pageError, report] = useState('');
  const [collapsed, collapse] = useState(false),
    [drawer, openDrawer] = useState(false),
    [settings, configure] = useState(false);
  const [selection, choose] = useState('all');
  const active = info?.iterations.find((i) => i.id === selection);
  const iteration = selection === '0' ? '0' : (active?.id ?? 'all');
  const [tab, setTab] = useState<Tab>('story');
  const [related, relate] = useState(true),
    [statuses, setStatuses] = useState(defaults);
  const [search, type] = useState(''),
    [query, find] = useState(''),
    [local, filterSaved] = useState('');
  const [picked, select] = useState<Saved | null>();
  const [notice, notify] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const detail = useRef<HTMLElement>(null);
  const scope = info ? session : '';
  const base = { iteration, query, related };
  const stories = useResults(scope, 'story', { ...base, statuses: statuses.story }, key);
  const bugs = useResults(scope, 'bug', { ...base, statuses: statuses.bug }, key);
  const result = tab === 'bug' ? bugs : stories;
  const favorites = [...saved.values()].filter((item) => item.workspace === project.id);
  const browsing = tab === 'saved';
  const rows = browsing
    ? favorites
        .filter((x) =>
          [x.title, '#' + x.id, '#' + shortId(x.id), x.owner, x.status]
            .join(' ')
            .toLowerCase()
            .includes(local.trim().toLowerCase()),
        )
        .sort((a, b) => b.modified.localeCompare(a.modified))
    : result.items.map((item) => ({ ...item, project: project.name }));
  const totals = { story: stories.total, bug: bugs.total, saved: favorites.length };
  const connecting = !connection && !error;
  const loading = connecting || (!!session && !info && !iterationError);
  const waiting = search.trim() !== query || (result.loading && !result.items.length);
  const failure = error || (!info && iterationError);
  // The first row opens automatically only on a wide page. null is an explicit
  // dismissal, so closing the detail keeps the wider list until the next filter.
  const selected = picked === undefined && split && (browsing || (!waiting && !loading && !failure)) ? rows[0] : picked;
  const overlay = !!selected && !split;
  const shownNav = wide && !collapsed;
  useEffect(() => {
    const timer = setTimeout(() => find(search.trim()), search.trim() ? 280 : 0);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [tab, query, iteration, related, statuses, revision, local]);
  const loadNext = result.loading || overlay ? undefined : result.load;
  const observeEnd = useCallback(
    (end: HTMLDivElement | null) => {
      if (!end || !loadNext) return;
      // Observe once per page, including when the first page doesn't fill the list.
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return;
          observer.disconnect();
          loadNext();
        },
        { root: list.current, rootMargin: '0px 0px 160px' },
      );
      observer.observe(end);
      return () => {
        observer.disconnect();
        observer.takeRecords();
      };
    },
    [loadNext],
  );
  useEffect(() => {
    if (wide) openDrawer(false);
  }, [wide]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(''), 4800);
    return () => clearTimeout(timer);
  }, [notice]);
  const selectedKey = selected && itemKey(selected);
  useLayoutEffect(() => {
    if (overlay && !detail.current?.contains(document.activeElement) && !document.querySelector('[role=dialog]')) {
      detail.current?.focus({ preventScroll: true });
    }
  }, [overlay, selectedKey]);
  function show(row: Saved, trigger?: HTMLButtonElement) {
    // WebKit does not always move focus to the clicked button. Keep the row
    // that opened the overlay even when navigating within the detail view.
    if (trigger) opener.current = trigger;
    select(row);
  }
  function close() {
    select(null);
    requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus({ preventScroll: true }));
  }
  useEscape(() => {
    if (!document.querySelector('[role=dialog], [data-slot=popover-content], [role=listbox]') && selected) close();
  });
  function actions(item: Saved) {
    return {
      starred: saved.has(itemKey(item)),
      disabled: library.busy,
      toggle: (latest: Item) => void library.toggle(snapshot(latest, project.name)),
    };
  }
  function toggleRelated(v: boolean) {
    select(undefined);
    relate(v);
  }
  function reload() {
    if (!connection) return reconnect();
    if (browsing) return void library.refresh(connection);
    if (!info) return windowData.refresh();
    stories.refresh();
    bugs.refresh();
  }
  function savedItem() {
    notify('已保存并核对 TAPD 工单');
    refresh((v) => v + 1);
    if (!selected) return;
    (selected.kind === 'bug' ? bugs : stories).refresh();
    if (connection && saved.has(itemKey(selected))) void library.refresh(connection, itemKey(selected));
  }
  const nav = (
    <Iterations
      info={info}
      pins={pins}
      selected={iteration}
      key={session}
      session={session}
      revision={key + revision}
      refresh={windowData.refresh}
      refreshing={windowData.refreshing}
      refreshError={iterationError}
      close={() => (wide ? collapse(true) : openDrawer(false))}
      select={(id) => {
        choose(id);
        if (browsing) setTab('story');
        select(undefined);
        openDrawer(false);
      }}
    />
  );
  const Toolbar = surface === 'panel' ? PanelToolbar : 'header';
  const refreshBusy = loading || (!failure && (browsing ? library.refreshing : stories.loading || bugs.loading));
  const label = browsing ? '刷新收藏' : '刷新需求和 Bug';
  return (
    <main data-surface={surface} data-panel-surface={surface === 'panel' ? 'sidebar' : undefined} className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-[13px] leading-5 text-foreground">
      <Toolbar
        inert={overlay}
        className={cn(
          'flex shrink-0 items-center border-b bg-background',
          surface === 'panel' ? 'flex-nowrap' : 'h-12 gap-2 px-3.5 sm:px-4',
        )}
      >
        <Mark />
        <h1 data-panel-heading className="shrink-0 text-sm leading-6 font-semibold">Tapd</h1>
        <Separator
          orientation="vertical"
          className="mx-1 data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center"
        />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate font-medium" title={project.name}>
            {project.name}
          </span>
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">{project.id}</span>
        </div>
        <Button
          variant="ghost-muted"
          size="toolbar"
          aria-label="MCP 连接设置"
          title={error ? 'MCP 未连接' : connecting ? 'MCP 连接中' : 'MCP 已连接'}
          onClick={() => configure(true)}
        >
          <span
            className={
              'size-1.5 rounded-full ' +
              (error ? 'bg-destructive' : connecting ? 'animate-pulse bg-status-warning' : 'bg-status-success')
            }
          />
          MCP<span className="hidden sm:inline">{error ? '未连接' : connecting ? '连接中' : '已连接'}</span>
          <ChevronDown data-icon="inline-start" className="size-3.5" />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          className="sm:w-auto sm:px-2"
          disabled={refreshBusy}
          onClick={reload}
          title={label}
          aria-label={label}
        >
          <RefreshCw
            data-icon="inline-start"
            className={'size-3.5 ' + (refreshBusy ? 'motion-safe:animate-spin' : '')}
          />
          <span className="hidden sm:inline">刷新</span>
        </Button>
        {PageAction && <PageAction drafts={drafts} report={report} />}
      </Toolbar>
      {pageError && <Alert close={() => report('')}>{pageError}</Alert>}
      {library.error && <Alert close={library.clearError}>{library.error}</Alert>}
      {notice && (
        <div
          className="absolute top-14 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-border bg-background px-4 py-2 text-xs whitespace-nowrap text-status-success shadow-md"
          role="status"
        >
          {notice}
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        {shownNav && (
          <div inert={overlay} className="w-[clamp(224px,19vw,272px)] shrink-0 border-r border-(--sidebar-border)">
            {nav}
          </div>
        )}
        <section
          inert={overlay}
          aria-label="工单浏览"
          className={
            'flex min-h-0 min-w-0 flex-col ' +
            (selected && split ? 'w-[clamp(336px,32vw,480px)] shrink-0 border-r border-border' : 'flex-1')
          }
        >
          <div className={cn('column-header',surface === 'panel' ? 'px-5' : 'px-2 sm:px-3')}>
            {!shownNav && (
              <Button
                variant="ghost-muted"
                size="icon-toolbar"
                className="mr-1"
                aria-label="展开迭代"
                title="展开迭代"
                onClick={() => (wide ? collapse(false) : openDrawer(true))}
              >
                <PanelLeftOpen data-icon="inline-start" />
              </Button>
            )}
            <ToggleGroup
              type="single"
              value={tab}
              size="xs"
              density="compact"
              variant="segmented-card"
              spacing={1}
              aria-label="工单分类"
              className="min-w-0 flex-1 grid-cols-3"
              onValueChange={(id) => {
                if (!Object.hasOwn(labels, id)) return;
                setTab(id as Tab);
                select(undefined);
              }}
            >
              {(Object.keys(labels) as Tab[]).map((id) => {
                const Icon = tabs[id];
                return (
                  <ToggleGroupItem key={id} value={id} aria-label={labels[id]} className="min-w-0 gap-1">
                    <Icon data-icon="inline-start" className="hidden min-[510px]:block" />
                    {labels[id]}
                    <Badge variant="secondary" className="min-w-0 shrink px-1 tabular-nums">
                      <span className="truncate">{totals[id] ?? '–'}</span>
                    </Badge>
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
            <RefreshButton
              label={browsing ? '仅刷新收藏' : '刷新' + labels[tab] + '列表'}
              disabled={!connection || (!info && !browsing)}
              loading={browsing ? library.refreshing : !!scope && result.loading}
              refresh={browsing ? reload : result.refresh}
              stamp={browsing ? undefined : result.updatedAt}
            />
          </div>
          <div className={cn('@container shrink-0 border-b border-border/80 py-2.5',surface === 'panel' ? 'px-5' : 'px-3')}>
            <div className="mb-2 flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium">
                {browsing ? '本机收藏' : iteration === '0' ? '待规划' : (active?.name ?? '全部迭代')}
              </span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {browsing
                  ? library.summary
                  : result.scanning && result.items.length
                    ? '正在核对数量…'
                    : result.updatedAt
                      ? '更新于 ' +
                        new Date(result.updatedAt).toLocaleTimeString('zh-CN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })
                      : '按更新时间倒序'}
              </span>
            </div>
            <div className="flex flex-col gap-2 @min-[580px]:flex-row">
              {!browsing && (
                <Filters
                  key={tab}
                  kind={tab}
                  map={info?.statuses[tab] ?? fallbackStatus[tab]}
                  chosen={statuses[tab]}
                  related={related}
                  change={(next) => {
                    select(undefined);
                    setStatuses((prev) => ({ ...prev, [tab]: next }));
                  }}
                  setRelated={toggleRelated}
                />
              )}
              <SearchBox
                placeholder={browsing ? '搜索本机收藏' : '搜索标题、编号或工单链接'}
                value={browsing ? local : search}
                onChange={(q) => {
                  select(undefined);
                  if (browsing) filterSaved(q);
                  else type(q);
                }}
              />
            </div>
          </div>
          <div ref={list} className="scroll">
            {!browsing && failure ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Plug />
                  </EmptyMedia>
                  <EmptyTitle>{error ? '无法连接 TAPD' : '迭代加载失败'}</EmptyTitle>
                  <EmptyDescription role="alert">{failure}</EmptyDescription>
                </EmptyHeader>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => configure(true)}>
                    连接设置
                  </Button>
                  <Button size="sm" onClick={reload}>
                    {error ? '重新连接' : '重试'}
                  </Button>
                </div>
              </Empty>
            ) : !browsing && (loading || waiting) ? (
              <Busy>
                {connecting ? '正在连接 TAPD MCP…' : loading ? '正在读取迭代…' : '正在筛选' + labels[tab] + '…'}
              </Busy>
            ) : (
              <>
                {rows.length ? (
                  <ul aria-label={labels[tab] + '列表'} className="flex flex-col gap-0.5 p-1.5">
                    {rows.map((item) => (
                      <ItemRow
                        key={itemKey(item)}
                        item={item}
                        open={(trigger) => show(item, trigger)}
                        selected={!!selected && itemKey(item) === itemKey(selected)}
                        {...actions(item)}
                      />
                    ))}
                  </ul>
                ) : (
                  !(result.error && !browsing) && (
                    <Empty role="status" className="mt-5">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          {browsing ? <Bookmark /> : <Inbox data-icon="inline-start" />}
                        </EmptyMedia>
                        <EmptyTitle>
                          {browsing && !local
                            ? '还没有收藏'
                            : !browsing && related
                              ? '暂无涂江林相关的' + labels[tab]
                              : '没有匹配的工单'}
                        </EmptyTitle>
                        <EmptyDescription>
                          {browsing && !local
                            ? '点击工单右侧的星标即可收藏。'
                            : !browsing && related
                              ? '可以保留当前迭代和状态，查看其他人员的工单。'
                              : '请尝试调整筛选条件或搜索内容。'}
                        </EmptyDescription>
                      </EmptyHeader>
                      {!browsing && related && (
                        <Button variant="outline" size="sm" className="mt-1" onClick={() => toggleRelated(false)}>
                          <Users data-icon="inline-start" className="size-3.5" />
                          查看全部人员
                        </Button>
                      )}
                      {!!(browsing ? local : search) && (
                        <Button variant="outline" size="sm" onClick={() => (browsing ? filterSaved('') : type(''))}>
                          清空搜索
                        </Button>
                      )}
                    </Empty>
                  )
                )}
                {!browsing && result.error ? (
                  <Alert retry={result.load}>{result.error}</Alert>
                ) : (
                  !browsing &&
                  result.hasMore && (
                    <div
                      ref={observeEnd}
                      role="status"
                      className="flex h-8 items-center justify-center gap-2 text-xs text-muted-foreground tabular-nums"
                    >
                      {result.loading && (
                        <>
                          <Spinner aria-hidden="true" className="size-3" />
                          加载中…
                        </>
                      )}
                      {result.total !== null && <span>{rows.length} / {result.total}</span>}
                    </div>
                  )
                )}
              </>
            )}
          </div>
        </section>
        {selected && (
          <aside
            ref={detail}
            tabIndex={-1}
            className={
              'flex min-h-0 min-w-0 flex-col bg-background outline-none ' + (split ? 'flex-1' : 'absolute inset-0 z-20')
            }
            aria-label="工单详情"
          >
            <DetailView
              key={itemKey(selected) + '/' + session}
              item={selected}
              session={session}
              canEdit={!!connection?.writes[selected.kind]}
              canLogTime={!!connection?.timesheets}
              drafts={drafts}
              commentDisabledReason={connection?.commentDisabledReason ?? ''}
              back={close}
              keepSelection={() => select(selected)}
              savedItem={savedItem}
              navigation={<DetailActions rows={rows} current={selected} show={show} close={close} />}
              {...actions(selected)}
            />
          </aside>
        )}
      </div>
      {drawer && !wide && (
        <PageDialog lightweight title="选择迭代" close={() => openDrawer(false)}>
          {nav}
        </PageDialog>
      )}
      {settings && (
        <PageDialog lightweight title="MCP 连接" close={() => configure(false)}>
          <Settings
            source={preferences?.source ?? 'auto'}
            connection={connection}
            error={error}
            back={() => configure(false)}
            apply={(source) => {
              library.remember({ source, workspace: project.id });
              if (source === preferences?.source) reconnect();
              configure(false);
              select(undefined);
            }}
          />
        </PageDialog>
      )}
    </main>
  );
}
export function mountTapd(app: ReactNode) {
  const root = createRoot(document.getElementById('root')!);
  try {
    const { plugin, storage } = getPanelAPI();
    if (!plugin?.request || !storage?.onDidChange) throw new Error('Work 插件接口不可用');
    root.render(app);
  } catch {
    root.render(
      <Empty>
        <EmptyHeader>
          <EmptyTitle>请在 Work 桌面端打开 TAPD</EmptyTitle>
          <EmptyDescription>从左侧菜单或右侧插件面板进入，并确认已启动此版本的 Worker。</EmptyDescription>
        </EmptyHeader>
      </Empty>,
    );
  }
}
