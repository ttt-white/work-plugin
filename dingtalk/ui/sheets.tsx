import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Button as Control } from '@/components/ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  FileSpreadsheet,
  ListFilter,
  LoaderCircle,
  Plus,
  RefreshCw,
  Settings2,
  Square,
  Trash2,
} from 'lucide-react';
import { dayKey, clock, dueText, errorText, has, useDesk } from './desk';
import { Service, type SheetFile, type SheetIssue, type SheetOptions, type SheetReport } from '@/service';
import { Button, Empty, IconButton, PageHeader, Priority, SearchBox, Select, Toggle } from './controls';
import { SheetValues } from './sheet-values';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/class-names';

const filters = [
  ['all', '全部文件'],
  ['mine', '本人负责'],
  ['review', '待确认'],
  ['linked', '已加入待办'],
  ['failed', '读取失败'],
] as const;
const defaults: SheetOptions = { auto: true, aliases: '' };
const pageSize = 75;
function IssueRow({
  issue,
  selected,
  toggle,
  disabled,
}: {
  issue: SheetIssue;
  selected: boolean;
  toggle: () => void;
  disabled: boolean;
}) {
  const { open } = useDesk();
  const { draft, source, taskId } = issue;
  const id = 'issue-' + issue.id;
  return (
    <div className="flex min-w-0 items-start gap-3 border-t border-line py-3 pl-2 pr-1 first:border-t-0 sm:pl-7">
      {taskId ? (
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-label="已加入待办" />
      ) : (
        <Checkbox
          id={id}
          checked={selected}
          aria-label={'选择 ' + draft.title}
          disabled={disabled}
          onCheckedChange={toggle}
          className="mt-0.5"
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
          {taskId ? (
            <Control
              type="button"
              variant="plain"
              className="min-w-0 flex-1 text-left font-medium wrap-anywhere hover:underline"
              onClick={() => open('tasks', taskId, 'all')}
            >
              {draft.title}
            </Control>
          ) : (
            <FieldLabel htmlFor={id} className="min-w-0 flex-1 cursor-pointer font-medium wrap-anywhere">
              {draft.title}
            </FieldLabel>
          )}
          {taskId && (
            <IconButton label="查看关联待办" icon={ArrowUpRight} onClick={() => open('tasks', taskId, 'all')} />
          )}
        </div>
        {draft.note && !draft.title.includes(draft.note) && (
          <p className="selectable mt-1 text-xs leading-5 wrap-anywhere text-secondary-foreground">{draft.note}</p>
        )}
        <SheetValues source={source} />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 wrap-anywhere text-muted-foreground">
          <span>
            {source.sheet} · 第 {source.row} 行
          </span>
          {source.reference && <span className="selectable">{source.reference}</span>}
          {source.assignee && <span>{source.assignee}</span>}
          {source.status && <span>{source.status}</span>}
          {draft.priority !== 20 && <Priority rank={draft.priority} />}
          {!!draft.due && <span>{dueText(draft.due)}</span>}
          <span className={cn('rounded bg-subtle px-1.5', issue.mine && 'text-secondary-foreground')}>
            {taskId ? '已加入待办' : issue.deleted ? '已删除，可重新加入' : issue.reason}
          </span>
        </div>
      </div>
    </div>
  );
}
function Book({
  file,
  items,
  checked,
  toggle,
  disabled,
  startOpen,
}: {
  file: SheetFile;
  items: SheetIssue[];
  checked: Set<string>;
  toggle: (ids: string[], next: boolean) => void;
  disabled: boolean;
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [limit, show] = useState(pageSize);
  const ids = items.filter((i) => !i.taskId).map((i) => i.id);
  const selected = ids.filter((id) => checked.has(id)).length;
  const info = [
    file.origin + ' ' + dayKey(file.time) + ' ' + clock(file.time),
    file.sheets + ' 张工作表',
    file.closed ? file.closed + ' 条已解决' : '',
    file.others ? file.others + ' 条他人负责' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="min-w-0 border-b border-line" aria-label={file.name}>
      <Control
        type="button"
        variant="plain"
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-3 text-left hover:bg-subtle sm:gap-3"
        onClick={() => setOpen(!open)}
      >
        <Chevron aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <FileSpreadsheet aria-hidden className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
        <span className="min-w-0 flex-1">
          <span className={cn('block font-medium', open ? 'wrap-anywhere' : 'truncate')} title={file.name}>
            {file.name}
          </span>
          <span
            className={cn('mt-1 block text-xs text-muted-foreground', open ? 'leading-5 wrap-anywhere' : 'truncate')}
            title={info}
          >
            {info}
          </span>
        </span>
        <span
          className={cn(
            'shrink-0 text-xs tabular-nums text-muted-foreground',
            file.problem && 'text-danger',
            items.length > 0 && !file.problem && 'text-foreground',
          )}
        >
          {file.problem ? '读取异常' : items.length ? items.length + ' 条问题' : '未识别到问题'}
        </span>
      </Control>
      {open && (
        <div className="mb-2 min-w-0 px-1">
          {ids.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2 pl-2 text-xs leading-5 wrap-anywhere text-muted-foreground sm:pl-7">
              <FieldLabel className="flex cursor-pointer items-center gap-2 text-secondary-foreground">
                <Checkbox
                  disabled={disabled}
                  checked={!selected ? false : selected === ids.length ? true : 'indeterminate'}
                  onCheckedChange={(v) => toggle(ids, v === true)}
                />
                选择本表筛选结果（{ids.length}）
              </FieldLabel>
            </div>
          )}
          {file.problem && (
            <p role="alert" className="px-2 pb-2 text-xs leading-5 text-danger">
              {file.problem}
            </p>
          )}
          {!items.length && !file.problem && (
            <p className="px-2 pb-2 text-xs leading-5 text-muted-foreground sm:pl-7">
              未发现符合条件的未解决问题。可以核对原表，或在收集设置中补充别名。
            </p>
          )}
          {items.slice(0, limit).map((issue) => (
            <IssueRow
              key={issue.id}
              issue={issue}
              selected={checked.has(issue.id)}
              disabled={disabled}
              toggle={() => toggle([issue.id], !checked.has(issue.id))}
            />
          ))}
          {items.length > limit && (
            <Button compact variant="plain" onClick={() => show(limit + pageSize)}>
              显示更多（剩余 {items.length - limit} 条）
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export function SheetsView() {
  const { state: s, run, busy, online, demo, open, show, toast } = useDesk();
  const progress = s.sheetProgress;
  const [report, setReport] = useState<SheetReport>();
  const [options, setOptions] = useState(defaults);
  const [failed, fail] = useState('');
  const [filter, choose] = useState('all');
  const [q, search] = useState('');
  const [selected, select] = useState(new Set<string>());
  const [settings, configure] = useState(false);
  const [revision, reload] = useState(0);
  const loaded = useRef<string | undefined>(undefined);
  const working = busy || progress.busy;
  const stateKey = s.tasks
    .filter((t) => !!t.spreadsheet)
    .map((t) => t.id)
    .join(',');
  useEffect(() => {
    const ctrl = new AbortController();
    Service.sheetResults(s.profile, { signal: ctrl.signal })
      .then((r) => {
        if (ctrl.signal.aborted) return;
        if (r.id !== loaded.current) {
          setOptions(r.id ? r.options : defaults);
          select(new Set());
          choose('all');
          search('');
          configure(false);
          loaded.current = r.id;
        }
        setReport(r);
        fail('');
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(errorText(e));
      });
    return () => ctrl.abort();
  }, [s.profile, progress.revision, revision, stateKey]);
  const all = useMemo(() => report?.files.flatMap((f) => f.issues) ?? [], [report]);
  const books = useMemo(() => {
    // Keep the service's most-recent-visit order, including files without issues.
    return (report?.files ?? []).flatMap((file) => {
      const match = has(q, file.name, file.origin);
      const items = file.issues.filter((i) => {
        if (
          (filter === 'mine' && !i.mine) ||
          (filter === 'review' && (i.mine || i.taskId)) ||
          (filter === 'linked' && !i.taskId)
        )
          return false;
        return (
          match ||
          has(
            q,
            i.draft.title,
            i.draft.note,
            i.source.sheet,
            i.source.reference,
            i.source.status,
            i.source.assignee,
            i.source.current || '',
            i.source.proposed || '',
          )
        );
      });
      if (filter === 'failed' && !file.problem) return [];
      return items.length || (match && (filter === 'all' || filter === 'failed')) ? [{ file, items }] : [];
    });
  }, [q, filter, report]);
  const firstWithIssues = books.find(({ items }) => items.length > 0)?.file;
  const candidates = all.filter((i) => !i.taskId && !i.mine).length;
  const add = () =>
    void run(async () => {
      if (!report) return;
      const n = await Service.importSheetIssues(s.profile, report.id, [...selected]);
      select(new Set());
      reload((v) => v + 1);
      toast('已加入 ' + n + ' 条本地待办');
    });
  const start = () => void run(() => Service.startSheetScan(s.profile, options));
  const toggle = (ids: string[], on: boolean) =>
    select((old) => {
      const result = new Set(old);
      for (const id of ids) {
        if (on) result.add(id);
        else result.delete(id);
      }
      return result;
    });
  const clear = () =>
    report &&
    show({
      kind: 'confirm',
      title: '清除表格收集结果',
      body: '清除当前账号的文件列表和问题预览。已加入的待办及其来源会保留。',
      verb: '清除',
      danger: true,
      submit: async () => {
        await Service.clearSheetResults(s.profile, report.id);
        reload((v) => v + 1);
      },
    });
  const user = s.accounts.find((a) => a.id === s.profile)?.name;
  const hasReport = !!report?.id;
  return (
    <>
      <PageHeader title="表格收集">
        {hasReport && !working && <IconButton label="清除表格收集结果" icon={Trash2} onClick={clear} />}
        {online && hasReport && (
          <IconButton label="收集设置" icon={Settings2} selected={settings} onClick={() => configure(!settings)} />
        )}
        {progress.busy ? (
          <Button
            compact
            icon={Square}
            disabled={busy}
            onClick={() => void run(() => Service.cancelSheetScan(s.profile))}
          >
            取消收集
          </Button>
        ) : online && hasReport ? (
          <Button compact variant="solid" icon={RefreshCw} disabled={working || !report} onClick={start}>
            重新收集
          </Button>
        ) : null}
      </PageHeader>
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-3 px-3 pb-4 text-[13px] sm:px-6">
          {progress.error && (
            <p role="alert" className="pt-2 text-xs text-danger">
              {progress.error}
            </p>
          )}
          {failed && (
            <div className="flex flex-wrap items-center gap-1 text-xs text-danger" role="alert">
              {failed}
              <Button compact onClick={() => reload((v) => v + 1)}>
                重试
              </Button>
            </div>
          )}
          {!report && !failed && (
            <div className="m-auto text-muted-foreground">
              <LoaderCircle aria-label="读取收集记录" className="size-4 animate-spin" />
            </div>
          )}
          {progress.busy && (
            <div
              className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2.5 text-xs"
              role="status"
            >
              <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
              {progress.phase}
              {progress.total > 0 && (
                <span className="ml-auto tabular-nums">
                  {progress.processed} / {progress.total}
                </span>
              )}
              <p className="w-full leading-5 text-muted-foreground">可切换到其他页面。收集期间请保持插件运行。</p>
            </div>
          )}
          {report && !hasReport && !online && (
            <Empty
              icon={FileSpreadsheet}
              title={demo ? '示例空间不读取真实表格' : '连接钉钉以收集表格'}
              detail="连接个人账号后，只收集你最近一个月访问过的 XLSX 文件。"
            >
              {!demo && <Button onClick={() => open('settings')}>连接钉钉</Button>}
            </Empty>
          )}
          {online && report && (!hasReport || settings) && !progress.busy && (
            <div
              className={cn(
                'flex w-full flex-col gap-4 pointer-fine:gap-3',
                hasReport ? 'border-b border-line py-4' : 'mx-auto my-auto max-w-lg py-5',
              )}
            >
              {!hasReport && (
                <div className="flex flex-col gap-2">
                  <FileSpreadsheet className="size-6 text-secondary-foreground" />
                  <h2 className="text-base font-semibold">从最近访问的 XLSX 收集问题</h2>
                  <p className="leading-6 text-muted-foreground">
                    只下载你最近一个月访问过的
                    XLSX。以钉盘「最近访问」为准，从上月同日零点算起。没有访问记录的文件会跳过。
                  </p>
                </div>
              )}
              <Field className="field">
                <FieldLabel htmlFor="sheet-aka">我的姓名或别名</FieldLabel>
                <Input
                  id="sheet-aka"
                  type="text"
                  maxLength={160}
                  value={options.aliases}
                  placeholder="补充表格里的常用名称，用逗号分隔"
                  onChange={(e) => setOptions({ ...options, aliases: e.target.value })}
                />
                <span className="text-xs font-normal leading-5 wrap-anywhere text-muted-foreground">
                  已使用当前账号的姓名{user ? '「' + user + '」' : ''}和用户 ID 匹配负责人。
                </span>
              </Field>
              <div className="flex items-center justify-between gap-3">
                <span>将本人负责且未完成的问题加入本地待办</span>
                <Toggle
                  checked={options.auto}
                  label="自动加入本地待办"
                  change={() => setOptions({ ...options, auto: !options.auto })}
                />
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                未注明负责人或状态不明确的记录会留待确认。收集后删除临时文件，不修改原表，也不会发布钉钉待办。
              </p>
              {!hasReport && (
                <div>
                  <Button variant="solid" icon={FileSpreadsheet} disabled={working} onClick={start}>
                    收集最近一个月
                  </Button>
                </div>
              )}
            </div>
          )}
          {hasReport && report && (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-xs leading-5 text-muted-foreground">
                <span>
                  最近访问 · {dayKey(report.start)} 至 {dayKey(report.end)} {clock(report.end)}
                </span>
                <span>
                  {report.files.length} 份表格 · {all.length} 条问题 · {candidates} 条待确认
                </span>
                {report.created > 0 && (
                  <Control
                    type="button"
                    variant="plain"
                    className="font-medium text-foreground hover:underline"
                    onClick={() => open('tasks')}
                  >
                    本次新增 {report.created} 条待办
                  </Control>
                )}
              </div>
              {!!report.warnings.length && (
                <div className="rounded-md border border-line p-2 text-xs leading-5 text-danger" role="alert">
                  <div className="flex items-center gap-1 font-medium">
                    <AlertCircle className="size-3.5" />
                    部分结果未能读取
                  </div>
                  {report.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              )}
              {report.files.length > 0 && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 [&>.search]:min-w-28 [&>.search]:flex-1 sm:[&>.search]:max-w-sm">
                  <SearchBox value={q} onChange={search} hint="搜索文件、工作表或问题" />
                  <Select label="筛选表格问题" options={filters} change={choose} value={filter} />
                </div>
              )}
              {books.length ? (
                <div className="min-w-0">
                  {books.map(({ file, items }) => (
                    <Book
                      key={report.id + file.id + filter + String(!!q)}
                      file={file}
                      items={items}
                      startOpen={!!q || filter !== 'all' || file === firstWithIssues}
                      checked={selected}
                      toggle={toggle}
                      disabled={working}
                    />
                  ))}
                </div>
              ) : (
                <Empty
                  icon={ListFilter}
                  title={
                    report.files.length
                      ? '没有匹配的表格或问题'
                      : report.warnings.length
                        ? '本次未能确认符合条件的 XLSX'
                        : '最近一个月没有访问过的 XLSX'
                  }
                  detail={
                    report.files.length
                      ? '可以更换筛选条件或搜索词。'
                      : '仅收集当前账号在钉盘「最近访问」中有记录的 XLSX。'
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-xs sm:px-6">
          <span>已选 {selected.size} 条</span>
          <Button compact variant="plain" onClick={() => select(new Set())}>
            清空
          </Button>
          <Button compact variant="solid" icon={Plus} disabled={working} onClick={add} className="ml-auto">
            加入本地待办
          </Button>
        </div>
      )}
    </>
  );
}
