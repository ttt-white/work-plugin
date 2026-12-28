import type { JSONValue, PanelAPI } from '../src/sdk.ts';
import type { Source } from './client.ts';
import { normalizeCase, type Browser } from './model.ts';
import type { Draft } from './workspace.ts';

// Optional on recent Work menus. The host keys this volatile data by project,
// identity, plugin, version and panel. Older installations have no such store.
type TemporaryMenu = { pageState?: { get(): JSONValue; set(data: JSONValue): void } };
export function menuMemory(work?: PanelAPI) {
  return (work as (PanelAPI & TemporaryMenu) | undefined)?.pageState;
}
interface CachedDrafts {
  version: 1;
  source: Source;
  focus: string;
  browser: Browser;
  playwright: 'headed' | 'headless';
  entries: [string, Draft][];
}
export function readDrafts(raw: unknown, source: Source) {
  const data = raw as Partial<CachedDrafts> | null;
  if (
    !data ||
    data.version !== 1 ||
    data.source !== source ||
    source === 'memory' ||
    !Array.isArray(data.entries) ||
    !data.entries.length
  )
    return;
  const rows: [string, Draft][] = [];
  for (const pair of data.entries) {
    if (!Array.isArray(pair) || pair.length !== 2) return;
    const [id, draft] = pair;
    if (typeof id !== 'string' || !id || Object.hasOwn(Object.prototype, id) || !draft?.base || !draft.value) return;
    const base = normalizeCase(draft.base),
      value = normalizeCase(draft.value);
    if (base.id !== value.id || (value.id ? id !== value.id || id.startsWith('new:') : !id.startsWith('new:'))) return;
    rows.push([id, { base, value }]);
  }
  const drafts = Object.fromEntries(rows);
  const focus = data.focus && Object.hasOwn(drafts, data.focus) ? data.focus : rows[0]![0];
  const browser: Browser = data.browser === 'ego' || data.browser === 'headed' ? data.browser : 'headless';
  const playwright: 'headed' | 'headless' = data.playwright === 'headed' ? 'headed' : 'headless';
  return { drafts, focus, browser, playwright };
}
export function cacheDrafts(menu: NonNullable<TemporaryMenu['pageState']>, data: CachedDrafts) {
  // Exclude approvals, preview IDs, stored credentials, results, captures and videos.
  if (!data.entries.length) {
    menu.set(null);
    return true;
  }
  const text = JSON.stringify(data);
  if (text.length > 128 * 1024) {
    menu.set(null);
    return false;
  }
  menu.set(JSON.parse(text) as JSONValue);
  return true;
}
