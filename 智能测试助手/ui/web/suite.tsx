import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Clock3, Layers3, MonitorSmartphone, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { SelectField } from '@/components/ui/select';
import { cn } from '@/lib/class-names';
import {
  Area,
  IconButton,
  NumberField,
  Pick,
  Popup,
  Primary,
  Tabs,
  TextField,
  Tick,
  choices,
  toggle,
  workers,
  type Props,
} from './kit.tsx';
import {
  browsers,
  engines,
  errorText,
  frequencies,
  matrixPreset,
  type Browser,
  type Checks,
  type Mock,
  type Profile,
  type Suite,
  type Timed,
} from './model.ts';
import { inspectPlan } from './planning.ts';
import { current } from './workspace.ts';

function Profiles({ items, change }: { items: Profile[]; change: (items: Profile[]) => void }) {
  const update = (i: number, patch: Partial<Profile>) => change(items.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="section-title mr-auto">执行配置 · {items.length} / 36</h3>
        <Button
          size="toolbar"
          variant="outline"
          onClick={() => {
            const next = matrixPreset().filter(
              (p) =>
                !items.some((x) => x.width === p.width && x.height === p.height && x.color === p.color && x.engine === p.engine),
            );
            if (items.length + next.length <= 36) change([...items, ...next]);
          }}
          disabled={items.length > 32}
        >
          <MonitorSmartphone data-icon="inline-start" />
          桌面和手机 × 浅深色
        </Button>
        <Button
          size="toolbar"
          variant="outline"
          disabled={items.length >= 36}
          onClick={() => change([...items, matrixPreset()[0]!])}
        >
          <Plus data-icon="inline-start" />
          添加配置
        </Button>
      </div>
      {!items.length ? (
        <p className="hint">默认使用 Chromium。可添加多种视口和明暗组合，手机尺寸仅模拟浏览器视口。</p>
      ) : (
        <p className="hint">视口宽高 240–4096。Firefox 和 WebKit 仅支持未绑定网站账号的 Playwright 脚本。</p>
      )}
      {items.map((p, i) => (
        <div
          key={i}
          className="grid min-w-0 grid-cols-2 items-end gap-2 rounded-lg border p-3 sm:grid-cols-[1.45fr_1fr_1fr_1.1fr_auto]"
        >
          <Pick
            label={'浏览器 ' + (i + 1)}
            value={p.engine}
            options={engines}
            change={(v) => update(i, { engine: v as Profile['engine'] })}
          />
          <NumberField min={240} max={4096} value={p.width} label="视口宽度" change={(width) => update(i, { width })} />
          <NumberField
            min={240}
            max={4096}
            value={p.height}
            label="视口高度"
            change={(height) => update(i, { height })}
            className="max-sm:min-w-16"
          />
          <Pick
            label="外观"
            value={p.color}
            options={{ light: '浅色', dark: '深色' }}
            change={(v) => update(i, { color: v as Profile['color'] })}
          />
          <IconButton
            label={'移除配置 ' + (i + 1)}
            className="mb-0.5 justify-self-end max-sm:col-span-2"
            icon={X}
            onClick={() => change(items.filter((_, j) => i !== j))}
          />
        </div>
      ))}
    </section>
  );
}
function Rules({ value, change }: { value: Checks; change: (checks: Checks | undefined) => void }) {
  const mocks = value.mocks ?? [],
    v = value.visual;
  const edit = (patch: Partial<Checks>) => {
    const merged = { ...value, ...patch };
    change(merged.evidence || merged.accessibility || merged.visual || merged.mocks?.length ? merged : undefined);
  };
  const update = (i: number, patch: Partial<Mock>) => edit({ mocks: mocks.map((m, j) => (i === j ? { ...m, ...patch } : m)) });
  return (
    <div className="grid min-w-0 gap-4 pointer-fine:gap-3">
      <Tick label="采集控制台、页面异常和网络摘要" checked={!!value.evidence} change={(evidence) => edit({ evidence })} />
      <Tick label="检查页面可访问性" checked={!!value.accessibility} change={(accessibility) => edit({ accessibility })} />
      <div className="flex items-center justify-between border-t pt-3">
        <h3 className="section-title">视觉回归</h3>
        <Switch
          aria-label="启用视觉回归"
          checked={!!v}
          onCheckedChange={(on) => edit({ visual: on ? { tolerance: 0, pixels: 0, percent: 0 } : undefined })}
        />
      </div>
      {v && (
        <>
          <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
            <NumberField
              label="单像素容差"
              value={v.tolerance}
              change={(tolerance) => edit({ visual: { ...v, tolerance } })}
              min={0}
              max={255}
            />
            <NumberField
              label="允许差异像素"
              value={v.pixels}
              change={(pixels) => edit({ visual: { ...v, pixels, percent: 0 } })}
              min={0}
            />
            <NumberField
              label="允许差异 %"
              value={v.percent}
              change={(percent) => edit({ visual: { ...v, percent, pixels: 0 } })}
              min={0}
              max={100}
              step={0.01}
            />
          </div>
          <Area
            label="遮罩选择器"
            value={v.masks?.join('\n') ?? ''}
            change={(text) => edit({ visual: { ...v, masks: text.split('\n') } })}
            variant="code"
            placeholder="每行一个 CSS 选择器"
          />
          <p className="hint">差异上限按像素数或百分比计算。首次截图需要审核，遮罩未命中时停止截图。</p>
        </>
      )}
      <div className="flex items-center justify-between border-t pt-3">
        <h3 className="section-title">模拟请求 · {mocks.length} / 20</h3>
        <Button
          variant="outline"
          size="toolbar"
          disabled={mocks.length >= 20}
          onClick={() => edit({ mocks: [...mocks, { method: 'GET', path: '', status: 200, body: '', delay: 0 }] })}
        >
          <Plus data-icon="inline-start" />
          添加规则
        </Button>
      </div>
      {mocks.map((m, i) => (
        <div key={i} className="grid min-w-0 gap-3 rounded-lg border p-3">
          <div className="flex items-end gap-2">
            <SelectField
              label="请求方法"
              size="sm"
              className="w-24 shrink-0"
              value={m.method}
              options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((value) => ({ value, label: value }))}
              change={(method) => update(i, { method })}
            />
            <TextField label="同站路径" value={m.path} placeholder="/api/orders" change={(path) => update(i, { path })} />
            <IconButton
              label={'移除规则 ' + (i + 1)}
              icon={Trash2}
              onClick={() => edit({ mocks: mocks.filter((_, j) => j !== i) })}
            />
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <NumberField label="响应状态 · 0 为超时" value={m.status} change={(status) => update(i, { status })} />
            <NumberField label="延迟毫秒" value={m.delay} max={30000} min={0} change={(delay) => update(i, { delay })} />
          </div>
          <Area label="响应 JSON" value={m.body} className="min-h-16" variant="code" change={(body) => update(i, { body })} />
        </div>
      ))}
      <p className="hint">模拟规则仅用于当前套件，不更新真实网页动线。登录等敏感路径不支持模拟。</p>
    </div>
  );
}
export function SuiteEditor({ s, d, id, revision }: Props & { id?: string; revision: string }) {
  const a = s.assets,
    focus = current(s);
  const [draft, set] = useState<Suite>(() =>
    structuredClone(
      a.suites.find((x) => x.id === id) ?? {
        name: '',
        id: '',
        browser: s.browser,
        environmentID: s.environmentID,
        workers: s.workers,
        caseIDs: s.selected.length ? s.selected : focus.id ? [focus.id] : [],
      },
    ),
  );
  const [tab, setTab] = useState<'cases' | 'matrix' | 'checks'>('cases');
  const change = (patch: Partial<Suite>) => set({ ...draft, ...patch });
  const [query, search] = useState('');
  const schedule = a.timed.find((t) => t.suiteID === id);
  const [config, configure] = useState<Timed>(schedule ?? { suiteID: id ?? '', at: '09:00', frequency: 'weekdays' });
  const [timed, openTime] = useState(false);
  const all = draft.caseIDs;
  const ordered = [...all, ...a.cases.map((c) => c.id).filter((x) => !all.includes(x))];
  function move(i: number, delta: number) {
    const ids = [...all];
    const [item] = ids.splice(i, 1);
    if (item) {
      ids.splice(i + delta, 0, item);
      change({ caseIDs: ids });
    }
  }
  const verified = structuredClone(draft);
  if (verified.checks?.visual?.masks)
    verified.checks.visual.masks = verified.checks.visual.masks.map((x) => x.trim()).filter(Boolean);
  let amount = 0,
    problem = '';
  try {
    amount = inspectPlan(a, verified).total;
  } catch (e) {
    problem = errorText(e);
  }
  const existing = a.suites.find((x) => x.id === id);
  const edited = JSON.stringify(existing) !== JSON.stringify(draft);
  function save() {
    if (!draft.name.trim()) return d.problem('请填写套件名称');
    if (problem) return d.problem(problem);
    d.submit('assets.suite', { suite: verified }, revision, '套件已保存');
  }
  return (
    <Popup
      d={d}
      s={s}
      title={id ? '编辑套件' : '新建套件'}
      wide
      description="套件保存用例引用。执行时使用已保存的最新内容。"
      footer={
        <>
          <span className="hint order-first mr-auto">
            {all.length} 个用例 · {amount} 次执行
          </span>
          {id && !edited && (
            <Button variant="outline" size="sm" disabled={!!problem || s.busy} onClick={() => d.preview({ suiteID: id })}>
              预览运行
            </Button>
          )}
          <Primary s={s} onClick={save} disabled={!!problem}>
            <Check data-icon="inline-start" />
            保存套件
          </Primary>
        </>
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField label="套件名称" value={draft.name} placeholder="如 订单多端回归" change={(name) => change({ name })} />
        <Pick
          label="默认环境"
          value={draft.environmentID}
          options={choices(a.environments, '原始站点')}
          change={(environmentID) => change({ environmentID })}
        />
        <Pick label="套件执行器" value={draft.browser} options={browsers} change={(v) => change({ browser: v as Browser })} />
        <Pick
          label="套件并行数"
          value={String(draft.workers)}
          options={workers(a.limit)}
          change={(v) => change({ workers: Number(v) })}
        />
      </div>
      <Tabs
        label="套件配置"
        value={tab}
        change={setTab}
        options={[
          { id: 'cases', label: '用例 ' + all.length, icon: Layers3 },
          { id: 'matrix', label: '视口 ' + (draft.profiles?.length ?? 0) },
          { id: 'checks', label: '页面检查' },
        ]}
      />
      {tab === 'cases' ? (
        <div className="grid min-w-0 gap-2">
          <TextField label="选择用例" placeholder="按名称过滤" value={query} change={search} />
          <div className="scrollbar-sleek grid max-h-60 min-w-0 gap-1 overflow-y-auto px-1 py-1.5">
            {ordered.length === 0 && <p className="hint">请先保存一个网页用例。</p>}
            {ordered.map((key, i) => {
              const c = a.cases.find((x) => x.id === key);
              if (c && !c.name.toLowerCase().includes(query.toLowerCase())) return null;
              const on = all.includes(key);
              return (
                <div key={key} className={cn('flex min-w-0 items-center gap-2 rounded-md p-1.5', on && 'bg-muted/60')}>
                  <div className="mr-auto min-w-0">
                    <Tick
                      checked={on}
                      change={(v) => change({ caseIDs: toggle(all, key, v) })}
                      label={c?.name ?? '已失效 · ' + key}
                    />
                  </div>
                  {on && (
                    <>
                      <IconButton label="上移用例" size="icon-xs" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} />
                      <IconButton
                        label="下移用例"
                        size="icon-xs"
                        icon={ArrowDown}
                        disabled={i === all.length - 1}
                        onClick={() => move(i, 1)}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : tab === 'matrix' ? (
        <Profiles items={draft.profiles ?? []} change={(profiles) => change({ profiles })} />
      ) : (
        <Rules value={draft.checks ?? {}} change={(checks) => change({ checks })} />
      )}
      {problem && (
        <p className="text-status-warning-text text-xs leading-5" role="status">
          {problem}
        </p>
      )}
      {id && d.client.has('schedule.set') && (
        <section className="grid gap-3 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Clock3 className="size-4" />
            <h3 className="section-title mr-auto">定时回归</h3>
            {schedule && (
              <Badge variant="secondary">{schedule.paused ? '暂停' : frequencies[schedule.frequency] + ' ' + schedule.at}</Badge>
            )}
            <Button size="toolbar" variant="outline" onClick={() => openTime(!timed)}>
              {timed ? '收起' : '设置时间'}
            </Button>
          </div>
          {schedule?.paused && <p className="hint">{schedule.paused}</p>}
          {timed && (
            <>
              <div className="grid min-w-0 grid-cols-2 gap-2">
                <Pick
                  label="执行周期"
                  value={config.frequency}
                  change={(v) => configure({ ...config, frequency: v as Timed['frequency'] })}
                  options={frequencies}
                />
                <TextField label="本机时间" type="time" value={config.at} change={(at) => configure({ ...config, at })} />
              </div>
              <p className="hint">
                仅在本插件「用例与回归」整页可见且当前项目授权有效时执行，错过不补跑。用例、模型或环境变化后需重新核对。
                {edited && '请先保存套件修改。'}
              </p>
              <div className="flex flex-wrap gap-2">
                {schedule && (
                  <Button
                    variant="outline"
                    size="toolbar"
                    disabled={s.busy || edited}
                    onClick={() => d.submit('schedule.set', { enabled: false, timed: schedule }, revision, '已停用定时回归')}
                  >
                    停止定时回归
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="toolbar"
                  disabled={s.busy || edited || !config.at || !!problem}
                  onClick={() => d.preview({ suiteID: id }, { suiteID: id, at: config.at, frequency: config.frequency })}
                >
                  预览定时条件
                </Button>
              </div>
            </>
          )}
        </section>
      )}
    </Popup>
  );
}
