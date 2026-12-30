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
  Settings2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Spinner } from '@/components/ui/spinner';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/class-names';
import { active } from './shared/replay/timeline.ts';
import { asAsset, browserText, exportFile, importText, limitText, nameOf, newDraft, plan, type Form } from './core/trial.ts';
import {
  failureSummary,
  isVideoPolicy,
  message,
  modelName,
  nextComponent,
  upgrade,
  videoOptions,
  type Run,
} from './core/client.ts';
import { AlertText, Modal, Summary, type Overlay, type ScreenProps } from './common.tsx';

type Props = ScreenProps & { close: () => void };
export function Environment({ state, session, close }: Props) {
  const { runtime, library, job, busy } = state;
  const supported = session.api.supportsRuns();
  const browser = state.project.draft.form.browser;
  const needed = nextComponent(runtime, browser, library.video);
  const canSetVideo = session.api.has('testing.trial.setVideo');
  const hasTools = !!runtime?.tools;
  const installing = !!state.project.jobId;
  const disabled = !!busy || !!state.project.ticket || installing;
  const models = library.models.map((m) => ({ value: m.id, label: m.label }));
  const status = !!state.workspace;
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
    ...(['node', 'base', 'playwright', 'midscene'] as const).map((id): [string, string, boolean] => {
      const component = runtime?.components?.find((item) => item.id === id);
      const name = {
        node: 'Node.js',
        base: '基础组件',
        playwright: 'Playwright',
        midscene: 'Midscene',
      }[id];
      const version = component
        ? (component.version || '未安装') +
          ' · 最低 ' +
          component.minimumVersion +
          (component.status === 'ready' ? (component.source === 'local' ? ' · 使用本机' : ' · 共享组件') : '')
        : id === 'node'
          ? runtime?.nodeVersion || String(runtime?.node || '')
          : id === 'base'
            ? ''
            : runtime?.[id] || '';
      return [name, version, component ? component.status === 'ready' : hasTools];
    }),
    ['Chromium', browserText(browser), !nextComponent(runtime, browser)],
  ];
  if (library.video && library.video !== 'off') components.push(['FFmpeg', '连续录屏', !!runtime?.browsers?.ffmpeg]);
  return (
    <Modal
      title="运行环境"
      description="本地运行环境只需准备一次，所有测试插件共用。本机版本达到最低要求时直接使用，缺失或过低时再安装。"
      close={close}
      footer={
        <>
          <Button size="sm" onClick={close}>
            完成
          </Button>
        </>
      }
    >
      {state.error && <AlertText danger>{state.error}</AlertText>}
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
        <ul className="divide-y rounded-lg border px-3.5">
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
        {status && installing && session.api.has('testing.runtime.cancel') ? (
          <Button size="sm" disabled={!!busy} variant="outline" onClick={() => void session.cancelInstall()}>
            取消安装
          </Button>
        ) : (
          status &&
          needed &&
          session.api.has('testing.runtime.ensure') && (
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => void session.ensure(needed)}>
              {busy === 'ensure' ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" />}
              准备
              {needed === 'tools' ? '运行组件' : needed === 'ffmpeg' ? ' FFmpeg' : ' Chromium'}
            </Button>
          )
        )}
      </div>
      <Separator />
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">连续录屏</h3>
          {canSetVideo && (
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
          )}
        </div>
        <p className="trial-help">
          {!canSetVideo
            ? '当前 Work 未提供录屏设置，请使用支持连续录屏设置的版本。'
            : !hasTools
              ? '准备运行组件后可设置录屏。'
              : '对本项目后续试跑和复跑生效。浏览器视频保存在本机，可能包含敏感画面。'}
        </p>
      </div>
      <Separator />
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-medium">Midscene 测试模型</h3>
        <p className="trial-help">
          与 Work 聊天模型分开配置。只在宿主中填写连接信息。AI 试跑会发送截图与任务内容，可能产生费用。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {models.length > 0 ? (
            <SelectField
              size="sm"
              className="min-w-36 flex-1"
              label="测试模型"
              value={library.selected}
              placeholder="请选择模型"
              options={models}
              disabled={disabled || !session.api.has('testing.models.select')}
              change={(v) => void session.configure(v)}
            />
          ) : (
            <span className="mr-auto text-[13px] text-muted-foreground">
              {hasTools ? modelName(library) : '请先准备运行组件'}
            </span>
          )}
          {status && session.api.has('testing.models.select') && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !hasTools || !library.revision}
              onClick={() => void session.configure()}
            >
              {busy === 'model' ? <Spinner data-icon="inline-start" /> : <Settings2 data-icon="inline-start" />}
              配置模型
            </Button>
          )}
        </div>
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
  const canStart = !!review && session.api.supportsRuns() && !state.busy && (!script || agreed);
  return (
    <Modal
      title={script ? '核对脚本复跑' : preview ? '核对 AI 试跑' : '预览试跑'}
      wide={!!script}
      description={
        preview ? '确认后交由 Work 审阅。单条 Chromium 任务，最长 180 秒。' : '当前为本地解析结果。尚未访问网页或调用模型。'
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
          ['测试模型', script || !preview ? '不调用模型' : preview.plan.model || '未配置'],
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
  const host = session.api.has('testing.assets.save');
  return (
    <Modal
      lightweight
      title="另存为新用例"
      description={host ? '在当前项目创建一份新用例，保存前由 Work 确认。' : '保存在当前项目的插件私有存储中。卸载前请导出备份。'}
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
  const host = session.api.has('testing.assets.export');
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
      description={host ? '核对完整内容，保存位置由 Work 选择。' : '当前 Work 未开放文件导出。请复制完整内容，按下方文件名保存。'}
      close={close}
      wide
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
              disabled={state.project.draft !== draft}
              onClick={() => {
                void session.export();
                close();
              }}
            >
              <Download data-icon="inline-start" />
              选择保存位置
            </Button>
          )}
        </>
      }
    >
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
