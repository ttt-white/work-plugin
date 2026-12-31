import {
  blank,
  bytes,
  json,
  modes,
  normalizeCase,
  token,
  type Assets,
  type Checks,
  type Profile,
  type Dataset,
  type Environment,
  type Group,
  type Shared,
  type Suite,
  type WebCase,
} from './model.ts';
import { canonicalData, checkProfiles, normalizeDraft, sharedBody, validateBindings, validateEnvironment } from './planning.ts';

const format = 'midscene-workbench-assets/1';
export type Bundle = Pick<Assets, 'cases' | 'projects' | 'datasets' | 'sharedSteps' | 'environments' | 'suites'> & {
  format: string;
  settings: { video: string; workers: number; monthlyTokens: number };
};
function portable(c: WebCase) {
  return { ...normalizeCase(c), hasLogin: false };
}
export function selectedBundle(a: Assets, selected: WebCase[], includeSuites = true): Bundle {
  if (!selected.length) throw Error('请先选择要导出的用例');
  const cases = selected.map((c) => ({ ...portable(c), id: c.id || token(), data: canonicalData(c.data) }));
  const ids = new Set(cases.map((c) => c.id));
  const suites = includeSuites ? a.suites.filter((s) => s.caseIDs.length && s.caseIDs.every((id) => ids.has(id))) : [];
  const refs = new Set<string>(),
    groups = new Set<string>();
  for (const c of cases) {
    let id = c.projectID;
    while (id && !groups.has(id)) {
      groups.add(id);
      id = a.projects.find((g) => g.id === id)?.parentID ?? '';
    }
    for (const text of [c.steps, c.script, c.egoScript, c.yaml])
      for (const m of text.matchAll(/\{\{step:([^{}]+)\}\}/g)) refs.add(m[1]!);
  }
  return {
    format,
    projects: a.projects.filter((g) => groups.has(g.id)),
    cases,
    sharedSteps: a.sharedSteps.filter((s) => refs.has(s.id)),
    datasets: a.datasets.filter((d) => cases.some((c) => c.datasetID === d.id)),
    suites,
    environments: a.environments.filter((e) => suites.some((s) => s.environmentID === e.id)),
    settings: { video: 'off', workers: 1, monthlyTokens: 0 },
  };
}
export function decodeSource(text: string): unknown {
  let source = text.trim();
  if (bytes(source) > 8 * 1024 * 1024) throw Error('请拆分为 8 MiB 以内的文件');
  const fenced = source.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) source = fenced[1]!;
  try {
    return JSON.parse(source);
  } catch {
    throw Error('请粘贴用例 JSON、Test 资产包，或选择对应的脚本类型');
  }
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function checkCase(v: unknown) {
  if (!record(v) || typeof v.mode !== 'string' || !Object.hasOwn(modes, v.mode))
    throw Error('请选择网页用例，mode 应为 ai、script 或 yaml');
  for (const [k, val] of Object.entries(blank()))
    if (v[k] != null && typeof v[k] !== typeof val) throw Error('用例字段类型不正确 · ' + k);
  return portable(v as unknown as WebCase);
}
export function importDraft(
  text: string,
  kind: 'json' | 'script' | 'egoScript' | 'yaml' | 'ai',
  base: WebCase,
  revision: string,
  patch = false,
): WebCase {
  if (!text.trim()) throw Error('请先粘贴内容');
  const start = patch ? { ...base } : blank(base.projectID);
  if (kind !== 'json') {
    const match = text.trim().match(/^```(\w*)\s*\n([\s\S]*?)\n```$/);
    if (
      match?.[1] &&
      !(kind === 'yaml' ? /^(yaml|yml)$/i : kind === 'ai' ? /^(text|txt)$/i : /^(js|ts|javascript|typescript)$/i).test(match[1])
    )
      throw Error('代码块语言与选择的类型不符');
    return { ...start, mode: kind === 'egoScript' ? 'script' : kind, [kind === 'ai' ? 'steps' : kind]: match?.[2] ?? text };
  }
  const v = decodeSource(text);
  if (!record(v)) throw Error('请提供单个用例对象');
  const c = checkCase(v);
  if (patch) {
    if (v.sourceId !== base.id || v.sourceRevision !== revision) throw Error('来源用例或版本不符，请重新生成，或导入为独立草稿');
    if (c.mode !== base.mode) throw Error('修复草稿类型不一致，请导入为新用例');
    if (c.mode === 'script' && !c.egoScript.trim() && !c.script.trim()) throw Error('回复缺少浏览器脚本');
    return {
      ...start,
      ...(c.mode === 'script'
        ? { script: c.script || base.script, egoScript: c.egoScript || base.egoScript }
        : c.mode === 'ai'
          ? { steps: c.steps || base.steps, expected: c.expected || base.expected }
          : { yaml: c.yaml || base.yaml }),
    };
  }
  return { ...c, id: '', datasetID: '', projectID: start.projectID };
}
function list<T extends { id: string; name: string }>(source: unknown): T[] {
  if (source == null) return [];
  if (
    !Array.isArray(source) ||
    source.some((x) => !record(x) || typeof x.name !== 'string' || !x.name.trim() || typeof x.id !== 'string' || !x.id.trim()) ||
    new Set(source.map((x) => x.id)).size !== source.length
  )
    throw Error('导入文件包含空白或重复标识');
  return source;
}
function checksFrom(x: unknown): Checks | undefined {
  if (x == null) return;
  if (!record(x) || ['evidence', 'accessibility'].some((k) => x[k] !== undefined && typeof x[k] !== 'boolean'))
    throw Error('页面检查选项无效');
  const result: Checks = {};
  if (x.evidence === true) result.evidence = true;
  if (x.accessibility === true) result.accessibility = true;
  if (x.mocks != null) {
    if (!Array.isArray(x.mocks)) throw Error('模拟规则必须为数组');
    result.mocks = x.mocks.map((m) => {
      if (
        !record(m) ||
        typeof m.method !== 'string' ||
        typeof m.path !== 'string' ||
        typeof m.delay !== 'number' ||
        typeof m.body !== 'string' ||
        typeof m.status !== 'number'
      )
        throw Error('模拟规则字段无效');
      return { method: m.method, path: m.path, delay: m.delay, status: m.status, body: m.body };
    });
  }
  const v = x.visual;
  if (v != null) {
    if (
      !record(v) ||
      typeof v.pixels !== 'number' ||
      typeof v.tolerance !== 'number' ||
      typeof v.percent !== 'number' ||
      (v.masks != null && (!Array.isArray(v.masks) || v.masks.some((m) => typeof m !== 'string')))
    )
      throw Error('视觉检查或遮罩格式无效');
    result.visual = {
      pixels: v.pixels,
      tolerance: v.tolerance,
      percent: v.percent,
      masks: Array.isArray(v.masks) ? v.masks : [],
    };
  }
  return result;
}
function validateGroups(groups: Group[]) {
  const parents = new Map(groups.map((g) => [g.id, g.parentID]));
  const seenNames = new Set<string>(),
    resolved = new Set<string>();
  for (const g of groups) {
    const key = JSON.stringify([g.parentID, g.name.trim().toLowerCase()]);
    if (seenNames.has(key)) throw Error('同一层级的分组不能重名');
    seenNames.add(key);
    let id = g.id;
    const path = new Set<string>();
    while (id && !resolved.has(id)) {
      if (path.has(id) || !parents.has(id)) throw Error('项目分组不能循环引用或缺少上级');
      path.add(id);
      id = parents.get(id)!;
    }
    for (const member of path) resolved.add(member);
  }
}
export function readBundle(text: string): Bundle {
  const raw = decodeSource(text);
  if (!record(raw) || !Array.isArray(raw.cases) || !raw.cases.length || (raw.format != null && raw.format !== format))
    throw Error('请提供 Test 网页用例集或测试资产备份');
  const cases = list<WebCase>(raw.cases.filter((x) => !record(x) || x.mode !== 'api')).map(checkCase);
  if (!cases.length) throw Error('没有可导入的网页用例');
  if (cases.length > 5000) throw Error('请选择 1 至 5000 条网页用例');
  const projects = list<Group>(raw.projects).map(({ id, name, parentID }) => {
    if (parentID != null && typeof parentID !== 'string') throw Error('分组的上级标识无效');
    return { id, name: name.trim(), parentID: parentID || '' };
  });
  validateGroups(projects);
  const datasets = list<Dataset>(raw.datasets).map(({ id, name, data }) => {
    if (typeof data !== 'string' || !data.trim()) throw Error('数据集需要非空数据');
    return { id, name: name.trim(), data: canonicalData(data) };
  });
  const sharedSteps = list<Shared>(raw.sharedSteps).map(({ id, name, kind, body }) => {
    if (
      !/^[A-Za-z0-9_-]+$/.test(id) ||
      !['ai', 'ego', 'script'].includes(kind) ||
      typeof body !== 'string' ||
      !body.trim() ||
      body.includes('{{step:')
    )
      throw Error('公共步骤无效或包含嵌套引用');
    return { id, name: name.trim(), kind, body };
  });
  const environments = list<Environment>(raw.environments).map(({ id, name, mappings }) => {
    if (!Array.isArray(mappings) || mappings.some((m) => !record(m) || typeof m.from !== 'string' || typeof m.to !== 'string'))
      throw Error('环境的站点映射无效');
    return validateEnvironment({ id, name, mappings });
  });
  const ids = new Set(cases.map((c) => c.id));
  const suites = list<Suite>(raw.suites)
    .filter((s) => (s.browser as string) !== 'api')
    .map((s) => {
      const { id, name, browser, workers, environmentID = '', caseIDs } = s;
      if (
        !['headed', 'headless', 'ego'].includes(browser) ||
        !Number.isInteger(workers) ||
        workers < 1 ||
        typeof environmentID !== 'string' ||
        (environmentID && !environments.some((x) => x.id === environmentID)) ||
        ('flow' in s && s.flow)
      )
        throw Error('套件的执行器、并行数或默认环境无效');
      if (
        !Array.isArray(caseIDs) ||
        !caseIDs.length ||
        new Set(caseIDs).size !== caseIDs.length ||
        caseIDs.some((id) => !ids.has(id))
      )
        throw Error('套件引用了缺失或重复的用例');
      if (s.profiles != null && (!Array.isArray(s.profiles) || s.profiles.some((p) => !record(p))))
        throw Error('套件视口格式无效');
      const profiles: Profile[] = (s.profiles ?? []).map(({ engine, width, height, color }) => ({
        engine,
        width,
        height,
        color,
      }));
      const checks = checksFrom(s.checks);
      checkProfiles(profiles, checks, browser);
      return { id, name: name.trim(), browser, workers, environmentID, profiles, checks, caseIDs };
    });
  for (const c of cases) {
    c.data = canonicalData(c.data);
    if (c.projectID && !projects.some((g) => g.id === c.projectID)) throw Error(c.name + ' 缺少关联的分组');
    if (c.datasetID && !datasets.some((d) => d.id === c.datasetID && c.data === d.data))
      throw Error(c.name + ' 缺少关联数据集或数据不一致');
    for (const field of ['steps', 'yaml', 'script', 'egoScript'] as const) sharedBody(c, field, sharedSteps);
    if (c.datasetID) validateBindings(c, sharedSteps);
  }
  return {
    format,
    projects,
    datasets,
    sharedSteps,
    environments,
    suites,
    cases,
    settings: { workers: 1, video: 'off', monthlyTokens: 0 },
  };
}
export function subset(bundle: Bundle, rows: WebCase[]) {
  return selectedBundle(
    { ...bundle, limit: 1, revision: '', providers: [], selected: '', video: 'off', screenshotPolicy: 'all', monthlyTokens: 0, timed: [] },
    rows,
  );
}
// Local-only compatibility library. The service performs its own atomic reference rewrite.
export function appendCopies(a: Assets, source: Bundle): Assets {
  const fresh = (xs: { id: string }[]) => new Map(xs.map((x) => [x.id, token()]));
  const projects = fresh(source.projects),
    cases = fresh(source.cases),
    steps = fresh(source.sharedSteps),
    datasets = fresh(source.datasets),
    envs = fresh(source.environments);
  const ref = (map: Map<string, string>, id: string) => {
    if (!id) return '';
    const dest = map.get(id);
    if (!dest) throw Error('导入文件缺少关联项 · ' + id);
    return dest;
  };
  validateGroups(source.projects);
  const unique = (rows: { name: string }[]) => {
    const used = new Set(rows.map((r) => r.name.toLowerCase()));
    return (name: string) => {
      let next = name;
      for (let i = 2; used.has(next.toLowerCase()); i++) next = name + ' (' + i + ')';
      used.add(next.toLowerCase());
      return next;
    };
  };
  const datasetName = unique(a.datasets),
    stepName = unique(a.sharedSteps),
    environmentName = unique(a.environments),
    suiteName = unique(a.suites);
  const root = { id: token(), name: '导入用例', parentID: '' };
  for (let i = 2; a.projects.some((g) => g.name === root.name && !g.parentID); i++) root.name = '导入用例 (' + i + ')';
  const next = structuredClone(a);
  next.projects.push(
    root,
    ...source.projects.map((g) => {
      return { ...g, id: ref(projects, g.id), parentID: ref(projects, g.parentID) || root.id };
    }),
  );
  next.datasets.push(...source.datasets.map((d) => ({ ...d, name: datasetName(d.name), id: ref(datasets, d.id) })));
  next.sharedSteps.push(...source.sharedSteps.map((s) => ({ ...s, name: stepName(s.name), id: ref(steps, s.id) })));
  next.environments.push(...source.environments.map((e) => ({ ...e, name: environmentName(e.name), id: ref(envs, e.id) })));
  for (const c of source.cases) {
    const copy = {
      ...portable(c),
      id: ref(cases, c.id),
      projectID: ref(projects, c.projectID) || root.id,
      datasetID: ref(datasets, c.datasetID),
    };
    for (const k of ['steps', 'yaml', 'script', 'egoScript'] as const)
      copy[k] = c[k].replace(/\{\{step:([^{}]+)\}\}/g, (_, id) => '{{step:' + ref(steps, id) + '}}');
    next.cases.push(normalizeDraft(copy, next));
  }
  next.suites.push(
    ...source.suites.map((s) => ({
      ...s,
      name: suiteName(s.name),
      id: token(),
      caseIDs: s.caseIDs.map((id) => ref(cases, id)),
      environmentID: ref(envs, s.environmentID),
    })),
  );
  return next;
}
export function changes(previous: WebCase, current: WebCase) {
  const fields: Record<keyof WebCase, string> = {
    name: '名称',
    url: '入口网址',
    steps: '操作步骤',
    expected: '预期结果',
    script: 'Playwright',
    egoScript: 'ego lite',
    mode: '用例类型',
    yaml: 'YAML',
    projectID: '分组',
    data: '数据',
    datasetID: '共享数据集',
    tags: '标签',
    owner: '负责人',
    priority: '优先级',
    hasLogin: '账号绑定',
    id: '用例标识',
  };
  const result = [];
  for (const k of Object.keys(fields) as (keyof WebCase)[])
    if (previous[k] !== current[k])
      result.push({ field: fields[k], before: String(previous[k] || '—'), after: String(current[k] || '—') });
  return result;
}
export function chatDraft(
  c: WebCase,
  revision: string,
  fields: { target: boolean; body: boolean; failure?: string },
  ego = false,
) {
  const draft = {
    sourceId: c.id,
    sourceRevision: revision,
    mode: c.mode,
    executor: ego ? 'ego lite' : 'Playwright',
    ...(fields.target ? { name: c.name, url: c.url } : {}),
    ...(fields.body
      ? c.mode === 'ai'
        ? { steps: c.steps, expected: c.expected }
        : c.mode === 'script'
          ? ego
            ? { egoScript: c.egoScript }
            : { script: c.script }
          : { yaml: c.yaml }
      : {}),
    ...(fields.failure ? { failure: fields.failure } : {}),
  };
  return json(draft);
}
