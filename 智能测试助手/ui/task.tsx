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
import { WorkModelPicker } from '@/components/ui/work-model-picker';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { editForm, example, plan, readLimit, type Form } from './core/trial.ts';
import { effortLabel, modelName, nextComponent, workRef, workSelection } from './core/client.ts';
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
  const pendingRuntime =
    session.api.has('trial.runtime.status') && nextComponent(state.runtime, form.browser, state.library.video);
  const selected = modelName(state.library, state.workModels);
  const current = state.library.models.find((model) => model.id === state.library.selected);
  const { id: workId, effort, valid } = workSelection(current?.work, state.workModels);
  const unavailable = !!current?.work && !valid && (!!state.workModels || !!state.catalogError);
  const needsModel = session.api.has('trial.assets.list') && (selected === '未配置' || unavailable);
  const choices = (state.workModels ?? []).map((model) => ({ ...model, value: model.id }));
  const canPick =
    supported && !!state.runtime?.tools && session.api.has('model.pick') && session.api.has('model.list') &&
    session.api.has('trial.models.select') && !!state.library.revision && choices.length > 0;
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
    <>
      <div className="task-form trial-pane flex flex-col gap-4 pointer-fine:gap-3 p-4 sm:px-5 xl:px-6 [&>*]:shrink-0">
        <div className="flex min-h-9 flex-wrap items-center gap-1">
          <h2 className="mr-auto text-lg font-semibold tracking-tight">任务设置</h2>
          {!filled && (
            <Button
              size="toolbar"
              variant="ghost-muted"
              className="gap-1 px-1.5"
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
          <Button
            size="toolbar"
            variant="ghost-muted"
            className="gap-1 px-1.5"
            disabled={busy}
            onClick={() => open('import')}
          >
            {canImport ? (
              <FileInput className="size-3.5" data-icon="inline-start" />
            ) : (
              <ClipboardPaste className="size-3.5" data-icon="inline-start" />
            )}
            {canImport ? '带入消息' : '粘贴需求'}
          </Button>
        </div>
        <FieldGroup className="task-fields gap-4 pointer-fine:gap-3">
          <Field className="trial-field" data-invalid={problem && needsUrl}>
            <div className="flex items-center justify-between gap-1">
              <FieldLabel htmlFor="address">目标网址</FieldLabel>
              {extracted && <span className="text-xs text-muted-foreground">从描述提取</span>}
            </div>
            <div className="relative">
              <Globe2
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="address"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                className="h-10 bg-muted/35 pl-9 font-mono"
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
              className="min-h-20 leading-6"
              placeholder="例如，在待办事项中添加「准备周报」，按回车提交，验证列表中出现这条记录。"
              disabled={busy && state.busy !== 'preview'}
              readOnly={state.busy === 'preview'}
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
              <span className="text-xs text-muted-foreground">
                {!form.outcome && explicit ? '已提取，可改写' : '选填'}
              </span>
            </div>
            <Textarea
              id="outcome"
              rows={2}
              value={form.outcome}
              className="min-h-14"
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
                size="sm"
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
                size="sm"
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
          {canPick ? (
            <Field className="trial-field">
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="task-model">测试模型</FieldLabel>
                {valid && effort && <span className="text-xs text-muted-foreground">{effortLabel(effort)}</span>}
              </div>
              <WorkModelPicker
                work={session.api.work}
                id="task-model"
                label="测试模型"
                className="w-full min-w-0"
                size="sm"
                models={choices}
                value={workId}
                effort={valid ? effort : undefined}
                placeholder={needsModel ? '选择智能体与模型' : selected}
                disabled={busy || !!state.project.jobId}
                change={(value, level) => {
                  const next = workRef(value, level);
                  if (next !== current?.work) void session.configure(next);
                }}
              />
            </Field>
          ) : (
            <Button
              variant="plain"
              className="group flex min-w-0 items-center gap-2 rounded-md text-left text-[13px] font-medium"
              onClick={() => open('environment')}
            >
              <Sparkles aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="shrink-0">测试模型</span>
              <span className="ml-auto min-w-0 truncate text-xs font-normal text-muted-foreground group-hover:text-foreground">
                {!supported ? '仅本地预览' : unavailable ? '请重新选择' : selected}
              </span>
              <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" data-icon="inline-end" />
            </Button>
          )}
          <p className="trial-help">
            {!supported
              ? state.accessIssue || '请在插件详情中启用并信任本机运行服务。'
              : pendingRuntime
                ? state.runtime?.tools
                  ? '请在「运行环境」中准备 Chromium。'
                  : '正在检测运行环境…'
                : unavailable
                  ? '原模型或推理强度已不可用，请重新选择。'
                  : !needsModel
                    ? '模型将接收操作描述与页面截图，可能产生费用。'
                    : canPick
                      ? '选择支持截图的 Work 模型，或在「运行环境」中自定义。'
                      : '请在「运行环境」中选择或配置测试模型。'}
          </p>
          {form.address === example.address && <p className="trial-help">示例需先启动本地待办页，可换成自己的网址。</p>}
        </div>
      </div>
      <div className="task-actions mx-4 flex shrink-0 flex-col gap-2 border-t pt-3 pb-4 sm:mx-5 xl:mx-6">
        {!ticket && supported && draft.script.text && (
          <p className="trial-help">新试跑会替换当前脚本草稿。需要保留的修改请先另存。</p>
        )}
        {ticket ? (
          <div className="flex items-center gap-2">
            <Spinner />
            <span className="mr-auto text-[13px]">{ticket.mode === 'ai' ? 'AI 试跑' : '脚本复跑'}进行中</span>
            <Stop session={session} state={state} />
          </div>
        ) : (
          <Button className="w-full" disabled={busy || (supported && state.conflict)} onClick={preview}>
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
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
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
    </>
  );
}
