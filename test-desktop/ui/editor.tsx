import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpenText,
  Check,
  ChevronRight,
  ClipboardPaste,
  CornerDownLeft,
  FilePlus2,
  GripVertical,
  ListOrdered,
  Pencil,
  Redo2,
  Save,
  Text,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/class-names';
import type { Scheme } from './client.ts';
import { actionIcons, IconButton, Modal, Notice, Steps } from './shared.tsx';
import { append, changeRow, parsePlan, sample, verbs, type Issue, type Plan } from './plan.ts';

export type EditorHandle = { focusLine: (line: number, fill?: boolean) => void; append: (text: string) => void };
export function useDraft() {
  const [current, set] = useState({ text: '', past: [] as string[], future: [] as string[] });
  const [scheme, setScheme] = useState<Scheme>();
  const plan = useMemo(() => parsePlan(current.text), [current.text]);
  const dirty = scheme
    ? !!plan.issues.some((i) => !i.missing) ||
      JSON.stringify(plan.steps.map(({ name, action }) => ({ action, name }))) !== JSON.stringify(scheme.steps)
    : !!current.text.trim();
  function change(text: string) {
    set((old) => (old.text === text ? old : { text, past: [...old.past.slice(-39), old.text], future: [] }));
  }
  function replace(text: string, next?: Scheme) {
    set({ text, past: [], future: [] });
    setScheme(next);
  }
  function undo() {
    set((old) =>
      old.past.length ? { text: old.past.at(-1)!, past: old.past.slice(0, -1), future: [old.text, ...old.future] } : old,
    );
  }
  function redo() {
    set((old) =>
      old.future.length ? { text: old.future[0]!, past: [...old.past, old.text], future: old.future.slice(1) } : old,
    );
  }
  return {
    plan,
    text: current.text,
    change,
    replace,
    undo,
    redo,
    canUndo: !!current.past.length,
    canRedo: !!current.future.length,
    dirty,
    scheme,
    setScheme,
  };
}
export type Draft = ReturnType<typeof useDraft>;

