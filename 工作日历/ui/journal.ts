import { localDate } from './dates.ts';
import type { PanelAPI, WorklogCard, WorklogDay, WorklogEdit, WorklogModel, getWorklogAPI } from '../src/sdk.ts';

type JournalAPI = ReturnType<typeof getWorklogAPI>;
type Draft = Pick<WorklogDay, 'summary' | 'notes'>;
type Snapshot = {
  today: string;
  month: string;
  cards: WorklogCard[] | null;
  warning: string;
  day: WorklogDay | null;
  draft: Draft;
  loadingDate: string;
  models: WorklogModel[] | null;
  model: string;
  effort: string;
  pending: ReadonlySet<string>;
  writing: boolean;
  saving: boolean;
  conflict: boolean;
  status: string;
  error: boolean;
};

export const modelKey = (m: WorklogModel) => JSON.stringify([m.agent, m.model]);
export const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
export function isDirty({ day, draft }: Snapshot) {
  return !!day && (draft.notes !== day.notes || draft.summary !== day.summary);
}
function edits(day: WorklogDay, draft: Draft): WorklogEdit {
  const changes: WorklogEdit = { date: day.date, revision: day.revision };
  if (day.notes !== draft.notes) changes.notes = draft.notes;
  if (day.summary !== draft.summary) changes.summary = draft.summary;
  return changes;
}

