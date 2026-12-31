import { screenshotText } from '../shared/evidence-policy.tsx';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CircleDot,
  Clock3,
  FileClock,
  Layers3,
  MonitorCog,
  Plus,
  ShieldCheck,
  SquarePen,
  UserRound,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { AssetEditor } from './assets.tsx';
import { Blank, Pick, Popup, Primary, Problem, TextField, Tick, groupChoices, toggle, type Props } from './kit.tsx';
import {
  browsers,
  dateText,
  errorText,
  frequencies,
  modes,
  normalizeCase,
  profileLabel,
  scriptLabel,
  videos,
  type Revision,
} from './model.ts';
import { bodyKey, httpURL, marker, previewProblem, sharedKind } from './planning.ts';
import { Components, Settings } from './settings.tsx';
import { SuiteEditor } from './suite.tsx';
import { Chat, Compare, Transfer } from './transfer-dialog.tsx';
import { current, dirty, type Modal } from './workspace.ts';

function Preview({ s, d, dialog }: Props & { dialog: Extract<Modal, { kind: 'preview' }> }) {
  const { preview: p, request, timed } = dialog;
  const { plan } = p;
  const [keep, setKeep] = useState<string[]>([]);
  const issue = previewProblem(p);
  const unmapped = plan.unmapped ?? [];
  const retry = !!request.retryID;
  const usesAI = plan.cases.some((c) => c.usesAI) || !!plan.model;
  return (
    <Popup
      d={d}
      s={s}
      title={timed ? '核对定时回归' : retry ? '核对失败复测' : '运行预览'}
      description={
        retry ? '按原批次保留站点、数据行和浏览器配置。原结果保持不变。' : '请核对站点、执行条件和已保存的用例内容。确认后将按此计划执行。'
      }
      wide
      footer={
        <Primary
          s={s}
          disabled={!!issue || unmapped.some((o) => !keep.includes(o)) || (!!timed && unmapped.length > 0)}
          onClick={() => d.launch(keep)}
        >
          <ShieldCheck data-icon="inline-start" />
          {timed ? '确认启用定时回归' : '确认执行'}
        </Primary>
      }
    >
      <div className="grid gap-2 rounded-lg border p-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="text-base font-semibold">共 {p.total} 次执行</h3>
          <span className="hint">
            {plan.suite || '单独用例'} · {plan.environment || '原始站点'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 pointer-fine:gap-x-3 gap-y-1 text-xs">
          <span>{browsers[plan.browser]}</span>
          <span>并行 {plan.workers}</span>
          <span>{videos[p.video]}</span>
          <span>截图 {screenshotText(p.screenshotPolicy)}</span>
          <span>{usesAI ? '模型 ' + (plan.model || '未选择') : '无需模型'}</span>
          <span>{plan.mockCount || 0} 条模拟</span>
          {plan.visual && <span>视觉回归</span>}
        </div>
        {timed && (
          <p className="hint">
            {frequencies[timed.frequency]} · {timed.at} · 仅 Work 打开且项目获授权时执行
          </p>
        )}
        {plan.modelChanged && <p className="hint">模型已变化，上次为 {plan.previousModel}</p>}
      </div>
      <div className="text-status-warning-text grid gap-1 text-xs leading-5">
        {p.script && <p>脚本以本机用户权限运行，可以访问文件和网络，请检查实际代码。</p>}
        {usesAI && <p>会向所选模型发送页面截图和操作内容，可能产生费用。</p>}
        {plan.browser === 'ego' && <p>ego lite 可能共享同站点的登录状态，请避免混用账号。</p>}
        <p>网页操作可能更改业务数据。停止不会撤销已完成的操作。</p>
      </div>
      {unmapped.length > 0 && (
        <div className="grid gap-2">
          <h3 className="section-title">{timed ? '定时回归需要补齐所有映射' : '以下站点没有映射，请逐项确认'}</h3>
          {unmapped.map((site) => (
            <Tick
              key={site}
              disabled={!!timed}
              label={'本次使用原址 ' + site}
              checked={keep.includes(site)}
              change={(checked) => setKeep(toggle(keep, site, checked))}
            />
          ))}
        </div>
      )}
      <Problem message={issue} />
      <ol className="divide-y">
        {plan.cases.map((c, i) => (
          <li key={c.id} className="flex items-start gap-2 py-2.5">
            <span className="hint w-6 shrink-0 text-center tabular-nums">{i + 1}</span>
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="text-[13px] font-medium wrap-anywhere">
                {c.name} {c.changed && <Badge variant="secondary">版本已变更</Badge>}
              </p>
              <p className="hint wrap-anywhere">{c.url}</p>
              <div className="hint flex flex-wrap gap-x-3">
                <span>{c.mode === 'script' ? scriptLabel(plan.browser) + ' 脚本' : modes[c.mode]}</span>
                {c.profile && <span>{profileLabel(c.profile)}</span>}
                <span>{c.login ? '已绑定账号' : '不使用账号'}</span>
                {c.usesAI && <span>调用模型</span>}
                <span>版本 {c.version.slice(0, 8)}</span>
              </div>
              {c.issue && <span className="text-destructive text-xs">{c.issue}</span>}
            </div>
          </li>
        ))}
      </ol>
      {p.total > plan.cases.length && <p className="hint">这里只显示前 {plan.cases.length} 项，确认后将执行全部 {p.total} 项。</p>}
    </Popup>
  );
}
function Versions({ s, d }: Props) {
  const [items, set] = useState<Revision[]>();
  const [issue, problem] = useState('');
  const c = current(s);
  useEffect(() => {
    if (!s.visible) return;
    let live = true;
    void d.client
      .versions(c.id)
      .then((x) => {
        if (live) set(x);
      })
      .catch((e) => {
        if (live) problem(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [d, c.id, s.visible]);
  return (
    <Popup s={s} d={d} title="历史版本" description="比较旧版本和当前编辑，恢复只会生成草稿。">
      {issue ? (
        <Problem message={issue} />
      ) : !items ? (
        <Spinner />
      ) : !items.length ? (
        <Blank title="还没有历史修改" icon={FileClock} />
      ) : (
        items.map((item) => (
          <Button
            variant="outline"
            size="sm"
            key={item.version + item.at}
            className="h-auto justify-start whitespace-normal"
            onClick={() =>
              d.propose({ ...normalizeCase(item.case), id: c.id, hasLogin: c.hasLogin }, '核对旧版本', '账号绑定保持当前状态。')
            }
          >
            <Clock3 data-icon="inline-start" />
            <span className="truncate">
              {item.case.name} · {dateText(item.at)}
            </span>
            <code className="ml-auto text-xs">{item.version.slice(0, 8)}</code>
          </Button>
        ))
      )}
    </Popup>
  );
}
function Metadata({ s, d }: Props) {
  const [copy, set] = useState(current(s));
  return (
    <Popup
      d={d}
      s={s}
      title="用例属性"
      footer={
        <Primary
          s={s}
          onClick={() => {
            d.edit(copy);
            d.show();
          }}
        >
          应用到草稿
        </Primary>
      }
    >
      <Pick
        label="所属分组"
        options={groupChoices(s.assets.projects, '未分组')}
        value={copy.projectID}
        change={(projectID) => set({ ...copy, projectID })}
      />
      <TextField label="标签" placeholder="用逗号分隔多个标签" value={copy.tags} change={(tags) => set({ ...copy, tags })} />
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <TextField label="负责人" value={copy.owner} change={(owner) => set({ ...copy, owner })} />
        <Pick
          label="优先级"
          value={copy.priority}
          options={{ '': '未设置', P0: 'P0', P1: 'P1', P2: 'P2', P3: 'P3' }}
          change={(priority) => set({ ...copy, priority })}
        />
      </div>
    </Popup>
  );
}
function Move({ d, s, revision }: Props & { revision: string }) {
  const [id, pick] = useState('');
  const selected = s.selected;
  return (
    <Popup
      d={d}
      s={s}
      title="批量移动用例"
      description={'包括筛选后隐藏的用例，共 ' + selected.length + ' 项。'}
      footer={
        <Primary
          s={s}
          disabled={!selected.length || selected.some((id) => dirty(s, id))}
          onClick={() => d.submit('assets.move', { ids: selected, id }, revision, '已移动选中的用例')}
        >
          确认移动
        </Primary>
      }
    >
      <Pick label="目标分组" value={id} options={groupChoices(s.assets.projects, '未分组')} change={pick} />
      {selected.some((id) => dirty(s, id)) && <p className="hint">请先保存选中用例的修改。</p>}
    </Popup>
  );
}
function SharedPicker({ s, d }: Props) {
  const c = current(s),
    key = bodyKey(c, s.browser);
  const options = s.assets.sharedSteps.filter((x) => x.kind === sharedKind(c, s.browser));
  return (
    <Popup s={s} d={d} title="插入公共步骤" description="只显示当前写法可用的步骤，插入后可在编辑器内调整位置。">
      {options.length ? (
        options.map((item) => (
          <Button
            key={item.id}
            variant="outline"
            size="sm"
            className="h-auto min-h-10 justify-start py-2 text-left"
            onClick={() => {
              const value = c[key].trimEnd() || (c.mode === 'yaml' ? 'tasks:\n  - name: 检查页面\n    flow:' : '');
              d.edit({ [key]: value + (value ? '\n' : '') + marker(c, item) + '\n' });
              d.show();
            }}
          >
            <Layers3 data-icon="inline-start" />
            <span className="min-w-0 truncate">
              {item.name} · {item.body}
            </span>
            <ArrowRight className="ml-auto" data-icon="inline-end" />
          </Button>
        ))
      ) : (
        <Blank icon={Layers3} title="暂无匹配的公共步骤" />
      )}
      <Button size="sm" variant="outline" onClick={() => d.resource('shared')}>
        <Plus data-icon="inline-start" />
        新建公共步骤
      </Button>
    </Popup>
  );
}
export function Dialogs(props: Props) {
  const { d, s } = props;
  const m = s.modal;
  if (!m) return null;
  const c = current(s),
    a = s.assets;
  switch (m.kind) {
    case 'group':
    case 'dataset':
    case 'environment':
    case 'shared':
      return <AssetEditor key={m.kind + (m.id ?? '')} {...props} type={m.kind} {...m} />;
    case 'suite':
      return <SuiteEditor {...props} {...m} />;
    case 'transfer':
      return <Transfer {...props} exportRows={m.exportRows} />;
    case 'chat':
      return <Chat {...props} failure={m.failure} />;
    case 'compare':
      return <Compare {...props} {...m} />;
    case 'preview':
      return <Preview {...props} dialog={m} />;
    case 'meta':
      return <Metadata {...props} />;
    case 'move':
      return <Move {...props} revision={m.revision} />;
    case 'settings':
      return <Settings {...props} revision={m.revision} />;
    case 'versions':
      return <Versions {...props} />;
    case 'runtime':
      return <Components {...props} />;
    case 'sharedPicker':
      return <SharedPicker {...props} />;
    case 'record': {
      let valid = false;
      try {
        httpURL(c.url);
        valid = true;
      } catch {
        /* edit in place */
      }
      const can = ['capture.start', 'capture.finish', 'jobs.cancel', 'jobs.get'].every((name) =>
        d.client.work?.host.has('testing.' + name),
      );
      return (
        <Popup
          {...props}
          title="录制网页操作"
          description="打开独立 Chromium 窗口，不使用已绑定的账号。操作可能修改网页，结束后先核对脚本。"
          footer={
            <Primary s={s} disabled={!valid || !can || !!s.jobId} onClick={d.record}>
              <CircleDot data-icon="inline-start" />
              开始录制
            </Primary>
          }
        >
          <TextField
            label="录制网址"
            type="url"
            value={c.url}
            placeholder="https://example.com"
            change={(url) => d.edit({ url })}
          />
          <p className="hint">录制后请补充输入值和断言。请勿录入真实密码或业务密钥。</p>
          {!can && <p className="hint">{d.client.unavailable}</p>}
        </Popup>
      );
    }
    case 'account': {
      const available = d.client.has('assets.login'),
        saved = c.id && !dirty(s, c.id);
      return (
        <Popup
          {...props}
          title="网站账号"
          description="账号仅绑定已保存用例的入口站点。账号信息保存在当前项目的插件私有文件中，手动录制不使用账号。"
          footer={
            <>
              {c.hasLogin && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={s.busy || !available || !saved}
                  onClick={() => d.submit('assets.login', { id: c.id, action: 'delete' }, a.revision, '已解除绑定')}
                >
                  解除绑定
                </Button>
              )}
              <Primary
                s={s}
                disabled={!available || !saved}
                onClick={() => d.submit('assets.login', { id: c.id, action: 'save' }, a.revision, '已更新账号绑定')}
              >
                <UserRound data-icon="inline-start" />
                {c.hasLogin ? '更换账号' : '绑定账号'}
              </Primary>
            </>
          }
        >
          <p className="text-[13px] wrap-anywhere">
            {c.url || '未设置入口'} · {c.hasLogin ? '已绑定' : '未绑定'}
          </p>
          {!saved && <p className="hint">请先保存当前用例。</p>}
          {!available && <p className="hint">{d.client.unavailable}</p>}
        </Popup>
      );
    }
    case 'discard':
      return (
        <Popup
          {...props}
          title={c.id ? '放弃未保存修改？' : '移除草稿？'}
          footer={
            <Primary s={s} variant="destructive" onClick={d.discard}>
              确认放弃
            </Primary>
          }
        >
          <p className="hint">此操作只影响当前编辑。未保存的文字将无法恢复。</p>
        </Popup>
      );
    case 'remove':
      return (
        <Popup
          {...props}
          title="确认删除？"
          footer={
            <Primary s={s} variant="destructive" onClick={() => d.submit('assets.delete', m.target, m.revision, '已删除')}>
              删除
            </Primary>
          }
        >
          <p className="text-[13px] wrap-anywhere">
            将删除「{m.name}」。已完成的执行历史会保留。
            {m.target.kind === 'case' && dirty(s, m.target.id) && '此用例还有未保存的修改。'}
          </p>
        </Popup>
      );
    case 'unavailable':
      return (
        <Popup
          {...props}
          title="暂时无法运行"
          description={d.client.unavailable}
          footer={
            <Primary
              s={s}
              onClick={() => {
                d.show();
                void d.refresh();
              }}
            >
              <Check data-icon="inline-start" />
              重新检查
            </Primary>
          }
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="text-muted-foreground size-4 shrink-0" />
            <p className="hint">当前可以继续编写和导出用例。获得测试服务授权后，请重新打开插件。</p>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button variant="outline" size="toolbar" onClick={() => d.show({ kind: 'runtime' })}>
              <MonitorCog data-icon="inline-start" />
              组件状态
            </Button>
            <Button variant="ghost" size="toolbar" onClick={() => d.show({ kind: 'transfer', exportRows: [c] })}>
              <SquarePen data-icon="inline-start" />
              导出当前草稿
            </Button>
          </div>
        </Popup>
      );
  }
}