type EditorProps = {
  ref?: Ref<EditorHandle>;
  draft: Draft;
  locked: boolean;
  blocked: Issue[];
  save?: () => void;
  reset: () => void;
  importText?: () => Promise<string>;
  review?: () => void;
  hint: string;
  running?: boolean;
};
export function Editor({ ref, draft, locked, blocked, save, reset, importText, review, hint, running }: EditorProps) {
  const { plan, text, scheme, change } = draft;
  const [mode, setMode] = useState<'text' | 'list'>('text');
  const [modal, open] = useState<'sample' | 'import'>();
  const input = useRef<HTMLTextAreaElement>(null);
  const errors = [...plan.issues, ...blocked];
  const valid = !!plan.count && !plan.issues.some((i) => !i.missing);
  const [selection, select] = useState<{ line: number; fill: boolean }>();
  function focusLine(line: number, fill = false) {
    setMode('text');
    select({ line, fill });
  }
  // Position the caret in the same commit that inserts the empty quotes.
  // Waiting for an animation frame can put fast IME input after the last quote.
  useLayoutEffect(() => {
    const field = input.current;
    if (!field || !selection) return;
    const { line, fill } = selection;
    field.focus();
    if (!line) {
      field.setSelectionRange(field.value.length, field.value.length);
      field.scrollTop = field.scrollHeight;
      return;
    }
    const lines = field.value.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0);
    const row = lines[line - 1] ?? '';
    const insertion = start + row.lastIndexOf('「」') + 1;
    if (fill && row.includes('「」')) field.setSelectionRange(insertion, insertion);
    else field.setSelectionRange(start, start + row.length);
    field.scrollTop = Math.max(0, (line - 2) * 28);
  }, [selection]);
  function add(value: string) {
    const next = append(text, value);
    change(next);
    if (value.endsWith('填写「」')) focusLine(next.split('\n').length, true);
    else if (mode === 'text') focusLine(0);
  }
  useImperativeHandle(ref, () => ({ focusLine, append: add }));
  const list = mode === 'list' && valid;
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="步骤编辑器">
      <header className="flex min-h-7 flex-wrap items-center gap-2">
        <h2 className="flex min-w-0 items-center gap-2 font-semibold">
          <ListOrdered aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{scheme?.name ?? '测试步骤'}</span>
        </h2>
        {scheme && <Badge variant="secondary">v{scheme.revision}</Badge>}
        <span className="text-muted-foreground mr-auto text-xs">{draft.dirty ? '未保存' : scheme ? '已保存' : ''}</span>
        <div className="flex items-center gap-1">
          {(scheme || plan.count > 0) && (
            <IconButton label="新建方案" onClick={reset} disabled={locked}>
              <FilePlus2 data-icon="inline-start" />
            </IconButton>
          )}
          {save && (
            <Button variant="outline" size="toolbar" disabled={locked || !valid} onClick={save}>
              <Save data-icon="inline-start" />
              保存方案
            </Button>
          )}
        </div>
      </header>
      <div className="bg-card overflow-hidden rounded-xl border shadow-xs">
        <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-2 py-1.5">
          <div className="flex items-center gap-0.5" role="group" aria-label="编辑方式">
            <Button
              aria-pressed={!list}
              size="toolbar"
              variant={list ? 'ghost-muted' : 'outline'}
              onClick={() => setMode('text')}
            >
              <Text data-icon="inline-start" />
              文本
            </Button>
            <Button
              aria-pressed={list}
              size="toolbar"
              variant={list ? 'outline' : 'ghost-muted'}
              disabled={!valid}
              onClick={() => setMode('list')}
            >
              <GripVertical data-icon="inline-start" />
              排序
            </Button>
          </div>
          <div className="flex items-center gap-0.5">
            <IconButton label="撤回" disabled={locked || !draft.canUndo} onClick={draft.undo}>
              <Undo2 data-icon="inline-start" />
            </IconButton>
            <IconButton label="重做" disabled={locked || !draft.canRedo} onClick={draft.redo}>
              <Redo2 data-icon="inline-start" />
            </IconButton>
            <span className="bg-border mx-1 h-3.5 w-px" aria-hidden />
            <Button variant="ghost-muted" size="toolbar" disabled={locked} onClick={() => open('import')}>
              <ClipboardPaste data-icon="inline-start" />
              导入草稿
            </Button>
          </div>
        </div>
        {list ? (
          <ol aria-label="调整步骤顺序" className="scrollbar-sleek max-h-[50dvh] min-h-60 divide-y overflow-y-auto px-3 py-1">
            {plan.steps.map((step, index) => {
              const Icon = actionIcons[step.action];
              const n = '第 ' + (index + 1) + ' 步';
              return (
                <li key={step.line} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px]">
                  <span className="text-muted-foreground w-4 text-center text-xs tabular-nums">{index + 1}</span>
                  <Icon aria-hidden className="text-muted-foreground size-3.5" />
                  <span className="min-w-24 flex-1 wrap-anywhere">
                    {verbs[step.action]}
                    {step.name && '「' + step.name + '」'}
                    {step.action === 'fill' && (
                      <span className="text-muted-foreground ml-1 text-xs">
                        {step.value ? Array.from(step.value).length + ' 字' : '待填写'}
                      </span>
                    )}
                  </span>
                  <div className="ml-auto flex gap-0.5">
                    <IconButton label={'编辑' + n} disabled={locked} size="icon-xs" onClick={() => focusLine(step.line, true)}>
                      <Pencil data-icon="inline-start" />
                    </IconButton>
                    <IconButton
                      label={'上移' + n}
                      disabled={locked || !index}
                      size="icon-xs"
                      onClick={() => change(changeRow(text, step.line, 'up'))}
                    >
                      <ArrowUp data-icon="inline-start" />
                    </IconButton>
                    <IconButton
                      label={'下移' + n}
                      disabled={locked || index === plan.count - 1}
                      size="icon-xs"
                      onClick={() => change(changeRow(text, step.line, 'down'))}
                    >
                      <ArrowDown data-icon="inline-start" />
                    </IconButton>
                    <IconButton
                      label={'删除' + n}
                      disabled={locked}
                      size="icon-xs"
                      onClick={() => change(changeRow(text, step.line, 'delete'))}
                    >
                      <Trash2 data-icon="inline-start" />
                    </IconButton>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <Field className="gap-0">
            <FieldLabel htmlFor="steps" className="sr-only">
              中文步骤
            </FieldLabel>
            <Textarea
              id="steps"
              ref={input}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              aria-invalid={!!plan.issues.length}
              aria-describedby="step-tip"
              value={text}
              disabled={locked}
              className="min-h-52 resize-y rounded-none border-0 px-4 py-3 text-sm leading-7 shadow-none focus-visible:ring-1 focus-visible:ring-inset sm:min-h-64 dark:bg-transparent"
              rows={9}
              placeholder={
                '每行写一步，或从窗口控件添加。\n\n在「测试名称」填写「样例」\n向下滚动「纵向滚动条」\n向右滚动「横向滚动条」\n点击「提交测试」\n检查「操作通过」'
              }
              onChange={(e) => {
                setMode('text');
                change(e.target.value);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !e.repeat && save) {
                  e.preventDefault();
                  if (valid && !locked) save();
                }
              }}
            />
          </Field>
        )}
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t py-1.5 pr-3 pl-1.5 text-xs">
          <Button variant="ghost-muted" size="toolbar" onClick={() => open('sample')}>
            <BookOpenText data-icon="inline-start" />
            语法与示例
          </Button>
          <div className="flex items-center gap-3" role="status">
            {!!plan.count && !errors.length && (
              <span className="text-status-success inline-flex items-center gap-1">
                <Check className="size-3" aria-hidden />
                格式正确
              </span>
            )}
            <span className={cn('tabular-nums', plan.count > 40 && 'text-destructive')}>{plan.count} / 40 步</span>
          </div>
        </div>
      </div>
      {errors.length > 0 && (
        <ul className="scrollbar-sleek max-h-32 space-y-1 overflow-y-auto" aria-label="待修正的问题">
          {errors.map((issue, index) => (
            <li key={index}>
              <Button
                variant="ghost"
                size="toolbar"
                className={cn(
                  'h-auto max-w-full justify-start py-1 text-left whitespace-normal',
                  issue.missing ? 'text-status-warning-text' : 'text-destructive',
                )}
                onClick={() => focusLine(issue.line, issue.missing)}
                disabled={locked}
              >
                第 {issue.line} 行 · {issue.message}
                <ChevronRight data-icon="inline-end" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <p id="step-tip" className="text-muted-foreground min-w-32 flex-1 text-xs leading-5">
          {hint}
        </p>
        {!plan.count && (
          <Button variant="outline" size="sm" disabled={locked} onClick={() => add(sample)}>
            <CornerDownLeft data-icon="inline-start" />
            插入示例
          </Button>
        )}
        {review && !running && (
          <Button size="sm" disabled={locked || !valid || !!errors.length || !!hint} onClick={review}>
            审阅运行
            <ArrowUpRight data-icon="inline-end" />
          </Button>
        )}
      </div>
      {modal === 'sample' && (
        <Modal
          title="中文步骤示例"
          close={() => open(undefined)}
          hint="每行一个动作，使用中文引号。填写内容最多 4096 个 UTF-8 字节。"
        >
          <pre className="bg-muted/50 rounded-lg border p-3 font-sans text-[13px] leading-6 whitespace-pre-wrap wrap-anywhere">
            {sample}
          </pre>
          <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs leading-5">
            <li>支持向上、下、左、右滚动。对应方向只有一个滚动条时，可省略名称。</li>
            <li>检查只验证控件名称或静态文字存在，不检查输入框的值。</li>
            <li>保存方案时会清空填写内容，运行前请补齐。</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => open(undefined)}>
              关闭
            </Button>
            <Button
              size="sm"
              disabled={locked || plan.count > 35}
              onClick={() => {
                open(undefined);
                add(sample);
              }}
            >
              {plan.count ? '追加示例' : '插入示例'}
            </Button>
          </DialogFooter>
        </Modal>
      )}
      {modal === 'import' && <ImportDraft close={() => open(undefined)} load={importText} plan={plan} add={add} />}
    </section>
  );
}
function ImportDraft({
  close,
  load,
  plan,
  add,
}: {
  close: () => void;
  load?: () => Promise<string>;
  plan: Plan;
  add: (text: string) => void;
}) {
  const [text, edit] = useState('');
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const incoming = parsePlan(text);
  async function get() {
    if (!load) return;
    wait(true);
    try {
      edit(await load());
      fail('');
    } catch {
      fail('请在聊天回复中选中文字，右键选择「作为测试草稿」，两分钟内读取一次。也可直接粘贴。');
    } finally {
      wait(false);
    }
  }
  const problem = incoming.issues.find((i) => !i.missing);
  const overflow = incoming.count + plan.count > 40;
  return (
    <Modal
      title="导入草稿"
      hint={
        load
          ? '粘贴纯文本，或在聊天回复中选中文字，右键选择「作为测试草稿」后读取。导入只追加步骤。'
          : '粘贴 /test-desktop 生成的纯文本。导入只会在末尾追加步骤。'
      }
      close={close}
    >
      <Textarea
        aria-label="待导入的中文草稿"
        value={text}
        disabled={busy}
        rows={7}
        placeholder="每行一个动作，不带编号"
        onChange={(e) => edit(e.target.value)}
      />
      {error && <Notice>{error}</Notice>}
      {problem ? (
        <Notice>
          第 {problem.line} 行 · {problem.message}
        </Notice>
      ) : overflow ? (
        <Notice>追加后会超过 40 步，请分段导入。</Notice>
      ) : (
        !!incoming.count && <Steps steps={incoming.steps} />
      )}
      <DialogFooter className="flex-wrap">
        {load && (
          <Button size="sm" variant="ghost" disabled={busy || !!text} className="mr-auto" onClick={get}>
            读取选中文字
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={close}>
          取消
        </Button>
        <Button
          size="sm"
          disabled={!incoming.count || !!problem || overflow || busy}
          onClick={() => {
            close();
            add(text.trim());
          }}
        >
          追加步骤
        </Button>
      </DialogFooter>
    </Modal>
  );
}
