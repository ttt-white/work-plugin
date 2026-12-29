import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  Folders,
  Funnel,
  Layers3,
  ListChecks,
  PenLine,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/class-names';
import { Blank, IconButton, Menu, icons, toggle, type Props } from './kit.tsx';
import { groupLabel, modes, type Group, type WebCase } from './model.ts';
import { current, dirty, draftKeys } from './workspace.ts';

export function ProjectPicker({ d, s }: Props) {
  const project = d.client.display;
  if (!d.client.canChooseProject)
    return <span className="truncate text-[13px] font-medium" title={project}>{project || '请在 Work 工作区选择项目'}</span>;
  function open(button: HTMLButtonElement) {
    const { x, y, width, height } = button.getBoundingClientRect();
    d.chooseProject({ x, y, width, height });
  }
  return (
    <Button
      size="toolbar"
      variant="outline"
      aria-label="切换工作区项目"
      aria-haspopup="listbox"
      title={project ? '切换工作区项目 · ' + project : '选择工作区项目'}
      className="min-w-0 shrink grow justify-start gap-1.5"
      disabled={s.busy || !!s.jobId}
      onClick={(e) => open(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        open(e.currentTarget);
      }}
    >
      <FolderOpen data-icon="inline-start" className="text-muted-foreground size-3.5" />
      <span className="truncate">{project || '选择工作区项目'}</span>
      <ChevronDown data-icon="inline-end" className="text-muted-foreground ml-auto size-3.5" />
    </Button>
  );
}

