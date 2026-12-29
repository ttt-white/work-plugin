import { useEffect, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  FolderOpen,
  History,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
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
import {
  Blank,
  elapsed,
  IconButton,
  Modal,
  Notice,
  RunProgress,
  SearchBox,
  Status,
  Steps,
  Timeline,
  useFilter,
  when,
} from './shared.tsx';

function SectionHeader({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-44">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground mt-1 text-xs leading-5">{description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}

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
      lightweight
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
    <section className="min-w-0 space-y-5">
      <SectionHeader title="方案库" description="按项目保存测试步骤。打开方案后，请补齐本次填写内容。">
        <IconButton label="刷新方案库" onClick={() => reload((v) => v + 1)} disabled={loading}>
          <RefreshCw data-icon="inline-start" />
        </IconButton>
        <Button size="sm" onClick={create}>
          <Plus data-icon="inline-start" />
          新建方案
        </Button>
      </SectionHeader>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <FolderOpen className="size-3.5" aria-hidden />
          项目方案<Badge variant="secondary">{items.length}</Badge>
        </h3>
        <div className="min-w-0 flex-1 basis-36 sm:max-w-64">
          <SearchBox label="搜索方案" value={query} change={setQuery} />
        </div>
      </div>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Spinner className="mx-auto my-12" />
      ) : filtered.length ? (
        <ul className="-mt-2 divide-y">
          {filtered.map((s) => {
            const fields = s.steps.filter((step) => step.action === 'fill').length;
            return (
              <li key={s.id} className="flex min-w-0 flex-wrap items-center gap-1 py-2 sm:gap-2">
                <Button
                  variant="ghost"
                  className="h-auto min-w-0 flex-1 justify-start gap-3 px-2 py-2 text-left text-[13px] whitespace-normal"
                  onClick={() => load(s)}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="wrap-anywhere">{s.name}</span>
                      <Badge variant="secondary">v{s.revision}</Badge>
                    </span>
                    <span className="text-muted-foreground text-xs leading-5 font-normal tabular-nums">
                      {s.steps.length} 步 · {fields > 0 && fields + ' 处待填 · '}
                      {when(s.updated)}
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
            );
          })}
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
    <section className="min-w-0 space-y-5">
      <SectionHeader title="运行记录" description="只读回放，已隐藏目标名称和填写值。查看记录不会读取窗口或重新执行。">
        <IconButton label="刷新运行记录" disabled={loading} onClick={() => reload((x) => x + 1)}>
          <RefreshCw data-icon="inline-start" />
        </IconButton>
      </SectionHeader>
      {error && <Notice>{error}</Notice>}
      {loading ? (
        <Spinner className="mx-auto my-12" />
      ) : page.items.length ? (
        <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <section className="min-w-0 space-y-2">
            <h3 className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <History className="size-3.5" aria-hidden />
              批次历史<Badge variant="secondary">{page.total}</Badge>
            </h3>
            <div className="scrollbar-sleek max-h-40 space-y-1 overflow-y-auto lg:max-h-[calc(100dvh-17rem)] lg:min-h-16">
              {page.items.map((item) => (
                <Button
                  key={item.runId}
                  variant="ghost"
                  title={when(item.started) + ' · ' + item.runId.slice(0, 8)}
                  aria-pressed={item.runId === selected}
                  onClick={() => select(item.runId)}
                  className={cn(
                    'h-auto w-full min-w-0 justify-start gap-2 p-2 text-left font-normal whitespace-normal',
                    item.runId === selected && 'bg-accent',
                  )}
                >
                  <Play className="text-muted-foreground size-3.5" data-icon="inline-start" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-[13px] font-medium tabular-nums">{when(item.started, true)}</span>
                    <span className="text-muted-foreground text-[11px] tabular-nums wrap-anywhere">
                      {item.total} 步 · {elapsed(item.duration)}
                    </span>
                  </span>
                  <Status status={item.status} />
                  <ChevronRight className="text-muted-foreground size-3.5" data-icon="inline-end" />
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
          </section>
          <section className="min-w-0 space-y-4 pointer-fine:space-y-3">
            {detail && detail.runId === selected ? (
              <>
                <header className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold">步骤时间轴</h3>
                    <Status status={detail.status} />
                  </div>
                  <p className="text-muted-foreground flex items-center gap-2 text-xs leading-5 tabular-nums">
                    <Clock3 className="size-3.5 shrink-0" aria-hidden />
                    {when(detail.started)} · {elapsed(detail.duration)} ·{' '}
                    {detail.revision ? '方案 v' + detail.revision : '本次草稿'}
                    {detail.modified && ' · 含未保存修改'} · {detail.runId.slice(0, 8)}
                  </p>
                </header>
                <RunProgress run={detail} />
                <Timeline run={detail} />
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
