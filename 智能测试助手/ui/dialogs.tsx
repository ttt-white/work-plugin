import { ScreenshotPolicyField, screenshotText } from './shared/evidence-policy.tsx';
import { useRef, useState } from 'react';
import {
  Check,
  Circle,
  Clipboard,
  Download,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Play,
  RefreshCw,
  Save,
  Send,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { WorkModelPicker } from '@/components/ui/work-model-picker';
import { SelectField } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Spinner } from '@/components/ui/spinner';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/class-names';
import { active } from './shared/replay/timeline.ts';
import { asAsset, browserText, exportFile, importText, limitText, nameOf, newDraft, plan, type Form } from './core/trial.ts';
import {
  failureSummary,
  getComponent,
  isVideoPolicy,
  message,
  modelName,
  effortLabel,
  workRef,
  workSelection,
  nextComponent,
  upgrade,
  videoOptions,
  type Run,
} from './core/client.ts';
import { DirectoryField } from './directory.tsx';
import { AlertText, Modal, Summary, type Overlay, type ScreenProps } from './common.tsx';

type Props = ScreenProps & { close: () => void };
function CustomSettings({ session, disabled }: { session: ScreenProps['session']; disabled: boolean }) {
  const [baseURL, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [family, setFamily] = useState('auto');
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Field className="trial-field">
        <FieldLabel htmlFor="model-url">模型服务地址</FieldLabel>
        <Input id="model-url" type="url" disabled={disabled} placeholder="https://example.com/v1" autoComplete="off"
          value={baseURL} onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <Field className="trial-field">
          <FieldLabel htmlFor="model-id">模型 ID</FieldLabel>
          <Input id="model-id" disabled={disabled} autoComplete="off" maxLength={220} value={model} onChange={(e) => setModel(e.target.value)} />
        </Field>
        <Field className="trial-field">
          <FieldLabel htmlFor="model-family">视觉模型系列</FieldLabel>
          <SelectField id="model-family" label="视觉模型系列" value={family} change={setFamily} disabled={disabled}
            options={{ auto:'自动识别', 'qwen3-vl':'Qwen3-VL', 'qwen2.5-vl':'Qwen2.5-VL', 'qwen3.5':'Qwen3.5',
              'qwen3.6':'Qwen3.6', qwen4:'Qwen4', 'gpt-5':'GPT-5', 'gpt-6':'GPT-6', gemini:'Gemini', 'doubao-seed':'豆包 Seed',
              'doubao-vision':'豆包 Vision', 'glm-v':'GLM-V', 'vlm-ui-tars':'UI-TARS', kimi:'Kimi', kimi3:'Kimi K3', deepseek:'DeepSeek' }} />
        </Field>
      </div>
      <Field className="trial-field">
        <FieldLabel htmlFor="model-key">API 密钥</FieldLabel>
        <Input id="model-key" type="password" disabled={disabled} autoComplete="off" maxLength={8192} placeholder="本机免密服务可留空"
          value={key} onChange={(e) => setKey(e.target.value)} />
      </Field>
      <p className="trial-help">请使用兼容 OpenAI Chat 的视觉模型。配置仅保留在本机运行服务内存中，服务重启后需重新填写。</p>
      <Button size="sm" className="self-end" disabled={disabled || !baseURL.trim() || !model.trim()} onClick={() => {
        void session.configureCustom({ baseURL: baseURL.trim(), key, model: model.trim(), family: family === 'auto' ? '' : family });
        setKey('');
      }}>应用自定义模型</Button>
    </div>
  );
}
export function Environment({ state, session, close, playback }: Props & { playback?: boolean }) {
  const { runtime, library, job, busy } = state;
  const supported = session.api.supportsRuns();
  const browser = state.project.draft.form.browser;
  const needed = nextComponent(runtime, browser, library.video, playback);
  const hasTools = !!runtime?.tools;
  const installing = !!state.project.jobId;
  const disabled = !!busy || !!state.project.ticket || installing;
  const status = !!state.workspace;
  const canPick = session.api.has('model.list');
  const modelDisabled = disabled || !hasTools || !library.revision || !session.api.has('trial.models.select');
  const current = library.models.find((m) => m.id === library.selected);
  const manual = library.models.filter((m) => !m.work).map((m) => ({ value: m.id, label: m.label }));
  const [source, setSource] = useState<string>();
  const [pending, setPending] = useState('');
  const mode = canPick ? source ?? (current && !current.work ? 'custom' : 'work') : 'custom';
  const ref = pending || current?.work || '';
  const { id, effort, chosen, valid } = workSelection(ref, state.workModels);
  const models = (state.workModels ?? []).map((model) => ({ ...model, value: model.id }));
  const changed = mode === 'work' && !!pending && pending !== current?.work;
  if (!supported)
    return (
      <Modal
        title="运行环境"
        description="当前可以编辑、另存用例和预览。"
        close={close}
        footer={
          <>
            <Button size="sm" onClick={close}>
              返回编辑
            </Button>
          </>
        }
      >
        <AlertText>{state.accessIssue || upgrade}</AlertText>
      </Modal>
    );
  const components: [string, string, boolean][] = [
    ['Node.js', runtime?.nodeVersion || String(runtime?.node || ''), !!runtime?.nodeVersion || !!runtime?.node],
    ...(['playwright', 'midscene'] as const).map((id): [string, string, boolean] => {
      const component = runtime?.components?.find((item) => item.id === id);
      const version = component?.version || runtime?.[id];
      return [id === 'playwright' ? 'Playwright' : 'Midscene', version ? version + (component?.source === 'shared' ? ' · 共享组件' : ' · 本机组件') : '', component ? component.status === 'ready' : !!version];
    }),
    ['Chromium', browserText(browser), !!runtime?.browsers?.[getComponent(browser)] || !!runtime?.browsers?.chromium || !!runtime?.browsers?.chrome || !!runtime?.browsers?.msedge],
  ];
  return (
    <Modal
      title="运行环境"
      description="设置本项目的试跑模型、运行组件和录屏方式。"
      close={close}
      footer={
        <>
          {changed ? (
            <>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setPending('')}>取消更改</Button>
              <Button size="sm" disabled={modelDisabled || !valid} onClick={() => void session.configure(pending)}>
                {busy === 'model' && <Spinner data-icon="inline-start" />}
                应用模型
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={close}>完成</Button>
          )}
        </>
      }
    >
      {state.error && <AlertText danger>{state.error}</AlertText>}
      <Tabs
        className="flex min-w-0 flex-col gap-3"
        value={mode}
        onValueChange={(value) => {
          setSource(value);
          setPending('');
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Midscene 测试模型</h3>
          {canPick && (
            <TabsList aria-label="模型来源">
              <TabsTrigger value="work" disabled={!!busy}>Work 模型</TabsTrigger>
              <TabsTrigger value="custom" disabled={!!busy}>自定义</TabsTrigger>
            </TabsList>
          )}
        </div>
        {canPick && (
          <TabsContent value="work" className="min-w-0">
            <Field>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <FieldLabel htmlFor="work-vision">智能体与模型</FieldLabel>
                {valid && !!chosen?.efforts.length && (
                  <span className="text-xs text-muted-foreground">{effortLabel(effort)}</span>
                )}
              </div>
              <WorkModelPicker
                work={session.api.work}
                id="work-vision"
                size="sm"
                className="w-full min-w-0"
                label="智能体与模型"
                placeholder="选择智能体与模型"
                value={id}
                models={models}
                effort={valid ? effort : undefined}
                disabled={modelDisabled || !models.length}
                change={(value, level) => setPending(workRef(value, level))}
              />
              {hasTools && (
                <p className="trial-help">
                  {state.catalogError || (!state.workModels ? '正在读取可用模型…'
                    : !models.length ? '暂无可用于试跑的视觉模型。请检查 Work 登录状态，或切换到「自定义」。'
                    : ref && !valid ? '原模型或推理强度已不可用，请重新选择。'
                    : '沿用 Work 登录状态。请选择支持图片输入的模型。')}
                </p>
              )}
            </Field>
          </TabsContent>
        )}
        <TabsContent value="custom" className="min-w-0">
          {!!manual.length && (
            <Field className="mb-3">
              <FieldLabel htmlFor="custom-vision">本次服务已配置的模型</FieldLabel>
              <SelectField id="custom-vision" size="sm" className="w-full" label="本次服务已配置的模型"
                value={current?.work ? '' : library.selected} placeholder="选择自定义模型" options={manual}
                disabled={modelDisabled} change={(v) => void session.configure(v)} />
            </Field>
          )}
          <CustomSettings session={session} disabled={modelDisabled} />
        </TabsContent>
        {!hasTools ? (
          <p className="trial-help">请先准备下方的外部运行组件，完成后再选择测试模型。</p>
        ) : current && (changed || !!current.work !== (mode === 'work')) ? (
          <p className="trial-help truncate" title={modelName(library, state.workModels)}>当前使用 {modelName(library, state.workModels)}</p>
        ) : null}
        <p className="trial-help">确认 AI 试跑后，模型会收到任务内容和页面截图，可能产生费用。</p>
      </Tabs>
      <Separator />
      <div className="flex min-w-0 flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">运行组件</h3>
          <Button
            variant="ghost-muted"
            size="toolbar"
            disabled={!!busy}
            onClick={() => {
              if (state.workspace) void session.checkEnvironment();
              else void session.refresh();
            }}
          >
            {busy === 'checkEnvironment' ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
            刷新状态
          </Button>
        </div>
        <ul aria-label="运行组件" className="divide-y rounded-lg border px-3.5">
          {components.map(([name, version, ready]) => (
            <li key={name} className="flex flex-wrap items-center gap-2 py-2.5 text-[13px]">
              <span>{name}</span>
              <span className="text-xs text-muted-foreground">{version}</span>
              <span
                className={cn(
                  'ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground',
                  ready && 'text-status-success',
                )}
              >
                {ready ? <Check className="size-3.5" /> : <Circle className="size-2.5" />}
                {!runtime ? '待检测' : ready ? '已就绪' : '待准备'}
              </span>
            </li>
          ))}
        </ul>
        <p className="trial-help">Playwright 与 Midscene 按需安装到 Work 共享运行目录，也可复用本机已有组件。准备组件需要联网。</p>
        {playback && hasTools && !runtime?.browsers?.recording && (
          <p className="trial-help">准备 Chromium 后即可回看已保存的视频。此操作不更改录屏设置。</p>
        )}
        {job && (
          <p role="status" className="trial-help">
            {job.error ||
              (active(job.status)
                ? (job.stage || '准备中') + ' · ' + (job.progress ?? 0) + '%'
                : job.status === 'done'
                  ? '已完成安装'
                  : '安装已结束')}
          </p>
        )}
        {status && installing && session.api.has('trial.runtime.cancel') ? (
          <Button size="sm" disabled={!!busy} variant="outline" onClick={() => void session.cancelInstall()}>
            取消安装
          </Button>
        ) : (
          status &&
          needed &&
          session.api.has('trial.runtime.ensure') && (
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => void session.ensure(needed)}>
              {busy === 'ensure' ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" />}
              准备 {needed === 'playwright' ? 'Playwright' : needed === 'midscene' ? 'Midscene' : 'Chromium'}
            </Button>
          )
        )}
      </div>
      <Separator />
      <ScreenshotPolicyField value={state.project.draft.form.screenshotPolicy ?? 'all'} disabled={disabled}
        change={(screenshotPolicy) => session.edit({ ...state.project.draft, form: { ...state.project.draft.form, screenshotPolicy } })} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">连续录屏</h3>
          <SelectField
            size="sm"
            label="连续录屏"
            className="w-40"
            options={videoOptions}
            value={library.video ?? ''}
            placeholder="待检测"
            disabled={disabled || !hasTools || !library.video}
            change={(v) => {
              if (isVideoPolicy(v)) void session.setVideo(v);
            }}
          />
        </div>
        <p className="trial-help">
          {!hasTools
            ? '检测完成后可设置录屏。'
            : needed && library.video && library.video !== 'off'
              ? '请先点击「准备 Chromium」，完成后即可录屏。'
              : '仅录制受测网页，适用于本项目之后的试跑和复跑。视频保存在本机，可能包含敏感画面。'}
        </p>
      </div>
    </Modal>
  );
}
export function ReviewDialog({ session, state, close }: Props) {
  const [agreed, setAgreed] = useState(false);
  const { draft } = state.project;
  const { input } = plan(draft.form);
  const { review } = state;
  const preview = review?.preview,
    script = review?.request.trial.script;
  const row = preview?.plan.cases[0];
  const selected = state.library.models.find((m) => m.id === state.library.selected);
  const reviewModel = selected?.work && selected.work === preview?.plan.model
    ? modelName(state.library, state.workModels)
    : preview?.plan.model || '未配置';
  const canStart = !!review && session.api.supportsRuns() && !state.busy && (!script || agreed);
  return (
    <Modal
      title={script ? '核对脚本复跑' : preview ? '核对 AI 试跑' : '预览试跑'}
      description={
        preview ? '确认后由插件在本机执行。单条 Chromium 任务，最长 180 秒。' : '当前为本地解析结果。尚未访问网页或调用模型。'
      }
      close={close}
      footer={
        <>
          <Button size="sm" variant="outline" onClick={close}>
            {preview ? '取消' : '返回编辑'}
          </Button>
          {preview && (
            <Button size="sm" disabled={!canStart} onClick={() => void session.start()}>
              <Play data-icon="inline-start" />
              确认{script ? '复跑' : '试跑'}
            </Button>
          )}
        </>
      }
    >
      <Summary
        items={[
          ['目标网址', row?.url || input.url],
          ['操作', input.steps],
          ['通过条件', input.expected],
          ['浏览器', 'Chromium · ' + browserText(input.browser) + ' · 原址运行'],
          ...(isVideoPolicy(preview?.video) ? ([['连续录屏', videoOptions[preview.video]]] as [string, string][]) : []),
          ['截图留存', screenshotText(preview?.screenshotPolicy ?? draft.form.screenshotPolicy)],
          ['测试模型', script || !preview ? '不调用模型' : reviewModel],
          ...(script
            ? []
            : ([['重规划', limitText(preview?.plan.replanningLimit ?? input.replanningLimit)]] as [string, string][])),
          ...(row?.version ? ([['输入版本', row.version]] as [string, string][]) : []),
        ]}
      />
      {script ? (
        <>
          <Field className="gap-2">
            <FieldLabel htmlFor="reviewScript">Playwright · V{review.version}</FieldLabel>
            <Textarea
              variant="code"
              id="reviewScript"
              className="min-h-36 text-xs leading-5 md:text-xs"
              readOnly
              value={script}
            />
          </Field>
          <FieldLabel className="w-full items-start gap-2 text-[13px] leading-5">
            <Checkbox className="mt-0.5 shrink-0" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} />
            我已审阅代码，了解脚本有本机文件和网络访问权限，重复操作可能再次写入数据。
          </FieldLabel>
        </>
      ) : (
        <AlertText>
          {preview
            ? '将真实操作网站并向模型发送截图与任务内容，可能产生费用。停止不会撤销已提交的操作。'
            : state.accessIssue || upgrade}
        </AlertText>
      )}
      {!script && draft.script.text && preview && <p className="trial-help">新批次将替换当前脚本草稿。未另存的修改请先保存。</p>}
    </Modal>
  );
}
export function ImportDialog({ session, state, close }: Props) {
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [text, setText] = useState('');
  const [form, setForm] = useState<Form>();
  const [original] = useState(state.project.draft);
  const [revision] = useState(state.revision);
  const selection = session.api.has('testing.drafts.importSelection');
  const parsed = form ? plan(form) : null;
  const changed = original !== state.project.draft || state.revision !== revision || state.conflict;
  const existingUrl = plan(original.form).input.url;
  const conflict = !!(parsed && existingUrl && parsed.input.url && existingUrl !== parsed.input.url);
  function parse(value: string) {
    setError('');
    setForm(undefined);
    try {
      setForm(importText(value, original.form));
    } catch (e) {
      setError(message(e));
    }
  }
  async function bring() {
    setForm(undefined);
    setText('');
    setError('');
    setWaiting(true);
    try {
      const value = await session.api.selection(state.workspace);
      if (value.length > 12000) throw Error('所选消息过长，请缩短后再试。');
      setText(value);
      parse(value);
    } catch (e) {
      setError(message(e));
    } finally {
      setWaiting(false);
    }
  }
  return (
    <Modal
      title={selection ? '带入聊天需求' : '粘贴需求'}
      description="可在聊天中用 /test-trial 整理需求。这里只解析纯文本，采用后替换当前草稿，不会启动试跑。"
      close={close}
      footer={
        <>
          <Button variant="outline" size="sm" onClick={close}>
            取消
          </Button>
          {form ? (
            <Button
              size="sm"
              disabled={changed || conflict || !!parsed?.issue || waiting}
              onClick={() => {
                session.replace({ ...newDraft(), form });
                close();
              }}
            >
              采用草稿
            </Button>
          ) : (
            <Button size="sm" disabled={changed || !text.trim() || waiting} onClick={() => parse(text)}>
              查看解析
            </Button>
          )}
        </>
      }
    >
      {selection && (
        <Button variant="outline" size="sm" disabled={waiting || changed} onClick={() => void bring()}>
          {waiting ? <Spinner data-icon="inline-start" /> : <ExternalLink data-icon="inline-start" />}
          读取所选消息
        </Button>
      )}
      <Textarea
        aria-label="需求文本"
        rows={4}
        autoFocus
        maxLength={12000}
        placeholder="打开 https://example.com，点击保存，验证页面显示成功"
        value={text}
        disabled={waiting}
        onChange={(e) => {
          setText(e.target.value);
          setForm(undefined);
          setError('');
        }}
      />
      {parsed && (
        <Summary
          items={[
            ['入口', parsed.input.url || '待填写'],
            ['操作', parsed.input.steps],
            ['通过条件', parsed.input.expected],
          ]}
        />
      )}
      {(error || changed || conflict || parsed?.issue) && (
        <AlertText danger>
          {changed
            ? '项目或编辑内容已变化，请重新选择。'
            : conflict
              ? '所选网址与当前任务不同。请核对需求，或先新建试跑。'
              : error || parsed?.issue}
        </AlertText>
      )}
    </Modal>
  );
}
export function SaveDialog({ session, state, close }: Props) {
  const [draft] = useState(state.project.draft);
  const [name, setName] = useState(draft.name || nameOf(plan(draft.form).input.steps));
  const same = state.cases.some((row) => row.asset.name === name.trim());
  const host = session.api.has('trial.assets.save') && state.runtime?.tools !== false;
  return (
    <Modal
      title="另存为新用例"
      description={host ? '确认后在当前项目的插件测试库中创建一份新用例。' : '保存在当前项目的插件私有存储中。卸载前请导出备份。'}
      close={close}
      locked={!!state.busy}
      footer={
        <>
          <Button variant="outline" size="sm" onClick={close}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={!name.trim() || !!state.busy || state.project.draft !== draft || state.conflict}
            onClick={() => {
              void session.saveCase(name);
              close();
            }}
          >
            <Save data-icon="inline-start" />
            确认另存
          </Button>
        </>
      }
    >
      <FieldGroup>
        <Field className="trial-field">
          <FieldLabel htmlFor="saveName">用例名称</FieldLabel>
          <Input id="saveName" autoFocus value={name} maxLength={88} onChange={(e) => setName(e.target.value)} />
        </Field>
      </FieldGroup>
      {same && <p className="trial-help">项目中已有同名用例。本次将新增副本，保留原用例。</p>}
    </Modal>
  );
}
export function ExportDialog({ session, state, close }: Props) {
  // Keep the file being reviewed stable if another editor replaces the draft.
  const [draft] = useState(state.project.draft);
  const file = exportFile(asAsset(draft));
  const host = session.api.has('trial.assets.export');
  const [directory, setDirectory] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const [hint, setHint] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(file.text);
      setHint('已复制完整文件。');
    } catch {
      ref.current?.focus();
      ref.current?.select();
      setHint('已全选，请按 ⌘C 或 Ctrl+C 复制。');
    }
  }
  return (
    <Modal
      title="导出测试文件"
      description={host ? '核对完整内容，选择已关联的目录或通过 Work 关联新目录。' : '当前 Work 未开放文件导出。请复制完整内容，按下方文件名保存。'}
      close={close}
      footer={
        <>
          <Button size="sm" variant="outline" onClick={close}>
            取消
          </Button>
          <Button size="sm" variant={host ? 'outline' : 'default'} onClick={() => void copy()}>
            <Clipboard data-icon="inline-start" />
            复制内容
          </Button>
          {host && (
            <Button
              size="sm"
              disabled={!directory || state.project.draft !== draft || !!state.busy}
              onClick={() => {
                void session.export(directory);
                close();
              }}
            >
              <Download data-icon="inline-start" />
              保存文件
            </Button>
          )}
        </>
      }
    >
      {host && <DirectoryField work={session.api.work} value={directory} change={setDirectory} />}
      <Field className="min-w-0 gap-2">
        <FieldLabel htmlFor="exportContent" className="text-xs [overflow-wrap:anywhere]">
          {file.name}
        </FieldLabel>
        <Textarea
          ref={ref}
          id="exportContent"
          readOnly
          variant="code"
          spellCheck={false}
          rows={13}
          value={file.text}
          className="text-xs leading-5 md:text-xs"
        />
      </Field>
      <p className="trial-help" role="status">
        {hint ||
          (draft.format === 'yaml'
            ? 'YAML 未复跑，执行时仍需调用模型。'
            : draft.script.verifiedBy
              ? '已验证当前脚本正文。'
              : '当前脚本尚未通过复跑，请先审阅。')}
      </p>
    </Modal>
  );
}
export function UtilityDialog({
  session,
  state,
  close,
  kind,
  current,
  step,
}: Props & { kind: Overlay; current?: Run; step?: number }) {
  if (kind === 'summary' && current) {
    const text = failureSummary(current, step);
    return (
      <Modal
        title="预览失败摘要"
        description="只包含下方信息。不会附加网址、脚本、截图、页面内容或原始错误。"
        close={close}
        footer={
          <>
            <Button size="sm" variant="outline" onClick={close}>
              取消
            </Button>
            <Button
              size="sm"
              disabled={!session.api.canOpenTask()}
              onClick={() => {
                void session.api.task(text).catch(session.report);
                close();
              }}
            >
              <Send data-icon="inline-start" />
              打开聊天草稿
            </Button>
          </>
        }
      >
        <Textarea variant="code" aria-label="脱敏失败摘要" value={text} readOnly rows={6} />

      </Modal>
    );
  }
  if (kind === 'new')
    return (
      <Modal
        title="新建试跑任务"
        description="当前草稿将被替换，已另存的用例和历史记录会保留。"
        close={close}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={close}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => {
                session.replace();
                close();
              }}
            >
              <FilePlus2 data-icon="inline-start" />
              新建试跑
            </Button>
          </>
        }
      >

      </Modal>
    );
  if (kind === 'detach')
    return (
      <Modal
        title="核对未确认的请求"
        description="请先查看运行历史。停止查询不会取消已启动的批次，重复提交可能产生费用或重复写入。"
        close={close}
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                session.detach();
                close();
              }}
            >
              已核对，停止查询
            </Button>
            <Button
              size="sm"
              onClick={() => {
                void session.sync();
                close();
              }}
            >
              <FolderOpen data-icon="inline-start" />
              重新查询
            </Button>
          </>
        }
      >
        <p className="trial-help">请求编号 · {state.project.ticket?.requestId}</p>

      </Modal>
    );
  return null;
}
