import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, CircleAlert, FolderOpen, History, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { message, type Client, type Run, type Scheme } from './client.ts';
import type { Draft } from './editor.tsx';
import { parsePlan, restore, template } from './plan.ts';
import { Blank, elapsed, IconButton, Modal, Notice, RunProgress, Status, Steps, Timeline, useFilter, when } from './shared.tsx';

export function SaveScheme({
  client,
  draft,
  close,
  saved,
}: {
  client: Client;
  draft: Draft;
  close: () => void;
  saved: (p: Scheme) => void;
}) {
  const [name, edit] = useState(draft.scheme?.name ?? '');
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const snapshot = template(draft.plan);
  async function save(asNew = false) {
    if (busy) return;
    lock(true);
    try {
      saved(await client.save(name, draft.plan.steps, asNew ? undefined : draft.scheme));
    } catch (e) {
      fail(message(e));
      lock(false);
    }
  }
  const updating = draft.scheme && draft.scheme.name === name.trim();
  return (
    <Modal
      title="保存方案"
      close={close}
      locked={busy}
      hint="只保存方案名称、动作和下方控件名称。请确认名称中没有隐私信息，填写值和窗口绑定不会保存。"
    >
      <Field className="gap-2">
        <FieldLabel htmlFor="plan-name">方案名称</FieldLabel>
        <Input
          id="plan-name"
          placeholder="例如，提交表单后检查结果"
          maxLength={80}
          value={name}
          disabled={busy}
          onChange={(e) => edit(e.target.value)}
        />
      </Field>
      <Steps steps={snapshot.map((s, i) => ({ ...s, value: '', line: i + 1 }))} />
      {error && <Notice>{error}</Notice>}
      <DialogFooter className="flex-wrap">
        <Button size="sm" variant="outline" disabled={busy} onClick={close}>
          取消
        </Button>
        {draft.scheme && !updating && (
          <Button size="sm" variant="outline" disabled={!name.trim() || busy} onClick={() => save(true)}>
            另存为新方案
          </Button>
        )}
        <Button size="sm" disabled={!name.trim() || busy} onClick={() => save()}>
          {busy && <Spinner data-icon="inline-start" />}
          {draft.scheme ? '保存新版本' : '确认保存'}
        </Button>
      </DialogFooter>
    </Modal>
  );
}
export function Schemes({
  client,
  load,
  remove,
  create,
  visible,
}: {
  client: Client;
  load: (s: Scheme) => void;
  remove: (s: Scheme) => void;
  create: () => void;
  visible: boolean;
}) {
  const [items, setItems] = useState<Scheme[]>([]);
  const [loading, wait] = useState(true);
  const [error, fail] = useState('');
  const [deleting, choose] = useState<Scheme>();
  const [busy, lock] = useState(false);
  const [tick, reload] = useState(0);
  const { filtered, query, setQuery } = useFilter(items, (s) => s.name);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    wait(true);
    fail('');
    void client
      .schemes()
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((e) => {
        if (active) {
          setItems([]);
          fail(message(e));
        }
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [client, visible, tick]);
  async function confirmRemoval(s: Scheme) {
    if (busy) return;
    lock(true);
    try {
      await client.remove(s);
      remove(s);
      reload((v) => v + 1);
    } catch (e) {
      fail(message(e));
    } finally {
      choose(undefined);
      lock(false);
    }
  }
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">项目方案</h2>
        <div className="relative w-full sm:max-w-56">
          <Search aria-hidden className="text-muted-foreground absolute top-2 left-2 size-3.5" />
          <Input
            density="compact"
            inset="leadingIcon"
            aria-label="搜索方案"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索方案"
          />
        </div>
        <IconButton label="刷新方案库" onClick={() => reload((v) => v + 1)} disabled={loading}>
          <RefreshCw data-icon="inline-start" />
        </IconButton>
        <Button size="toolbar" onClick={create}>
          <Plus data-icon="inline-start" />
          新建方案
        </Button>
      </header>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Spinner className="mx-auto my-12" />
      ) : filtered.length ? (
        <ul className="divide-y rounded-xl border px-3">
          {filtered.map((s) => (
            <li key={s.id} className="flex min-w-0 flex-wrap items-center gap-2 py-3">
              <Button
                variant="ghost"
                className="h-auto min-w-0 flex-1 justify-start gap-3 py-2 text-left whitespace-normal"
                onClick={() => load(s)}
              >
                <FolderOpen data-icon="inline-start" className="text-muted-foreground" />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="wrap-anywhere">{s.name}</span>
                    <Badge variant="secondary">v{s.revision}</Badge>
                  </span>
                  <span className="text-muted-foreground text-xs leading-5 font-normal">
                    {s.steps.length} 步 · {s.steps.filter((a) => a.action === 'fill').length} 处待填 · {when(s.updated)}
                  </span>
                </span>
              </Button>
              <Button size="toolbar" variant="outline" onClick={() => load(s)}>
                打开
              </Button>
              <IconButton label={'删除方案「' + s.name + '」'} onClick={() => choose(s)}>
                <Trash2 data-icon="inline-start" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : (
        !error && (
          <Blank
            icon={<FolderOpen />}
            title={query ? '没有匹配的方案' : '还没有保存方案'}
            hint={query ? '换一个关键词试试。' : '在编排页保存步骤后，可以在这里打开并补齐本次输入。'}
          />
        )
      )}
      {deleting && (
        <Modal
          title="删除方案？"
          close={() => choose(undefined)}
          locked={busy}
          hint={'将删除「' + deleting.name + '」，已生成的运行记录会保留。'}
        >
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => choose(undefined)}>
              取消
            </Button>
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => confirmRemoval(deleting)}>
              确认删除
            </Button>
          </DialogFooter>
        </Modal>
      )}
    </section>
  );
}
export function SchemeReview({
  scheme,
  dirty,
  close,
  load,
}: {
  scheme?: Scheme;
  dirty: boolean;
  close: () => void;
  load: () => void;
}) {
  return (
    <Modal
      title={scheme ? '打开方案' : '新建方案'}
      close={close}
      hint="将解除当前窗口绑定。再次执行前，请重新选择窗口并补齐本次输入。"
    >
      {scheme && (
        <>
          <h3 className="text-sm font-medium wrap-anywhere">
            {scheme.name} · v{scheme.revision}
          </h3>
          <Steps steps={parsePlan(restore(scheme.steps)).steps} />
        </>
      )}
      {dirty && (
        <div className="text-status-warning-text flex items-start gap-2 text-xs leading-5">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          当前草稿和本次填写内容会被替换。需要保留步骤时请先返回编排页保存。
        </div>
      )}
      <DialogFooter>
        <Button size="sm" variant="outline" onClick={close}>
          取消
        </Button>
        <Button size="sm" onClick={load}>
          {scheme ? '载入步骤' : '确认新建'}
        </Button>
      </DialogFooter>
    </Modal>
  );
}

