import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Columns2, FileCode2, ListRestart, MessagesSquare, RefreshCw, Video, VideoOff } from 'lucide-react';
import { scriptVerdict } from './core/project.ts';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { SelectField } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { ReplayPlayer, StateBadge } from './shared/replay/player.tsx';
import { active, failed, readReplay } from './shared/replay/timeline.ts';
import type { Replay, ReplayClient } from './shared/contracts/replay.ts';
import { samples } from './shared/contracts/samples.ts';
import { message, workLabel, type Run } from './core/client.ts';
import { AlertText, timeLabel, type Open, type ScreenProps } from './common.tsx';
import { Recording, type VideoRequest } from './video.tsx';
import openImage from './example/open.png?inline';
import typeImage from './example/type.png?inline';
import doneImage from './example/done.png?inline';

const exampleClient: ReplayClient = {
  list: async () => ({ items: [] }),
  image: async ({ seq }) => (seq === 1 ? openImage : seq === 2 ? typeImage : doneImage),
};
const options = {
  todo: '添加待办「准备周报」',
  web: '网页 · 无图步骤',
  ai: '网页 · 混合批次',
  http: '接口 · 断言失败',
  desktop: '本机 · 文字回放',
  broken: '损坏索引 · 还原步骤',
};
export function Sample({ visible }: { visible: boolean }) {
  const [which, setWhich] = useState<keyof typeof samples>('todo');
  return (
    <section className="trial-record flex min-w-0 flex-col gap-3" aria-label="示例回放">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <SelectField
          label="回放示例"
          value={which}
          options={options}
          change={(v) => setWhich(v as keyof typeof samples)}
          size="sm"
          className="-ml-1.5 w-auto max-w-full border-transparent bg-transparent px-1.5 font-medium shadow-none hover:bg-accent dark:bg-transparent"
        />
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {which !== 'todo' && <Badge variant="secondary">示例</Badge>}仅演示 · 不计入历史
        </span>
      </div>
      <ReplayPlayer data={samples[which]} sample client={exampleClient} visible={visible} label="127.0.0.1:4173" />
    </section>
  );
}
export function Evidence({
  session,
  state,
  run,
  open,
  compare = false,
  reportStep,
}: ScreenProps & { run: Run; open?: Open; compare?: boolean; reportStep?: (value?: number) => void }) {
  const [data, setData] = useState<Replay>();
  const [error, setError] = useState('');
  const [watching, setWatching] = useState<VideoRequest>();
  useEffect(() => { if (!state.visible) setWatching(undefined); }, [state.visible]);
  const [retry, setRetry] = useState(0);
  const row = run.rows[0];
  const live = active(run.status);
  const { visible, revision } = state;
  const media = useMemo(
    () => ({
      list: session.api.media.list,
      image: session.api.has('trial.replay.image') ? session.api.media.image : undefined,
      video: session.api.has('trial.video.read') ? async (request: VideoRequest) => setWatching(request) : undefined,
    }),
    [session, revision],
  );
  useEffect(() => {
    if (!visible || !row) return;
    let stale = false;
    setError('');
    void readReplay(media, { runId: run.runId, rowId: row.rowId }, () => !stale && session.snapshot().visible)
      .then((result) => {
        if (stale) return;
        setData({ ...result, hasVideo: row.hasVideo, error: result.error || run.error });
        reportStep?.(result.items.find((f) => failed(f.status))?.seq ?? result.failedStep);
      })
      .catch((e) => {
        if (!stale) setError(message(e));
      });
    return () => {
      stale = true;
    };
  }, [session, run, row, media, visible, retry, reportStep]);
  const record = state.project.history.find((r) => r.runId === run.runId);
  const mode = row?.mode ?? record?.mode;
  const model = run.model && workLabel(run.model, state.workModels);
  const name = mode === 'script' ? '脚本复跑' + (record?.version ? ' V' + record.version : '') : 'AI 试跑';
  const title = run.name?.replace(/^(?:提示词试跑|AI 试跑|脚本复跑)\s*·\s*/, '') || name;
  const status = data?.items.some((s) => failed(s.status)) && failed(run.status);
  // A recording can outlive its step index. Always offer playback from the beginning.
  return (
    <section className="trial-record flex min-w-0 flex-col gap-3" aria-label={name + '记录'}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 className="mr-auto min-w-0 truncate text-base font-semibold tracking-tight" title={title}>
          {title}
        </h2>
        <StateBadge status={run.status} />
      </div>
      <div className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span>{name}</span>
        <span>·</span>
        <span>{timeLabel(run.started)}</span>
        <span>·</span>
        <span>{run.browser === 'headless' ? '无头' : '可视化'}</span>
        {mode === 'script' ? (
          <span>不调用模型</span>
        ) : (
          model && <span className="max-w-full truncate" title={model}>{model}</span>
        )}
        {!live && (
          <div className="ml-auto flex flex-wrap items-center gap-1">
            {row?.hasVideo && media.video ? (
              <Button size="xs" disabled={!!watching} onClick={() => setWatching({ runId: run.runId, rowId: row.rowId, seq: 1, offsetMs: 0 })}>
                <Video data-icon="inline-start" />
                播放视频
              </Button>
            ) : row?.hasVideo ? (
              <span>录屏服务未连接</span>
            ) : row && open ? (
              <Button
                size="xs"
                variant="ghost-muted"
                title="本次未保存视频，打开运行环境查看录屏设置"
                onClick={() => open('environment')}
              >
                <VideoOff data-icon="inline-start" />
                未保存视频
              </Button>
            ) : null}
            {open && failed(run.status) && session.api.canOpenTask() && (
              <Button variant="ghost-muted" size="xs" onClick={() => open('summary')}>
                <MessagesSquare data-icon="inline-start" />
                分析失败
              </Button>
            )}
            {open && (
              <Button size="xs" variant="ghost-muted" onClick={() => open('compare')}>
                <Columns2 data-icon="inline-start" />
                对照
              </Button>
            )}
          </div>
        )}
      </div>
      {watching && visible && (
        <Recording api={session.api} request={watching} data={data} media={media} close={() => setWatching(undefined)}
          checkEnvironment={open && (() => {
            open('playbackEnvironment');
            void session.checkEnvironment();
          })} />
      )}
      {error && (
        <AlertText>
          {error}
          <Button className="ml-1" size="xs" variant="outline" onClick={() => setRetry((i) => i + 1)}>
            <RefreshCw data-icon="inline-start" />
            重读步骤
          </Button>
        </AlertText>
      )}
      {!data && !error && (
        <p className="flex items-center gap-2 py-5 text-[13px] text-muted-foreground">
          <Spinner />
          {live ? run.last || '等待执行步骤…' : '读取步骤…'}
        </p>
      )}
      {data && (
        <div className={watching ? 'hidden' : 'contents'}>
          <ReplayPlayer
            data={data}
            client={media}
            live={live}
            visible={visible && !watching}
            label={mode === 'script' ? 'Playwright · Chromium · 步骤截图' : 'Midscene · Chromium · 步骤截图'}
            totalMs={run.duration}
            showUsage={mode === 'ai'}
            tokens={row?.tokens || run.tokens}
            replans={mode === 'ai' ? row?.replans : undefined}
          />
        </div>
      )}
      {!data?.error && (run.error || (failed(run.status) && row?.category && !status)) && (
        <AlertText danger>{run.error || row?.category}</AlertText>
      )}
      {compare && <span className="text-xs text-muted-foreground">批次 {run.runId}</span>}
    </section>
  );
}
export function Results({
  session,
  state,
  open,
  viewed,
  back,
  toScript,
  reportStep,
}: ScreenProps & {
  open: Open;
  viewed?: Run;
  back: () => void;
  toScript: () => void;
  reportStep: (step?: number) => void;
}) {
  const { project } = state;
  const current = viewed ?? project.latest;
  const { script } = project.draft;
  if (project.ticket && !project.latest && !viewed)
    return (
      <div className="flex items-center gap-3 text-sm">
        <Spinner />
        正在同步本次执行…
      </div>
    );
  if (!current) return <Sample visible={state.visible} />;
  // The run is saved before Work returns the generated script. Only advertise a
  // replayable version once the editor can actually display it.
  const showDraft = !viewed && !!script.source && !project.ticket &&
    !!(script.text || state.busy === 'generate' || state.generationError);
  return (
    <div className="trial-results flex min-w-0 flex-col gap-4 pointer-fine:gap-3">
      {viewed && (
        <div className="flex items-center justify-between gap-2">
          <Badge variant="secondary" className="rounded-md">
            历史记录 · 只读
          </Badge>
          <Button variant="ghost-muted" size="xs" onClick={back}>
            <ListRestart data-icon="inline-start" />
            返回当前任务
          </Button>
        </div>
      )}
      {showDraft && (
        <Button
          className="flex items-center gap-2 rounded-lg border bg-muted/35 px-3 py-2.5 text-left text-[13px] hover:bg-accent"
          variant="plain"
          onClick={toScript}
        >
          <FileCode2 className="size-4 shrink-0" data-icon="inline-start" />
          <span className="mr-auto min-w-0 wrap-anywhere">
            {state.busy === 'generate'
              ? '正在生成 Playwright 草稿…'
              : state.generationError && !script.text
                ? '脚本草稿读取失败，可重新读取'
                : 'AI 试跑通过，V' + script.version + ' ' + scriptVerdict(project)}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">查看脚本</span>
          <ArrowRight className="size-3.5" data-icon="inline-end" />
        </Button>
      )}
      {!viewed && !project.ticket && !script.source && current.status === 'passed' && (
        <p className="trial-help">任务已更改。下方是上一次执行记录，请重新试跑后再生成脚本。</p>
      )}
      <Evidence key={current.runId} session={session} state={state} run={current} open={open} reportStep={reportStep} />
    </div>
  );
}
