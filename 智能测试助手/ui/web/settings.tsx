import { ScreenshotPolicyField } from '../shared/evidence-policy.tsx';
import { useEffect, useState } from 'react';
import { CircleCheck, Download, MonitorCog, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Blank, IconButton, NumberField, Pick, Popup, Primary, Problem, type Props } from './kit.tsx';
import { errorText, videos, type Install, type Runtime, type Video } from './model.ts';

export function Settings({ d, s, revision }: Props & { revision: string }) {
  const a = s.assets;
  const [screenshotPolicy, setScreenshotPolicy] = useState(a.screenshotPolicy);
  const [video, setVideo] = useState(a.video),
    [budget, setBudget] = useState(a.monthlyTokens);
  const [model, setModel] = useState(a.selected === 'env' ? '' : a.selected);
  const providers = a.providers.flatMap((p) =>
    (p.models ?? []).map((m) => ({
      value: p.id + ':' + m.id,
      label: p.name + ' · ' + m.id,
    })),
  );
  function apply() {
    if (!Number.isSafeInteger(budget) || budget < 0) return d.problem('每月提醒额度需要是非负整数');
    d.submit(
      'assets.settings',
      {
        settings: {
          video,
          screenshotPolicy,
          monthlyTokens: budget,
          workers: a.limit,
          replanningLimit: a.replanningLimit,
        },
      },
      revision,
    );
  }
  return (
    <Popup
      d={d}
      s={s}
      title="运行设置"
      description="截图和录屏策略独立生效，适用于后续运行。测试模型通过 Work 单独管理。"
      footer={
        <Primary s={s} onClick={apply}>
          保存设置
        </Primary>
      }
    >
      <ScreenshotPolicyField value={screenshotPolicy} change={setScreenshotPolicy} disabled={s.busy} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Pick label="录屏保留策略" value={video} options={videos} change={(v) => setVideo(v as Video)} />
        <NumberField label="每月 Token 提醒额度" value={budget} min={0} change={setBudget} />
      </div>
      <p className="hint">0 表示不设提醒。录屏可能包含业务页面，请使用专用测试环境。</p>
      <div className="grid gap-3 border-t pt-4">
        <div className="flex items-center justify-between">
          <h3 className="section-title">Midscene 测试模型</h3>
          <Button
            variant="outline"
            size="toolbar"
            disabled={!d.client.has('models.select') || s.busy}
            onClick={() => d.submit('models.select', { id: '' }, revision, '已提交模型配置')}
          >
            <Plus data-icon="inline-start" />
            添加模型
          </Button>
        </div>
        {providers.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-32 grow">
              <Pick label="模型" options={providers} placeholder="请选择模型" value={model} change={setModel} />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!model || s.busy || a.selected === model}
              onClick={() => d.submit('models.select', { id: model }, revision)}
            >
              切换模型
            </Button>
            <IconButton
              icon={Trash2}
              label="移除模型"
              disabled={!model || s.busy || !d.client.has('models.remove')}
              onClick={() => d.submit('models.remove', { id: model.split(':')[0]! }, revision, '已移除模型')}
            />
          </div>
        )}
        <p className="hint">
          {d.client.has('models.select')
            ? '模型密钥保存在当前项目的插件私有文件中。AI 操作会将页面截图和测试指令发送给模型，可能产生费用。'
            : '当前没有模型配置权限。纯脚本无需模型。'}
        </p>
      </div>
      <Button size="sm" variant="outline" className="justify-self-start" onClick={() => d.show({ kind: 'runtime' })}>
        <MonitorCog data-icon="inline-start" />
        检查运行组件
      </Button>
    </Popup>
  );
}
export function Components({ s, d }: Props) {
  const [runtime, set] = useState<Runtime>();
  const [job, change] = useState<Install>();
  const [error, setError] = useState(''),
    [tick, refresh] = useState(0);
  const can = d.client.has('runtime.status');
  useEffect(() => {
    if (!can || !s.visible) return;
    let live = true;
    setError('');
    void d.client
      .call('runtime.status', {})
      .then((status) => {
        if (live) set(status);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [s.visible, can, d, tick]);
  useEffect(() => {
    if (!s.visible || !job || job.status !== 'running' || !d.client.has('runtime.progress')) return;
    let on = true;
    const timer = setTimeout(
      () =>
        void d.client
          .call('runtime.progress', { id: job.id })
          .then((x) => {
            if (on) {
              change(x);
              if (x.status !== 'running') refresh((v) => v + 1);
            }
          })
          .catch((e) => {
            if (on) setError(errorText(e));
          }),
      800,
    );
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [s.visible, d, job, tick]);
  function ensure(component: string) {
    void d.act(async () => {
      const status = await d.client.call('runtime.ensure', { component });
      if ('id' in status) change(status);
      else {
        set(status);
        refresh(tick + 1);
        if (status.tools) void d.refresh();
      }
    });
  }
  const lines: [string, string, boolean][] = [
    ['tools', '执行组件', !!runtime?.tools],
    [
      'chromium-headless-shell',
      'Chromium 无头',
      !!(
        runtime?.browsers?.['chromium-headless-shell'] ||
        runtime?.browsers?.chromium ||
        runtime?.browsers?.chrome ||
        runtime?.browsers?.msedge
      ),
    ],
    ['chromium', 'Chromium 可视化', !!(runtime?.browsers?.chromium || runtime?.browsers?.chrome || runtime?.browsers?.msedge)],
    ['firefox', 'Firefox', !!runtime?.browsers?.firefox],
    ['webkit', 'WebKit', !!runtime?.browsers?.webkit],
    ['ego', 'ego lite', !!runtime?.ego],
  ];
  // A system browser can be available without Playwright's recording tools.
  if (runtime?.tools && runtime.browsers?.ffmpeg === false && Object.values(runtime.browsers).some(Boolean)) {
    lines.push(['ffmpeg', '补齐录屏支持', false]);
  }
  return (
    <Popup
      d={d}
      s={s}
      title="运行组件"
      description="Work 优先使用本机满足版本要求的组件。缺少组件或版本过低时，可在这里准备。"
    >
      {!can ? (
        <Blank
          title="暂未接入运行服务"
          icon={MonitorCog}
          action={
            <Button
              variant="outline"
              size="toolbar"
              onClick={() => {
                d.close();
                void d.refresh();
              }}
            >
              <RefreshCw data-icon="inline-start" />
              重新检查
            </Button>
          }
        >
          {d.client.unavailable}
        </Blank>
      ) : (
        <>
          {error && (
            <Problem
              message={error}
              action={
                <Button size="xs" variant="outline" onClick={() => refresh(tick + 1)}>
                  重试
                </Button>
              }
            />
          )}
          {!runtime && !error ? (
            <Spinner />
          ) : (
            runtime && (
              <>
                <div className="hint flex items-center gap-1.5">
                  <ShieldCheck className="size-4" />
                  {runtime.shared
                    ? '共享运行环境'
                    : `Node ${runtime.nodeVersion || runtime.node + '+'} · Playwright ${runtime.playwright} · Midscene ${runtime.midscene}`}
                  <IconButton label="重新检查" icon={RefreshCw} className="ml-auto" onClick={() => refresh(tick + 1)} />
                </div>
                {runtime.components?.map((component) => (
                  <div key={component.id} className="flex flex-wrap items-center gap-2 border-b py-2 text-[13px]">
                    <span>
                      {(
                        {
                          node: 'Node.js',
                          base: '基础组件',
                          playwright: 'Playwright',
                          midscene: 'Midscene',
                        } as Record<string, string>
                      )[component.id] || component.name}
                    </span>
                    <span className="hint">
                      {component.version || '未安装'} · 最低 {component.minimumVersion}
                    </span>
                    <span className="hint ml-auto">
                      {component.status === 'ready' ? (component.source === 'local' ? '使用本机' : '共享组件') : '待准备'}
                    </span>
                  </div>
                ))}
                <div className="grid divide-y">
                  {lines.map(([id, name, ready]) => (
                    <div key={id} className="flex flex-wrap items-center gap-2 py-2 text-[13px]">
                      <span className="mr-auto">{name}</span>
                      {ready ? (
                        <span className="text-status-success flex items-center gap-1 text-xs">
                          <CircleCheck className="size-3.5" />
                          就绪
                        </span>
                      ) : id === 'ego' ? (
                        <span className="hint">请在本机启用 ego lite</span>
                      ) : (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={
                            s.busy ||
                            !d.client.has('runtime.ensure') ||
                            job?.status === 'running' ||
                            (!runtime.tools && id !== 'tools')
                          }
                          onClick={() => ensure(id)}
                        >
                          <Download data-icon="inline-start" />
                          准备
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )
          )}
          {job && (
            <div className="grid gap-1">
              <p className="hint">
                {job.stage} · {job.progress}%
              </p>
              <Problem message={job.error ?? ''} />
              {job.status === 'running' && (
                <Button
                  variant="outline"
                  size="toolbar"
                  disabled={!d.client.has('runtime.cancel') || s.busy}
                  onClick={() => void d.act(() => d.client.call('runtime.cancel', { id: job.id }))}
                >
                  取消安装
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Popup>
  );
}
