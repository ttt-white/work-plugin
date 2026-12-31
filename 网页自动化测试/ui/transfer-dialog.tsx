import { useRef, useState } from 'react';
import { Check, Files, FolderOpen, MessageSquareText, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Area, Pick, Popup, Primary, TextExport, Tick, toggle, type Props } from './kit.tsx';
import { errorText, json, modes, scriptKey, type WebCase } from './model.ts';
import { current } from './workspace.ts';
import { changes, chatDraft, importDraft, readBundle, selectedBundle, subset, type Bundle } from './transfer.ts';

function Export({ d, s, rows }: Props & { rows: WebCase[] }) {
  const [kind, setKind] = useState('bundle');
  let text = '',
    problem = '';
  try {
    const first = rows[0]!;
    text =
      kind === 'body'
        ? first.mode === 'script'
          ? first[scriptKey(s.browser)]
          : first.mode === 'yaml'
            ? first.yaml
            : [first.steps, first.expected].join('\n')
        : kind === 'json'
          ? json({ ...first, id: '', projectID: '', datasetID: '', hasLogin: false })
          : json(selectedBundle(s.assets, rows));
  } catch (e) {
    problem = errorText(e);
  }
  return (
    <Popup
      s={s}
      d={d}
      title="导出网页用例"
      description="请核对脚本与测试数据。不会导出绑定账号、模型凭据、历史记录和定时计划。"
      wide
    >
      <Pick
        label="导出格式"
        value={kind}
        change={setKind}
        options={[
          { value: 'bundle', label: 'Test 资产 JSON · ' + rows.length + ' 个用例及依赖' },
          ...(rows.length === 1
            ? [
                { value: 'json', label: '独立用例 JSON' },
                { value: 'body', label: '当前写法的正文' },
              ]
            : []),
        ]}
      />
      {problem ? <p className="hint">{problem}</p> : <TextExport text={text} label="用例内容" />}
      <p className="hint">沙箱中可复制文本并另存为文件。用例集包含选中用例完整引用的套件和环境。</p>
    </Popup>
  );
}
export function Transfer({ d, s, exportRows }: Props & { exportRows?: WebCase[] }) {
  const [text, write] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<'json' | 'script' | 'egoScript' | 'yaml' | 'ai' | 'bundle'>('json');
  const [bundle, view] = useState<Bundle>();
  const [selected, select] = useState<string[]>([]);
  const [patch, setPatch] = useState(false);
  const [revision] = useState(s.assets.revision);
  if (exportRows) return <Export s={s} d={d} rows={exportRows} />;
  function setText(value: string) {
    write(value);
    view(undefined);
    select([]);
    d.patch({ error: '' });
  }
  function next() {
    try {
      if (kind === 'bundle') {
        if (!bundle) {
          const source = readBundle(text);
          view(source);
          select(source.cases.map((c) => c.id));
          return;
        }
        const copy = subset(
          bundle,
          bundle.cases.filter((c) => selected.includes(c.id)),
        );
        d.submit(
          'assets.import',
          { text: JSON.stringify(copy), ids: copy.cases.map((c) => c.id) },
          revision,
          '已导入独立副本，原用例保持不变',
        );
        return;
      }
      const c = current(s);
      const result = importDraft(text, kind, c, s.assets.revision, patch);
      if (patch) {
        if (c.mode === 'script' && (kind === 'script' || kind === 'egoScript') && kind !== scriptKey(s.browser))
          throw Error('脚本执行器不一致，请先切换执行器');
        d.propose(result, '核对导入差异', '审核后放入编辑器，手动保存才会生效。');
      } else {
        d.add(result);
        if (kind === 'egoScript' || (result.mode === 'script' && result.egoScript && !result.script)) d.patch({ browser: 'ego' });
        if (kind === 'script' || (result.mode === 'script' && result.script && !result.egoScript))
          d.patch({ browser: s.playwright });
        d.note('已导入未保存草稿');
      }
    } catch (e) {
      d.problem(e);
    }
  }
  async function readFile(f: File) {
    if (f.size > 8 * 1024 * 1024) throw Error('文件超过 8 MiB，请拆分');
    const content = await f.text();
    setText(content);
    if (/\.ya?ml$/i.test(f.name)) setKind('yaml');
    else if (/\.[mc]?[jt]s$/i.test(f.name)) setKind(scriptKey(s.browser));
    else if (/\.json$/i.test(f.name)) {
      let bundle = false;
      try {
        bundle = Array.isArray(JSON.parse(content)?.cases);
      } catch {
        /* keep editable */
      }
      setKind(bundle ? 'bundle' : 'json');
    }
    setPatch(false);
  }
  return (
    <Popup
      s={s}
      d={d}
      title="导入用例"
      wide
      description="可粘贴选中的聊天回复或读取本地文件。核对内容后再保存，导入不会执行脚本。"
      footer={
        <Primary s={s} disabled={!text.trim() || (!!bundle && !selected.length)} onClick={next}>
          <Upload data-icon="inline-start" />
          {bundle
            ? '确认导入 ' + selected.length + ' 个副本'
            : kind === 'bundle'
              ? '检查用例集'
              : patch
                ? '检查差异'
                : '放入新草稿'}
        </Primary>
      }
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SelectField
          label="导入类型"
          size="sm"
          className="w-auto max-w-full grow"
          value={kind}
          change={(v) => {
            setKind(v as typeof kind);
            view(undefined);
            setPatch(false);
            d.patch({ error: '' });
          }}
          options={{
            json: '用例 JSON / 聊天回复',
            bundle: 'Test 用例集 / 资产备份',
            script: 'Playwright 脚本',
            egoScript: 'ego lite 脚本',
            yaml: 'Midscene YAML',
            ai: '中文 AI 操作',
          }}
        />
        <Input
          ref={file}
          type="file"
          className="hidden"
          aria-label="导入文件"
          accept=".json,.yaml,.yml,.ts,.js,.txt,.mjs"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void d.act(() => readFile(f));
          }}
        />
        <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
          <FolderOpen data-icon="inline-start" />
          选择文件
        </Button>
      </div>
      {d.client.has('drafts.importSelection') && (
        <Button
          variant="outline"
          size="toolbar"
          className="self-start"
          disabled={s.busy || !!text}
          onClick={() =>
            void d.act(async () => {
              setText(await d.client.selection());
              setKind('json');
              setPatch(false);
            })
          }
        >
          <MessageSquareText data-icon="inline-start" />
          读取选中的聊天回复
        </Button>
      )}
      <Area
        label="待导入内容"
        placeholder={
          kind === 'json'
            ? '{"name":"订单查询","mode":"script","url":"http://127.0.0.1:4178/orders","script":"…"}'
            : '在此粘贴内容…'
        }
        variant="code"
        className="min-h-44 text-xs md:text-xs"
        value={text}
        change={setText}
      />
      {kind !== 'bundle' && current(s).id && <Tick label="与当前用例比较，作为修复草稿" checked={patch} change={setPatch} />}
      {kind === 'json' && patch && (
        <p className="hint">回复需要包含原始 sourceId 和 sourceRevision。版本变化时请重新生成，或导入为独立草稿。</p>
      )}
      {bundle && (
        <section className="grid gap-2">
          <div className="flex items-center gap-2">
            <Files className="size-4" />
            <h3 className="section-title">勾选要复制的用例</h3>
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              onClick={() => select(selected.length ? [] : bundle.cases.map((c) => c.id))}
            >
              {selected.length ? '全不选' : '全选'}
            </Button>
          </div>
          {bundle.cases.map((c, i) => (
            <div className="grid gap-2 rounded-lg border p-3" key={c.id}>
              <Tick
                label={(c.name || '未命名用例') + ' · ' + modes[c.mode]}
                checked={selected.includes(c.id)}
                change={(v) => select(toggle(selected, c.id, v))}
              />
              {selected.includes(c.id) && (
                <Area label="副本预览" variant="code" className="text-xs md:text-xs" value={json(c)} readOnly />
              )}
              <Button
                className="justify-self-start"
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  d.add({ ...bundle.cases[i]!, id: '', projectID: current(s).projectID, datasetID: '', hasLogin: false });
                  d.note('已提取独立草稿，请核对公共步骤引用');
                }}
              >
                单独放入编辑器
              </Button>
            </div>
          ))}
          <p className="hint">只复制选中的网页用例和必要引用。将重建引用并保留原项目内容，账号和运行历史不会复制。</p>
        </section>
      )}
    </Popup>
  );
}
export function Chat({ s, d, failure }: Props & { failure?: string }) {
  const [target, setTarget] = useState(false),
    [body, setBody] = useState(false),
    [error, setError] = useState(false);
  const [note, editNote] = useState('');
  const draft = chatDraft(
    current(s),
    s.assets.revision,
    { target, body, failure: error ? failure : undefined },
    s.browser === 'ego',
  );
  const input = [note, draft].filter(Boolean).join('\n');
  return (
    <Popup
      d={d}
      s={s}
      title={failure ? '生成修复草稿' : '整理网页用例'}
      description="勾选交给聊天助手的内容，核对后在 Work 中继续审阅。不会自动发送或改写用例。"
      footer={
        <Primary
          s={s}
          disabled={!target && !body && !error && !note.trim()}
          onClick={() =>
            void d.act(async () => {
              await d.client.chat(input);
              d.show();
            })
          }
        >
          打开 Work 草稿
        </Primary>
      }
    >
      <Area label="补充需求" value={note} change={editNote} placeholder="说明目标或需要修复的问题" />
      <div className="flex flex-wrap gap-3">
        <Tick label="名称与网址" checked={target} change={setTarget} />
        <Tick label="当前操作与断言" checked={body} change={setBody} />
        {failure && <Tick label="失败信息" checked={error} change={setError} />}
      </div>
      <Area label="发送内容预览" variant="code" value={input} readOnly className="min-h-36 text-xs md:text-xs" />
      <p className="hint">请先检查并移除敏感内容。将选中回复粘贴到「导入用例」，可与当前版本比较。</p>
    </Popup>
  );
}
export function Compare({
  d,
  s,
  base,
  proposal,
  title,
  note,
  conflict,
}: Props & { base: WebCase; proposal: WebCase; title: string; note?: string; conflict?: boolean }) {
  const differences = changes(base, proposal);
  return (
    <Popup
      d={d}
      s={s}
      title={title}
      description={note}
      wide
      footer={
        <>
          {conflict && (
            <Button variant="outline" size="sm" onClick={d.discard}>
              采用项目版本
            </Button>
          )}
          <Primary s={s} disabled={!differences.length && !conflict} onClick={d.acceptProposal}>
            <Check data-icon="inline-start" />
            {conflict ? '保留我的编辑' : '采用草稿'}
          </Primary>
        </>
      }
    >
      {differences.length === 0 && <p className="hint">没有内容差异。</p>}
      {differences.map((item) => (
        <div className="grid min-w-0 gap-2" key={item.field}>
          <h3 className="section-title">{item.field}</h3>
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            {[item.before, item.after].map((v, i) => (
              <div key={i} className="min-w-0">
                <p className="hint mb-1">{i ? '待采用' : '当前版本'}</p>
                <pre className="scrollbar-sleek bg-muted/50 max-h-56 overflow-auto rounded-lg border p-2.5 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere">
                  {v}
                </pre>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Popup>
  );
}
