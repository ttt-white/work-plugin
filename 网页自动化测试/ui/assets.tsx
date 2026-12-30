import { useState } from 'react';
import { Boxes, Clock3, Database, Folder, Globe, Layers3, PenLine, Play, Plus, Search, Trash2, Unplug, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/class-names';
import { Area, Blank, IconButton, Pick, Popup, Primary, TextField, Tick, groupChoices, type Props } from './kit.tsx';
import { checkGroup, references } from './library.ts';
import { browsers, frequencies, groupLabel, json, type Assets, type Shared } from './model.ts';
import { canonicalData, inspectPlan, parseData, validateEnvironment } from './planning.ts';
import { current, type Resource } from './workspace.ts';

export const catalog = {
  suite: { title: '套件', icon: Boxes, key: 'suites' },
  group: { title: '分组', icon: Folder, key: 'projects' },
  dataset: { title: '数据集', icon: Database, key: 'datasets' },
  shared: { title: '公共步骤', icon: Layers3, key: 'sharedSteps' },
  environment: { title: '环境', icon: Globe, key: 'environments' },
} as const;
export const kinds = { ai: 'AI 操作 / YAML', script: 'Playwright', ego: 'ego lite' };
function subtitle(a: Assets, type: Resource, id: string) {
  switch (type) {
    case 'suite': {
      const item = a.suites.find((x) => x.id === id)!;
      let n = '';
      try {
        n = ' · ' + inspectPlan(a, item).total + ' 次执行';
      } catch {
        n = ' · 需要核对';
      }
      return browsers[item.browser] + ' · ' + item.caseIDs.length + ' 个用例' + n;
    }
    case 'group':
      return (
        a.cases.filter((x) => x.projectID === id).length +
        ' 个用例 · ' +
        a.projects.filter((x) => x.parentID === id).length +
        ' 个子分组'
      );
    case 'dataset':
      return (
        parseData(a.datasets.find((x) => x.id === id)!.data).length +
        ' 行数据 · ' +
        references(a, type, id).caseIDs.length +
        ' 个用例引用'
      );
    case 'shared':
      return kinds[a.sharedSteps.find((x) => x.id === id)!.kind] + ' · ' + references(a, type, id).caseIDs.length + ' 个用例引用';
    case 'environment':
      return a.environments
        .find((x) => x.id === id)
        ?.mappings.map((m) => m.from + ' → ' + m.to)
        .join('、');
  }
}
export function AssetsPage({ d, s }: Props) {
  const [query, setQuery] = useState('');
  const a = s.assets,
    type = s.resource,
    info = catalog[type];
  const list = a[info.key]
    .map((item) => ({ id: item.id, name: type === 'group' ? groupLabel(item) : item.name }))
    .filter((item) => item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return (
    <section className="scrollbar-sleek h-full overflow-y-auto" aria-label="测试资产">
      <div className="mx-auto grid max-w-5xl min-w-0 gap-5 px-4 py-5 sm:px-8 sm:py-7">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">测试资产</h1>
          <Button size="sm" onClick={() => d.resource(type)}>
            <Plus data-icon="inline-start" />
            新建{info.title}
          </Button>
        </header>
        <div className="flex flex-wrap items-center gap-1 border-b pb-3">
          {(Object.keys(catalog) as Resource[]).map((key) => {
            const item = catalog[key];
            return (
              <Button
                size="toolbar"
                variant={type === key ? 'secondary' : 'ghost-muted'}
                aria-pressed={type === key}
                key={key}
                onClick={() => {
                  d.patch({ resource: key });
                  setQuery('');
                }}
              >
                <item.icon className="size-3.5" data-icon="inline-start" />
                {item.title}
                <span className="text-muted-foreground text-[11px]">{a[item.key].length}</span>
              </Button>
            );
          })}
          <div className="relative ml-auto max-sm:mt-2 max-sm:w-full">
            <Search className="text-muted-foreground absolute top-2 left-2 size-3.5" />
            <Input
              autoComplete="off"
              value={query}
              placeholder={'查找' + info.title}
              aria-label={'查找' + info.title}
              onChange={(e) => setQuery(e.target.value)}
              className="h-7.5 pl-7 text-xs shadow-none md:text-xs"
            />
          </div>
        </div>
        <div className="min-w-0 divide-y">
          {list.map((item) => {
            const timed = type === 'suite' && a.timed.find((t) => t.suiteID === item.id);
            return (
              <article className="flex min-w-0 flex-wrap items-center gap-2 py-3" key={item.id}>
                <div className="bg-muted text-muted-foreground hidden size-8 shrink-0 place-items-center rounded-lg sm:grid">
                  <info.icon className="size-4" />
                </div>
                <div className="grid min-w-28 flex-1 gap-1">
                  <h2 className="text-[14px] font-medium wrap-anywhere">{item.name}</h2>
                  <p className="hint wrap-anywhere">{subtitle(a, type, item.id)}</p>
                </div>
                {timed && (
                  <Badge variant="outline" className="gap-1 rounded-md">
                    <Clock3 className="size-3" />
                    {timed.paused ? '待核对' : frequencies[timed.frequency] + ' ' + timed.at}
                  </Badge>
                )}
                {type === 'suite' && (
                  <Button size="toolbar" variant="outline" onClick={() => d.preview({ suiteID: item.id })}>
                    <Play data-icon="inline-start" />
                    运行
                  </Button>
                )}
                <IconButton
                  label={'编辑' + info.title + ' ' + item.name}
                  icon={PenLine}
                  onClick={() => d.resource(type, item.id)}
                />
                <IconButton
                  label={'删除' + info.title + ' ' + item.name}
                  icon={Trash2}
                  onClick={() =>
                    d.show({ kind: 'remove', target: { kind: type, id: item.id }, revision: a.revision, name: item.name })
                  }
                />
              </article>
            );
          })}
          {!list.length && (
            <Blank
              icon={info.icon}
              title={query ? '没有符合条件的' + info.title : '暂无' + info.title}
              action={
                !query ? (
                  <Button size="sm" variant="outline" onClick={() => d.resource(type)}>
                    新建{info.title}
                  </Button>
                ) : undefined
              }
            >
              {type === 'suite' && !query ? '选择已保存的用例，组合浏览器、视口和外观。' : null}
            </Blank>
          )}
        </div>
      </div>
    </section>
  );
}
export function AssetEditor({
  s,
  d,
  type,
  id = '',
  revision,
}: Props & { type: Exclude<Resource, 'suite'>; id?: string; revision: string }) {
  const a = s.assets,
    info = catalog[type],
    item = a[info.key].find((x) => x.id === id);
  const [name, setName] = useState(item && type === 'group' ? groupLabel(item) : item?.name ?? '');
  const [parentID, setParent] = useState(a.projects.find((x) => x.id === id)?.parentID ?? '');
  const [mappings, setMaps] = useState(a.environments.find((x) => x.id === id)?.mappings ?? [{ from: '', to: '' }]);
  const shared = a.sharedSteps.find((x) => x.id === id);
  const [kind, setKind] = useState<Shared['kind']>(
    shared?.kind ?? (current(s).mode !== 'script' ? 'ai' : s.browser === 'ego' ? 'ego' : 'script'),
  );
  const [body, setBody] = useState(shared?.body ?? '');
  const raw = a.datasets.find((x) => x.id === id)?.data ?? current(s).data;
  const [data, setData] = useState(() => {
    try {
      return raw ? json(parseData(raw)) : '';
    } catch {
      return raw;
    }
  });
  const refs = id && ['dataset', 'shared'].includes(type) ? references(a, type, id) : null;
  const [reviewed, review] = useState(false);
  function save() {
    try {
      if (!name.trim()) throw Error('请输入' + info.title + '名称');
      if (id && !item) throw Error('原项目已删除');
      if (type === 'group') {
        const project = { id, name: item && name === groupLabel(item) ? item.name : name, parentID };
        checkGroup(project, a.projects);
        d.submit('assets.group', { project }, revision);
      } else if (type === 'environment') {
        d.submit('assets.environment', { environment: validateEnvironment({ id, name, mappings }) }, revision);
      } else if (type === 'shared') {
        if (!body.trim() || body.includes('{{step:')) throw Error('请填写有效的公共步骤，不支持嵌套引用');
        d.submit('assets.shared', { shared: { id, name, kind, body } }, revision);
      } else {
        if (!data.trim()) throw Error('请填写至少一行数据');
        d.submit('assets.dataset', { dataset: { id, name, data: canonicalData(data) } }, revision);
      }
    } catch (e) {
      d.problem(e);
    }
  }
  return (
    <Popup
      d={d}
      s={s}
      title={(id ? '编辑' : '新建') + info.title}
      wide={type === 'environment'}
      footer={
        <Primary s={s} disabled={!!refs?.caseIDs.length && !reviewed} onClick={save}>
          保存{info.title}
        </Primary>
      }
    >
      <TextField label={info.title + '名称'} value={name} change={setName} />
      {type === 'group' && (
        <Pick
          label="父级分组"
          value={parentID}
          change={setParent}
          options={groupChoices(
            a.projects.filter((p) => p.id !== id),
            '顶层',
          )}
        />
      )}
      {type === 'environment' && (
        <>
          <p className="hint">只替换站点，原路径、查询参数和片段保持不变。已绑定账号的用例必须在原站点运行。</p>
          {mappings.map((m, i) => (
            <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <TextField
                label="原站点"
                className="font-mono"
                placeholder="https://example.com"
                value={m.from}
                change={(from) => setMaps(mappings.map((x, j) => (i === j ? { ...x, from } : x)))}
              />
              <div className="max-sm:row-start-2">
                <TextField
                  label="目标站点"
                  className="font-mono"
                  placeholder="https://staging.example.com"
                  value={m.to}
                  change={(to) => setMaps(mappings.map((x, j) => (i === j ? { ...x, to } : x)))}
                />
              </div>
              <IconButton
                label={'移除映射 ' + (i + 1)}
                icon={X}
                disabled={mappings.length < 2}
                onClick={() => setMaps(mappings.filter((_, j) => i !== j))}
              />
            </div>
          ))}
          <Button
            variant="outline"
            size="toolbar"
            className="self-start"
            onClick={() => setMaps([...mappings, { from: '', to: '' }])}
          >
            <Plus data-icon="inline-start" />
            添加映射
          </Button>
        </>
      )}
      {type === 'shared' && (
        <>
          <Pick label="步骤类型" options={kinds} value={kind} change={(v) => setKind(v as Shared['kind'])} disabled={!!id} />
          <Area
            label="步骤内容"
            className="min-h-40"
            value={body}
            variant={kind === 'ai' ? 'default' : 'code'}
            change={(v) => {
              review(false);
              setBody(v);
            }}
          />
          <p className="hint">在用例中选择「公共步骤」引用。不能嵌套其他公共步骤。</p>
        </>
      )}
      {type === 'dataset' && (
        <>
          <Area
            label="数据内容"
            value={data}
            variant="code"
            className="min-h-48"
            placeholder={'order,expected\n01,已完成\n02,已发货'}
            change={(v) => {
              setData(v);
              review(false);
            }}
          />
          <p className="hint">支持 JSON 对象数组或带表头的 CSV。请勿包含凭据。</p>
        </>
      )}
      {refs && refs.caseIDs.length > 0 && (
        <div className={cn('grid gap-2 rounded-lg border p-3')}>
          <p className="hint flex items-center gap-1">
            <Unplug className="size-3.5" />
            影响 {refs.caseIDs.length} 个用例、{refs.suiteIDs.length} 个套件、{refs.timedIDs.length} 个定时计划
          </p>
          <p className="hint wrap-anywhere">
            {a.cases
              .filter((c) => refs.caseIDs.includes(c.id))
              .map((x) => x.name)
              .join('、')}
          </p>
          <Tick label="已核对所有引用，同步更新" checked={reviewed} change={review} />
        </div>
      )}
    </Popup>
  );
}
