import { Check, LockKeyhole, PenLine } from 'lucide-react';
import { useRef, type ReactNode, type Ref } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { isDirty } from './journal.ts';
import type { DiaryProps } from './mount.tsx';

type NoteProps = DiaryProps & { compact?: boolean; inputRef?: Ref<HTMLTextAreaElement> };

type InputProps = NoteProps & { name: 'notes' | 'summary' };

function JournalInput({ journal, state, name, inputRef, compact = false }: InputProps) {
  const composing = useRef(false);
  const summary = name === 'summary';
  const pending = !!state.day && state.pending.has(state.day.date);
  const disabled = state.writing || !!state.loadingDate || (summary && pending);
  return (
    <Textarea
      ref={inputRef}
      id={name}
      value={state.draft[name]}
      rows={3}
      variant={compact ? 'default' : 'plain'}
      disabled={disabled}
      aria-describedby={summary ? 'hint' : 'privacy'}
      className={
        compact
          ? 'min-h-20 resize-y leading-6'
          : 'scrollbar-sleek placeholder:text-muted-foreground field-sizing-content max-h-48 min-h-18 w-full min-w-0 flex-1 resize-none bg-transparent text-sm leading-6 disabled:opacity-50 pointer-fine:hover:resize-y pointer-fine:focus:resize-y @min-[39rem]/journal:max-h-72 @min-[39rem]/journal:min-h-[clamp(7.5rem,17dvh,12rem)]'
      }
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

export function JournalField({ header, footer, ...props }: InputProps & { header: ReactNode; footer: ReactNode }) {
  const { state, name } = props;
  const pending = name === 'summary' && !!state.day && state.pending.has(state.day.date);
  return (
    <Field className="min-w-0" data-disabled={state.writing || pending || !!state.loadingDate}>
      <Card className="ring-border flex-1 gap-3 shadow-xs transition-shadow has-[textarea:focus-visible]:ring-ring has-[textarea:focus-visible]:ring-2 @min-[39rem]/journal:[--card-spacing:--spacing(5)]">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">{header}</CardHeader>
        <CardContent className="flex flex-1">
          <JournalInput {...props} />
        </CardContent>
        <CardFooter className="text-muted-foreground min-h-10 flex-wrap justify-between gap-2 bg-transparent py-2 text-xs @min-[39rem]/journal:min-h-[53px] @min-[39rem]/journal:py-2.5">
          {footer}
        </CardFooter>
      </Card>
    </Field>
  );
}

export function Notes({ journal, state, compact, inputRef }: NoteProps) {
  const label = (
    <FieldLabel htmlFor="notes" className={compact ? undefined : 'text-[15px] font-semibold'}>
      <PenLine className="size-4" aria-hidden />
      手写补充
    </FieldLabel>
  );
  const privacy = (
    <span className="text-muted-foreground inline-flex items-center gap-1 text-xs" id="privacy">
      <LockKeyhole className="size-3" aria-hidden />
      不发送给 AI
    </span>
  );
  if (!compact)
    return (
      <JournalField
        journal={journal}
        state={state}
        inputRef={inputRef}
        name="notes"
        header={label}
        footer={
          <>
            {privacy}
            <span className="tabular-nums">{Array.from(state.draft.notes.trim()).length} 字</span>
          </>
        }
      />
    );
  return (
    <Field data-disabled={state.writing || !!state.loadingDate}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {label}
        {privacy}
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
