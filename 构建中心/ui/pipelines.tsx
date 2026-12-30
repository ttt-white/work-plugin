import { api as panelAPI } from './bridge.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bookmark, Box, Check, ChevronLeft, FolderGit2, ListFilter, PlugZap, RefreshCw, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { same, targetOf, type Build, type Catalog, type Kind, type Preset, type Values } from '../shared/builds.ts';
import { message, request } from './bridge.ts';
import { Loading, Lookup, Placeholder, Problem } from './common.tsx';
import { Editor, selectionId, type Selection } from './editor.tsx';

const sections = { product: '产品', project: '项目', saved: '常用' };
const twoColumns = window.matchMedia('(min-width: 48rem)');
type Section = keyof typeof sections;
type Row = Selection & { label: string; sub: string; description?: string };
type ProjectResults = Catalog & { offset: number };
type PickerState = { section: Section; term: string; query: string; projects?: ProjectResults };
export function Pipelines({
  presets,
  started,
  saved,
  replay,
  connected,
  revision,
  offline,
}: {
  presets: Preset[];
  started: (v: Build) => void;
  saved: (v?: Preset, old?: Preset) => void;
  replay?: Build;
  connected: (source: string) => void;
  revision: number;
  offline: () => void;
}) {
  const [section, selectSection] = useState<Section>('product'),
    [term, filter] = useState(''),
    [query, search] = useState('');
  const [products, loadProducts] = useState<Catalog>(),
    [projects, loadProjects] = useState<ProjectResults>();
  const [active, select] = useState<Selection>(),
    [browsing, browse] = useState(false);
  const [error, fail] = useState(''),
    [loading, busy] = useState(false),
    [version, refresh] = useState(0),
    [offset, page] = useState(0);
  const cache = useRef(new Map<string, Values>());
  const results = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const switcher = useRef<HTMLButtonElement>(null);
  const previous = useRef<PickerState | null>(null);
  const returning = useRef(false);
  const current = section === 'product' ? products : projects;
  const listQuery = section === 'project' ? query : term.trim();
  function openPicker() {
    previous.current = { section, term, query, projects };
    browse(true);
  }
  const cancelPicker = useCallback(() => {
    // Discard temporary filters, including searches that hid the current row.
    const prior = previous.current;
    if (prior) {
      selectSection(prior.section);
      filter(prior.term);
      search(prior.query);
      loadProjects(prior.projects);
      page(prior.projects?.offset ?? 0);
      fail('');
      busy(false);
    }
    browse(false);
  }, []);
  useEffect(() => {
    if (!browsing) return;
    const resize = () => {
      if (twoColumns.matches) browse(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (!active || !results.current?.clientHeight) return;
      if (document.activeElement !== document.body && !document.activeElement?.closest('aside')) return;
      e.preventDefault();
      cancelPicker();
    };
    twoColumns.addEventListener('change', resize);
    window.addEventListener('keydown', escape);
    return () => {
      twoColumns.removeEventListener('change', resize);
      window.removeEventListener('keydown', escape);
    };
  }, [browsing, active, cancelPicker]);
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [section, listQuery]);
  useLayoutEffect(() => {
    if (browsing) {
      selectedRow.current?.scrollIntoView({ block: 'nearest' });
      (selectedRow.current ?? results.current)?.focus({ preventScroll: true });
    } else if (returning.current) {
      previous.current = null;
      if (!twoColumns.matches) switcher.current?.focus({ preventScroll: true });
    }
    returning.current = browsing;
  }, [browsing]);
  useEffect(() => {
    if (!replay) return;
    selectSection(replay.target.kind);
    select({ target: replay.target, replay });
    browse(false);
    filter('');
    search('');
    loadProjects(undefined);
    page(0);
    fail('');
  }, [replay]);
  useEffect(() => {
    if (section === 'saved' || (section === 'product' && products)) return;
    if (section === 'project' && (!query || projects?.offset === offset)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const kind: Kind = section;
    busy(true);
    fail('');
    void request('catalog', { kind, keyword: query, offset }, signal)
      .then(
        (value) => {
          if (signal.aborted) return;
          connected(value.source);
          if (kind === 'product') loadProducts(value);
          else
            loadProjects((old) => ({
              ...value,
              offset,
              items: offset && old ? [...old.items, ...value.items] : value.items,
            }));
          const first = value.items[0];
          if (!offset && first) select((old) => old ?? { target: targetOf(first) });
        },
        (e) => {
          if (!signal.aborted) {
            fail(message(e));
            connected('');
          }
        },
      )
      .finally(() => {
        if (!signal.aborted) busy(false);
      });
    return () => controller.abort();
  }, [section, query, offset, version, products, projects, connected]);
  const rows: Row[] =
    section === 'saved'
      ? presets.map((p) => ({ target: p.target, preset: p, label: p.name, sub: p.target.key }))
      : (current?.items ?? []).map((item) => ({
          target: targetOf(item),
          label: item.title,
          description: item.description,
          sub: item.title === item.key ? item.description : item.key,
        }));
  const visible =
    section === 'project'
      ? rows
      : rows.filter((r) =>
          [r.label, r.sub, r.description, r.target.key].join(' ').toLowerCase().includes(term.trim().toLowerCase()),
        );
  function sectionChange(next: Section) {
    if (next === section) return;
    fail('');
    busy(false);
    filter('');
    search('');
    loadProjects(undefined);
    page(0);
    selectSection(next);
    // Browsing the narrow picker must not replace the draft behind it.
    if (browsing && active) return;
    const first = next === 'product' ? products?.items[0] : undefined;
    select(
      first
        ? { target: targetOf(first) }
        : next === 'saved' && presets[0]
          ? { target: presets[0].target, preset: presets[0] }
          : undefined,
    );
  }
  function reload() {
    if (section === 'product') loadProducts(undefined);
    else {
      loadProjects(undefined);
      page(0);
    }
    refresh((v) => v + 1);
  }
  function projectSearch() {
    if (!term.trim()) return;
    if (!active && !twoColumns.matches) browse(true);
    search(term.trim());
    loadProjects(undefined);
    page(0);
    if (!browsing) select(undefined);
    refresh((v) => v + 1);
  }
  const showList = browsing || !active;
  if (error && !active && !rows.length && section === 'product')
    return (
      <div className="scrollbar-sleek mx-auto h-full max-w-md overflow-y-auto p-4 pt-12">
        <Placeholder icon={PlugZap} title="连接 Jenkins" description={error}>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" onClick={offline}>
              离线导入
            </Button>
            <Button variant="outline" size="sm" onClick={() => sectionChange('project')}>
              搜索项目
            </Button>
            {!!presets.length && (
              <Button variant="outline" size="sm" onClick={() => sectionChange('saved')}>
                常用配置
              </Button>
            )}
            <Button size="sm" onClick={reload}>
              <RefreshCw data-icon="inline-start" />
              重新连接
            </Button>
          </div>
        </Placeholder>
      </div>
    );
  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-1 grid-rows-1 md:grid-cols-[minmax(15rem,28%)_minmax(0,1fr)] lg:grid-cols-[minmax(17rem,26%)_minmax(0,1fr)]">
      <aside
        aria-label="流水线目录"
        className={cn('flex min-h-0 min-w-0 flex-col md:border-r', !showList && 'hidden md:flex')}
      >
        <div className={cn('grid shrink-0 gap-2.5 border-b pt-3 pb-2 md:pt-4 short:grid-cols-[minmax(0,1fr)_auto] short:gap-1 short:py-1',panelAPI.surface === 'panel' ? 'px-5' : 'px-3')}>
          <div className="bg-muted col-span-full grid grid-cols-3 gap-0.5 rounded-lg p-1">
            {(Object.keys(sections) as Section[]).map((s) => (
              <Button
                key={s}
                size="toolbar"
                variant="ghost"
                aria-pressed={section === s}
                onClick={() => sectionChange(s)}
                className={cn(
                  'gap-1 text-[13px]',
                  section === s ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground',
                )}
              >
                {sections[s]}
                {s === 'saved' && presets.length > 0 && (
                  <span className="text-muted-foreground text-[11px]">{presets.length}</span>
                )}
              </Button>
            ))}
          </div>
          <Lookup
            value={term}
            setValue={filter}
            placeholder={
              section === 'project' ? '输入项目简称或全称' : section === 'product' ? '搜索产品流水线' : '搜索常用配置'
            }
            onSearch={section === 'project' ? projectSearch : undefined}
          />
          <div className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
            <span className="mr-auto flex min-w-0 items-center gap-1 pl-1 short:hidden">
              <span className="truncate" title={section === 'project' && query ? query : undefined}>
                {section === 'project' && query ? '“' + query + '” 的结果' : sections[section] + '流水线'}
              </span>
              <span className="shrink-0 tabular-nums">
                · {section === 'project' ? (current?.total ?? 0) : visible.length}
              </span>
            </span>
            {active && (
              <Button
                variant="ghost"
                size="xs"
                className="md:hidden"
                aria-label="返回详情"
                title="返回详情"
                onClick={cancelPicker}
              >
                <ChevronLeft data-icon="inline-start" />
                <span className="short:hidden">返回详情</span>
              </Button>
            )}
            {section !== 'saved' && (
              <Button
                variant="ghost-muted"
                size="icon-xs"
                disabled={loading || (section === 'project' && !query)}
                title="刷新列表"
                aria-label="刷新列表"
                onClick={reload}
              >
                <RefreshCw data-icon="inline-start" />
              </Button>
            )}
          </div>
        </div>
        <div
          ref={results}
          role="region"
          aria-label="流水线列表"
          tabIndex={-1}
          className="scrollbar-sleek grid min-h-0 min-w-0 flex-1 scroll-py-2 auto-rows-max grid-cols-1 content-start gap-0.5 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pt-2 pb-3 outline-none"
        >
          {error && <Problem text={error} retry={reload} />}
          {visible.map((row) => {
            const selected = !!active && same(active.target, row.target) && active.preset?.id === row.preset?.id;
            const Icon = row.preset ? Bookmark : row.target.kind === 'project' ? FolderGit2 : Box;
            return (
              <Button
                variant="ghost"
                ref={selected ? selectedRow : undefined}
                key={selectionId(row)}
                aria-pressed={selected}
                title={row.sub ? row.label + ' · ' + row.sub : row.label}
                className={cn(
                  'h-auto min-h-10 w-full min-w-0 justify-start gap-2.5 rounded-lg px-2.5 py-2 text-left whitespace-normal',
                  selected && 'bg-accent text-accent-foreground hover:bg-accent',
                )}
                onClick={() => {
                  select(row);
                  browse(false);
                }}
              >
                <Icon data-icon="inline-start" className={cn(!selected && 'text-muted-foreground')} />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-[13px]">{row.label}</span>
                  {row.sub && (
                    <span
                      className={cn(
                        'text-muted-foreground truncate text-xs font-normal',
                        row.sub === row.target.key && 'font-mono text-[11px]',
                      )}
                    >
                      {row.sub}
                    </span>
                  )}
                </span>
                {selected && <Check data-icon="inline-end" className="size-3.5" />}
              </Button>
            );
          })}
          {loading && !rows.length && (
            <Loading text={section === 'project' ? '正在查询项目' : '正在连接 Jenkins'} />
          )}
          {!error &&
            !loading &&
            !visible.length &&
            (section === 'project' && !query ? (
              <Placeholder icon={FolderGit2} title="查找项目" description="输入关键字后按回车或点击搜索。" />
            ) : section === 'saved' && !presets.length ? (
              <Placeholder
                icon={Bookmark}
                title="尚未保存流水线"
                description="选好参数后点击「保存为常用」，即可在这里复用。"
              />
            ) : (
              <Placeholder icon={ListFilter} title="没有匹配结果" description="请更换搜索关键字。" />
            ))}
          {section === 'project' && current?.more && (
            <Button size="sm" variant="outline" disabled={loading} onClick={() => page(current.items.length)}>
              {loading && <Spinner />}显示更多
            </Button>
          )}
        </div>
      </aside>
      <div
        className={cn(
          'scrollbar-sleek min-h-0 min-w-0 overflow-y-auto overscroll-contain',
          showList && 'hidden md:block',
        )}
      >
        {active ? (
          <Editor
            key={selectionId(active)}
            selection={active}
            cache={cache.current}
            browsing={browsing}
            switcher={switcher}
            browse={openPicker}
            started={started}
            revision={revision}
            saved={(value) => {
              saved(value, active.preset);
              if (value) {
                selectSection('saved');
                select({ target: value.target, preset: value });
                filter('');
                fail('');
              } else {
                select(undefined);
                browse(!twoColumns.matches);
              }
            }}
          />
        ) : (
          !loading && (
            <Placeholder
              icon={Workflow}
              title="选择流水线"
              description="从左侧选择产品、项目或常用配置，查看参数和最近构建。"
            />
          )
        )}
      </div>
    </div>
  );
}
