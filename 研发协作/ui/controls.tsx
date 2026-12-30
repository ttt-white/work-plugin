import { PanelToolbar, PanelHeading } from './panel-layout';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupButton } from '@/components/ui/input-group';
import { Alert as WorkAlert, AlertDescription, AlertAction } from '@/components/ui/alert';
import { FieldLabel, FieldSet, FieldLegend } from '@/components/ui/field';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';
import { Button } from '@/components/ui/button';
import { ArrowLeft, RefreshCw, CircleAlert, CircleDashed, Search, Star, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import tapdIcon from '../src/assets/icon.png?inline';
import { sources, type Connection, type Source } from '../shared/protocol.ts';

export function RefreshButton({
  label,
  refresh,
  loading = false,
  disabled = false,
  stamp,
}: {
  label: string;
  refresh: () => void;
  loading?: boolean;
  disabled?: boolean;
  stamp?: number;
}) {
  const title = stamp ? label + ' · 上次更新 ' + new Date(stamp).toLocaleString('zh-CN') : label;
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="icon-toolbar"
      aria-label={label}
      title={title}
      disabled={disabled || loading}
      onClick={refresh}
    >
      <RefreshCw data-icon="inline-start" className={loading ? 'motion-safe:animate-spin' : undefined} />
    </Button>
  );
}
export function Mark() {
  return <img src={tapdIcon} alt="" data-brand="tapd" draggable={false} className="size-5 shrink-0" />;
}

export function Header({ title, back, children }: { title: string; back: () => void; children?: ReactNode }) {
  return (
    <PanelToolbar className="flex-nowrap">
      <Button
        type="button"
        autoFocus
        variant="ghost-muted"
        size="icon-toolbar"
        aria-label="返回"
        title="返回"
        onClick={back}
      >
        <ArrowLeft data-icon="inline-start" />
      </Button>
      <PanelHeading as="h2" className="truncate">{title}</PanelHeading>
      {children}
    </PanelToolbar>
  );
}
export function Busy({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 px-2 py-8 text-xs text-muted-foreground">
      <Spinner />
      {children}
    </div>
  );
}
export function Alert({ children, retry, close }: { children: ReactNode; retry?: () => void; close?: () => void }) {
  return (
    <div className="mx-3 my-2 shrink-0">
      <WorkAlert>
        <CircleAlert />
        <AlertDescription className="min-w-0 wrap-anywhere">
          {children}
          {retry && (
            <Button variant="link" size="xs" onClick={retry}>
              重试
            </Button>
          )}
        </AlertDescription>
        {close && (
          <AlertAction>
            <Button variant="ghost-muted" size="icon-xs" aria-label="关闭提示" onClick={close}>
              <X data-icon="inline-start" />
            </Button>
          </AlertAction>
        )}
      </WorkAlert>
    </div>
  );
}
export function StarButton({
  checked,
  disabled,
  onClick,
}: {
  checked: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const label = checked ? '取消收藏' : '收藏工单';
  return (
    <Button
      type="button"
      aria-label={label}
      title={label}
      variant="ghost-muted"
      size="icon-toolbar"
      className="aria-pressed:text-status-warning-text"
      aria-pressed={checked}
      disabled={disabled}
      onClick={onClick}
    >
      <Star data-icon="inline-start" className={checked ? 'fill-current' : ''} />
    </Button>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder,
  focus = false,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  focus?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <InputGroup className="min-w-0 flex-1">
      <InputGroupAddon align="inline-start">
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        ref={input}
        autoFocus={focus}
        className="h-full"
        maxLength={300}
        autoComplete="off"
        spellCheck={false}
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value && !e.nativeEvent.isComposing) {
            e.stopPropagation();
            onChange('');
          }
        }}
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-xs"
            aria-label="清空搜索"
            onClick={() => {
              onChange('');
              input.current?.focus();
            }}
          >
            <X data-icon="inline-start" className="size-3.5" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
const paths: Record<Source, string> = {
  auto: '依次查找独立配置、Codex、Pi 和系统环境变量，使用首个有效配置。',
  file: '~/.config/tapd/mcp.json',
  codex: '~/.codex/config.toml',
  pi: '~/.pi/agent/mcp.json',
  environment: 'TAPD_ACCESS_TOKEN',
};
export function Settings({
  source,
  connection,
  error,
  apply,
  back,
}: {
  source: Source;
  connection?: Connection;
  error?: string;
  apply: (value: Source) => void;
  back: () => void;
}) {
  const [choice, setChoice] = useState(source);
  return (
    <>
      <Header title="MCP 连接" back={back} />
      <section className="scroll pb-4 text-xs leading-5">
        {error ? (
          <Alert>{error}</Alert>
        ) : (
          <div className="flex items-center gap-2 px-3.5 py-3 text-muted-foreground">
            {connection ? (
              <>
                <span className="size-1.5 rounded-full bg-status-success" />
                已连接 · {sources[connection.source]} · {connection.transport}
              </>
            ) : (
              <>
                <CircleDashed className="size-3.5 motion-safe:animate-spin" />
                正在连接
              </>
            )}
          </div>
        )}
        <FieldSet className="mx-3 gap-2">
          <FieldLegend>配置来源</FieldLegend>
          <RadioGroup
            layout="rows"
            aria-label="配置来源"
            value={choice}
            onValueChange={(id) => {
              if (Object.hasOwn(sources, id)) setChoice(id as Source);
            }}
            className="divide-y rounded-lg border"
          >
            {(Object.keys(sources) as Source[]).map((id) => (
              <FieldLabel className="cursor-pointer items-start gap-2.5 px-3 py-2.5 hover:bg-accent" key={id}>
                <RadioGroupItem value={id} aria-label={sources[id]} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{sources[id]}</span>
                  <span className="block text-xs leading-5 wrap-anywhere text-muted-foreground">{paths[id]}</span>
                </span>
              </FieldLabel>
            ))}
          </RadioGroup>
        </FieldSet>
        {connection && (
          <div className="mx-3 mt-3 rounded-lg border border-border p-3">
            <h3 className="mb-1 font-semibold">当前连接的更新能力</h3>需求 ·{' '}
            {connection.writes.story ? '可编辑草稿' : '只读'}　Bug · {connection.writes.bug ? '可编辑草稿' : '只读'}
            <p className="mt-1">评论 · {connection.commentDisabledReason || '支持提交'}</p>
            <p className="mt-1 text-muted-foreground">需求描述仅供预览。保存和评论权限由 TAPD 在提交时校验。</p>
          </div>
        )}
        <div className="flex flex-col gap-3 px-3 pt-3">
          <p className="text-muted-foreground">
            请在所选来源中配置并启用 <code className="wrap-anywhere">mcp-server-tapd</code>。支持 stdio 和 Streamable
            HTTP。凭据由本机配置提供。
          </p>
          <Button size="sm" className="w-full" type="button" onClick={() => apply(choice)}>
            {connection && choice === source ? '重新连接' : '连接 TAPD'}
          </Button>
          <p className="text-[11px] leading-4.5 text-muted-foreground">
            仅访问 CPS项目汇总。点击确认保存或提交评论才会写入 TAPD。
          </p>
        </div>
      </section>
    </>
  );
}

export function useEscape(back: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !e.defaultPrevented) back();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [back]);
}