export function Tree({ d, s }: Props) {
  const [query, setQuery] = useState(''),
    [collapsed, setCollapsed] = useState<string[]>([]),
    [filter, setFilter] = useState('');
  const { assets, selected } = s;
  const search = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      assets.cases.filter((item) => {
        const c = s.drafts[item.id]?.value ?? item;
        return (
          (!filter || filter === c.mode || (filter === 'selected' && selected.includes(item.id))) &&
          [c.name, c.tags, c.owner, c.url, c.priority].some((v) => v.toLowerCase().includes(search))
        );
      }),
    [assets.cases, search, filter, selected, s.drafts],
  );
  const all = shown.map((x) => x.id),
    n = all.filter((id) => selected.includes(id)).length;
  function item(key: string, c: WebCase, allow = true) {
    const Icon = icons[c.mode];
    const active = key === s.focus;
    const changed = dirty(s, key);
    return (
      <div
        key={key}
        className={cn(
          'group/item flex min-w-0 items-center gap-1 rounded-md py-0.5 pl-2 pr-0.5',
          active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
        )}
      >
        {allow ? (
          <Checkbox
            aria-label={'勾选 ' + c.name}
            checked={selected.includes(key)}
            className="size-3.5"
            onCheckedChange={(v) => d.toggle([key], v === true)}
          />
        ) : (
          <PenLine aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
        )}
        <Button
          variant="ghost"
          size="toolbar"
          title={(c.name || '未命名用例') + ' · ' + modes[c.mode]}
          className={cn(
            'min-w-0 shrink grow justify-start gap-1.5 px-1 text-[13px] hover:bg-transparent',
            !active && 'font-normal',
          )}
          aria-current={active ? 'page' : undefined}
          onClick={() => d.focus(key)}
        >
          {allow && <Icon data-icon="inline-start" className="text-muted-foreground size-3.5" />}
          <span className="truncate">{c.name || '未命名用例'}</span>
          {changed && <span className="bg-primary size-1.5 shrink-0 rounded-full" aria-label="未保存" />}
        </Button>
        {c.priority && <span className="text-muted-foreground pr-1 text-[10px]">{c.priority}</span>}
      </div>
    );
  }
  function group(g: Group, depth = 0): React.ReactNode {
    if (depth > assets.projects.length) return null;
    const rows = shown.filter((x) => x.projectID === g.id);
    const children = g.id
      ? assets.projects
          .filter((x) => x.parentID === g.id)
          .map((x) => group(x, depth + 1))
          .filter(Boolean)
      : [];
    if (!rows.length && !children.length && (filter || search || !g.id)) return null;
    const open = !!search || !collapsed.includes(g.id);
    const Chevron = open ? ChevronDown : ChevronRight;
    const Icon = open ? FolderOpen : Folder;
    return (
      <section key={g.id} className="min-w-0">
        <div className="group/group flex items-center gap-0.5 rounded-md">
          <Button
            variant="ghost"
            size="toolbar"
            className="text-muted-foreground min-w-0 shrink grow justify-start gap-1 px-1"
            aria-expanded={open}
            onClick={() => setCollapsed(toggle(collapsed, g.id, open))}
          >
            <Chevron className="size-3" data-icon="inline-start" />
            <Icon data-icon="inline-start" className="size-3.5" />
            <span className="truncate">{groupLabel(g)}</span>
            <span className="ml-auto text-[11px] tabular-nums">{rows.length}</span>
          </Button>
          {g.id && (
            <Menu
              label={groupLabel(g) + ' 分组操作'}
              items={[
                {
                  title: '在此新建用例',
                  icon: Plus,
                  action: () => {
                    d.add();
                    d.edit({ projectID: g.id });
                  },
                },
                { title: '编辑分组', icon: PenLine, action: () => d.resource('group', g.id) },
                {
                  title: '删除分组',
                  icon: Trash2,
                  danger: true,
                  action: () =>
                    d.show({ kind: 'remove', name: groupLabel(g), target: { kind: 'group', id: g.id }, revision: assets.revision }),
                },
              ]}
            />
          )}
        </div>
        {open && (
          <div className={cn('grid min-w-0 gap-0.5', depth < 4 && 'ml-2')}>
            {children}
            {rows.map((c) => item(c.id, current(s, c.id)))}
            {!rows.length && !children.length && <p className="hint py-1 pl-5">暂无用例</p>}
          </div>
        )}
      </section>
    );
  }
  const unsaved = draftKeys(s);
  const project = d.client.display;
  return (
    <aside aria-label="用例树" className="case-tree surface-col bg-muted/25 border-r">
      {(project || d.client.canChooseProject) && (
        <div className="flex min-w-0 shrink-0 items-center gap-2 border-b px-3 py-2">
          <span className="hint shrink-0">工作区</span>
          <ProjectPicker d={d} s={s} />
        </div>
      )}
      <header className="flex h-12 shrink-0 items-center gap-1 px-3">
        <h2 className="section-title">用例库</h2>
        <span className="text-muted-foreground mr-auto text-xs tabular-nums">{assets.cases.length}</span>
        <IconButton label="新建分组" icon={FolderPlus} onClick={() => d.resource('group')} />
        <IconButton label="新建用例" icon={Plus} variant="outline" onClick={() => d.add()} />
      </header>
      <div className="flex items-center gap-1 px-3 pb-2">
        <div className="relative min-w-0 flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2 size-3.5" />
          <Input
            variant="sidebarSearch"
            autoComplete="off"
            aria-label="搜索用例"
            value={query}
            placeholder="搜索用例、标签…"
            className="h-7.5 pl-7 pr-6 shadow-none"
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <IconButton
              label="清空搜索"
              icon={X}
              size="icon-xs"
              className="absolute top-0.5 right-0.5"
              onClick={() => setQuery('')}
            />
          )}
        </div>
        <Menu
          label="筛选用例"
          trigger={
            <Button size="icon-toolbar" variant={filter ? 'secondary' : 'ghost-muted'} aria-label="筛选用例" title="筛选用例">
              <Funnel data-icon="inline-end" className="size-3.5" />
            </Button>
          }
          items={Object.entries({ '': '全部类型', ...modes, selected: '只看已选' }).map(([id, label]) => ({
            title: label + (id === filter ? ' ✓' : ''),
            action: () => setFilter(id),
          }))}
        />
      </div>
      <div className="flex min-w-0 shrink-0 items-center gap-2 px-3.5 py-1.5 text-xs">
        <Checkbox
          className="size-3.5"
          aria-label="全选筛选结果"
          disabled={!all.length}
          checked={n > 0 && n < all.length ? 'indeterminate' : n > 0}
          onCheckedChange={(v) => d.toggle(all, v === true)}
        />
        <span className="text-muted-foreground flex-1">
          {selected.length ? '已选 ' + selected.length + (selected.length > n ? ' · 隐藏 ' + (selected.length - n) : '') : '全选'}
        </span>
        {selected.length > 0 && (
          <>
            <IconButton
              label="移动所选用例"
              icon={Folders}
              size="icon-xs"
              onClick={() => d.show({ kind: 'move', revision: assets.revision })}
            />
            <IconButton label="清空选择" icon={X} size="icon-xs" onClick={() => d.patch({ selected: [] })} />
          </>
        )}
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {unsaved.length > 0 && (
          <section className="mb-2">
            <h3 className="hint px-2 py-1.5">草稿</h3>
            {unsaved.map((k) => item(k, current(s, k), false))}
          </section>
        )}
        {!shown.length && (search || filter) ? (
          <Blank
            title="没有匹配的用例"
            icon={Search}
            action={
              <Button
                variant="outline"
                size="toolbar"
                onClick={() => {
                  setQuery('');
                  setFilter('');
                }}
              >
                清除筛选
              </Button>
            }
          />
        ) : (
          <>
            {assets.projects.filter((x) => !x.parentID).map((g) => group(g))}
            {group({ id: '', name: '未分组', parentID: '' })}
          </>
        )}
        <div className="mt-4 border-t px-1 pt-2">
          <div className="flex items-center gap-1.5 px-1">
            <Layers3 aria-hidden className="text-muted-foreground size-3.5" />
            <h3 className="section-title mr-auto">套件</h3>
            <IconButton label="新建套件" icon={Plus} onClick={() => d.resource('suite')} />
          </div>
          {assets.suites.map((x) => (
            <div key={x.id} className="hover:bg-accent flex items-center rounded-md">
              <Button
                variant="ghost"
                className="min-w-0 shrink grow justify-start font-normal"
                size="toolbar"
                title={x.name}
                onClick={() => d.resource('suite', x.id)}
              >
                <ListChecks data-icon="inline-start" className="text-muted-foreground size-3.5" />
                <span className="truncate">{x.name}</span>
              </Button>
              <IconButton label={'运行套件 ' + x.name} icon={Play} onClick={() => d.preview({ suiteID: x.id })} />
            </div>
          ))}
          {!assets.suites.length && <p className="hint px-1 pt-1">勾选用例后可创建回归套件。</p>}
        </div>
      </div>
      {!!selected.length && (
        <div className="flex flex-wrap gap-1 border-t p-2">
          <Button size="toolbar" className="grow" onClick={() => d.previewCases(true)}>
            <Play data-icon="inline-start" />
            运行所选 {selected.length}
          </Button>
          <Button size="toolbar" variant="outline" onClick={() => d.resource('suite')}>
            存为套件
          </Button>
        </div>
      )}
      <footer className="flex h-11 shrink-0 items-center gap-1 border-t px-2">
        <Button variant="ghost-muted" size="toolbar" className="flex-1" onClick={() => d.show({ kind: 'transfer' })}>
          <Upload data-icon="inline-start" className="size-3.5" />
          导入
        </Button>
        <Button
          variant="ghost-muted"
          size="toolbar"
          className="flex-1"
          disabled={!assets.cases.length && !current(s).name}
          onClick={() =>
            d.show({
              kind: 'transfer',
              exportRows: selected.length
                ? assets.cases.filter((c) => selected.includes(c.id))
                : assets.cases.length
                  ? assets.cases
                  : [current(s)],
            })
          }
        >
          <Download data-icon="inline-start" className="size-3.5" />
          导出
        </Button>
      </footer>
    </aside>
  );
}