// A single immutable snapshot drives the React view. A pending IPC request can
// always compare against the latest draft without capturing a stale render.
export function createJournal(api: JournalAPI, storage: PanelAPI['storage'], mode: 'panel' | 'page' = 'page') {
  const listeners = new Set<() => void>();
  const today = localDate();
  let state: Snapshot = {
    today,
    month: today.slice(0, 7),
    cards: null,
    warning: '',
    day: null,
    draft: { notes: '', summary: '' },
    loadingDate: '',
    models: null,
    model: '',
    effort: '',
    pending: new Set(),
    writing: false,
    saving: false,
    conflict: false,
    status: '',
    error: false,
  };
  let selection = 0,
    monthRequest = 0,
    dayRequest = 0;
  let activeSave: Promise<boolean> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let needsRefresh = false,
    composing = false;

  function update(change: Partial<Snapshot>) {
    state = { ...state, ...change };
    for (const fn of listeners) fn();
  }
  const status = (text: string, error = false) => update({ status: text, error });
  const applyDay = (day: WorklogDay) => update({ day, draft: { notes: day.notes, summary: day.summary }, conflict: false });

  async function loadMonth() {
    if (mode === 'panel') return;
    const request = ++monthRequest;
    try {
      const result = await api.month(state.month);
      if (request === monthRequest) update({ cards: result.cards, warning: result.warning });
    } catch (cause) {
      if (request === monthRequest) update({ warning: message(cause) });
    }
  }
  async function loadModels(request: number) {
    try {
      const [models, saved, savedEffort] = await Promise.all([api.models(), storage.get('model').catch(() => null), storage.get('model.effort').catch(() => null)]);
      if (request !== dayRequest) return;
      const selected = models.find((m) => modelKey(m) === saved) ?? models.find((m) => m.default) ?? models[0];
      update({ models, model: selected ? modelKey(selected) : '', effort: selected && modelKey(selected) === saved && savedEffort && typeof savedEffort === 'object' && !Array.isArray(savedEffort) && savedEffort.model === saved && typeof savedEffort.effort === 'string' ? savedEffort.effort : '' });
    } catch (cause) {
      if (request === dayRequest) {
        update({ models: [], model: '' });
        status(message(cause), true);
      }
    }
  }
  function selectModel(model: string, effort = '') {
    const request = dayRequest;
    update({ model, effort });
    void storage.set('model.effort', { model, effort }).catch((cause) => {
      if (request === dayRequest && model === state.model) status(message(cause), true);
    });
    void storage.set('model', model).catch((cause) => {
      if (request === dayRequest && model === state.model) status(message(cause), true);
    });
  }
  // A date change is atomic. Keep the previous day and its edits until both
  // the write and the new read succeed. A later selection wins a slow read.
  async function openDate(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001-01-01' || date > '9999-12-31') return false;
    const request = ++selection;
    if (state.loadingDate) update({ loadingDate: '' });
    if (date === state.day?.date) return true;
    if (state.day && (!(await save()) || request !== selection || isDirty(state) || state.writing || composing)) return false;
    update({ loadingDate: date });
    try {
      const day = await api.day(date);
      if (request !== selection || state.writing || activeSave || isDirty(state) || composing || state.conflict) return false;
      const month = date.slice(0, 7);
      const newMonth = month !== state.month;
      dayRequest++;
      update({
        day,
        draft: { notes: day.notes, summary: day.summary },
        conflict: false,
        loadingDate: '',
        status: '自动保存',
        error: false,
        ...(newMonth && { month, cards: null, warning: '' }),
      });
      if (newMonth) void loadMonth();
      if (mode === 'page' && !state.models?.length) void loadModels(dayRequest);
      return true;
    } catch (cause) {
      if (request === selection) status(message(cause), true);
      return false;
    } finally {
      if (request === selection && state.loadingDate) update({ loadingDate: '' });
    }
  }
  async function refresh() {
    if (state.writing || activeSave) {
      needsRefresh = true;
      return;
    }
    needsRefresh = false;
    void loadMonth();
    const day = state.day;
    if (!day) {
      if (!state.loadingDate) await openDate(state.today);
      return;
    }
    try {
      const fresh = await api.day(day.date);
      if (day !== state.day || state.writing || activeSave || state.conflict) return;
      if (isDirty(state) || composing) {
        if (fresh.revision !== day.revision) update({ conflict: true });
        else update({ day: fresh });
      } else applyDay(fresh);
    } catch (cause) {
      if (day === state.day) status(message(cause), true);
    }
  }
  function changed() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refresh(), 320);
  }

  // Start the first edit synchronously. Coalesce subsequent keystrokes while a
  // write is in flight. Only ever send changed sections, never an entire day.
  async function writeDraft() {
    update({ saving: true, status: '正在保存…', error: false });
    while (state.day && isDirty(state) && !composing) {
      const day = state.day;
      try {
        const saved = await api.edit(edits(day, state.draft));
        if (state.day !== day) return false;
        update({ day: saved });
        changed();
      } catch (cause) {
        if (state.day === day) {
          const text = message(cause);
          update({ conflict: text.includes('重新加载'), status: text, error: true });
        }
        return false;
      }
    }
    status(composing ? '正在输入…' : '已自动保存');
    return !composing;
  }
  function save(): Promise<boolean> {
    if (!state.day || state.loadingDate || state.writing || state.conflict || composing) return Promise.resolve(false);
    if (activeSave) return activeSave.then((ok) => (ok && isDirty(state) ? save() : ok));
    if (!isDirty(state)) return Promise.resolve(true);
    activeSave = writeDraft().finally(() => {
      activeSave = undefined;
      update({ saving: false });
      if (needsRefresh) changed();
    });
    return activeSave;
  }
  function input(field: keyof Draft, value: string, isComposing = false) {
    if (!state.day || state.writing || state.loadingDate) return;
    composing = isComposing;
    update({ draft: { ...state.draft, [field]: value } });
    if (state.conflict) return;
    if (composing) status('正在输入…');
    else if (isDirty(state) || activeSave) void save();
    else status('已保存');
  }
  async function perform(action: (day: WorklogDay) => Promise<string>, resolveConflict = false) {
    const request = dayRequest;
    if (!resolveConflict && !(await save())) return;
    if (
      !state.day ||
      state.loadingDate ||
      request !== dayRequest ||
      state.writing ||
      composing ||
      (!resolveConflict && isDirty(state))
    )
      return;
    update({ writing: true });
    try {
      status(await action(state.day));
    } catch (cause) {
      status(message(cause), true);
      changed();
    } finally {
      update({ writing: false });
      if (needsRefresh) changed();
    }
  }
  function reconcile(keepMine: boolean) {
    if (!state.conflict) return;
    return perform(async (day) => {
      const fresh = await api.day(day.date);
      if (keepMine && isDirty(state)) {
        // Preserve external changes to the sections we did not edit.
        applyDay(await api.edit({ ...edits(day, state.draft), revision: fresh.revision }));
        void loadMonth();
        return '已保存你的修改';
      }
      applyDay(fresh);
      return '已载入新版本';
    }, true);
  }
  function decide(decision: 'accept' | 'dismiss') {
    return perform(async (day) => {
      applyDay(await api.edit({ date: day.date, revision: day.revision, decision }));
      void loadMonth();
      return decision === 'accept' ? '已采用新版' : '已保留原文';
    });
  }
  async function generate() {
    const selected = state.models?.find((m) => modelKey(m) === state.model);
    const date = state.day?.date;
    const effort = state.effort;
    if (!selected || !date || !(await save()) || state.day?.date !== date || state.pending.has(date) || isDirty(state) || state.model !== modelKey(selected) || state.effort !== effort) return;
    update({ pending: new Set(state.pending).add(date), status: '正在生成总结…', error: false });
    try {
      const next = await api.generate(date, selected.agent, selected.model, effort || undefined);
      if (
        state.day?.date === date &&
        state.day.revision <= next.revision &&
        !isDirty(state) &&
        !activeSave &&
        !composing &&
        !state.conflict &&
        !state.writing
      ) {
        applyDay(next);
        status(next.preview ? '新版待确认，原文已保留' : '总结已保存');
      }
      changed();
    } catch (cause) {
      if (state.day?.date === date) status(message(cause), true);
      else update({ warning: date + ' · ' + message(cause) });
    } finally {
      const pending = new Set(state.pending);
      pending.delete(date);
      update({ pending });
    }
  }
  function rollover(now = localDate()) {
    if (now === state.today) return;
    const follow =
      mode === 'panel' &&
      state.day?.date === state.today &&
      !composing &&
      !isDirty(state) &&
      !state.writing &&
      !activeSave &&
      typeof document !== 'undefined' &&
      !document.querySelector('textarea:focus');
    update({ today: now });
    if (follow) void openDate(now);
    changed();
  }
  function connect() {
    const off = api.onDidChange(changed);
    const timer = window.setInterval(() => rollover(), 30000);
    const flush = () => {
      if (isDirty(state)) void save();
    };
    const resume = () => {
      rollover();
      changed();
    };
    const visibility = () => (document.hidden ? flush() : resume());
    window.addEventListener('blur', flush);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', visibility);
    void loadMonth();
    void openDate(state.today);
    return () => {
      selection++;
      dayRequest++;
      monthRequest++;
      off.dispose();
      clearTimeout(refreshTimer);
      clearInterval(timer);
      window.removeEventListener('blur', flush);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', visibility);
    };
  }
  return {
    connect,
    openDate,
    input,
    save,
    generate,
    decide,
    reconcile,
    selectModel,
    refresh,
    rollover,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => state,
    exportMarkdown: () => perform(async (day) => ((await api.exportMarkdown(day.date)).saved ? 'Markdown 已导出' : '已取消导出')),
    openSource: (id: string) =>
      perform(async (day) => {
        await api.openSource(day.date, id);
        return '已打开来源';
      }),
  };
}

export type Journal = ReturnType<typeof createJournal>;
