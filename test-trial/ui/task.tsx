import { useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  ClipboardPaste,
  FileInput,
  Gauge,
  Globe2,
  Monitor,
  EyeOff,
  Play,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { SelectField } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/class-names';
import { editForm, example, plan, readLimit, type Form } from './core/trial.ts';
import { modelName, nextComponent } from './core/client.ts';
import { SaveStatus, Stop, type Open, type ScreenProps } from './common.tsx';

export function TaskEditor({ session, state, open }: ScreenProps & { open: Open }) {
  const { draft, ticket } = state.project;
  const { form } = draft;
  const { input, issue, explicit, extracted } = plan(form);
  const [touched, setTouched] = useState(false);
  const busy = !!ticket || !!state.busy;
  const filled = !!(form.prompt || form.address || form.outcome || draft.script.text);
  const supported = session.api.supportsRuns();
  const canImport = session.api.has('testing.drafts.importSelection');
  const pendingRuntime = session.api.has('testing.runtime.status') && nextComponent(state.runtime, form.browser);
  const selected = modelName(state.library);
  const needsModel = session.api.has('testing.assets.list') && selected === '未配置';
  const update = (patch: Partial<Form>) => session.edit(editForm(draft, patch));
  const badLimit = readLimit(form) === null;
  const problem = !!issue && (touched || !!(form.prompt && input.url) || issue.includes('账号密码'));
  const needsUrl = !!issue && (issue.includes('入口') || issue.includes('网址'));
  function preview() {
    setTouched(true);
    if (issue) {
      document.getElementById(badLimit ? 'rounds' : needsUrl ? 'address' : 'prompt')?.focus();
      return;
    }
    if (!supported) {
      open('review');
      return;
    }
    if (pendingRuntime || needsModel) {
      open('environment');
      return;
    }
    void session.preview(false);
  }
  return (
    <div className="task-form flex min-h-full flex-col gap-5">
      <div className="flex min-h-8 flex-wrap items-center gap-1">
        <h2 className="mr-auto text-base font-semibold tracking-tight">快速试跑</h2>
        {!filled && (
          <Button
            size="toolbar"
            variant="ghost-muted"
            className="gap-1"
            disabled={busy}
            onClick={() => {
              setTouched(false);
              update(example);
            }}
          >
            <WandSparkles className="size-3.5" data-icon="inline-start" />
            填入示例
          </Button>
        )}
        <Button size="toolbar" variant="ghost-muted" className="gap-1" disabled={busy} onClick={() => open('import')}>
          {canImport ? (
            <FileInput className="size-3.5" data-icon="inline-start" />
          ) : (
            <ClipboardPaste className="size-3.5" data-icon="inline-start" />
          )}
          {canImport ? '带入消息' : '粘贴需求'}
        </Button>
      </div>
      <FieldGroup className="task-fields gap-[18px]">
        <Field className="trial-field" data-invalid={problem && needsUrl}>
          <div className="flex items-center justify-between gap-1">
            <FieldLabel htmlFor="address">目标网址</FieldLabel>
            {extracted && <span className="text-xs text-muted-foreground">从描述提取</span>}
          </div>
          <div className="relative">
            <Globe2 className="absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
            <Input
              id="address"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              className="pl-9"
              placeholder={extracted ? input.url : 'https://example.com'}
              value={form.address}
              maxLength={2048}
              disabled={busy}
              aria-invalid={problem && needsUrl}
              onChange={(e) => update({ address: e.target.value })}
            />
          </div>
          {problem && needsUrl && <FieldError className="text-xs">{issue}</FieldError>}
        </Field>
        <Field className="trial-field">
          <div className="flex items-center gap-2">
            <FieldLabel htmlFor="prompt">操作描述</FieldLabel>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-xs" variant="ghost-muted" className="size-4" aria-label="描述填写说明">
                  <CircleHelp className="size-3.5" data-icon="inline-start" />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="max-w-60">
                可从“打开 网址”开始，复杂步骤可分行写。请勿填写账号或密码。
              </TooltipContent>
            </Tooltip>
          </div>
          <Textarea
            id="prompt"
            value={form.prompt}
            rows={4}
            className="min-h-24 leading-6"
            placeholder="例如，在待办事项中添加「准备周报」，按回车提交，验证列表中出现这条记录。"
            disabled={busy}
            maxLength={12000}
            onChange={(e) => update({ prompt: e.target.value })}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                preview();
              }
            }}
          />
          {problem && !needsUrl && !badLimit && <FieldError className="text-xs">{issue}</FieldError>}
        </Field>
        <Field className="trial-field">
          <div className="flex items-center gap-2">
            <FieldLabel htmlFor="outcome">通过条件</FieldLabel>
            <span className="text-xs text-muted-foreground">{!form.outcome && explicit ? '已提取，可改写' : '选填'}</span>
          </div>
          <Textarea
            id="outcome"
            rows={2}
            value={form.outcome}
            className="min-h-16"
            disabled={busy}
            maxLength={6000}
            placeholder={explicit || '留空时，根据操作目标和页面可见结果判断。'}
            onChange={(e) => update({ outcome: e.target.value })}
          />
          {!form.outcome.trim() && !explicit && input.steps && (
            <p className="trial-help max-h-28 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
              默认条件 · {input.expected}
            </p>
          )}
        </Field>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <Field className="trial-field">
            <FieldLabel htmlFor="browser">Chromium</FieldLabel>
            <SelectField
              id="browser"
              label="浏览器模式"
              disabled={busy}
              value={form.browser}
              change={(v) => update({ browser: v as Form['browser'] })}
              options={[
                { label: '可视化', value: 'headed', icon: <Monitor className="size-3.5" /> },
                { label: '无头', value: 'headless', icon: <EyeOff className="size-3.5" /> },
              ]}
            />
          </Field>
          <Field className="trial-field">
            <FieldLabel htmlFor="planning">重规划上限</FieldLabel>
            <SelectField
              id="planning"
              label="重规划上限"
              disabled={busy}
              value={form.planning}
              change={(v) => update({ planning: v as Form['planning'] })}
              options={{ project: '跟随项目', custom: '指定轮次', unlimited: '不限轮次' }}
            />
          </Field>
        </div>
        {form.planning === 'custom' && (
          <Field className="trial-field">
            <FieldLabel htmlFor="rounds">每步最多重规划轮次</FieldLabel>
            <Input
              id="rounds"
              inputMode="numeric"
              placeholder="正整数"
              disabled={busy}
              maxLength={16}
              value={form.rounds}
              onChange={(e) => update({ rounds: e.target.value })}
              aria-invalid={badLimit}
            />
            {badLimit && <FieldError className="text-xs">请输入大于零的整数。</FieldError>}
          </Field>
        )}
      </FieldGroup>
      <Separator />
      <div className="flex flex-col gap-2.5">
        <Button
          variant="plain"
          className="group flex min-w-0 items-center gap-2.5 rounded-md text-left text-[13px]"
          onClick={() => open('environment')}
        >
          <Sparkles aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0">测试模型</span>
          <span className="ml-auto min-w-0 truncate text-muted-foreground group-hover:text-foreground">
            {supported ? selected : '查看运行环境'}
          </span>
          <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" data-icon="inline-end" />
        </Button>
        <p className="trial-help">
          {!supported
            ? '当前 Work 可编辑、另存用例和预览。实际运行需启用测试服务。'
            : pendingRuntime
              ? '首次试跑需准备浏览器和测试组件，安装前会请你确认。'
              : needsModel
                ? '请在 Work 中选择测试模型。试跑和聊天的模型配置相互独立。'
                : '模型将接收操作描述与页面截图，可能产生费用。'}
        </p>
        {form.address === example.address && <p className="trial-help">示例需先启动本地待办页，可换成自己的网址。</p>}
      </div>
      <div className="task-actions sticky bottom-0 mt-auto flex flex-col gap-2 bg-background pt-2">
        {ticket ? (
          <div className="flex items-center gap-2">
            <Spinner />
            <span className="mr-auto text-[13px]">{ticket.mode === 'ai' ? 'AI 试跑' : '脚本复跑'}进行中</span>
            <Stop session={session} state={state} />
          </div>
        ) : (
          <Button className="h-10 w-full rounded-lg" disabled={busy || (supported && state.conflict)} onClick={preview}>
            {state.busy === 'preview' ? (
              <Spinner data-icon="inline-start" />
            ) : !supported ? (
              <ArrowUpRight data-icon="inline-start" />
            ) : (
              <Play className="size-3.5 fill-current" data-icon="inline-start" />
            )}
            {!supported ? '预览试跑' : state.busy === 'preview' ? '正在核对…' : '核对试跑'}
          </Button>
        )}
        <div className={cn('flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground')}>
          <span className="flex items-center gap-1">
            <Gauge className="size-3.5" aria-hidden />
            限时 180 秒 · 原址运行
          </span>
          {filled ? (
            <SaveStatus state={state} />
          ) : (
            <span className="inline-flex items-center gap-1">
              <Check className="size-3.5" aria-hidden />
              运行前确认
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
