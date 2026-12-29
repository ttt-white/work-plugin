import { useState, type ReactNode } from 'react';
import { CodeXml, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/class-names';
import type { Procedure, ProcedureItem } from '@/lib/kb';
import { CopyAnswer } from './copy-answer';

type Cite = (id: number) => ReactNode;
const keyOf = (item: ProcedureItem) => JSON.stringify([item.ref, item.title, item.text, item.variant, item.requires]);
const distinct = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string => !!value))];
const numbers = ['一', '二', '三', '四', '五'];

function Checklist({ title, items, cite }: { title: string; items: ProcedureItem[]; cite: Cite }) {
  const [choice, setChoice] = useState(''),
    [flags, setFlags] = useState<string[]>([]),
    [done, setDone] = useState<string[]>([]);
  const variants = distinct(items.map((item) => item.variant));
  const switches = distinct(items.map((item) => item.requires));
  const selected = variants.includes(choice) ? choice : variants[0];
  const visible = items.filter(
    (item) => (!item.variant || item.variant === selected) && (!item.requires || flags.includes(item.requires)),
  );
  const groups = new Map<string, ProcedureItem[]>();
  for (const item of visible) {
    const group = item.title || '操作核对';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(item);
  }
  const complete = visible.filter((item) => done.includes(keyOf(item))).length;
  const count = '已核对 ' + complete + ' / ' + visible.length;
  return (
    <section data-testid="checklist" className="min-w-0 space-y-3">
      <h4 className="font-semibold">{title}核对清单</h4>
      {(variants.length > 1 || switches.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {variants.length > 1 &&
            variants.map((v) => (
              <Button
                key={v}
                variant={v === selected ? 'default' : 'outline'}
                size="toolbar"
                aria-pressed={v === selected}
                className="max-w-full rounded-full"
                onClick={() => setChoice(v)}
              >
                <span className="truncate">{v}</span>
              </Button>
            ))}
          {switches.map((flag) => (
            <Label key={flag} className="cursor-pointer text-[13px] font-normal">
              <Switch
                aria-label={'启用 ' + flag}
                checked={flags.includes(flag)}
                onCheckedChange={(checked) =>
                  setFlags((list) => (checked ? [...list, flag] : list.filter((x) => x !== flag)))
                }
              />
              启用 {flag}
            </Label>
          ))}
        </div>
      )}
      <div className="flex items-center gap-3">
        <Progress
          aria-label="核对进度"
          aria-valuetext={count}
          value={visible.length ? Math.round((100 * complete) / visible.length) : 0}
          className="h-1.5 min-w-0 flex-1 bg-muted-foreground/20"
        />
        <span role="status" className="shrink-0 text-xs tabular-nums">
          {count}
        </span>
      </div>
      {[...groups].map(([name, rows], index) => (
        <div key={name} className="relative flex min-w-0 gap-2.5">
          {index < groups.size - 1 && (
            <span className="absolute top-7 -bottom-2 left-3 border-l-2" aria-hidden="true" />
          )}
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <h5 className="text-sm leading-6 font-semibold">{name}</h5>
            {rows.map((row) => {
              const key = keyOf(row),
                checked = done.includes(key);
              return (
                <div key={key} className="flex items-start gap-1.5">
                  <Label className="min-w-0 cursor-pointer items-start text-[13px] leading-[1.65] font-normal sm:text-sm">
                    <Checkbox
                      checked={checked}
                      className="mt-1"
                      onCheckedChange={(next) =>
                        setDone((old) => (next === true ? [...old, key] : old.filter((value) => value !== key)))
                      }
                    />
                    <span
                      className={cn(
                        'min-w-0 [overflow-wrap:anywhere]',
                        checked && 'text-muted-foreground line-through',
                      )}
                    >
                      {row.text}
                    </span>
                  </Label>
                  <span className="shrink-0 leading-6">{cite(row.ref)}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}

export function ProcedureAnswer({
  procedure,
  cite,
  openGuide,
}: {
  procedure: Procedure;
  cite: Cite;
  openGuide: (n: number) => void;
}) {
  const { guide, title, items } = procedure;
  const section = (kind: ProcedureItem['kind']) => items.filter((item) => item.kind === kind);
  const checks = section('check'),
    steps = section('step'),
    notes = section('note'),
    examples = section('example'),
    states = section('state');
  const example = examples.map((item) => item.text).join('\n');
  const refs = (rows: ProcedureItem[]) => [...new Set(rows.map((row) => row.ref))].map(cite);
  let n = 0;
  const heading = (name: string) => (
    <h3 className="mb-3 text-base font-semibold tracking-tight sm:text-[17px]">
      {numbers[n++]}、{name}
    </h3>
  );
  return (
    <div
      data-testid="answer"
      className="min-w-0 space-y-5 text-sm leading-6 select-text [overflow-wrap:anywhere] sm:text-[15px] sm:leading-7"
    >
      {section('intro').map((r, i) => (
        <p key={i}>
          {r.text} {cite(r.ref)}
        </p>
      ))}
      {guide && (
        <Button
          className="h-auto max-w-full justify-start gap-1.5 whitespace-normal text-left font-medium"
          variant="link"
          size="inline"
          onClick={() => openGuide(guide)}
        >
          <FileText data-icon="inline-start" />
          查看完整操作指南
        </Button>
      )}
      {!!checks.length && (
        <section>
          {heading('整体业务流程')}
          <Checklist title={title} items={checks} cite={cite} />
        </section>
      )}
      {!!steps.length && (
        <section>
          {heading('操作步骤')}
          <ol className="list-decimal space-y-1.5 pl-6 marker:font-semibold">
            {steps.map((step, i) => (
              <li key={i} className="pl-1">
                {step.title && <strong className="mr-2 font-semibold">{step.title}</strong>}
                {step.text} {cite(step.ref)}
              </li>
            ))}
          </ol>
        </section>
      )}
      {!!examples.length && (
        <section>
          {heading('配置示例')}
          <div className="min-w-0 rounded-2xl bg-muted px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-xs">
              <CodeXml className="size-4" />
              纯文本 {refs(examples)}
              <div className="ml-auto flex items-center gap-1">
                <CopyAnswer text={example} label="复制示例" />
              </div>
            </div>
            <pre className="scrollbar-sleek mt-2 overflow-x-auto pb-1 font-mono text-[13px] leading-6">
              <code>{example}</code>
            </pre>
          </div>
        </section>
      )}
      {!!notes.length && (
        <section>
          <h4 className="mb-2 font-semibold">注意事项</h4>
          <ul className="list-disc space-y-1 pl-5">
            {notes.map((note, i) => (
              <li key={i} className="pl-1">
                {note.text} {cite(note.ref)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!states.length && (
        <section>
          {heading('状态流转')}
          <p className="font-semibold">
            {states.map((s) => s.text).join(' → ')} {refs(states)}
          </p>
        </section>
      )}
      {section('finish').map((r, i) => (
        <p key={i}>
          {r.text} {cite(r.ref)}
        </p>
      ))}
    </div>
  );
}
