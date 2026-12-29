import { useEffect, useState } from 'react';
import {
  AppWindow,
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  LockKeyhole,
  MousePointerClick,
  Plus,
  RefreshCw,
  Scan,
  Search,
  ShieldCheck,
  TextCursorInput,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { upgrade, type Selection, type Support, type View } from './client.ts';
import { actions, instruction, targetIssue, validName, verbs } from './plan.ts';
import { Blank, IconButton, Notice, SearchBox, useFilter } from './shared.tsx';

export type Target = Selection & { view?: View };

type Access = {
  support?: Support;
  supported: boolean;
  locked: boolean;
};

export function canUseWindow(support?: Support) {
  return !!support?.supported && support.platform === 'darwin' && support.granted && support.authorized;
}

export function AccessStatus({
  support,
  supported,
  checking,
  locked,
  refresh,
}: Access & { checking: boolean; refresh: () => void }) {
  const ready = canUseWindow(support);
  if (!supported)
    return (
      <Badge variant="outline" className="text-muted-foreground font-normal">
        仅编辑
      </Badge>
    );
  return (
    <>
      {support && (
        <span className="text-muted-foreground flex items-center gap-1.5 text-xs" title={support.version}>
          {ready ? (
            <ShieldCheck className="text-status-success size-4" aria-hidden />
          ) : (
            <LockKeyhole className="size-3.5" aria-hidden />
          )}
          {ready ? '已授权' : support.supported && support.platform === 'darwin' ? '未授权' : '仅编辑'}
        </span>
      )}
      <IconButton label="刷新支持情况" disabled={locked} onClick={refresh}>
        {checking ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
      </IconButton>
    </>
  );
}

type TargetProps = Access & {
  busy: string;
  target?: Target;
  error: string;
  select: () => void;
  read: () => void;
  release: () => void;
};

export function TargetBar({ support, supported, busy, locked, target, error, select, read, release }: TargetProps) {
  const mac = support?.supported && support.platform === 'darwin';
  if (!supported || !canUseWindow(support)) {
    if (error) return <Notice>{error}</Notice>;
    if (busy === 'status')
      return (
        <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
          <Spinner />
          正在检查窗口权限…
        </p>
      );
    const hint = !supported
      ? upgrade
      : !mac
        ? '窗口操作仅支持 macOS。这里仍可编排方案和查看记录。'
        : !support.granted
          ? '请在 Work 的插件权限中统一允许全部 Work 项目使用本机应用测试，随后刷新。'
          : '请在系统设置的「隐私与安全性 → 辅助功能」中允许 Work，然后刷新。';
    return (
      <div className="bg-muted/35 flex items-start gap-2.5 rounded-lg border p-3 text-xs leading-5">
        <LockKeyhole aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
        <div>
          <h3 className="font-medium">{mac ? '需要授权' : '窗口未连接'}</h3>
          <p className="text-muted-foreground">{hint}</p>
        </div>
      </div>
    );
  }
  const windowTitle = target?.view && (target.view.window || '未命名窗口');
  return (
    <section className="min-w-0 space-y-2.5" aria-label="测试目标">
      {error && <Notice>{error}</Notice>}
      <div className="flex min-w-0 items-stretch gap-2">
        <div className="@container/target bg-muted/35 dark:bg-input/30 border-input flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px] sm:gap-3 sm:px-3">
          <h3
            className={cn(
              'text-muted-foreground flex shrink-0 items-center gap-2 text-xs font-medium',
              target && 'max-sm:sr-only',
            )}
          >
            <AppWindow className="size-4" aria-hidden />
            <span className="sr-only sm:not-sr-only">目标窗口</span>
          </h3>
          <span className="bg-border hidden h-4 w-px sm:block" aria-hidden />
          {target ? (
            <>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere @md/target:flex-row @md/target:items-center @md/target:gap-2">
                <span className="min-w-0 font-medium">{target.app}</span>
                {windowTitle && (
                  <>
                    <ChevronRight aria-hidden className="text-muted-foreground hidden size-3.5 shrink-0 @md/target:block" />
                    <span className="text-muted-foreground min-w-0 text-xs sm:text-[13px]">{windowTitle}</span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  variant="ghost-muted"
                  size="toolbar"
                  aria-label="更换应用"
                  title="更换应用"
                  className="max-lg:size-7"
                  disabled={locked}
                  onClick={select}
                >
                  <ArrowLeftRight data-icon="inline-start" />
                  <span className="hidden lg:inline">更换应用</span>
                </Button>
                <IconButton label="解除窗口绑定" disabled={locked} onClick={release}>
                  <X data-icon="inline-end" />
                </IconButton>
              </div>
            </>
          ) : (
            <span className="text-muted-foreground">尚未选择应用</span>
          )}
        </div>
        {target ? (
          <Button
            className="h-auto min-h-10 self-center px-2 py-2 text-xs sm:px-3 sm:text-[13px]"
            variant={target.view ? 'outline' : 'default'}
            disabled={locked}
            onClick={read}
          >
            {busy === 'read' ? (
              <Spinner data-icon="inline-start" />
            ) : target.view ? (
              <RefreshCw data-icon="inline-start" />
            ) : (
              <Scan data-icon="inline-start" />
            )}
            {target.view ? '重新读取' : '读取窗口'}
          </Button>
        ) : (
          <Button className="h-10 self-center text-[13px]" disabled={locked} onClick={select}>
            {busy === 'select' ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}选择应用
          </Button>
        )}
      </div>
      {target && !target.view && (
        <p className="text-muted-foreground flex items-start gap-1.5 text-xs leading-5">
          <LockKeyhole aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          读取会在本页显示窗口标题、控件名称和静态文字，可能包含隐私。请先核对当前窗口。
        </p>
      )}
    </section>
  );
}

const icons = {
  text: FileText,
  fill: TextCursorInput,
  press: MousePointerClick,
  vertical: ArrowUpDown,
  horizontal: ArrowLeftRight,
};

// The picker moves between the sidebar and the editor on resize. Keep its
// filters on resize, then clear them when the window is released or hidden.
export function useControlFilter(view?: View) {
  const [interactive, toggle] = useState(false);
  const [expanded, expand] = useState(true);
  const { query, setQuery, filtered } = useFilter(view?.controls ?? [], (c) => c.name + ' ' + c.role);
  useEffect(() => {
    if (view) return;
    setQuery('');
    toggle(false);
    expand(true);
  }, [view, setQuery]);
  const items = filtered.filter((c) => !interactive || c.kind !== 'text');
  return { view, items, query, setQuery, interactive, toggle, expanded, expand };
}

type PickerProps = { filter: ReturnType<typeof useControlFilter>; add: (v: string) => void; disabled: boolean };
export function WindowControls({ filter, add, disabled }: PickerProps) {
  const { view, items, query, setQuery, interactive, toggle, expanded, expand } = filter;
  if (!view)
    return (
      <section className="space-y-3 pt-1">
        <h2 className="text-muted-foreground px-1.5 text-xs font-medium">窗口控件</h2>
        <Blank icon={<Scan />} title="暂未读取窗口" hint="选择应用并读取窗口后，可在这里搜索控件、添加步骤。" />
      </section>
    );
  return (
    <section className="flex min-w-0 flex-col gap-2 md:min-h-48 md:flex-1">
      <header className="flex flex-wrap items-center gap-1 md:pl-1.5">
        <h2 className="text-muted-foreground mr-auto flex items-center gap-1.5 text-xs font-medium">
          窗口控件
          <Badge variant="secondary" className="px-1.5 tabular-nums">
            {items.length}
          </Badge>
        </h2>
        {!!view.controls.length && (
          <Button
            variant={interactive ? 'secondary' : 'ghost-muted'}
            size="xs"
            aria-pressed={interactive}
            onClick={() => toggle(!interactive)}
          >
            {interactive && <Check data-icon="inline-start" />}仅可操作
          </Button>
        )}
        <Button
          className="md:hidden"
          variant="ghost-muted"
          size="xs"
          aria-expanded={expanded}
          aria-controls="window-controls"
          onClick={() => expand(!expanded)}
        >
          {expanded ? '收起' : '展开'}
          <ChevronDown data-icon="inline-end" className={cn(expanded && 'rotate-180')} />
        </Button>
      </header>
      {view.truncated && <Notice>读取不完整，仅允许检查。请缩小窗口内容后再读取。</Notice>}
      <div
        id="window-controls"
        className={cn('flex min-h-0 min-w-0 flex-col gap-2 md:flex-1', !expanded && 'hidden md:flex')}
      >
        {!!view.controls.length && (
          <SearchBox label="筛选控件" placeholder="搜索名称或类型" value={query} change={setQuery} />
        )}
        {!items.length ? (
          <Blank
            icon={<Search />}
            title={view.controls.length ? '没有匹配的控件' : '没有可访问的控件'}
            hint={
              view.controls.length
                ? '换个关键词或调整筛选条件。'
                : '自绘窗口可能不提供辅助功能信息。请检查窗口状态或更换应用。'
            }
          />
        ) : (
          <ul
            aria-label="窗口控件"
            className="scrollbar-sleek max-h-36 min-h-20 space-y-0.5 overflow-y-auto overscroll-contain md:max-h-none"
          >
            {items.map((c, i) => {
              const Icon = icons[c.kind];
              const problem = !validName(c.name)
                ? '名称含特殊字符，无法加入'
                : targetIssue({ action: actions[c.kind][0]!, name: c.name }, view.controls, view.truncated);
              return (
                <li
                  key={i}
                  className="hover:bg-accent/70 focus-within:bg-accent/70 flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md px-1.5 py-1.5"
                >
                  <Icon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                  <div className="min-w-0 flex-1 wrap-anywhere">
                    <p className="text-[13px] leading-5">{c.name}</p>
                    <p className="text-muted-foreground text-[11px] leading-4">
                      {c.name === c.role && (c.kind === 'horizontal' || c.kind === 'vertical') ? '滚动条' : c.role}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {actions[c.kind].map((action) => (
                      <Button
                        key={action}
                        aria-label={'加入' + verbs[action] + '「' + c.name + '」'}
                        title={problem || '加入' + verbs[action]}
                        disabled={disabled || !!problem}
                        size="xs"
                        variant="ghost-muted"
                        className="hover:bg-background gap-0.5 has-[>svg]:px-1"
                        onClick={() => add(instruction({ action, name: c.name }))}
                      >
                        <Plus data-icon="inline-start" />
                        {verbs[action].replace('滚动', '')}
                      </Button>
                    ))}
                  </div>
                  {problem && !view.truncated && <p className="text-status-warning-text w-full pl-5 text-xs">{problem}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
