import { useState } from 'react';
import {
  AppWindow,
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  FileText,
  LockKeyhole,
  Monitor,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  TextCursorInput,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { upgrade, type Selection, type Support, type View } from './client.ts';
import { actions, instruction, targetIssue, validName, verbs, type Control } from './plan.ts';
import { Blank, IconButton, Notice, useFilter } from './shared.tsx';

const icons = {
  text: FileText,
  fill: TextCursorInput,
  press: MousePointerClick,
  vertical: ArrowUpDown,
  horizontal: ArrowLeftRight,
};
function Controls({ view, add, disabled }: { view: View; add: (v: string) => void; disabled: boolean }) {
  const [interactive, toggle] = useState(false);
  const [expanded, expand] = useState(true);
  const { query, setQuery, filtered } = useFilter(view.controls, (c) => c.name + ' ' + c.role);
  const items = filtered.filter((c) => !interactive || c.kind !== 'text');
  const invalid = (c: Control) => !validName(c.name);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 border-t pt-4">
      <div className="flex items-center justify-between gap-1">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium">
          窗口控件
          <Badge variant="secondary" className="rounded-md px-1.5 tabular-nums">
            {items.length}
          </Badge>
        </h3>
        <Button
          className="ml-auto md:hidden"
          variant="ghost-muted"
          size="xs"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? '收起' : '展开'}
        </Button>
        <Button
          variant={interactive ? 'secondary' : 'ghost-muted'}
          size="xs"
          aria-pressed={interactive}
          onClick={() => toggle(!interactive)}
        >
          {interactive && <Check data-icon="inline-start" />}仅可操作
        </Button>
      </div>
      {view.truncated && <Notice>读取不完整，仅允许检查。请缩小窗口内容后再读取。</Notice>}
      <div className={cn('min-w-0 space-y-2', !expanded && 'hidden md:block')}>
        {view.controls.length > 0 && (
          <div className="relative">
            <Search aria-hidden className="text-muted-foreground absolute top-2 left-2 size-3.5" />
            <Input
              density="compact"
              inset="leadingIcon"
              aria-label="筛选控件"
              placeholder="搜索名称或类型"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
        {!items.length ? (
          <Blank
            icon={<Search />}
            title={view.controls.length ? '没有匹配的控件' : '没有可访问的控件'}
            hint={
              view.controls.length ? '换个关键词或调整筛选条件。' : '自绘窗口可能不提供辅助功能信息。请检查窗口状态或更换应用。'
            }
          />
        ) : (
          <ul aria-label="窗口控件" className="scrollbar-sleek -mx-1 max-h-48 min-h-28 divide-y overflow-y-auto sm:max-h-[55dvh]">
            {items.map((c, i) => {
              const Icon = icons[c.kind];
              const problem = invalid(c)
                ? '名称含特殊字符，无法加入'
                : targetIssue({ action: actions[c.kind][0]!, name: c.name }, view.controls, view.truncated);
              return (
                <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 py-2.5">
                  <Icon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                  <div className="min-w-24 flex-1 text-[13px] wrap-anywhere">
                    <p>{c.name}</p>
                    <p className="text-muted-foreground text-xs">
                      {c.name === c.role && (c.kind === 'horizontal' || c.kind === 'vertical') ? '滚动条' : c.role}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {actions[c.kind].map((action) => (
                      <Button
                        key={action}
                        aria-label={'加入' + verbs[action] + '「' + c.name + '」'}
                        title={problem || '加入' + verbs[action]}
                        disabled={disabled || !!problem}
                        size="xs"
                        variant="outline"
                        className="gap-0.5 px-1.5"
                        onClick={() => add(instruction({ action, name: c.name }))}
                      >
                        <Plus data-icon="inline-start" />
                        {verbs[action].replace('滚动', '')}
                      </Button>
                    ))}
                  </div>
                  {problem && !view.truncated && <p className="text-status-warning-text w-full text-xs">{problem}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
export type Target = Selection & { view?: View };
export type TargetProps = {
  support?: Support;
  busy: string;
  locked: boolean;
  full: boolean;
  target?: Target;
  error: string;
  supported: boolean;
  select: () => void;
  read: () => void;
  release: () => void;
  refresh: () => void;
  add: (v: string) => void;
};
export function TargetPane({
  support,
  busy,
  locked,
  full,
  target,
  error,
  supported,
  select,
  read,
  release,
  refresh,
  add,
}: TargetProps) {
  const mac = support?.supported && support.platform === 'darwin';
  const ready = mac && support.granted && support.authorized;
  const hint = !supported
    ? upgrade
    : !support
      ? '检查 Work 和系统授权后，选择正在运行的应用。'
      : !mac
        ? '窗口操作仅支持 macOS。这里仍可编排方案和查看记录。'
        : !support.granted
          ? '请在 Work 的插件权限中允许当前项目使用本机应用测试，随后刷新。'
          : !support.authorized
            ? '请在系统设置的「隐私与安全性 → 辅助功能」中允许 Work，然后刷新。'
            : '选择正在运行的应用，再读取需要测试的窗口。';
  return (
    <aside className="flex min-w-0 flex-col gap-4" aria-label="测试目标">
      <header className="flex min-h-7 items-center gap-2">
        <h2 className="mr-auto flex items-center gap-2 font-semibold">
          <AppWindow className="size-4" aria-hidden />
          目标窗口
        </h2>
        {support && (
          <span
            className={cn('flex items-center gap-1 text-xs', ready ? 'text-status-success' : 'text-muted-foreground')}
            title={support.version}
          >
            {ready ? <Check className="size-3.5" aria-hidden /> : <LockKeyhole className="size-3" aria-hidden />}
            {ready ? '已授权' : mac ? '未授权' : '仅编辑'}
          </span>
        )}
        <IconButton label="刷新支持情况" disabled={locked} onClick={refresh}>
          {busy === 'status' ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
        </IconButton>
      </header>
      {error && <Notice>{error}</Notice>}
      {target ? (
        <>
          <section className="space-y-3 rounded-xl border p-3">
            <div className="flex items-start gap-2">
              <Monitor className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1 wrap-anywhere">
                <p className="font-medium">{target.app}</p>
                {target.view && <p className="text-muted-foreground mt-1 text-xs">{target.view.window || '未命名窗口'}</p>}
              </div>
              <IconButton disabled={locked} label="解除窗口绑定" size="icon-xs" onClick={release}>
                <X data-icon="inline-end" />
              </IconButton>
            </div>
            {!target.view && (
              <p className="text-muted-foreground text-xs leading-5">
                读取会在本页显示窗口标题、控件名称和静态文字，可能包含隐私。请先核对当前窗口。
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="toolbar" variant="outline" disabled={locked || !ready} onClick={read}>
                {busy === 'read' ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
                {target.view ? '重新读取' : '读取窗口'}
              </Button>
              <Button size="toolbar" variant="ghost-muted" disabled={locked} onClick={select}>
                更换应用
              </Button>
            </div>
          </section>
          {target.view && <Controls view={target.view} disabled={locked || full} add={add} />}
        </>
      ) : (
        <section className="bg-muted/30 flex flex-col items-center gap-2.5 rounded-xl border border-dashed px-4 py-5 text-center sm:py-8">
          <div className="bg-background grid size-10 place-items-center rounded-xl border shadow-xs">
            <Monitor className="text-muted-foreground size-5" aria-hidden />
          </div>
          <h3 className="text-[13px] font-medium">{ready ? '尚未选择应用' : support && mac ? '需要授权' : '窗口未连接'}</h3>
          <p className="text-muted-foreground max-w-72 text-xs leading-5 text-pretty">{hint}</p>
          {ready && (
            <Button size="sm" className="mt-1" disabled={locked} variant="outline" onClick={select}>
              {busy === 'select' ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}选择应用
            </Button>
          )}
        </section>
      )}
      {!target?.view && (
        <p className="text-muted-foreground flex items-start gap-2 text-xs leading-5">
          <LockKeyhole aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          仅显示选定窗口的控件名称和静态文字。
        </p>
      )}
    </aside>
  );
}
