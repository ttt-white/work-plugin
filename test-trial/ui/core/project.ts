import { bytes, id, parseAsset, type Client, type Run } from './client.ts';
import { credentialURL, newDraft, sameTask, plan, type Asset, type Draft, type Input } from './trial.ts';
import type { JSONValue } from '../../src/sdk.ts';
import { active, statusText } from '../shared/replay/timeline.ts';

export type Ticket = {
  requestId: string;
  mode: 'ai' | 'script';
  version?: number;
  sourceId?: string;
  runId?: string;
  stopping?: boolean;
};
export type HistoryItem = {
  runId: string;
  status: string;
  started: number;
  name: string;
  duration?: number;
  mode: 'ai' | 'script';
  version?: number;
  sourceId?: string;
};
export type SavedCase = { asset: Asset; script: Draft['script']; browser: Input['browser']; local?: boolean };
export type Project = {
  draft: Draft;
  ticket?: Ticket;
  history: HistoryItem[];
  latest?: Run;
  lastAI?: HistoryItem;
  jobId?: string;
};
export type Envelope = { workspace: string; stamp: string; project: Project };
// Only the page owns the editable project. A sidebar can outlive the page,
// so it records the outcome of that request without writing an old draft back.
export type PanelProgress = {
  workspace: string;
  requestId: string;
  runId: string;
  stopping?: boolean;
  completed?: Run;
};
export function blank(): Project {
  return { draft: newDraft(), history: [] };
}
export function scriptVerdict({ draft, history, ticket }: Project) {
  const { script } = draft;
  if (script.verifiedBy) return '复跑通过';
  if (!script.submitted || !script.source || ticket) return '待复跑';
  const latest = history.find(
    (item) => item.mode === 'script' && item.sourceId === script.source?.runId && item.version === script.version,
  );
  if (!latest || latest.status === 'passed') return '待复跑';
  return '复跑' + statusText(latest.status);
}
export const keyFor = (workspace: string) => {
  const key = 'trial.v1.' + workspace;
  if (!workspace || bytes(key) > 108 || key.includes('\0')) throw Error('无法识别项目，请在 Work 中打开本机项目。');
  return key;
};
export const progressKey = (workspace: string) => keyFor(workspace) + '.progress';
export function validateDraft(draft: Draft) {
  const f = draft?.form;
  if (
    !f ||
    ![f.address, f.prompt, f.outcome, f.rounds, draft.name, draft.script?.text].every((x) => typeof x === 'string') ||
    !['headed', 'headless'].includes(f.browser) ||
    !['project', 'custom', 'unlimited'].includes(f.planning) ||
    !['script', 'yaml'].includes(draft.format) ||
    !Number.isSafeInteger(draft.script.version)
  )
    throw Error('草稿格式不受支持，未覆盖原内容。');
  if ([f.address, f.prompt, f.outcome, draft.name, draft.script.text, draft.savedYaml?.text ?? ''].some(credentialURL))
    throw Error('请移除网址中的账号密码，未写入草稿。');
  return draft;
}
export function readEnvelope(value: unknown, workspace: string): Envelope | null {
  if (value == null) return null;
  const data = value as Envelope;
  if (!data.stamp || data.workspace !== workspace || !Array.isArray(data.project?.history))
    throw Error('项目或草稿版本不符，未覆盖原内容。');
  validateDraft(data.project.draft);
  return data;
}
export const jsonValue = (value: unknown): JSONValue => {
  const raw = JSON.stringify(value);
  if (bytes(raw) > 255 * 1024) throw Error('内容超过 Work 单条存储上限，请先导出并缩短草稿。');
  return JSON.parse(raw);
};
// One immutable key per copy keeps simultaneous saves independent. At most
// 108 + 3 + 16 bytes, within Work's 128-byte key limit even on long project IDs.
export const casePrefix = (workspace: string) => keyFor(workspace) + '.c.';
export const caseKey = (workspace: string) => casePrefix(workspace) + id().slice(0, 16);
export function caseValue(workspace: string, row: SavedCase) {
  // The script body already lives in the asset. Store its version and source once.
  return jsonValue({ workspace, savedAt: Date.now(), item: { ...row, script: { ...row.script, text: undefined } } });
}
export async function localCases(client: Client, workspace: string, visible = () => true): Promise<SavedCase[]> {
  const prefix = casePrefix(workspace);
  const legacy = keyFor(workspace) + '.cases';
  const keys = await client.work.storage.keys();
  const owned = keys.filter(
    (k) => k === legacy || (k.startsWith(prefix) && /^[a-f0-9]{16}$/.test(k.slice(prefix.length))),
  );
  const rows: { savedAt: number; item: SavedCase }[] = [];
  for (let i = 0; i < owned.length && visible(); i += 8) {
    const page = owned.slice(i, i + 8);
    const records = await Promise.all(page.map((key) => client.work.storage.get(key)));
    for (const [index, raw] of records.entries()) {
      if (raw == null) continue;
      const value = raw as unknown as { workspace: string; savedAt: number; item: SavedCase; items: SavedCase[] };
      const old = page[index] === legacy;
      const items = old ? value.items : [value.item];
      if (value.workspace !== workspace || !Array.isArray(items)) throw Error('无法读取此项目的用例索引。');
      for (const item of items) {
        const asset = parseAsset(item?.asset);
        if (!asset || !item.script || !['headed', 'headless'].includes(item.browser))
          throw Error('无法读取此项目的用例副本。');
        const script = old ? item.script : { ...item.script, text: asset.script };
        rows.push({ savedAt: old ? 0 : value.savedAt, item: { ...item, asset, script } });
      }
    }
  }
  return rows.sort((a, b) => b.savedAt - a.savedAt).map((entry) => entry.item);
}
export function combineCases(assets: Asset[], privateCases: SavedCase[]): SavedCase[] {
  const list = assets.map((asset) => {
    const saved = privateCases.find(
      (c) =>
        !c.local &&
        c.asset.id === asset.id &&
        c.asset.script === asset.script &&
        c.asset.url === asset.url &&
        c.asset.steps === asset.steps &&
        c.asset.expected === asset.expected,
    );
    return saved
      ? { ...saved, asset }
      : { asset, script: { text: asset.script, version: 1 }, browser: 'headed' as const };
  });
  return [...privateCases.filter((c) => c.local), ...list];
}
export function fromCase(item: SavedCase): Draft {
  const { asset, script, browser } = item;
  const form = { ...newDraft().form, address: asset.url, prompt: asset.steps, outcome: asset.expected, browser };
  const { input } = plan(form);
  const bound =
    asset.mode === 'script' && script.source && sameTask(script.source.input, input) && script.text === asset.script;
  return {
    form,
    name: asset.name,
    format: asset.mode,
    script: bound ? script : { text: asset.script, version: 1 },
    savedYaml: asset.mode === 'yaml' ? { name: asset.name, text: asset.yaml, input } : undefined,
  };
}
export function startTicket(draft: Draft, verify: boolean): Ticket {
  return verify
    ? { requestId: id(), mode: 'script', version: draft.script.version, sourceId: draft.script.source?.runId }
    : { requestId: id(), mode: 'ai' };
}
export function attachRun(project: Project, ticket: Ticket, runId: string): Project {
  if (ticket.runId === runId) return project;
  const draft = project.draft;
  const script =
    ticket.mode === 'ai' ? { text: '', version: 1 } : { ...draft.script, verifiedBy: undefined, submitted: true };
  return { ...project, draft: { ...draft, script, format: 'script' }, ticket: { ...ticket, runId }, latest: undefined };
}
export function consume(project: Project, run: Run): Project {
  const ticket = project.ticket;
  if (!ticket || (ticket.runId && ticket.runId !== run.runId)) return project;
  const row = run.rows[0];
  const { draft } = project;
  if (run.browser !== draft.form.browser || (row && row.mode !== ticket.mode))
    throw Error('批次的浏览器或执行模式不符，未关联本次草稿。');
  if (active(run.status)) return { ...project, latest: { ...run, status: ticket.stopping ? 'stopping' : run.status } };
  // A completed stop (or a late pass while cancellation is pending) never certifies the script.
  if (ticket.stopping && run.status === 'passed') run = { ...run, status: 'stopped' };
  const passed = run.status === 'passed' && row?.status === 'passed' && run.rows.length === 1;
  if (run.status === 'passed' && !passed) throw Error('未收到该执行行的通过证据，请重新读取。');
  let script = draft.script;
  if (passed && ticket.mode === 'ai')
    script = { text: '', version: 1, source: { input: plan(draft.form).input, runId: run.runId, rowId: row.rowId } };
  if (
    passed &&
    ticket.mode === 'script' &&
    script.version === ticket.version &&
    script.source?.runId === ticket.sourceId
  )
    script = { ...script, verifiedBy: run.runId, submitted: true };
  const record: HistoryItem = {
    runId: run.runId,
    status: run.status,
    name: run.name,
    started: run.started,
    duration: run.duration,
    mode: ticket.mode,
    version: ticket.version,
    sourceId: ticket.sourceId,
  };
  return {
    ...project,
    draft: { ...draft, script },
    latest: run,
    ticket: undefined,
    lastAI: ticket.mode === 'ai' ? record : project.lastAI,
    history: [record, ...project.history.filter((r) => r.runId !== record.runId)].slice(0, 60),
  };
}
