import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ArrowLeft, Check, ChevronDown, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { kinds, shortId, type Changes, type Field, type Form, type Review, type Target } from '../shared/protocol.ts';
import { message, request } from './bridge.ts';
import { reconcile } from './reconcile.ts';
import { useDialogReturnFocus } from './layout.tsx';
import { Alert, Busy } from './controls.tsx';

import { cn } from '@/lib/class-names';
import { Choice, Members } from './choices.tsx';
import { DateInput } from './date-input.tsx';
import {
  Field as FormField,
  FieldDescription,
  FieldLabel,
  FieldGroup,
  FieldSet,
  FieldLegend,
} from '@/components/ui/field';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { StoryPreview } from './preview.tsx';
import { Textarea } from '@/components/ui/textarea';

function Control({
  field: f,
  value,
  change,
  form,
  required,
  disabled,
  container,
}: {
  field: Field;
  value: string;
  change: (v: string) => void;
  form: Form;
  required: boolean;
  disabled: boolean;
  container: RefObject<HTMLDivElement | null>;
}) {
  const id = useId();
  const label = f.label;
  const options = f.options ?? [];
  const props = { id, label, value, change, required, disabled, container };
  const title = (
    <>
      {label}
      {required && (
        <span className="text-destructive" aria-hidden="true">
          *
        </span>
      )}
      {f.reason && <LockKeyhole className="size-3 text-muted-foreground" />}
    </>
  );
  if (f.type === 'multi' && !f.reason) {
    const list = value.split('|').filter(Boolean);
    return (
      <FieldSet className="col-span-full gap-2">
        <FieldLegend variant="label">{title}</FieldLegend>
        <FieldGroup className="flex-row flex-wrap gap-3">
          {options.map((o) => (
            <FormField key={o.value} orientation="horizontal" className="w-auto">
              <FieldLabel>
                <Checkbox
                  aria-label={o.label}
                  disabled={disabled}
                  checked={list.includes(o.value)}
                  onCheckedChange={(checked) =>
                    change((checked ? [...list, o.value] : list.filter((v) => v !== o.value)).join('|'))
                  }
                />
                {o.label}
              </FieldLabel>
            </FormField>
          ))}
        </FieldGroup>
      </FieldSet>
    );
  }
  return (
    <FormField
      className={cn(
        'min-w-0 gap-1.5',
        (f.type === 'long' || f.key === 'name' || f.key === 'title' || f.type === 'multi') && 'col-span-full',
      )}
    >
      <FieldLabel htmlFor={id}>{title}</FieldLabel>
      {f.reason ? (
        <div id={id} className="rounded-md border border-border/60 bg-muted/45 px-2.5 py-2 text-xs wrap-anywhere">
          <span>{options.find((o) => o.value === value)?.label || value || '—'}</span>
          <p className="mt-1 text-[11px] text-muted-foreground">{f.reason}</p>
        </div>
      ) : f.type === 'select' ? (
        <Choice
          {...props}
          options={options}
          searchable={['iteration_id', 'category_id', 'release_id'].includes(f.key)}
        />
      ) : f.type === 'people' ? (
        <Members {...props} options={form.members} />
      ) : f.type === 'date' || f.type === 'datetime' ? (
        <DateInput {...props} time={f.type === 'datetime'} />
      ) : f.type === 'long' ? (
        <Textarea
          disabled={disabled}
          id={id}
          aria-label={label}
          rows={4}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      ) : (
        <Input
          id={id}
          autoComplete="off"
          aria-label={label}
          aria-required={required}
          type="text"
          inputMode={f.type === 'integer' ? 'numeric' : f.type === 'number' ? 'decimal' : 'text'}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </FormField>
  );
}
const groups = { main: '基本信息', more: '更多字段', custom: '自定义字段', system: '系统字段' };
export function EditDialog({ target, close, complete }: { target: Target; close: () => void; complete: () => void }) {
  const restore = useDialogReturnFocus();
  const modal = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [form, fill] = useState<Form>();
  const [error, fail] = useState('');
  const [busy, block] = useState(false);
  const lock = useRef(false);
  const [note, info] = useState('');
  const [changes, update] = useState<Changes>({ fields: {} });
  const [review, preview] = useState<Review>();
  const [discard, ask] = useState(false);
  const [retry, reload] = useState(0);
  const [uncertain, warn] = useState(false);
  const { session, workspace, kind, id } = target;
  const changed = Object.keys(changes.fields).length > 0 || changes.description !== undefined;
  useEffect(() => {
    const ctrl = new AbortController();
    fail('');
    void request('tapd.form', { session, workspace, kind, id }, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) fill(data);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(message(e));
      });
    return () => ctrl.abort();
  }, [session, workspace, kind, id, retry]);
  function cancel() {
    if (busy) return;
    if (discard) {
      ask(false);
      return;
    }
    if (review) {
      preview(undefined);
      return;
    }
    if (changed) ask(true);
    else close();
  }
  function set(f: Field, v: string) {
    const fields = { ...changes.fields };
    if (v !== f.value) fields[f.key] = v;
    else delete fields[f.key];
    update({ ...changes, fields });
  }
  async function checkLatest() {
    if (!form || lock.current) return;
    lock.current = true;
    block(true);
    info('');
    try {
      const latest = await request('tapd.form', target);
      const next = reconcile(form, latest, changes);
      fill(latest);
      update(next.changes);
      warn(false);
      fail('');
      preview(undefined);
      const pending = next.changes.description !== undefined || Object.keys(next.changes.fields).length > 0;
      info(
        !pending
          ? '当前工单已包含这些修改，无需再次提交。'
          : next.overlaps.length
            ? next.overlaps.join('、') + '也被其他人修改过。请对比最新原值和草稿后再确认。'
            : '已读取最新工单并保留草稿。请重新预览修改。',
      );
      scroll.current?.scrollTo(0, 0);
    } catch (e) {
      fail(message(e));
    } finally {
      lock.current = false;
      block(false);
    }
  }
  async function submit() {
    if (!form || lock.current || uncertain) return;
    lock.current = true;
    block(true);
    fail('');
    try {
      if (review) {
        const result = await request('tapd.save', { ...target, token: review.token, confirm: true });
        if (result.verified) {
          complete();
          return;
        }
        warn(true);
        fail('已提交，但未能核对' + result.unmatched.join('、') + '。草稿已保留，请在 TAPD 核对，避免重复提交。');
        preview(undefined);
      } else {
        if (new TextEncoder().encode(JSON.stringify(changes)).length > 250 * 1024)
          throw new Error('草稿内容过大，请缩短描述或分次修改。');
        const value = await request('tapd.review', { ...target, token: form.token, changes });
        preview(value);
      }
      scroll.current?.scrollTo(0, 0);
    } catch (e) {
      fail(message(e));
      preview(undefined);
    } finally {
      lock.current = false;
      block(false);
    }
  }
  const status = changes.fields.status;
  const required = status && form ? (form.required[status] ?? []) : [];
  const render = (f: Field) => (
    <Control
      key={f.key}
      field={f}
      container={modal}
      disabled={busy || uncertain}
      form={form!}
      value={changes.fields[f.key] ?? f.value}
      change={(v) => set(f, v)}
      required={!!f.required || required.includes(f.key)}
    />
  );
  const description = form?.fields.find((f) => f.type === 'description');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        ref={modal}
        onCloseAutoFocus={restore}
        showClose={false}
        className="h-[min(780px,90dvh)] w-[min(800px,96vw)] max-w-none gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          if (modal.current?.querySelector('[data-slot=combobox-content][data-open]')) event.preventDefault();
        }}
      >
        <DialogTitle className="sr-only">编辑工单</DialogTitle>
        <DialogDescription className="sr-only">预览变更后确认保存，关闭前可选择保留或放弃草稿。</DialogDescription>
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">
              {discard ? '放弃未保存的修改？' : review ? '确认修改' : '编辑' + kinds[kind]}
            </h2>
            <span className="text-xs text-muted-foreground">#{shortId(id)}</span>
          </div>
          <Button variant="ghost-muted" size="icon-toolbar" disabled={busy} aria-label="关闭编辑" onClick={cancel}>
            <X data-icon="inline-start" />
          </Button>
        </header>
        {error && <Alert retry={!form ? () => reload((v) => v + 1) : undefined}>{error}</Alert>}
        {form && error && !discard && (
          <div className="flex justify-end px-4 pb-1">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void checkLatest()}>
              重新核对并保留草稿
            </Button>
          </div>
        )}
        {note && !discard && (
          <p role="status" className="mx-4 mt-2 rounded-md bg-status-warning/10 p-2.5 text-xs leading-5">
            {note}
          </p>
        )}
        <div ref={scroll} className="scroll px-4 py-4 sm:px-5">
          {discard ? (
            <p>关闭将移除当前草稿，已提交的内容不会撤销。</p>
          ) : review ? (
            <div className="flex flex-col gap-4 pointer-fine:gap-3">
              <p className="text-xs text-muted-foreground">
                请核对以下 {review.changes.length} 项变更。确认后将写入 TAPD。
              </p>
              {review.changes.map((c, i) => (
                <section key={i}>
                  <h3 className="mb-1.5 font-medium">{c.label}</h3>
                  {c.note && <p className="mb-2 text-xs text-muted-foreground">{c.note}</p>}
                  <div className="grid gap-1 text-xs leading-5 wrap-anywhere whitespace-pre-wrap sm:grid-cols-2">
                    <div className="rounded-md bg-destructive/8 p-3">
                      <p className="mb-1 text-muted-foreground">原值</p>
                      <span>{c.before}</span>
                    </div>
                    <div className="rounded-md bg-status-success/10 p-3">
                      <p className="mb-1 text-muted-foreground">修改为</p>
                      <span>{c.after}</span>
                    </div>
                  </div>
                </section>
              ))}
            </div>
          ) : !form ? (
            !error && <Busy>正在读取字段和工作流…</Busy>
          ) : (
            <FieldSet className="min-w-0" disabled={busy || uncertain}>
              <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-3.5" />
                当前为本地草稿。可修改的字段由项目配置决定，保存时由 TAPD 校验操作权限。
              </p>
              <FieldGroup className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                {form.fields.filter((f) => f.group === 'main' && f.type !== 'description').map(render)}
              </FieldGroup>
              {kind === 'story' ? (
                <StoryPreview data={form.preview} target={target} />
              ) : (
                description && (
                  <FormField className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel htmlFor="tapd-markdown">
                        描述{' '}
                        {(description.required || required.includes('description')) && (
                          <span className="text-destructive" aria-hidden="true">
                            *
                          </span>
                        )}
                      </FieldLabel>
                      <span className="text-xs text-muted-foreground">Markdown</span>
                    </div>
                    {(!description.reason || form.markdown) && (
                      <Textarea
                        id="tapd-markdown"
                        readOnly={!!description.reason}
                        aria-label="描述（Markdown）"
                        aria-describedby="description-help"
                        spellCheck={false}
                        autoComplete="off"
                        rows={14}
                        className="max-h-[58vh] min-h-60 resize-y overflow-auto"
                        value={changes.description ?? form.markdown}
                        onChange={(e) => {
                          const value = e.target.value;
                          update({ ...changes, description: value === form.markdown ? undefined : value });
                        }}
                      />
                    )}
                    {description.reason ? (
                      <FieldDescription id="description-help">{description.reason}</FieldDescription>
                    ) : (
                      <p id="description-help" className="text-xs leading-5 text-muted-foreground">
                        支持标题、列表和表格。{form.markdown.includes('tapd-image-') ? '请保留原图标记及顺序。' : ''}
                        {form.markdown.includes('tapd-link-') ? '原链接用编号引用。' : ''}
                      </p>
                    )}
                  </FormField>
                )
              )}
              {(['more', 'custom', 'system'] as const).map((group) => {
                const fields = form.fields.filter((f) => f.group === group);
                return (
                  !!fields.length && (
                    <Collapsible
                      key={group + String(fields.some((f) => required.includes(f.key)))}
                      defaultOpen={fields.some((f) => required.includes(f.key))}
                      className="border-t"
                    >
                      <CollapsibleTrigger variant="row">
                        {groups[group]} · {fields.length}
                        <ChevronDown data-icon="inline-end" className="group-data-[state=open]:rotate-180" />
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <FieldGroup className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                          {fields.map(render)}
                        </FieldGroup>
                      </CollapsibleContent>
                    </Collapsible>
                  )
                );
              })}
            </FieldSet>
          )}
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button variant="outline" size="sm" disabled={busy} onClick={cancel}>
            {discard ? (
              '继续编辑'
            ) : review ? (
              <>
                <ArrowLeft data-icon="inline-start" />
                返回编辑
              </>
            ) : (
              '取消'
            )}
          </Button>
          {discard ? (
            <Button variant="destructive" size="sm" onClick={close}>
              放弃草稿
            </Button>
          ) : (
            <Button size="sm" disabled={!form || busy || !changed || uncertain} onClick={() => void submit()}>
              <Check data-icon="inline-start" />
              {busy ? (review ? '保存中…' : '校验中…') : review ? '确认保存' : '预览修改'}
            </Button>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
