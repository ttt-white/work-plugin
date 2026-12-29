import { ActionPopover } from '@/components/ui/action-popover';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Bookmark, Check, Play, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import type { Build, Draft, Preset, Summary, Ticket } from '../shared/builds.ts';
import { request, message } from './bridge.ts';
import { Problem } from './common.tsx';

export function Details({ info, children }: { info: Summary; children?: ReactNode }) {
  return (
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 pointer-fine:gap-x-3 gap-y-2.5 text-[13px] leading-5 wrap-anywhere [&>dt]:text-muted-foreground">
      {children}
      {info.branch && (
        <>
          <dt>构建分支</dt>
          <dd className="font-mono">{info.branch}</dd>
        </>
      )}
      {info.tag && (
        <>
          <dt>镜像标签</dt>
          <dd className="font-mono">{info.tag}</dd>
        </>
      )}
      {!!info.components.length && (
        <>
          <dt>构建组件</dt>
          <dd>{info.components.join('、')}</dd>
        </>
      )}
      <dt>部署影响</dt>
      <dd className={info.deploy ? 'text-status-warning-text font-medium' : ''}>{info.impact}</dd>
    </dl>
  );
}
export function ConfirmBuild({
  ticket,
  close,
  started,
  restore,
}: {
  restore: () => void;
  ticket: Ticket;
  close: () => void;
  started: (value: Build) => void;
}) {
  const [busy, setBusy] = useState(false),
    [failure, fail] = useState(''),
    [accepted, accept] = useState(false),
    [previousChecked, checkPrevious] = useState(false),
    [expired, expire] = useState(false);
  const sent = useRef(false);
  useEffect(() => {
    const timeout = setTimeout(() => expire(true), Math.max(0, ticket.expires - Date.now()));
    return () => clearTimeout(timeout);
  }, [ticket]);
  async function submit() {
    if (sent.current || expired || (!!ticket.previous && !previousChecked) || (ticket.deploy && !accepted)) return;
    sent.current = true;
    setBusy(true);
    try {
      started(
        await request('start', { id: ticket.id, confirmed: true, ...(ticket.previous && { previousChecked: true }) }),
      );
    } catch (e) {
      fail(message(e));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent
        className="max-w-xl gap-4 pointer-fine:gap-3 p-4 sm:p-6"
        showClose={!busy}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          restore();
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-6 text-base font-semibold">核对构建内容</DialogTitle>
          <DialogDescription className="text-muted-foreground text-xs leading-5">
            {ticket.source === '示例' ? '本次仅模拟调用 ' : '将通过 ' + ticket.source + ' 的 masterlink-ops 调用 '}
            <code className="wrap-anywhere">
              {ticket.target.kind === 'project' ? 'trigger_build' : 'trigger_dev_build'}
            </code>
            。
          </DialogDescription>
        </DialogHeader>
        <Details info={ticket}>
          <dt>{ticket.target.kind === 'project' ? '项目' : '产品'}</dt>
          <dd className="font-medium">
            {ticket.title}
            {ticket.job !== ticket.target.key && ' · ' + ticket.target.key}
          </dd>
          <dt>流水线</dt>
          <dd className="font-mono">{ticket.job}</dd>
        </Details>
        {ticket.images.length > 0 && (
          <div className="grid min-w-0 gap-1 text-xs">
            <h3 className="font-medium">目标镜像</h3>
            {ticket.images.map((v) => (
              <code className="text-muted-foreground wrap-anywhere" key={v}>
                {v}
              </code>
            ))}
          </div>
        )}
        <div className="grid min-w-0 gap-2">
          <h3 className="text-xs font-medium">本次提交参数</h3>
          <pre className="bg-muted min-w-0 rounded-lg p-3 text-xs leading-5 wrap-anywhere whitespace-pre-wrap">
            {Object.entries(ticket.params)
              .map(([key, value]) => key + '=' + String(value))
              .join('\n') || '使用流水线默认参数'}
          </pre>
        </div>
        {ticket.previous && (
          <Alert className="text-status-warning-text">
            <AlertTriangle />
            <AlertDescription>
              <FieldLabel className="cursor-pointer items-start text-[13px] leading-5">
                <Checkbox
                  className="mt-0.5"
                  disabled={busy}
                  checked={previousChecked}
                  onCheckedChange={(v) => checkPrevious(v === true)}
                />
                我已在 Jenkins 核对之前的 {ticket.previous.length} 次请求均未执行，确认重新提交
              </FieldLabel>
            </AlertDescription>
          </Alert>
        )}
        {ticket.deploy && (
          <Alert className="text-status-warning-text">
            <AlertTriangle />
            <AlertDescription>
              <FieldLabel className="cursor-pointer items-start text-[13px] leading-5">
                <Checkbox
                  className="mt-0.5"
                  disabled={busy}
                  checked={accepted}
                  onCheckedChange={(v) => accept(v === true)}
                />
                已核对部署范围，了解服务可能短暂中断
              </FieldLabel>
            </AlertDescription>
          </Alert>
        )}
        {(failure || (expired && !busy)) && <Problem text={failure || '确认已过期，请返回重新预览。'} />}
        <DialogFooter className="flex-wrap">
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            {failure || expired ? '返回' : '取消'}
          </Button>
          <Button
            size="sm"
            disabled={
              busy || !!failure || expired || (!!ticket.previous && !previousChecked) || (ticket.deploy && !accepted)
            }
            onClick={() => void submit()}
          >
            {busy ? <Spinner /> : <Play data-icon="inline-start" />}
            {busy ? '正在提交' : ticket.deploy ? '确认执行' : '确认构建'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export function PresetDialog({
  current,
  draft,
  title,
  remove,
  close,
  saved,
  restore,
}: {
  restore: () => void;
  current?: Preset;
  draft: Draft;
  title: string;
  remove: boolean;
  close: () => void;
  saved: (preset?: Preset) => void;
}) {
  const [name, setName] = useState(current?.name ?? title.slice(0, 50)),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(asNew = false) {
    if (busy || (!remove && !name.trim())) return;
    fail('');
    setBusy(true);
    try {
      if (remove && current) {
        await request('remove', { id: current.id });
        saved();
      } else
        saved(await request('save', { ...draft, name: name.trim(), ...(!asNew && current ? { id: current.id } : {}) }));
    } catch (e) {
      fail(message(e));
      setBusy(false);
    }
  }
  const body = <>
        {!remove && (
          <div className="grid gap-2">
            <FieldLabel htmlFor="preset-name">流水线名称</FieldLabel>
            <Input
              id="preset-name"
              value={name}
              disabled={busy}
              maxLength={50}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submit();
              }}
            />
          </div>
        )}
        {error && <Problem text={error} />}
        <DialogFooter className="flex-wrap">
          <Button disabled={busy} size="sm" variant="outline" onClick={close}>
            取消
          </Button>
          {current && !remove && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !name.trim() || name.trim() === current.name}
              onClick={() => void submit(true)}
            >
              <Bookmark data-icon="inline-start" />
              另存
            </Button>
          )}
          <Button
            disabled={busy || !name.trim()}
            size="sm"
            variant={remove ? 'destructive' : 'default'}
            onClick={() => void submit()}
          >
            {busy ? <Spinner /> : remove ? <Trash2 data-icon="inline-start" /> : <Check data-icon="inline-start" />}
            {remove ? '确认移除' : '保存'}
          </Button>
        </DialogFooter>
  </>;
  if (!remove) return <ActionPopover title={current ? '编辑常用流水线' : '保存为常用'} description={'将 ' + draft.target.key + ' 的构建参数保存到 Work 私有存储。每次执行仍需确认。'} close={close} locked={busy} restore={restore}>{body}</ActionPopover>;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent
        className="max-w-md p-4 sm:p-6"
        showClose={!busy}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          restore();
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-6 font-semibold">
            {remove ? '移除常用流水线' : current ? '编辑常用流水线' : '保存为常用'}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground text-[13px] leading-5 wrap-anywhere">
            {remove
              ? '移除「' + current?.name + '」会删除本地配置。Jenkins 和执行记录不受影响。'
              : '将 ' + draft.target.key + ' 的构建参数保存到 Work 私有存储。每次执行仍需确认。'}
          </DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}
