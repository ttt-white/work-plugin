import { useEffect, useRef, useState } from 'react';
import { Check, Clock3, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Panel, PanelContent, PanelDescription, PanelTitle, PanelHeader, PanelBody, PanelFooter } from './panel-layout';
import { shortId, type Target, type Timesheet, type TimesheetForm } from '../shared/protocol.ts';
import { timeSpentKey, timesheetMemoLimit, todayDate, validSpentDate, validTimeSpent } from '../shared/timesheets.ts';
import { message, request } from './bridge.ts';
import { Choice } from './choices.tsx';
import { DateInput } from './date-input.tsx';
import { Alert, Busy, RefreshButton } from './controls.tsx';
import { useDialogReturnFocus } from './layout.tsx';

type Draft = { owner: string; date: string; duration: string; memo: string; record?: Timesheet };
const blank = (owner = ''): Draft => ({ owner, date: todayDate(), duration: '', memo: '' });
const fromRecord = (record: Timesheet): Draft => ({ ...record, record });
type PendingAction = { type: 'close' | 'new' } | { type: 'record'; record: Timesheet };

export function TimesheetSheet({ target, title, close, saved }: { target: Target; title: string; close: () => void; saved: () => void }) {
  const restore = useDialogReturnFocus();
  const panel = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const [form, setForm] = useState<TimesheetForm>();
  const [draft, setDraft] = useState<Draft>(() => blank());
  const [formError, setFormError] = useState('');
  const [formRetry, setFormRetry] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState<PendingAction>();
  const [filterDate, setFilterDate] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [records, setRecords] = useState<Timesheet[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [stamp, setStamp] = useState<number>();
  const { session, workspace, kind, id } = target;
  const dirty = draft.record
    ? timeSpentKey(draft.duration) !== timeSpentKey(draft.record.duration) || draft.memo.trim() !== draft.record.memo
    : !!(draft.duration || draft.memo.trim());
  const writable = !!(form?.create || (form?.update && draft.record));
  const valid = !!draft.owner && validSpentDate(draft.date) && validTimeSpent(draft.duration.trim()) && draft.memo.trim().length <= timesheetMemoLimit;
  const canSave = !!form && (draft.record ? form.update && !!draft.record.modified : form.create);

  useEffect(() => {
    const controller = new AbortController();
    setFormError('');
    request('tapd.timesheetForm', { session, workspace, kind, id }, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setForm(data);
      setDraft((current) => current.owner ? current : { ...current, owner: data.defaultOwner });
    }).catch((e) => { if (!controller.signal.aborted) setFormError(message(e)); });
    return () => controller.abort();
  }, [session, workspace, kind, id, formRetry]);

  useEffect(() => {
    const controller = new AbortController();
    setHistoryError('');
    if (filterDate && !validSpentDate(filterDate)) {
      setLoading(false); setRecords([]); setHasMore(false);
      setHistoryError('请输入有效的记录日期。');
      return () => controller.abort();
    }
    setLoading(true);
    if (page === 1) { setRecords([]); setHasMore(false); }
    request('tapd.timesheets', { session, workspace, kind, id, page, ...(filterDate && { date: filterDate }) }, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      if (page > 1 && data.records.length && data.records.every((r) => records.some((current) => current.id === r.id))) {
        setHistoryError('花费记录分页重复，请刷新记录。'); setHasMore(false);
        return;
      }
      setRecords((current) => {
        if (page === 1) return data.records;
        const seen = new Set(current.map((r) => r.id));
        return [...current, ...data.records.filter((r) => !seen.has(r.id))];
      });
      setHasMore(data.hasMore); setStamp(data.updatedAt);
    }).catch((e) => { if (!controller.signal.aborted) setHistoryError(message(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session, workspace, kind, id, filterDate, page, revision]);

  function refresh() { setPage(1); setRevision((n) => n + 1); }
  function act(action: PendingAction) {
    if (action.type === 'close') { close(); return; }
    setDraft(action.type === 'record' ? fromRecord(action.record) : blank(draft.owner || form?.defaultOwner));
    setError(''); setNotice(''); setUncertain(false); setPending(undefined);
    panel.current?.querySelector('.scroll')?.scrollTo(0, 0);
  }
  function choose(action: PendingAction) {
    if (busy) return;
    if (dirty || uncertain) setPending(action);
    else act(action);
  }
  function cancel() { if (pending) setPending(undefined); else choose({ type: 'close' }); }
  function success(record: Timesheet) {
    setDraft(fromRecord(record)); setUncertain(false); setError('');
    setNotice('已保存并核对花费记录。'); refresh(); saved();
  }
  async function submit() {
    if (lock.current || !valid || !canSave || !dirty || uncertain) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const submissionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
      const result = await request('tapd.saveTimesheet', { ...target,
        owner: draft.owner, date: draft.date, duration: draft.duration.trim(), memo: draft.memo.trim(),
        ...(draft.record && { record: { id: draft.record.id, modified: draft.record.modified } }),
        submissionId, confirm: true,
      });
      if (result.status === 'saved') success(result.record);
      else if (result.status === 'conflict') {
        setDraft((current) => ({ ...current, record: result.record })); setError(result.message); refresh();
      } else { setError(result.message); setUncertain(result.status === 'unknown'); }
    } catch (e) { setError(message(e) + ' 请先核对提交结果。'); setUncertain(true); }
    finally { lock.current = false; setBusy(false); }
  }
  async function verify() {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const data = await request('tapd.timesheets', { ...target, page: 1, date: draft.date, owner: draft.owner });
      const match = data.records.length === 1 && !data.hasMore ? data.records[0] : undefined;
      if (match && timeSpentKey(match.duration) === timeSpentKey(draft.duration) && match.memo === draft.memo.trim()) success(match);
      else {
        if (data.records.length > 1 || data.hasMore) throw new Error('该日期有多条记录，请在 TAPD 核对。');
        setDraft((current) => ({ ...current, record: match })); setUncertain(false);
        setError('已重新查询，尚未发现与草稿一致的记录。请核对下方原记录后，再决定是否保存。'); refresh();
      }
    } catch (e) { setError(message(e)); }
    finally { lock.current = false; setBusy(false); }
  }
  const change = (patch: Partial<Draft>) => { setDraft((current) => ({ ...current, ...patch })); setNotice(''); };
  const grouped = Map.groupBy(records, (r) => r.date);
  return (
    <Panel open onOpenChange={(open) => { if (!open) cancel(); }}>
      <PanelContent ref={panel} showClose={false} onCloseAutoFocus={restore}
        onEscapeKeyDown={(event) => { if (panel.current?.querySelector('[data-slot=combobox-content][data-open]')) event.preventDefault(); }}>
        <PanelTitle className="sr-only">填写花费</PanelTitle>
        <PanelDescription className="sr-only">填写日期、时长和备注，并按日期查看当前工单的花费记录。</PanelDescription>
        <PanelHeader className="flex-row items-center gap-2 pr-5">
          <Clock3 aria-hidden="true" className="size-4" />
          <h2 className="flex-1 font-semibold">{pending ? '放弃未保存的花费？' : '填写花费'}</h2>
          <span className="text-xs text-muted-foreground">#{shortId(id)}</span>
          <Button variant="ghost-muted" size="icon-toolbar" aria-label="关闭花费面板" disabled={busy} onClick={cancel}><X data-icon="inline-start" /></Button>
        </PanelHeader>
        <PanelBody className="scroll block">
          {pending ? <p className="text-sm leading-6">继续操作将丢弃当前未保存的日期、时长和备注。已提交的记录不会撤销。</p> : <>
            <p className="mb-4 line-clamp-2 text-xs leading-5 text-muted-foreground" title={title}>{title}</p>
            {formError ? <Alert retry={() => setFormRetry((n) => n + 1)}>{formError}</Alert> : !form && <Busy>正在读取花费填写配置…</Busy>}
            {form?.disabledReason && <p className="mb-3 text-xs text-muted-foreground">{form.disabledReason}</p>}
            {error && <Alert>{error}</Alert>}
            {notice && <p role="status" className="mb-3 rounded-md bg-status-success/10 p-3 text-xs">{notice}</p>}
            {writable && <FieldSet disabled={busy || uncertain} className="gap-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">{draft.record ? '修改花费记录' : '登记花费'}</h3>
                {draft.record && form?.create && <Button variant="ghost-muted" size="xs" onClick={() => choose({ type: 'new' })}><Plus data-icon="inline-start" />新增花费</Button>}
              </div>
              <FieldGroup className="grid grid-cols-1 gap-3 @min-[440px]:grid-cols-2">
                <Field className="min-w-0 gap-1.5"><FieldLabel htmlFor="timesheet-owner">登记人</FieldLabel>
                  <Choice container={panel} id="timesheet-owner" label="登记人" value={draft.owner} change={(owner) => change({ owner })} required disabled={busy || uncertain || !!draft.record}
                    searchable options={(form?.members ?? []).map((owner) => ({ value: owner, label: owner }))} />
                </Field>
                <Field className="min-w-0 gap-1.5"><FieldLabel htmlFor="timesheet-date">花费日期</FieldLabel>
                  <DateInput container={panel} id="timesheet-date" label="花费日期" value={draft.date} change={(date) => change({ date })} required disabled={busy || uncertain || !!draft.record} time={false} />
                </Field>
                <Field className="min-w-0 gap-1.5 @min-[440px]:col-span-2"><FieldLabel htmlFor="timesheet-duration">花费时长</FieldLabel>
                  <Input id="timesheet-duration" aria-label="花费时长" aria-describedby="timesheet-unit" inputMode="decimal" autoComplete="off" placeholder="例如 1.5" value={draft.duration} onChange={(e) => change({ duration: e.target.value })} maxLength={20} />
                  <p id="timesheet-unit" className="text-xs text-muted-foreground">支持大于 0 的小数，单位与 TAPD 项目设置一致。</p>
                </Field>
                <Field className="min-w-0 gap-1.5 @min-[440px]:col-span-2"><FieldLabel htmlFor="timesheet-memo">备注</FieldLabel>
                  <Textarea id="timesheet-memo" aria-label="花费备注" placeholder="记录本次完成的工作（选填）" value={draft.memo} onChange={(e) => change({ memo: e.target.value })} maxLength={timesheetMemoLimit} rows={3} />
                </Field>
              </FieldGroup>
              {draft.record && <div className="rounded-md bg-muted p-3 text-xs leading-5 wrap-anywhere">
                <p>原记录：{draft.record.date} · {draft.record.owner} · 时长 {draft.record.duration}</p>
                <p className="whitespace-pre-wrap">原备注：{draft.record.memo || '无'}</p>
              </div>}
            </FieldSet>}
            {uncertain && <Button variant="outline" size="sm" className="mt-3" disabled={busy} onClick={() => void verify()}>核对提交结果</Button>}
            <section className="mt-5 border-t pt-4" aria-label="日期工时记录">
              <div className="mb-3 flex items-center gap-2"><h3 className="flex-1 font-medium">日期工时记录</h3>
                <RefreshButton label="刷新花费记录" loading={loading} disabled={busy} stamp={stamp} refresh={refresh} />
              </div>
              <Field className="mb-4 min-w-0 gap-1.5"><FieldLabel htmlFor="timesheet-filter">记录日期</FieldLabel>
                <div className="flex min-w-0 items-center gap-2">
                  <DateInput container={panel} id="timesheet-filter" label="记录日期" value={filterDate} change={(date) => { setPage(1); setFilterDate(date); }} required={false} disabled={busy} time={false} />
                  {filterDate && <Button variant="ghost-muted" size="sm" disabled={busy} onClick={() => { setPage(1); setFilterDate(''); }}>全部日期</Button>}
                </div>
              </Field>
              {historyError && <Alert retry={() => setRevision((n) => n + 1)}>{historyError}</Alert>}
              {loading && <Busy>正在读取花费记录…</Busy>}
              {!records.length && !loading && !historyError && <p role="status" className="py-5 text-center text-xs text-muted-foreground">{filterDate ? '所选日期暂无花费记录' : '暂无花费记录'}</p>}
              {[...grouped].map(([date, entries]) => <section key={date} className="mb-4">
                <h4 className="mb-2 text-xs font-medium tabular-nums">{date}</h4>
                <ul className="space-y-2" aria-label={date + ' 花费记录'}>{entries.map((r) => <li key={r.id} className="rounded-md border p-3">
                  <div className="flex min-w-0 items-center gap-2 text-xs"><span className="min-w-0 flex-1 truncate" title={r.owner}>{r.owner}</span>
                    <span className="shrink-0 font-medium tabular-nums">时长 {r.duration}</span>
                    {form?.update && r.modified && <Button variant="ghost-muted" size="xs" disabled={busy || uncertain} aria-label={'修改 ' + r.date + ' ' + r.owner + ' 的花费'} onClick={() => choose({ type: 'record', record: r })}>修改</Button>}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground wrap-anywhere whitespace-pre-wrap">{r.memo || '无备注'}</p>
                </li>)}</ul>
              </section>)}
              {hasMore && !loading && !historyError && <Button variant="outline" size="sm" className="w-full" onClick={() => setPage((n) => n + 1)}>加载更多花费记录</Button>}
              {!!records.length && <p className="text-xs text-muted-foreground">已加载 {records.length} 条记录{hasMore ? '，还有更多' : ''}</p>}
            </section>
          </>}
        </PanelBody>
        <PanelFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={cancel}>{pending ? '继续填写' : '关闭'}</Button>
          {pending ? <Button variant="destructive" size="sm" onClick={() => act(pending)}>放弃草稿</Button> : writable &&
            <Button size="sm" disabled={busy || uncertain || !valid || !canSave || !dirty} onClick={() => void submit()}><Check data-icon="inline-start" />{busy ? '保存中…' : draft.record ? '更新花费' : '保存花费'}</Button>}
        </PanelFooter>
      </PanelContent>
    </Panel>
  );
}