export function HistoryView({ client, visible }: { client: Client; visible: boolean }) {
  const [page, setPage] = useState({ items: [] as Run[], total: 0 });
  const [cursor, setCursor] = useState(0);
  const [selected, select] = useState('');
  const [detail, view] = useState<Run | null>();
  const [error, fail] = useState('');
  const [loading, wait] = useState(true);
  const [tick, reload] = useState(0);
  const available = client.has('testing.reports.list') && client.has('testing.runs.get');
  useEffect(() => {
    if (!visible || !available) return;
    let active = true;
    wait(true);
    fail('');
    view(undefined);
    select('');
    void client
      .history(cursor)
      .then((value) => {
        if (!active) return;
        setPage(value);
        select(value.items[0]?.runId ?? '');
      })
      .catch((e) => {
        if (active) {
          fail(message(e));
          setPage({ items: [], total: 0 });
        }
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [client, cursor, tick, visible, available]);
  useEffect(() => {
    if (!visible || !selected || loading) return;
    let active = true;
    fail('');
    view(undefined);
    void client
      .get({ runId: selected })
      .then((run) => {
        if (active) view(run && run.rows.length === run.total ? run : null);
      })
      .catch((e) => {
        if (active) {
          fail(message(e));
          view(null);
        }
      });
    return () => {
      active = false;
    };
  }, [visible, selected, client, loading]);
  if (!available)
    return (
      <Blank
        icon={<History />}
        title="当前 Work 暂不支持本机测试记录"
        hint="升级到支持本机应用测试的 Work 后，在这里查看项目的脱敏时间轴。"
      />
    );
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">运行记录</h2>
        <span className="text-muted-foreground mr-auto text-xs">{page.total} 个批次 · 只读</span>
        <IconButton label="刷新运行记录" disabled={loading} onClick={() => reload((x) => x + 1)}>
          <RefreshCw data-icon="inline-start" />
        </IconButton>
      </header>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Spinner className="mx-auto my-12" />
      ) : page.items.length ? (
        <div className="grid min-w-0 gap-5 md:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="min-w-0">
            <div className="scrollbar-sleek max-h-52 space-y-1 overflow-y-auto md:max-h-[70dvh]">
              {page.items.map((item) => (
                <Button
                  key={item.runId}
                  variant="ghost"
                  aria-pressed={item.runId === selected}
                  onClick={() => select(item.runId)}
                  className={cn(
                    'h-auto w-full flex-wrap justify-between gap-2 px-3 py-3 text-left text-xs font-normal',
                    item.runId === selected && 'bg-muted',
                  )}
                >
                  <span>{when(item.started)}</span>
                  <Status status={item.status} />
                  <span className="text-muted-foreground w-full">
                    {item.total} 步 · {elapsed(item.duration)} · {item.runId.slice(0, 8)}
                  </span>
                </Button>
              ))}
            </div>
            {page.total > 30 && (
              <footer className="mt-2 flex items-center justify-between">
                <IconButton label="上一页" disabled={!cursor} onClick={() => setCursor(Math.max(0, cursor - 30))}>
                  <ChevronLeft data-icon="inline-start" />
                </IconButton>
                <span className="text-muted-foreground text-xs">
                  {cursor + 1}–{cursor + page.items.length} / {page.total}
                </span>
                <IconButton
                  label="下一页"
                  disabled={cursor + page.items.length >= page.total}
                  onClick={() => setCursor(cursor + 30)}
                >
                  <ChevronRight data-icon="inline-end" />
                </IconButton>
              </footer>
            )}
          </div>
          <section className="min-w-0 space-y-4 rounded-xl border p-4 md:p-5">
            {detail && detail.runId === selected ? (
              <>
                <header>
                  <h3 className="font-semibold">步骤时间轴</h3>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {when(detail.started)} · {elapsed(detail.duration)} ·{' '}
                    {detail.revision ? '方案 v' + detail.revision : '本次草稿'}
                    {detail.modified && ' · 含未保存修改'}
                  </p>
                </header>
                <RunProgress run={detail} />
                <Timeline run={detail} />
                <p className="text-muted-foreground border-t pt-3 text-xs leading-5">
                  已隐藏目标名称和填写值。查看记录不会读取窗口或重新执行。
                </p>
              </>
            ) : detail === null ? (
              <Notice>记录不完整，请刷新后重试。</Notice>
            ) : (
              <Spinner className="mx-auto my-6" />
            )}
          </section>
        </div>
      ) : (
        !error && <Blank icon={<History />} title="还没有运行记录" hint="完成测试后，可在这里按步骤核对结果和耗时。" />
      )}
    </section>
  );
}
