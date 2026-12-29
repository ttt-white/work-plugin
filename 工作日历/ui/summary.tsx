import { ShieldCheck, Sparkles, WandSparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldLabel } from '@/components/ui/field';
import { WorkModelPicker } from '@/components/ui/work-model-picker';
import { Spinner } from '@/components/ui/spinner';
import { JournalField } from './editor.tsx';
import { modelKey } from './journal.ts';
import type { DiaryProps } from './mount.tsx';

export const summaryScope = 'AI 仅使用任务标题、状态、需求和最终结果摘录。';

export function Summary({ journal, state }: DiaryProps) {
  const { day, draft, writing, conflict, models, model } = state;
  if (!day) return null;
  const pending = state.pending.has(day.date);
  const protectedSummary = day.edited || day.summary !== draft.summary;
  const disabled = writing || conflict || !!state.loadingDate || pending;
  const canGenerate = !!day.entries.length && !!models?.length;
  const unavailable = !day.entries.length
    ? '有工作记录后可生成总结。'
    : models && !models.length
      ? '没有可用模型，请在 Work 中登录智能体。'
      : '';
  const header = (
    <>
      <FieldLabel htmlFor="summary" className="text-[15px] font-semibold">
        <Sparkles className="size-4" aria-hidden />
        AI 总结
      </FieldLabel>
      {protectedSummary && (
        <Badge id="protected" variant="secondary">
          <ShieldCheck data-icon="inline-start" />
          已手改 · 受保护
        </Badge>
      )}
    </>
  );
  const footer = !unavailable ? (
    <>
      <WorkModelPicker
        id="model"
        size="sm"
        className="hover:bg-accent -ml-2 min-w-0 flex-1 justify-start border-transparent px-2 shadow-none dark:bg-transparent"
        label="总结模型"
        disabled={disabled || !models?.length}
        placeholder="读取模型…"
        value={model}
        models={(models ?? []).map((m) => ({ ...m, value: modelKey(m), label: m.agent + ' · ' + (m.label || m.model) }))}
        effort={state.effort}
        change={journal.selectModel}
      />
      <Button
        id="generate"
        size="sm"
        className="rounded-lg text-[13px]"
        disabled={disabled || !canGenerate}
        aria-describedby="hint"
        title={summaryScope}
        onClick={() => void journal.generate()}
      >
        {pending ? <Spinner data-icon="inline-start" /> : <WandSparkles data-icon="inline-start" className="size-3.5" />}
        <span id="generate-title">
          {pending ? '正在总结…' : protectedSummary ? '生成新版预览' : day.summary ? '重新生成' : '生成总结'}
        </span>
      </Button>
      <span className="sr-only" id="hint">
        {summaryScope}
      </span>
    </>
  ) : (
    <p id="hint" className="leading-5">
      {unavailable}
    </p>
  );
  return (
    <>
      <JournalField journal={journal} state={state} name="summary" header={header} footer={footer} />
      {day.preview && (
        <Card id="proposal" size="sm" className="ring-border col-span-full min-w-0">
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
    </>
  );
}
