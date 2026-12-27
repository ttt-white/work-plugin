import { Check, LockKeyhole, PenLine } from 'lucide-react';
import { useRef, type Ref } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/class-names';
import { isDirty } from './journal.ts';
import type { DiaryProps } from './mount.tsx';

type NoteProps = DiaryProps & { compact?: boolean; inputRef?: Ref<HTMLTextAreaElement> };

export function JournalInput({ journal, state, name, inputRef, compact = false }: NoteProps & { name: 'notes' | 'summary' }) {
  const composing = useRef(false);
  const summary = name === 'summary';
  const pending = !!state.day && state.pending.has(state.day.date);
  const disabled = state.writing || !!state.loadingDate || (summary && pending);
  return (
    <Textarea
      ref={inputRef}
      id={name}
      value={state.draft[name]}
      rows={compact ? 3 : 5}
      disabled={disabled}
      aria-describedby={summary ? 'hint' : 'privacy'}
      className={cn(
        'resize-y leading-6',
        compact ? 'min-h-20' : 'field-sizing-content max-h-80 min-h-24 max-[1140px]:h-24 min-[1140px]:min-h-36',
      )}
      placeholder={
        summary
          ? state.day?.entries.length
            ? '写下工作总结，或根据当天记录生成…'
            : '写下当天的总结…'
          : '记下进展、想法或接下来的安排…'
      }
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        journal.input(name, event.currentTarget.value);
      }}
      onChange={(event) =>
        journal.input(name, event.currentTarget.value, composing.current || (event.nativeEvent as InputEvent).isComposing)
      }
      onBlur={(event) => {
        if (composing.current) {
          composing.current = false;
          journal.input(name, event.currentTarget.value);
        }
      }}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          void journal.save();
        }
      }}
    />
  );
}

export function Notes({ journal, state, compact, inputRef }: NoteProps) {
  return (
    <Field data-disabled={state.writing || !!state.loadingDate}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel htmlFor="notes">
          <PenLine className="size-4" aria-hidden />
          手写补充
        </FieldLabel>
        <span className="text-muted-foreground inline-flex items-center gap-1 text-xs" id="privacy">
          <LockKeyhole className="size-3" aria-hidden />
          不发送给 AI
        </span>
      </div>
      <JournalInput journal={journal} state={state} name="notes" compact={compact} inputRef={inputRef} />
    </Field>
  );
}

export function SaveStatus({ state }: Pick<DiaryProps, 'state'>) {
  if (state.conflict || state.error) return null;
  return (
    <span
      id="status"
      role="status"
      className="text-muted-foreground inline-flex min-w-0 items-center gap-1.5 text-xs wrap-anywhere"
    >
      {state.saving || state.loadingDate ? (
        <Spinner />
      ) : state.status === '已自动保存' ? (
        <Check className="text-status-success size-3.5" aria-hidden />
      ) : null}
      {state.loadingDate ? '读取中…' : state.status}
    </span>
  );
}

export function SaveProblem({ journal, state }: DiaryProps) {
  if (state.conflict)
    return (
      <Alert id="conflict">
        <AlertTitle>日志已在其他窗口更新</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <p>你的输入仍在编辑框中。保存时只会写入你改过的分区。</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={state.writing}
              id="reload"
              onClick={() => void journal.reconcile(false)}
            >
              载入新内容
            </Button>
            <Button size="sm" disabled={state.writing} id="merge" onClick={() => void journal.reconcile(true)}>
              保存我的修改
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    );
  if (!state.error) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription className="wrap-anywhere">
        {state.status}
        {isDirty(state) && (
          <Button id="save" variant="outline" size="sm" disabled={state.saving} onClick={() => void journal.save()}>
            重试保存
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
