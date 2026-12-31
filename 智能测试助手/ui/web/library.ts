import {
  bytes,
  emptyAssets,
  normalizeAssets,
  token,
  type Assets,
  type Group,
  type Named,
  type Revision,
  type WebCase,
} from './model.ts';
import { appendCopies, readBundle } from './transfer.ts';
import { canonicalData, inspectPlan, normalizeDraft, sharedBody, validateBindings, validateEnvironment } from './planning.ts';
import type { Changes } from './client.ts';
import type { JSONValue, PanelAPI } from '../../src/sdk.ts';

// For hosts without the testing bridge. This store never starts jobs, persists
// credentials, talks to a website or pretends to be the Work testing service.
interface LocalBook {
  scope: string;
  assets: Assets;
  versions: Revision[];
}
function initial(scope: string): LocalBook {
  return { scope, assets: { ...emptyAssets(), revision: 'new' }, versions: [] };
}
function update<T extends Named>(rows: T[], value: T, duplicate: (existing: T) => boolean = () => true): T {
  const name = value.name.trim();
  if (!name) throw Error('请填写名称');
  if (rows.some((x) => x.id !== value.id && x.name.toLowerCase() === name.toLowerCase() && duplicate(x)))
    throw Error('已有同名项目，请换个名称');
  const row = { ...value, id: value.id || token(), name };
  if (!value.id) rows.unshift(row);
  else {
    const i = rows.findIndex((x) => x.id === value.id);
    if (i < 0) throw Error('原项目已删除，请先刷新');
    rows[i] = row;
  }
  return row;
}
export function checkGroup(group: Group, groups: Group[]) {
  const seen = new Set([group.id]);
  let next = group.parentID;
  while (next) {
    if (seen.has(next)) throw Error('不能移动到自身或子分组');
    seen.add(next);
    const item = groups.find((x) => x.id === next);
    if (!item) throw Error('父级分组已不存在');
    next = item.parentID;
  }
}
export function references(a: Assets, kind: string, id: string) {
  const ids = a.cases
    .filter((c) =>
      kind === 'dataset'
        ? c.datasetID === id
        : [c.steps, c.script, c.egoScript, c.yaml].some((s) => s.includes('{{step:' + id + '}}')),
    )
    .map((c) => c.id);
  const suites = a.suites.filter((s) => s.caseIDs.some((i) => ids.includes(i))).map((s) => s.id);
  return { caseIDs: ids, suiteIDs: suites, timedIDs: a.timed.filter((t) => suites.includes(t.suiteID)).map((t) => t.suiteID) };
}
function remove(a: Assets, { kind, id }: Changes['assets.delete']) {
  if (!id) throw Error('请先选择要移除的内容');
  if (kind === 'group') {
    if (a.projects.some((x) => x.parentID === id) || a.cases.some((x) => x.projectID === id))
      throw Error('请先移动组内用例和子分组');
    a.projects = a.projects.filter((x) => x.id !== id);
  } else if (kind === 'case') a.cases = a.cases.filter((x) => x.id !== id);
  else if (kind === 'dataset' || kind === 'shared') {
    if (references(a, kind, id).caseIDs.length) throw Error('请先移除用例中的引用');
    if (kind === 'shared') a.sharedSteps = a.sharedSteps.filter((x) => x.id !== id);
    else a.datasets = a.datasets.filter((x) => x.id !== id);
  } else if (kind === 'environment') {
    if (a.suites.some((s) => s.environmentID === id)) throw Error('请先修改引用此环境的套件');
    a.environments = a.environments.filter((x) => x.id !== id);
  } else if (kind === 'suite') a.suites = a.suites.filter((x) => x.id !== id);
}
type Update = { [K in keyof Changes]: { method: K; data: Changes[K] } }[keyof Changes];
function apply(book: LocalBook, op: Update) {
  const a = book.assets;
  switch (op.method) {
    case 'assets.save': {
      const c = normalizeDraft({ ...op.data.case, hasLogin: false }, a);
      for (const field of ['steps', 'script', 'egoScript', 'yaml'] as const) sharedBody(c, field, a.sharedSteps);
      if (c.datasetID) validateBindings(c, a.sharedSteps);
      const prev = a.cases.find((x) => x.id === c.id);
      if (prev) book.versions.unshift({ at: Date.now(), version: a.revision, case: prev });
      return update<WebCase>(a.cases, c, () => false);
    }
    case 'assets.group': {
      const g = op.data.project;
      checkGroup(g, a.projects);
      return update(a.projects, g, (x) => x.parentID === g.parentID);
    }
    case 'assets.move': {
      const { ids, id } = op.data;
      if (id && !a.projects.some((g) => g.id === id)) throw Error('分组已不存在');
      if (!ids.length || new Set(ids).size !== ids.length || ids.some((id) => !a.cases.some((c) => c.id === id)))
        throw Error('移动的用例已变化，请重新选择');
      for (const c of a.cases) if (ids.includes(c.id)) c.projectID = id;
      return true;
    }
    case 'assets.shared': {
      const step = op.data.shared;
      if (!step.body.trim() || step.body.includes('{{step:')) throw Error('公共步骤不能为空或嵌套引用');
      if (a.sharedSteps.some((x) => x.id === step.id && x.kind !== step.kind)) throw Error('已被保存的公共步骤不能更换类型');
      const result = update(a.sharedSteps, step, (x) => x.kind === step.kind);
      for (const id of references(a, 'shared', result.id).caseIDs)
        validateBindings(
          a.cases.find((c) => c.id === id)!,
          a.sharedSteps,
        );
      return result;
    }
    case 'assets.dataset': {
      const data = canonicalData(op.data.dataset.data);
      if (!data) throw Error('数据集需要至少一行数据');
      const d = update(a.datasets, { ...op.data.dataset, data });
      for (const c of a.cases)
        if (c.datasetID === d.id) {
          c.data = d.data;
          validateBindings(c, a.sharedSteps);
        }
      return d;
    }
    case 'assets.environment':
      return update(a.environments, validateEnvironment(op.data.environment));
    case 'assets.suite':
      inspectPlan(a, op.data.suite);
      return update(a.suites, op.data.suite);
    case 'assets.settings': {
      const { video, monthlyTokens, replanningLimit } = op.data.settings;
      Object.assign(a, { video, monthlyTokens, replanningLimit });
      return true;
    }
    case 'assets.delete':
      remove(a, op.data);
      book.versions = book.versions.filter((x) => a.cases.some((c) => c.id === x.case.id));
      return true;
    case 'assets.import': {
      const bundle = readBundle(op.data.text),
        ids = new Set(op.data.ids);
      if (ids.size !== op.data.ids.length || ids.size !== bundle.cases.length || bundle.cases.some((c) => !ids.has(c.id)))
        throw Error('勾选的用例与导入内容不一致');
      book.assets = appendCopies(a, bundle);
      return true;
    }
    default:
      throw Error('此操作需要 Work 测试服务与项目授权');
  }
}
export class LocalLibrary {
  private book = initial('');
  private scope = '';
  key = '';
  private work?: PanelAPI;
  async connect(work: PanelAPI) {
    const ctx = await work.host.call('workspace.readContext');
    if (!ctx?.workspaceId) throw Error('请先打开并授权本机项目');
    // Keep the whole scope in the value and check it even on key collision.
    const id = Array.from(new TextEncoder().encode(ctx.workspaceId), (n) => n.toString(16).padStart(2, '0')).join('');
    this.key = 'web.' + id.slice(-108);
    this.work = work;
    this.scope = ctx.workspaceId;
    return ctx.displayName;
  }
  private async verify() {
    if (this.work && (await this.work.host.call('workspace.readContext'))?.workspaceId !== this.scope)
      throw Error('项目已切换，请重新打开插件');
  }
  private async read(): Promise<LocalBook> {
    if (!this.work) return this.book;
    await this.verify();
    const data = await this.work.storage.get(this.key);
    if (data == null) return initial(this.scope);
    const book = data as unknown as LocalBook;
    if (book.scope !== this.scope || !book.assets?.revision || !Array.isArray(book.versions))
      throw Error('无法核对此项目的本地用例库，已停止读写');
    return book;
  }
  async load() {
    return normalizeAssets((await this.read()).assets);
  }
  async versions(id: string) {
    return (await this.read()).versions.filter((v) => v.case.id === id);
  }
  async write(op: Update, revision: string) {
    const book = structuredClone(await this.read());
    if (book.assets.revision !== revision) throw Error('测试库版本冲突，请刷新并核对差异');
    const result = apply(book, op);
    book.assets.revision = token();
    book.versions = book.versions.slice(0, 20);
    if (this.work) {
      while (book.versions.length && bytes(JSON.stringify(book)) > 245760) book.versions.pop();
      if (bytes(JSON.stringify(book)) > 245760)
        throw Error('本地用例库已接近 256 KiB，请导出备份并精简数据，或改用 Work 测试服务');
      await this.verify();
      await this.work.storage.set(this.key, book as unknown as JSONValue);
      if ((await this.read()).assets.revision !== book.assets.revision) throw Error('另一窗口已写入，请重新核对差异');
    } else this.book = book;
    return result;
  }
}
