import { useState, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Copy, Send } from 'lucide-react';
import { api } from './bridge.ts';
export function Warning({ text }: { text: string }) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="wrap-anywhere">{text}</AlertDescription>
    </Alert>
  );
}
export type ReviewEdits = Map<string, { base: string; value: string }>;
export function Review({
  generated,
  demo,
  memory,
  check,
  stale = false,
}: {
  generated: string;
  demo: boolean;
  memory?: { key: string; edits: ReviewEdits };
  check?: () => Promise<boolean>;
  stale?: boolean;
}) {
  const [edit, setEdit] = useState(() => memory?.edits.get(memory.key) ?? null);
  function set(next: typeof edit) {
    setEdit(next);
    if (!memory) return;
    if (next) memory.edits.set(memory.key, next);
    else memory.edits.delete(memory.key);
  }
  const [busy, wait] = useState(false),
    [message, notify] = useState(''),
    [confirm, ask] = useState(false);
  const input = edit?.value ?? generated;
  const ref = useRef<HTMLTextAreaElement>(null);
  const size = new TextEncoder().encode(input).length;
  const changed = edit && edit.base !== generated;
  const can = api.host.has('task.openDraft') || api.host.has('work.openTask');
  async function open() {
    wait(true);
    notify('');
    try {
      if (check && (!(await check()) || !ref.current)) {
        notify('项目状态已变化，请保留草稿并重新读取。');
        return;
      }
      const result = api.host.has('task.openDraft')
        ? await api.host.call('task.openDraft', { taskId: 'review', input })
        : await api.host.call('work.openTask', { command: 'review', input, destination: 'workbench' });
      if (!result?.opened) throw Error();
      notify('已打开 Work 审阅。');
    } catch {
      notify('未能打开审阅，请检查授权或复制草稿。');
    } finally {
      wait(false);
    }
  }
  return (
    <Card className="min-w-0 gap-3 py-4">
      <CardHeader className="flex flex-wrap items-center justify-between px-4">
        <CardTitle className="text-sm">任务草稿</CardTitle>
        <span className="text-muted-foreground text-xs">{size.toLocaleString()} / 65,536 字节</span>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-3 px-4">
        {edit && (
          <div className="bg-muted flex flex-wrap items-center gap-2 rounded-md p-2 text-xs">
            <span className="flex-1">{changed ? '来源已变，保留了手改内容。' : '已手动编辑'}</span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                if (confirm) set(null);
                ask(!confirm);
                notify('');
              }}
            >
              {confirm ? '确认替换' : '重新生成'}
            </Button>
            {confirm && (
              <Button variant="ghost" size="xs" onClick={() => ask(false)}>
                取消
              </Button>
            )}
          </div>
        )}
        <Textarea
          aria-label="任务草稿"
          className="h-72 min-h-48 resize-y text-sm leading-6"
          ref={ref}
          value={input}
          disabled={busy}
          onChange={(e) => {
            set(e.target.value === generated ? null : { base: edit?.base ?? generated, value: e.target.value });
            ask(false);
            notify('');
          }}
        />
        <p className="text-muted-foreground text-xs leading-5">
          {demo ? '离线示例仅供预览。' : '请核对敏感信息。仅在确认后打开 Work 审阅。'}关闭页面后不保留草稿。
        </p>
        {size > 65536 && <Warning text="超过 64 KiB，请缩短草稿。" />}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              ref.current?.focus();
              ref.current?.select();
              notify('已选中，请按 ⌘C 或 Ctrl+C 复制。');
            }}
          >
            <Copy data-icon="inline-start" />
            选择全文
          </Button>
          {!demo && can && (
            <Button
              size="sm"
              disabled={busy || stale || !!changed || size > 65536 || !input.trim() || input.includes('\0')}
              onClick={() => void open()}
            >
              <Send data-icon="inline-start" />
              {busy ? '正在核对' : '交给 Work 审阅'}
            </Button>
          )}
        </div>
        <span role="status" className="text-xs">
          {message}
        </span>
      </CardContent>
    </Card>
  );
}
