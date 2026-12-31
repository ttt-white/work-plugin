import { PanelToolbar, PanelHeading, PanelBody, PanelFooter } from './panel-layout';
import { SearchField } from '@/components/ui/search-field';
import { Alert as WorkAlert, AlertDescription, AlertAction } from '@/components/ui/alert';
import { FieldLabel, FieldSet, FieldLegend } from '@/components/ui/field';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageState } from '@/components/ui/page-state';
import { Button } from '@/components/ui/button';
import { ArrowLeft, RefreshCw, CircleAlert, Star, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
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
export function Busy({ children }: { children: string }) {
  return <PageState state="loading" title={children} compact />;
}
export function Alert({ children, retry, close }: { children: ReactNode; retry?: () => void; close?: () => void }) {
  return (
    <div className="mx-3 my-2 shrink-0">
      <WorkAlert variant="destructive">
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
          <AlertAction className="justify-end">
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
  return (
    <SearchField
      className="flex-1"
      autoFocus={focus}
      maxLength={300}
      autoComplete="off"
      spellCheck={false}
      label={placeholder}
      value={value}
      change={onChange}
    />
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
      <PanelBody className="text-xs leading-5">
        {error ? (
          <PageState state="error" title="连接失败" description={error} />
        ) : (
          <div role="status" className="flex items-center gap-2 text-muted-foreground">
            {connection ? (
              <>
                <span className="size-1.5 rounded-full bg-status-success" />
                已连接 · {sources[connection.source]} · {connection.transport}
              </>
            ) : (
              <>
                <Spinner />
                正在连接
              </>
            )}
          </div>
        )}
        <FieldSet className="gap-2">
          <FieldLegend>配置来源</FieldLegend>
          <RadioGroup
            layout="rows"
            aria-label="配置来源"
            value={choice}
            onValueChange={(id) => {
              if (Object.hasOwn(sources, id)) setChoice(id as Source);
            }}
            className="gap-0 divide-y overflow-hidden rounded-lg border"
          >
            {(Object.keys(sources) as Source[]).map((id) => (
              <FieldLabel className="w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 hover:bg-accent" key={id}>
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
          <Card size="sm">
            <CardHeader><CardTitle>当前连接的更新能力</CardTitle></CardHeader>
            <CardContent className="grid gap-1 text-xs leading-5">
              <p>需求 · {connection.writes.story ? '可编辑草稿' : '只读'}</p>
              <p>Bug · {connection.writes.bug ? '可编辑草稿' : '只读'}</p>
              <p>评论 · {connection.commentDisabledReason || '支持提交'}</p>
              <p className="text-muted-foreground">需求描述仅供预览。保存和评论权限由 TAPD 在提交时校验。</p>
            </CardContent>
          </Card>
        )}
        <p className="text-muted-foreground">
          请在所选来源中配置并启用 <code className="wrap-anywhere">mcp-server-tapd</code>。支持 stdio 和 Streamable
          HTTP。凭据由本机配置提供。
        </p>
        <p className="text-muted-foreground">仅访问 CPS项目汇总。点击确认保存或提交评论才会写入 TAPD。</p>
      </PanelBody>
      <PanelFooter>
        <Button variant="outline" size="sm" type="button" onClick={back}>取消</Button>
        <Button size="sm" type="button" onClick={() => apply(choice)}>
          {connection && choice === source ? '重新连接' : '连接 TAPD'}
        </Button>
      </PanelFooter>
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
