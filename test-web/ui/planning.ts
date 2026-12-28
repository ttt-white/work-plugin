import {
  bytes,
  engines,
  json,
  modes,
  profileLabel,
  scriptKey,
  scriptLabel,
  type Assets,
  type Browser,
  type Checks,
  type Environment,
  type Launch,
  type Preview,
  type Profile,
  type Row,
  type Shared,
  type Suite,
  type WebCase,
} from './model.ts';

// CSV values stay strings, including order numbers with leading zeros.
function csvRows(input: string) {
  const rows: string[][] = [];
  let fields: string[] = [],
    field = '',
    quoted = false,
    closed = false;
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] ?? '\n';
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else field += c;
      continue;
    }
    if (c === ',' || c === '\n' || c === '\r') {
      fields.push(field);
      field = '';
      closed = false;
      if (c !== ',') {
        if (c === '\r' && input[i + 1] === '\n') i++;
        if (fields.length > 1 || fields[0]) rows.push(fields);
        fields = [];
      }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw Error('CSV 引号或分隔符不正确');
    else field += c;
  }
  if (quoted) throw Error('CSV 的引号没有闭合');
  const keys = rows.shift()?.map((k) => k.trim()) ?? [];
  if (!keys.length || keys.includes('') || new Set(keys).size !== keys.length) throw Error('CSV 首行需要唯一且非空的列名');
  return rows.map((values, i) => {
    if (values.length !== keys.length) throw Error(`第 ${i + 1} 行数据的列数与表头不符`);
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  });
}
export type DataRow = Record<string, string | number | boolean>;
export function parseData(text: string): DataRow[] {
  const raw = text.trim();
  if (!raw) return [];
  if (bytes(raw) > 512 * 1024) throw Error('测试数据不能超过 512 KiB');
  let result: unknown;
  if (/^[\[{]/.test(raw)) {
    try {
      result = JSON.parse(raw);
    } catch {
      throw Error('请检查 JSON 数组的引号和逗号');
    }
  } else result = csvRows(raw);
  if (!Array.isArray(result) || !result.length) throw Error('请提供非空 JSON 对象数组或带表头的 CSV');
  if (result.length > 10000) throw Error('最多支持 10,000 行数据');
  for (const [i, row] of result.entries()) {
    if (!row || Array.isArray(row) || typeof row !== 'object' || !Object.keys(row).length)
      throw Error(`第 ${i + 1} 行应为非空对象`);
    for (const [key, v] of Object.entries(row)) {
      if (!key.trim()) throw Error('数据列名不能为空');
      if (!['string', 'number', 'boolean'].includes(typeof v)) throw Error(`第 ${i + 1} 行只能使用文本、数字或布尔值`);
      if (typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER))
        throw Error(`第 ${i + 1} 行的 ${key} 超出安全范围，请用字符串`);
    }
  }
  if (bytes(JSON.stringify(result)) > 512 * 1024) throw Error('转换后的数据超过 512 KiB，请拆分');
  return result;
}
export const canonicalData = (text: string) => (text.trim() ? JSON.stringify(parseData(text)) : '');
export function httpURL(raw: string) {
  try {
    const url = new URL(raw.trim());
    if (
      /^https?:\/\/[^/?#\\\s]+(?:[/?#]|$)/i.test(raw.trim()) &&
      !/[\\\r\n\t]/.test(raw) &&
      !url.username &&
      !url.password &&
      !raw.trim().split(/[/?#]/)[2]?.includes('@') &&
      url.port !== '0'
    )
      return url;
  } catch {
    /* show the actionable validation message below */
  }
  throw Error('请输入不含账号密码的完整 HTTP 或 HTTPS 网址');
}
export function origin(raw: string) {
  const url = httpURL(raw);
  if (!/^https?:\/\/[^/?#]+\/?$/i.test(raw.trim())) throw Error('站点只能包含协议、主机和端口');
  return url.origin;
}
export function validateEnvironment(e: Environment): Environment {
  if (!e.name.trim() || !e.mappings.length) throw Error('请填写环境名称和站点映射');
  const mappings = e.mappings.map((m) => ({ from: origin(m.from), to: origin(m.to) }));
  if (new Set(mappings.map((m) => m.from)).size !== mappings.length) throw Error('每个原站点只能映射一次');
  return { ...e, name: e.name.trim(), mappings };
}
export function mappedURL(c: WebCase, env?: Environment) {
  const site = httpURL(c.url).origin;
  const target = env?.mappings.find((m) => origin(m.from) === site)?.to;
  if (!target) return c.url.trim();
  const next = origin(target);
  if (c.hasLogin && site !== next) throw Error('已绑定网站账号，不能跨站点运行');
  return c.url.trim().replace(/^https?:\/\/[^/?#]+/i, () => next);
}
export function sharedKind(c: WebCase, b: Browser): Shared['kind'] {
  return c.mode === 'script' ? (b === 'ego' ? 'ego' : 'script') : 'ai';
}
export function bodyKey(c: WebCase, b: Browser) {
  return c.mode === 'script' ? scriptKey(b) : c.mode === 'ai' ? 'steps' : 'yaml';
}
export function marker(c: WebCase, s: Shared) {
  const ref = '{{step:' + s.id + '}}';
  return c.mode === 'script' ? '// ' + ref : c.mode === 'yaml' ? '      - aiAct: "' + ref + '"' : ref;
}
export function normalizeDraft(c: WebCase, assets: Assets): WebCase {
  const name = c.name.trim(),
    url = c.url.trim();
  if (!name) throw Error('请填写用例名称');
  if (url || c.mode !== 'yaml') httpURL(url);
  if (c.mode === 'ai' && (!c.steps.trim() || !c.expected.trim())) throw Error('请补齐 AI 操作和预期结果');
  if (c.mode === 'script' && !c.script.trim() && !c.egoScript.trim()) throw Error('请填写至少一份浏览器脚本');
  if (c.mode === 'yaml' && !c.yaml.trim()) throw Error('请填写 Midscene YAML');
  if (c.projectID && !assets.projects.some((x) => x.id === c.projectID)) throw Error('分组已不存在，请重新选择');
  const existing = assets.cases.find((x) => x.id === c.id);
  if (existing?.hasLogin && (!url || httpURL(existing.url).origin !== httpURL(url).origin))
    throw Error('更换站点前，请先解除原站点的账号');
  if (c.datasetID) {
    const dataset = assets.datasets.find((d) => d.id === c.datasetID);
    if (!dataset || dataset.data !== c.data) throw Error('关联的数据集已更改，请重新选择或改为独立数据');
  }
  const data = c.datasetID ? c.data : canonicalData(c.data);
  return { ...c, name, url, data, hasLogin: existing?.hasLogin ?? false };
}
export function checkProfiles(profiles: Profile[], checks: Checks | undefined, browser: Browser) {
  if (browser === 'ego' && (checks || profiles.length)) throw Error('ego lite 使用真实窗口，请移除视口配置和页面检查');
  if (profiles.length > 36) throw Error('一个套件最多 36 个执行配置');
  const seen = new Set<string>();
  for (const p of profiles) {
    if (
      !Object.hasOwn(engines, p.engine) ||
      !['light', 'dark'].includes(p.color) ||
      [p.width, p.height].some((n) => !Number.isInteger(n) || n < 240 || n > 4096)
    )
      throw Error('视口宽高须为 240 至 4096 的整数');
    const name = profileLabel(p);
    if (seen.has(name)) throw Error('重复配置 · ' + name);
    seen.add(name);
  }
  const v = checks?.visual;
  if (v) {
    if (
      !Number.isInteger(v.tolerance) ||
      v.tolerance < 0 ||
      v.tolerance > 255 ||
      !Number.isInteger(v.pixels) ||
      v.pixels < 0 ||
      v.pixels > 16777216 ||
      !Number.isFinite(v.percent) ||
      v.percent < 0 ||
      v.percent > 100 ||
      (v.percent > 0 && v.pixels > 0)
    )
      throw Error('请核对视觉容差。差异上限可选像素数或百分比');
    if ((v.masks?.length ?? 0) > 30 || v.masks?.some((x) => !x.trim() || bytes(x) > 256 || /[\0\n\r]/.test(x)))
      throw Error('最多 30 个遮罩，每行填写一个选择器');
  }
  const mocks = checks?.mocks ?? [];
  if (mocks.length > 20 || mocks.reduce((a, b) => a + bytes(b.body), 0) > 512 * 1024)
    throw Error('最多 20 条模拟规则，响应总计不超过 512 KiB');
  const paths = new Set<string>();
  for (const m of mocks) {
    const key = m.method + ' ' + m.path;
    if (paths.has(key)) throw Error('重复的模拟规则 · ' + key);
    paths.add(key);
    if (
      !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(m.method) ||
      bytes(m.path) > 1024 ||
      /auth|log[-_]?in|logout|sign[-_]?(in|out|up)|register|passwd|password|session|token|secret|cookie|csrf|xsrf|credential|api[-_]?key|captcha|sso|otp|signature/i.test(
        m.path,
      )
    )
      throw Error('请检查请求方法和路径，不支持模拟登录等敏感请求');
    if (
      !/^\/(?!\/)/.test(m.path) ||
      /[?#\\\s]/.test(m.path) ||
      m.path.split('/').some((x) => x === '..' || x === '.') ||
      !Number.isInteger(m.delay) ||
      m.delay < 0 ||
      m.delay > 30000 ||
      !Number.isInteger(m.status) ||
      (m.status !== 0 && (m.status < 200 || m.status > 599 || (m.status >= 300 && m.status < 400)))
    )
      throw Error('请核对模拟路径、响应状态和延迟，不支持重定向');
    if (m.body) {
      if (!m.status || m.status === 204 || m.method === 'HEAD') throw Error('超时、204 和 HEAD 响应请留空');
      try {
        JSON.parse(m.body);
      } catch {
        throw Error('模拟响应需要有效的 JSON');
      }
    }
  }
}
// References are expanded only for validation. Execution always uses the service's plan.
export function sharedBody(c: WebCase, field: 'steps' | 'yaml' | 'script' | 'egoScript', steps: Shared[]) {
  const body = c[field];
  if (!body.includes('{{step:')) return body;
  const kind = field === 'script' ? 'script' : field === 'egoScript' ? 'ego' : 'ai';
  const pattern =
    field === 'yaml'
      ? /^\s*-\s+aiAct:\s*"\{\{step:([A-Za-z0-9_-]+)\}\}"\s*$/
      : kind === 'ai'
        ? /^\s*\{\{step:([A-Za-z0-9_-]+)\}\}\s*$/
        : /^\s*(?:\/\/\s*)?\{\{step:([A-Za-z0-9_-]+)\}\}\s*$/;
  return body
    .split('\n')
    .map((line, i) => {
      if (!line.includes('{{step:')) return line;
      const key = line.match(pattern)?.[1];
      if (!key) throw Error(c.name + ' 第 ' + (i + 1) + ' 行的公共步骤标记无效，请单独放在一行');
      const step = steps.find((x) => x.kind === kind && x.id === key);
      if (!step) throw Error(c.name + ' 有失效或类型不匹配的公共步骤，请重新插入');
      return step.body;
    })
    .join('\n');
}
export function validateBindings(c: WebCase, steps: Shared[], data = parseData(c.data)) {
  if (c.mode === 'script') return;
  const text = sharedBody(c, c.mode === 'ai' ? 'steps' : 'yaml', steps) + (c.mode === 'ai' ? '\n' + c.expected : '');
  for (const [, col] of text.matchAll(/\{\{data\.([^{}]+)\}\}/g)) {
    if (!data.length || data.some((row) => !Object.hasOwn(row, col!))) throw Error(c.name + ' 缺少数据列 ' + col);
  }
}
// Advisory checks never replace the runner's expansion or produce executable row IDs.
export function inspectPlan(assets: Assets, spec: Omit<Suite, 'id' | 'name'>) {
  if (!spec.caseIDs.length || new Set(spec.caseIDs).size !== spec.caseIDs.length) throw Error('请至少选择一条用例，且不能重复');
  if (!Number.isInteger(spec.workers) || spec.workers < 1 || spec.workers > assets.limit)
    throw Error('并行数需在 1 至 ' + assets.limit + ' 之间');
  const env = assets.environments.find((e) => e.id === spec.environmentID);
  if (spec.environmentID && !env) throw Error('运行环境已不存在，请重新选择');
  const profiles = spec.profiles ?? [];
  checkProfiles(profiles, spec.checks, spec.browser);
  let total = 0,
    size = 0;
  const targets = new Set<string>();
  const byID = new Map(assets.cases.map((x) => [x.id, x]));
  for (const id of spec.caseIDs) {
    const c = byID.get(id);
    if (!c) throw Error('用例已不存在，请移除无效引用后重试');
    if (c.mode === 'script' && !c[scriptKey(spec.browser)].trim())
      throw Error(`${c.name} 缺少 ${scriptLabel(spec.browser)} 脚本`);
    if (profiles.some((p) => p.engine !== 'chromium') && (c.mode !== 'script' || c.hasLogin))
      throw Error('Firefox 和 WebKit 仅支持未绑定账号的 Playwright 脚本');
    if (c.url) targets.add(mappedURL(c, env));
    if (c.datasetID && !assets.datasets.some((d) => d.id === c.datasetID && d.data === c.data))
      throw Error(c.name + ' 的共享数据集已更改');
    const data = parseData(c.data);
    const copies = Math.max(1, profiles.length),
      count = Math.max(1, data.length) * copies;
    total += count;
    if (total > 10000) throw Error('展开后超过 10,000 行，请拆分套件');
    size +=
      count * bytes(c.url + c.name + c.script + c.egoScript + c.expected + c.steps + c.yaml) +
      copies * data.reduce((sum, row) => sum + bytes(JSON.stringify(row)), 0);
    if (size > 64 * 1024 * 1024) throw Error('展开内容超过 64 MiB，请拆分套件');
    if (c.mode === 'script') sharedBody(c, scriptKey(spec.browser), assets.sharedSteps);
    else validateBindings(c, assets.sharedSteps, data);
  }
  return { total, targets: [...targets] };
}
export function retryRequest(runId: string, row: Row): Launch {
  if (row.status !== 'failed' || !runId || !row.rowId) throw Error('只可复测原批次中的失败行');
  return { retryID: runId, caseIDs: [row.rowId] };
}
export function validatePreview(p: Preview, request: Launch) {
  if (
    !p?.previewId ||
    !p.plan ||
    !Array.isArray(p.plan.cases) ||
    !p.plan.cases.length ||
    !Number.isInteger(p.total) ||
    p.total < p.plan.cases.length ||
    p.total > 10000
  )
    throw Error('运行预览不完整，请重新核对');
  if (
    request.retryID &&
    request.caseIDs &&
    (request.caseIDs.length !== p.total || p.plan.cases.some((c) => !request.caseIDs!.includes(c.id)))
  )
    throw Error('原执行行已变化，请重新运行套件');
  if (p.plan.cases.some((c) => !Object.hasOwn(modes, c.mode))) throw Error('预览包含非网页用例');
  if (
    !['headless', 'headed', 'ego'].includes(p.plan.browser) ||
    p.plan.cases.some((c) => !c.id || typeof c.version !== 'string') ||
    new Set(p.plan.cases.map((c) => c.id)).size !== p.plan.cases.length
  )
    throw Error('预览中存在无效执行行或浏览器配置');
  if (request.browser && request.browser !== p.plan.browser) throw Error('执行器发生变化，请重新核对');
}
export function reviewKey(p: Preview) {
  return json([p.plan, p.total, p.script, p.video, p.writes]);
}
export function previewProblem(p: Preview) {
  return p.plan.modelIssue || p.plan.cases.find((r) => r.issue)?.issue || '';
}
