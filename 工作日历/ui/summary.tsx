import { ShieldCheck, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { JournalInput } from './editor.tsx';
import { modelKey } from './journal.ts';
import type { DiaryProps } from './mount.tsx';

export function Summary({ journal, state }: DiaryProps) {
  const { day, draft, writing, conflict, models, model } = state;
  if (!day) return null;
  const pending = state.pending.has(day.date);
  const protectedSummary = day.edited || day.summary !== draft.summary;
  const disabled = writing || conflict || !!state.loadingDate || pending;
  const canGenerate = !!day.entries.length && !!models?.length;
  const hint = !day.entries.length
    ? '有工作记录后可生成总结。'
    : models && !models.length
      ? '没有可用模型，请在 Work 中登录智能体。'
      : '仅使用任务标题、状态、需求和最终结果摘录。';
  return (
    <Field data-disabled={writing || pending || !!state.loadingDate}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel htmlFor="summary">
          <Sparkles className="size-4" aria-hidden />
          AI 总结
        </FieldLabel>
        {protectedSummary && (
          <Badge id="protected" variant="secondary">
            <ShieldCheck data-icon="inline-start" />
            已手改 · 受保护
          </Badge>
        )}
      </div>
      <JournalInput name="summary" journal={journal} state={state} />
      {day.entries.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SelectField
            id="model"
            size="sm"
            density="compact"
            className="min-w-0 flex-1 basis-36"
            label="总结模型"
            disabled={disabled || !models?.length}
            placeholder={models ? '暂无可用模型' : '读取模型…'}
            value={model}
            options={(models ?? []).map((m) => ({ value: modelKey(m), label: m.agent + ' · ' + (m.label || m.model) }))}
            change={journal.selectModel}
          />
          <Button id="generate" size="sm" disabled={disabled || !canGenerate} onClick={() => void journal.generate()}>
            {pending ? <Spinner data-icon="inline-start" /> : <Sparkles data-icon="inline-start" />}
            <span id="generate-title">
              {pending ? '正在总结…' : protectedSummary ? '生成新版预览' : day.summary ? '重新生成' : '生成总结'}
            </span>
          </Button>
        </div>
      )}
      <p id="hint" className="text-muted-foreground text-xs leading-5">
        {hint}
      </p>
      {day.preview && (
        <Card id="proposal" size="sm" className="mt-1">
          <CardHeader>
            <CardTitle>新版预览</CardTitle>
          </CardHeader>
          <CardContent>
            <p id="preview" className="leading-6 wrap-anywhere whitespace-pre-wrap">
              {day.preview}
            </p>
          </CardContent>
          <CardFooter className="flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" id="dismiss" disabled={disabled} onClick={() => void journal.decide('dismiss')}>
              保留原文
            </Button>
            <Button size="sm" id="accept" disabled={disabled} onClick={() => void journal.decide('accept')}>
              采用新版
            </Button>
          </CardFooter>
        </Card>
      )}
    </Field>
  );
}
