import { useEffect, useRef, useState } from 'react';
import {
  BookCopy,
  BookOpenText,
  Braces,
  Check,
  ChevronDown,
  CircleDot,
  CodeXml,
  Copy,
  Database,
  Download,
  FileClock,
  FolderOpen,
  Globe,
  Hash,
  Layers3,
  PanelRight,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  UserRound,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Area, IconButton, Menu, Problem, Tabs, choices, type Props } from './kit.tsx';
import { errorText, groupLabel, json, modes, scriptKey, scriptLabel } from './model.ts';
import { bodyKey, parseData } from './planning.ts';
import { current, dirty } from './workspace.ts';

export function Engine({ d, s }: Props) {
  return (
    <Tabs
      label="脚本执行器"
      value={s.browser === 'ego' ? 'ego' : 'pw'}
      change={(v) => d.patch({ browser: v === 'ego' ? 'ego' : s.playwright, error: '' })}
      options={[
        { id: 'pw', label: 'Playwright' },
        { id: 'ego', label: 'ego lite' },
      ]}
      className="max-w-full"
    />
  );
}

function Code({
  value,
  change,
  label,
  placeholder,
}: {
  value: string;
  change: (v: string) => void;
  label: string;
  placeholder: string;
}) {
  const gutter = useRef<HTMLPreElement>(null);

  const count = value.split('\n').length;
  return (
    <div className="code-surface bg-muted/15 border-input focus-within:border-ring focus-within:ring-ring/35 relative min-h-48 min-w-0 grow overflow-hidden rounded-lg border focus-within:ring-2">
      <pre
        ref={gutter}
        aria-hidden
        className="text-muted-foreground/65 bg-muted/30 pointer-events-none min-w-9 shrink-0 overflow-hidden border-r px-2 py-3 text-right font-mono text-xs leading-6 tabular-nums select-none"
      >
        {Array.from({ length: Math.min(count, 50000) }, (_, i) => i + 1).join('\n')}
      </pre>
      <Textarea
        variant="code"
        aria-label={label}
        wrap="soft"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-full min-h-0 resize-none rounded-none border-0 bg-transparent px-3 py-3 text-[13px] leading-6 whitespace-pre shadow-none placeholder:whitespace-pre-wrap focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
      />
    </div>
  );
}
function DataEditor({ d, s }: Props) {
  const c = current(s);
  let count = 0,
    columns: string[] = [],
    problem = '';
  try {
    const rows = parseData(c.data);
    count = rows.length;
    columns = Object.keys(rows[0] ?? {});
  } catch (e) {
    problem = errorText(e);
  }
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-h-64 min-w-0 grow flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <SelectField
          label="绑定数据集"
          options={choices(s.assets.datasets, '独立数据')}
          size="sm"
          className="w-auto min-w-28 grow text-xs"
          value={c.datasetID}
          change={(id) => d.edit({ datasetID: id, data: s.assets.datasets.find((x) => x.id === id)?.data ?? c.data })}
        />
        <IconButton label="新建共享数据集" icon={Plus} onClick={() => d.resource('dataset')} />
        <Input
          type="file"
          accept=".csv,.json"
          aria-label="选择数据文件"
          className="hidden"
          ref={file}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void d.act(async () => {
              if (f.size > 524288) throw Error('文件不能超过 512 KiB');
              const data = await f.text();
              const rows = parseData(data);
              d.edit({ data: json(rows), datasetID: '' }, s.focus);
            });
          }}
        />
        {!c.datasetID && (
          <Button variant="outline" size="toolbar" onClick={() => file.current?.click()}>
            <Upload data-icon="inline-start" />
            导入数据
          </Button>
        )}
      </div>
      <Area
        className="min-h-44 text-xs md:text-xs"
        label={c.datasetID ? '共享数据快照' : 'JSON 数组或 CSV'}
        placeholder={'order,expected\n01,已完成\n02,已发货'}
        readOnly={!!c.datasetID}
        spellCheck={false}
        variant="code"
        value={c.data}
        change={(v) => d.edit({ data: v })}
      />
      {problem ? (
        <Problem message={problem} />
      ) : (
        <p className="hint">{count ? `共 ${count} 行 · ${columns.join('、')}` : '每行运行一次。留空时仅运行当前用例。'}</p>
      )}
      <p className="hint">
        脚本通过 <code>data.order</code> 读取列值，AI 操作和 YAML 可用 <code>{'{{data.order}}'}</code>。请勿写入账号密码或密钥。
      </p>
    </div>
  );
}
export function Editor({ d, s }: Props) {
  const c = current(s),
    changed = dirty(s, s.focus),
    [data, setData] = useState(false);
  const noBody = !c[bodyKey(c, s.browser)].trim();
  const group = s.assets.projects.find((g) => g.id === c.projectID);
  const engine = scriptLabel(s.browser),
    key = scriptKey(s.browser);
  const hasAlternative = !!(key === 'script' ? c.egoScript.trim() : c.script.trim());
  const defaultCase = !c.id && !changed;
  let count = 0;
  try {
    count = parseData(c.data).length;
  } catch {
    count = -1;
  }
  useEffect(() => setData(false), [s.focus]);
  function chat() {
    d.show({ kind: 'chat' });
  }
  return (
    <article aria-label="用例编辑器" className="editor surface-col">
      <header className="editor-bar flex shrink-0 flex-wrap items-center gap-1 px-3 py-2.5 sm:px-4">
        <div className="text-muted-foreground mr-auto flex min-w-0 items-center gap-1.5 text-xs">
          <FolderOpen aria-hidden className="size-3.5 shrink-0" />
          <span className="max-w-32 truncate">{group ? groupLabel(group) : '未分组'}</span>
          <span className="text-muted-foreground/60">/</span>
          <span>{!c.id ? '新用例' : changed ? '未保存' : '已保存'}</span>
          {changed && <span className="bg-primary size-1.5 rounded-full" />}
        </div>
        <Button
          size="toolbar"
          variant="ghost-muted"
          aria-label="录制网页操作"
          disabled={!!s.jobId || s.busy}
          onClick={() => d.show({ kind: 'record' })}
        >
          <CircleDot data-icon="inline-start" className="size-3.5" />
          录制
        </Button>
        <Button
          size="toolbar"
          variant="outline"
          aria-label="保存用例"
          title="保存用例 (⌘/Ctrl+S)"
          disabled={s.busy || (!changed && !!c.id) || !s.assets.revision}
          onClick={d.save}
        >
          <Save data-icon="inline-start" className="size-3.5" />
          保存
        </Button>
        <Button size="toolbar" aria-label="预览运行" disabled={s.busy} onClick={() => d.previewCases()}>
          <Play data-icon="inline-start" className="size-3.5" />
          运行
        </Button>
        <Menu
          label="用例操作"
          items={[
            { title: '用例属性', icon: SlidersHorizontal, action: () => d.show({ kind: 'meta' }) },
            { title: '网站账号', icon: UserRound, action: () => d.show({ kind: 'account' }) },
            { title: '查看历史版本', icon: FileClock, disabled: !c.id, action: () => d.show({ kind: 'versions' }) },
            { title: '复制为新草稿', icon: Copy, action: () => d.add({ ...c, id: '', name: c.name + ' 副本', hasLogin: false }) },
            { title: '导入草稿', icon: Upload, action: () => d.show({ kind: 'transfer' }) },
            { title: '导出当前内容', icon: Download, action: () => d.show({ kind: 'transfer', exportRows: [c] }) },
            d.client.canChat && { title: '用聊天整理草稿', icon: Sparkles, action: chat },
            'divider',
            {
              title: c.id ? '放弃修改' : '移除草稿',
              icon: Undo2,
              disabled: !!c.id && !changed,
              action: () => d.show({ kind: 'discard' }),
            },
            !!c.id && {
              title: '删除用例',
              icon: Trash2,
              danger: true,
              action: () =>
                d.show({ kind: 'remove', name: c.name, target: { kind: 'case', id: c.id }, revision: s.assets.revision }),
            },
          ]}
        />
      </header>
      <div
        key={s.focus}
        className="editor-scroll scrollbar-sleek flex min-h-0 min-w-0 grow flex-col gap-4 pointer-fine:gap-3 overflow-y-auto px-4 pt-1 pb-4 min-[1100px]:px-6"
      >
        <div className="flex shrink-0 flex-col gap-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Input
              aria-label="用例名称"
              autoComplete="off"
              placeholder="输入用例名称"
              variant="identity"
              className="h-9 pointer-fine:h-8 px-0 text-xl focus-visible:ring-1"
              value={c.name}
              onChange={(e) => d.edit({ name: e.target.value })}
            />
            {c.priority && (
              <Badge variant="secondary" className="rounded-md text-[11px]">
                {c.priority}
              </Badge>
            )}
            <IconButton label="编辑属性" icon={SlidersHorizontal} onClick={() => d.show({ kind: 'meta' })} />
          </div>
          <div className="relative">
            <Globe aria-hidden className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-3.5" />
            <Input
              autoComplete="off"
              type="url"
              aria-label="目标网址"
              spellCheck={false}
              className="h-9 pointer-fine:h-8 pl-9 text-[13px] shadow-none md:text-[13px]"
              value={c.url}
              placeholder="输入目标网址，如 https://example.com"
              onChange={(e) => d.edit({ url: e.target.value })}
            />
          </div>
          {(c.owner || c.tags) && (
            <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {c.owner && (
                <span className="flex items-center gap-1">
                  <UserRound className="size-3" />
                  {c.owner}
                </span>
              )}
              {c.tags
                .split(/[,，、\s]+/)
                .filter(Boolean)
                .map((t, i) => (
                  <span key={i} className="flex items-center gap-0.5">
                    <Hash className="size-3" />
                    {t}
                  </span>
                ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <Tabs
            label="用例写法"
            className="max-w-full"
            value={data ? 'data' : c.mode}
            options={[
              { id: 'script', label: modes.script, icon: CodeXml },
              { id: 'ai', label: modes.ai, icon: Sparkles },
              { id: 'yaml', label: 'YAML', icon: Braces },
              { id: 'data', label: '数据' + (count > 0 ? ' ' + count : count < 0 ? ' !' : ''), icon: Database },
            ]}
            change={(id) => {
              setData(id === 'data');
              if (id !== 'data') d.edit({ mode: id });
            }}
          />
          {!data && (
            <Button size="toolbar" variant="ghost-muted" className="px-1" onClick={() => d.show({ kind: 'sharedPicker' })}>
              <Layers3 data-icon="inline-start" className="size-3.5" />
              公共步骤
              <ChevronDown data-icon="inline-end" className="size-3" />
            </Button>
          )}
        </div>
        {data ? (
          <DataEditor d={d} s={s} />
        ) : (
          <div className="flex min-h-60 grow flex-col gap-2.5">
            {c.mode === 'script' && (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-1">
                  <div className="flex items-center gap-2">
                    <FieldLabel className="text-xs font-medium">{engine} 脚本</FieldLabel>
                    <span className="text-muted-foreground hidden text-[11px] sm:inline">TypeScript</span>
                  </div>
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    className="gap-1"
                    title="切换脚本，不会覆盖当前内容"
                    onClick={() => d.patch({ browser: s.browser === 'ego' ? s.playwright : 'ego', error: '' })}
                  >
                    切换至 {s.browser === 'ego' ? 'Playwright' : 'ego lite'}
                  </Button>
                </div>
                {noBody && hasAlternative && (
                  <p className="text-status-warning-text text-xs leading-5">
                    缺少 {engine} 脚本。已保留另一份脚本，请补写或切回原执行器。
                  </p>
                )}
                <Code
                  key={key}
                  label={engine + ' 脚本'}
                  value={c[key]}
                  change={(v) => d.edit({ [key]: v })}
                  placeholder={
                    s.browser === 'ego'
                      ? "// 执行时会先打开目标页面\nawait page.snapshot()\nawait page.click('button')\nassert.ok(await page.title())"
                      : "// 执行时会先打开目标页面，请在此编写操作与断言\nawait page.getByRole('button', { name: '查询' }).click()\nawait expect(page.getByRole('status')).toBeVisible()"
                  }
                />
                <div className="hint flex flex-wrap justify-between gap-1">
                  <span>
                    可用{' '}
                    <code>
                      {s.browser === 'ego' ? 'page、assert' : 'page、expect、test、context'}
                      {count > 0 ? '、data' : ''}
                    </code>
                  </span>
                  <span>{c[key].split('\n').length} 行</span>
                </div>
              </>
            )}
            {c.mode === 'ai' && (
              <>
                <Area
                  label="操作步骤"
                  value={c.steps}
                  placeholder={'每行一个操作，例如\n在订单号输入框填写 {{data.order}}\n点击查询'}
                  change={(steps) => d.edit({ steps })}
                  className="min-h-32"
                />
                <Area
                  label="预期结果"
                  value={c.expected}
                  placeholder="描述可在页面上确认的结果"
                  change={(expected) => d.edit({ expected })}
                />
                <p className="hint">通过 Midscene 执行。启动前请核对模型、网页截图和任务内容。</p>
              </>
            )}
            {c.mode === 'yaml' && (
              <>
                <FieldLabel className="text-xs">Midscene YAML</FieldLabel>
                <Code
                  label="Midscene YAML"
                  value={c.yaml}
                  change={(yaml) => d.edit({ yaml })}
                  placeholder={'tasks:\n  - name: 检查页面\n    flow:\n      - aiAssert: "页面已加载"'}
                />
                <p className="hint">模型需求取决于实际操作。YAML 内的入口会在保存、预览时核对。</p>
              </>
            )}
          </div>
        )}
        {defaultCase && !data && (
          <div className="flex shrink-0 flex-wrap items-center gap-1 rounded-lg border border-dashed px-2 py-2 text-xs">
            <BookOpenText className="text-muted-foreground mx-1 size-4" aria-hidden />
            <span className="text-muted-foreground mr-auto">从已有流程开始</span>
            <Button variant="ghost" size="toolbar" onClick={d.example}>
              <BookCopy data-icon="inline-start" className="size-3.5" />
              订单示例
            </Button>
            <Button variant="ghost" size="toolbar" onClick={() => d.show({ kind: 'transfer' })}>
              <Upload data-icon="inline-start" className="size-3.5" />
              导入
            </Button>
          </div>
        )}
        <Button
          size="sm"
          className="mobile-setup"
          variant="outline"
          onClick={() => d.patch({ zone: 'inspect', inspect: 'setup' })}
        >
          <PanelRight data-icon="inline-start" />
          运行配置与证据
        </Button>
      </div>
    </article>
  );
}
export function Recording({ s, d }: Props) {
  if (!s.jobId) return null;
  return (
    <section aria-label="正在录制" className="bg-muted/50 flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs">
      <CircleDot className="text-destructive size-4" />
      <strong>{s.finishing ? '正在整理录制内容' : '录制中'}</strong>
      <span className="min-w-0 flex-1 truncate">{s.recordURL}</span>
      <Button variant="ghost" size="toolbar" onClick={() => void d.updateRecording('jobs.cancel')}>
        <Square data-icon="inline-start" />
        取消录制
      </Button>
      <Button size="toolbar" disabled={s.finishing} onClick={() => void d.updateRecording('capture.finish')}>
        <Check data-icon="inline-start" />
        结束录制
      </Button>
    </section>
  );
}
