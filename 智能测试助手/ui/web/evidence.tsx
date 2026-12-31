import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  FileCode2,
  GitCompare,
  History,
  Image,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Sparkles,
  SquarePen,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { SelectField } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Blank, IconButton, Problem, Status, Tabs, type Props } from './kit.tsx';
import {
  active,
  browsers,
  dateText,
  duration,
  errorText,
  profileLabel,
  type Finding,
  type Replay,
  type Row,
  type RowRef,
  type Run,
} from './model.ts';
import { current } from './workspace.ts';
import { ReplayPlayer } from '../shared/replay/player.tsx';
import { checkedImage, readReplay } from '../shared/replay/timeline.ts';
import type { Replay as Timeline, ReplayClient } from '../shared/contracts/replay.ts';
import type { Client } from './client.ts';
import { Recording, type RecordingAPI, type VideoRequest } from '../video.tsx';

export function offset(data: Timeline, sequence: number) {
  const step = data.items.find((x) => x.seq === sequence);
  const start = data.videoStarted;
  if (!step?.at || !start || step.at < start || !step.duration) return null;
  return Math.max(0, step.at + step.duration - start - 3000);
}
function replayClient(client: Client, openVideo?: (request: VideoRequest) => void): ReplayClient {
  return {
    list: ({ cursor, ...params }) => client.call('replay.list', { ...params, cursor: Number(cursor) }),
    image: client.has('replay.image') ? (q) => client.call('replay.image', q) : undefined,
    video: client.has('video.read') && client.has('video.close') && openVideo
      ? async (q) => openVideo(q)
      : undefined,
  };
}
function Comparison({
  d,
  s,
  refRow,
  row,
  finding,
  canRead,
}: Props & { refRow: RowRef; row: Row; finding?: Finding; canRead: boolean }) {
  const [kind, setKind] = useState<'current' | 'last' | 'base' | 'diff'>('current');
  const [src, setSrc] = useState(''),
    [issue, setIssue] = useState(''),
    [approved, setApproved] = useState(false);
  const v = row.visual;
  const { runId, rowId } = refRow;
  const last = finding?.lastPassedId;
  useEffect(() => {
    if (!s.visible) return;
    let live = true;
    setSrc('');
    setIssue('');
    const load = async () => {
      if (kind === 'last' && !last) throw Error('没有相同条件下的通过记录');
      const result =
        kind === 'base' || kind === 'diff'
          ? await d.client.call('visual.image', { runId, rowId, kind })
          : await d.client.call('replay.image', { rowId, runId: kind === 'last' ? last! : runId, kind: 'screenshot' });
      if (live) setSrc(checkedImage(result));
    };
    void load().catch((e) => {
      if (live) setIssue(errorText(e));
    });
    return () => {
      live = false;
    };
  }, [kind, s.visible, d, last, rowId, runId]);
  function approve() {
    if (!v?.currentHash || !src || kind !== 'current' || v.state === 'error') return;
    void d.act(async () => {
      await d.client.call('visual.approve', { ...refRow, key: v.currentHash! });
      setApproved(true);
    });
  }
  const options = [
    { value: 'current', label: '当前截图', disabled: !canRead },
    ...(last ? [{ value: 'last', label: '上次通过' }] : []),
    ...(v?.baseHash ? [{ value: 'base', label: '已批基线' }] : []),
    ...(v?.state === 'changed' ? [{ value: 'diff', label: '像素差异' }] : []),
  ];
  return (
    <div className="grid min-w-0 gap-2 rounded-lg border p-3">
      <SelectField
        label="截图对照"
        size="sm"
        value={kind}
        change={(v) => {
          setSrc('');
          setKind(v as typeof kind);
        }}
        options={options}
      />
      {src ? (
        <img alt="对照截图" className="max-h-[48dvh] w-full rounded-md border object-contain" src={src} />
      ) : issue ? (
        <Problem message={issue} />
      ) : (
        <Spinner />
      )}
      {v && <p className="hint">{v.message}</p>}
      {v && v.currentHash && v.state !== 'error' && v.state !== 'passed' && kind === 'current' && src && (
        <>
          <Button
            variant="outline"
            size="toolbar"
            onClick={approve}
            disabled={s.busy || approved || !d.client.has('visual.approve')}
          >
            {approved ? <Check data-icon="inline-start" /> : <Image data-icon="inline-start" />}
            {approved ? '已批准，下次生效' : '审阅并批准当前基线'}
          </Button>
          <p className="hint">批准仅影响后续比较，原始结果保留。</p>
        </>
      )}
    </div>
  );
}
export function Evidence({ d, s, run, row }: Props & { run: Run; row: Row }) {
  const [timeline, setTimeline] = useState<Timeline>();
  const [request, setRequest] = useState<Replay>();
  const [finding, setFinding] = useState<Finding>();
  const [error, setError] = useState('');
  const [diagnosisError, setDiagnosisError] = useState('');
  const [tick, setTick] = useState(0);
  const [baseId, setBaseId] = useState('');
  const [section, setSection] = useState<'timeline' | 'compare' | 'network'>('timeline');
  const [video, setVideo] = useState<VideoRequest>();
  const runId = run.runId,
    rowId = row.rowId;
  const client = useMemo(() => replayClient(d.client, (request) => {
    const seek = timeline ? offset(timeline, request.seq) : null;
    setVideo({ ...request, offsetMs: seek ?? 0 });
    if (seek === null) d.note('无法可靠定位本步，录屏从头播放');
  }), [d, timeline]);
  const recording = useMemo<RecordingAPI>(() => ({
    videoRead: (ref, offsetMs, token, signal) => d.client.call('video.read', { ...ref, offsetMs, token }, signal),
    videoClose: (token) => d.client.closeVideo(token),
  }), [d.client]);
  const live = active(row.status);
  useEffect(() => {
    if (!s.visible || !d.client.has('replay.list')) return;
    let on = true;
    setError('');
    const reader = replayClient(d.client);
    let first: Replay | undefined;
    void readReplay(
      {
        ...reader,
        list: async (q) => {
          const output = (await reader.list(q)) as Replay;
          if (!q.cursor) first = output;
          return output;
        },
      },
      { runId, rowId },
      () => on && s.visible,
    )
      .then((value) => {
        if (on) {
          setTimeline({ ...value, hasVideo: row.hasVideo });
          setRequest(first);
        }
      })
      .catch((e) => {
        if (on) setError(errorText(e));
      });
    return () => {
      on = false;
    };
  }, [d, runId, rowId, s.visible, row.hasVideo, row.status, tick, live ? run.last : '']);
  useEffect(() => {
    if (!s.visible || active(run.status) || !d.client.has('reports.diagnose')) return;
    let on = true;
    setDiagnosisError('');
    setFinding(undefined);
    void d.client
      .call('reports.diagnose', { runId, baseId })
      .then((items) => {
        if (on) setFinding(items?.find((f) => f.caseId === rowId));
      })
      .catch((e) => {
        if (on) setDiagnosisError(errorText(e));
      });
    return () => {
      on = false;
    };
  }, [d, run.status, runId, rowId, s.visible, tick, baseId]);
  const saved = s.assets.cases.find((x) => x.id === row.baseId);
  const editable = saved && current(s, saved.id);
  const canCompare = !!timeline?.screenshot || !!row.visual;
  function editCase() {
    if (!saved) return;
    d.focus(saved.id);
    d.patch({ browser: run.browser, inspect: 'evidence' });
    d.note('已打开原用例。修改并保存后，可在证据中仅复测此行。');
  }
  function ask() {
    if (!saved) return;
    d.focus(saved.id);
    d.patch({ browser: run.browser });
    d.show({
      kind: 'chat',
      failure: [row.category || finding?.failure, finding?.advice, timeline?.error].filter(Boolean).join('\n') || '此行未通过',
    });
  }
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" aria-label="当前行证据">
      <header className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Status value={row.status} />
          <span className="hint mr-auto">第 {row.index + 1} 行</span>
          <IconButton
            icon={s.pinned ? PinOff : Pin}
            label={s.pinned ? '取消固定证据' : '固定当前证据'}
            aria-pressed={s.pinned}
            onClick={() => d.patch({ pinned: !s.pinned })}
          />
          <IconButton label="刷新证据" icon={RefreshCw} onClick={() => setTick(tick + 1)} />
        </div>
        <h3 className="text-[14px] leading-5 font-medium wrap-anywhere">{row.name}</h3>
        <p className="hint">
          {browsers[run.browser]} · {dateText(run.started)}
          {row.profile && (
            <>
              <br />
              {profileLabel(row.profile)}
            </>
          )}
        </p>
      </header>
      {row.status === 'failed' && !active(run.status) && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="toolbar" disabled={s.busy} onClick={() => d.retry(row)}>
            <RotateCcw data-icon="inline-start" />
            仅复测此行
          </Button>
          {editable && (
            <Button size="toolbar" variant="outline" onClick={editCase}>
              <SquarePen data-icon="inline-start" />
              修复用例
            </Button>
          )}
          {editable && d.client.canChat && (
            <Button size="toolbar" variant="outline" onClick={ask}>
              <Sparkles data-icon="inline-start" />
              AI 修复草稿
            </Button>
          )}
        </div>
      )}
      {row.mode !== 'script' && d.client.has('drafts.generated') && !live && (
        <Button variant="outline" size="toolbar" disabled={s.busy} onClick={() => d.generated(row)}>
          <FileCode2 data-icon="inline-start" />
          提取脚本草稿
        </Button>
      )}
      {finding && (
        <div className="grid min-w-0 gap-1.5 rounded-md bg-muted/50 p-2.5 text-xs leading-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="rounded-md">
              {finding.change}
            </Badge>
            {finding.failure || row.category}
            {finding.changed ? ' · 版本已改' : ''}
          </div>
          {finding.advice && <p>{finding.advice}</p>}
          {finding.lastPassedId && <p className="hint">上次通过 · {dateText(finding.lastPassedAt)}</p>}
          {finding.previousId && (
            <p className="hint">
              耗时变化 {finding.delta > 0 ? '+' : finding.delta < 0 ? '−' : ''}
              {duration(Math.abs(finding.delta))}
            </p>
          )}
          {s.view === 'history' && (
            <SelectField
              label="比较批次"
              size="xs"
              value={baseId}
              change={setBaseId}
              options={[
                { value: '', label: '自动比较上次执行' },
                ...s.reports.items
                  .filter((x) => !active(x.status) && x.runId !== runId && x.browser === run.browser)
                  .map((x) => ({ value: x.runId, label: dateText(x.started) + ' ' + x.name })),
              ]}
            />
          )}
        </div>
      )}
      {diagnosisError && (
        <Problem
          message={diagnosisError}
          dismiss={() => {
            setBaseId('');
            setDiagnosisError('');
          }}
        />
      )}
      <Tabs
        label="证据类型"
        value={section}
        options={[
          { id: 'timeline', label: '回放', icon: History },
          { id: 'compare', label: '对照', icon: GitCompare },
          { id: 'network', label: '请求' },
        ]}
        change={setSection}
      />
      {!d.client.has('replay.list') ? (
        <p className="hint">需授权查看本批次的回放和截图。</p>
      ) : error ? (
        <Problem message={error} />
      ) : !timeline ? (
        <Spinner />
      ) : section === 'timeline' ? (
        <>
          {video && video.runId === runId && video.rowId === rowId && s.visible ? <Recording
            key={video.runId + '/' + video.rowId + '/' + video.seq + '/' + video.offsetMs}
            api={recording}
            request={video}
            data={timeline}
            media={client}
            close={() => setVideo(undefined)}
            canExport={false}
          /> : <ReplayPlayer
            data={timeline}
            client={client}
            visible={s.visible}
            live={live}
            totalMs={row.duration}
            tokens={row.tokens}
            replans={row.mode === 'script' ? undefined : row.replans}
          />}
          {row.visual && (
            <Button size="toolbar" variant="outline" onClick={() => setSection('compare')}>
              <Image data-icon="inline-start" />
              查看视觉回归
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          )}
        </>
      ) : section === 'compare' ? (
        canCompare ? (
          <Comparison d={d} s={s} refRow={{ runId, rowId }} finding={finding} row={row} canRead={!!timeline.screenshot} />
        ) : (
          <Blank title="本行未留存截图" icon={Image}>
            没有可比较的页面图像。
          </Blank>
        )
      ) : (
        <div className="grid min-w-0 gap-2 text-xs">
          {request?.evidence && (
            <p className="hint">
              控制台 {request.evidence.console} · 异常 {request.evidence.exceptions} · 网络 {request.evidence.network} · 模拟命中{' '}
              {request.evidence.mockHits}
            </p>
          )}
          {request?.capture?.calls?.length ? (
            <>
              <p className="hint">
                已采集 {request.capture.count} 条请求{request.capture.truncated ? '，仅显示部分记录' : ''}
              </p>
              {request.capture.calls.map((item, i) => (
                <div key={i} className="grid gap-1 border-b py-1.5">
                  <code className="wrap-anywhere">
                    {item.method} {item.path.split(/[?#]/)[0]}
                  </code>
                  <p className="hint">
                    第 {item.step} 步 · {item.status || '无响应'} · {duration(item.elapsed)}
                  </p>
                </div>
              ))}
            </>
          ) : (
            <p className="hint">本行没有可用的请求摘要。模拟请求不会更新真实动线。</p>
          )}
        </div>
      )}
    </section>
  );
}
