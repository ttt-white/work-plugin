import { createHash } from 'node:crypto';
import {
  BuildError,
  componentNames,
  ensure,
  parameterName,
  privateKey,
  productName,
  projectName,
  type Build,
  type Catalog,
  type Definition,
  type Entry,
  type Kind,
  type LogTarget,
  type Parameter,
  type Status,
  type Target,
  type Ticket,
  type Values,
  type Workload,
} from '../shared/builds.ts';
import { object, type Call, type Data } from './mcp.ts';

const names: Record<string, string> = {
  dt_cps_mono: 'CPS 主线',
  dt_cps_dmp: 'CPS DMP',
  dt_unimetra_crm: 'CRM 2.0',
  dt_unimetra_fms: 'FMS',
  dt_crm: 'CRM 日常构建',
  phoenix_test_web: '旧版 Web',
  phoenix_test_dmp16: '旧版 DMP',
  'phoenix_test_api_3.0': '旧版 API',
};
const captions: Record<string, string> = {
  dt_cps_mono: '选择 9.3 合仓组件，构建并推送镜像。',
  dt_cps_dmp: '构建 DMP 全量包或 DLL 组件。',
  dt_unimetra_crm: '触发后自动部署至 20.222 开发环境。',
  dt_unimetra_fms: '触发后自动部署至 FMS 开发环境。',
};
const environments = ['运行中', '已停止', '未部署', '部署中', '已结束'];
const paramLabels: Record<string, string> = {
  branch: '构建分支',
  image_tag: '镜像标签',
  clean: '清理工作区',
  copy_to_minio: '上传至 MinIO',
  copy_windows_file_to_minio: '上传 Windows 文件至 MinIO',
  deploy: '构建后部署到测试环境',
  deploy_to_test_server: '部署到测试服务器',
  cps_version: 'CPS 版本',
  build_image_name: '镜像名称',
  build_arm_image_name: 'ARM 镜像名称',
};
function clean(value: unknown, max = 180) {
  return typeof value === 'string'
    ? value
        .replace(/<[^>]{1,500}>/g, ' ')
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
        .trim()
        .slice(0, max)
    : '';
}
function describe(row: Data, kind: Kind): Entry {
  if (kind === 'product') {
    const key = clean(row.job_name);
    ensure(productName.test(key));
    const desc = clean(row.description, 340);
    return {
      kind,
      key,
      title: names[key] ?? key,
      description: desc && !/^pipeline for /i.test(desc) ? desc : (captions[key] ?? ''),
    };
  }
  const key = clean(row.short_name);
  ensure(projectName.test(key));
  const description = [
    clean(row.version),
    clean(row.os_type),
    typeof row.status === 'number' ? environments[row.status] : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { kind, key, title: clean(row.full_name, 100) || key, description };
}
export async function catalog(
  call: Call,
  source: string,
  kind: Kind,
  keyword: string,
  offset: number,
): Promise<Catalog> {
  const product = kind === 'product';
  const raw = await call(product ? 'list_dev_jobs' : 'list_projects', product ? {} : { keyword, limit: 30, offset });
  const rows = product ? raw.jobs : raw.items;
  ensure(Array.isArray(rows) && rows.length <= 1000);
  const items: Entry[] = [];
  for (const row of rows) {
    const data = object(row);
    if (!(product ? productName : projectName).test(clean(product ? data.job_name : data.short_name))) continue;
    items.push(describe(data, kind));
  }
  if (product) {
    const order = Object.keys(names);
    const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : key.startsWith('dt_') ? 100 : 200);
    items.sort((a, b) => rank(a.key) - rank(b.key));
  }
  return {
    source,
    items,
    total: !product && typeof raw.total === 'number' ? raw.total : items.length,
    more: !product && raw.has_more === true && items.length > 0,
  };
}
function productField(row: Data): Parameter {
  const key = clean(row.name);
  ensure(
    parameterName.test(key) && !privateKey.test(key) && !Object.hasOwn(Object.prototype, key),
    '该流水线含敏感或不支持的参数，请在 Jenkins 中核对。',
  );
  const kind = clean(row.type).toLowerCase();
  const help = clean(row.description, 180)
    .replace(/https?:\/\/\S+/g, '')
    .trim();
  const label = componentNames[key] ?? paramLabels[key.toLowerCase()] ?? key;
  if (kind.includes('bool') || typeof row.default === 'boolean') {
    ensure(
      [true, false, 'true', 'false'].includes(row.default as boolean),
      '无法确认开关默认值，请在 Jenkins 中核对。',
    );
    return {
      key,
      label,
      help,
      type: Object.hasOwn(componentNames, key) ? 'component' : 'toggle',
      fallback: row.default === true || row.default === 'true',
    };
  }
  ensure(!/password|credentials|secret|fileparameter/.test(kind), '该流水线包含特殊参数，请在 Jenkins 中核对。');
  const choices = Array.isArray(row.choices) ? row.choices.map((v) => clean(v, 240)).filter(Boolean) : [];
  ensure(
    choices.length <= 100 && choices.every((v, i) => v === (row.choices as string[])[i]),
    '参数选项过多或格式异常，请在 Jenkins 中核对。',
  );
  const fallback = row.default ?? choices[0] ?? '';
  ensure(
    typeof fallback === 'string' &&
      fallback === clean(fallback, 240) &&
      (!choices.length || choices.includes(fallback)),
    '该流水线的默认参数无法安全展示，请在 Jenkins 中核对。',
  );
  const type = /^branch$/i.test(key) ? 'branch' : /^image_tag$/i.test(key) ? 'tag' : choices.length ? 'choice' : 'text';
  return { key, label, help, type, fallback, ...(choices.length ? { choices } : {}) };
}
function projectFields(data: Data): Parameter[] {
  const fields: Parameter[] = [
    { key: 'branch', type: 'branch', label: '构建分支', fallback: '' },
    { key: 'image_tag', type: 'tag', label: '镜像标签', fallback: '' },
  ];
  const suffixes = ['web', 'api', 'blade', 'h5', 'hmi', 'vision', 'dmp', 'adaptor', 'posting', 'digital'];
  for (const suffix of suffixes) {
    if (!clean(data['git_' + suffix])) continue;
    // CMDB uses git_blade for the backend repository in both project generations.
    const key = suffix === 'blade' && !/^v?1(?:\.|$)/i.test(clean(data.version)) ? 'cps_api' : 'cps_' + suffix;
    if (!fields.some((f) => f.key === key))
      fields.push({ key, label: componentNames[key]!, type: 'component', fallback: false });
  }
  for (const key of ['copy_to_minio', 'deploy'])
    fields.push({ key, label: paramLabels[key]!, type: 'toggle', fallback: false });
  return fields;
}
export function selector(target: Target) {
  return target.kind === 'product' ? { job_name: target.key } : { short_name: target.key };
}
export async function definition(call: Call, target: Target): Promise<Definition & {revision?:string}> {
  const product = target.kind === 'product';
  const data = await call(product ? 'list_dev_jobs' : 'get_project', selector(target));
  const item = describe(data, target.kind);
  ensure(item.key === target.key, '平台返回的目标已改变，请重新选择。');
  if (!product) {
    const fields = projectFields(data);
    const blocked = fields.some((f) => f.type === 'component')
      ? undefined
      : '未找到配置了仓库的项目组件，请先在运维平台核对项目。';
    // Never expose repository addresses, which may include credentials, to the panel or scheduler.
    const sources = Object.keys(data).filter((k) => k.startsWith('git_')).sort().map((k) => [k, data[k]]);
    const revision = createHash('sha256').update(JSON.stringify([data.version, data.os_type, sources])).digest('hex');
    return { ...item, fields, blocked, k8s: clean(data.os_type).toLowerCase() === 'k8s', revision };
  }
  try {
    ensure(Array.isArray(data.params) && data.params.length <= 48, '缺少可识别的参数定义，请先在 Jenkins 中核对。');
    const fields = data.params.map((p) => productField(object(p)));
    ensure(new Set(fields.map((f) => f.key)).size === fields.length, '参数名重复，请先核对流水线配置。');
    const rank = (f: Parameter) => ({ branch: 0, tag: 1, component: 2, choice: 3, text: 3, toggle: 4 })[f.type];
    fields.sort((a, b) => rank(a) - rank(b));
    return { ...item, fields };
  } catch (e) {
    if (e instanceof BuildError) return { ...item, fields: [], blocked: e.message };
    throw e;
  }
}
function integer(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}
function jobMatches(target: Target, job: string) {
  return target.kind === 'product' ? job === target.key : job.startsWith('project_' + target.key + '_');
}
export async function status(call: Call, target: Target, wait = false): Promise<Status> {
  const row = await call('get_build_status', { ...selector(target), ...(wait ? { wait_seconds: 50 } : {}) });
  const job = clean(row.job_name, 260);
  const number = integer(row.number);
  const info = {
    job,
    number,
    timestamp: integer(row.timestamp),
    duration: integer(row.duration),
    remaining: integer(row.remaining_estimate_seconds),
  };
  if (row.exists === false) return { ...info, state: '未创建' };
  ensure(
    row.exists === true &&
      jobMatches(target, job) &&
      typeof row.building === 'boolean' &&
      typeof row.in_queue === 'boolean' &&
      (row.number == null || (number && number > 0)),
    '构建状态与流水线不符，请核对 Jenkins。',
  );
  const results: Record<string, Status['state']> = {
    SUCCESS: '成功',
    FAILURE: '失败',
    ABORTED: '已中止',
    UNSTABLE: '不稳定',
    NOT_BUILT: '已中止',
  };
  const result = clean(row.result);
  const state = row.building
    ? '构建中'
    : row.in_queue
      ? '排队中'
      : row.finished === false
        ? '构建中'
        : !number
          ? '暂无构建'
          : Object.hasOwn(results, result)
            ? results[result]!
            : '未知';
  return { ...info, state };
}
function paramsMatch(sent: Data, params: Values) {
  return (
    Object.entries(params).every(
      ([key, value]) => sent[key] === value || (typeof value === 'boolean' && sent[key] === String(value)),
    ) &&
    Object.entries(sent).every(
      ([key, value]) =>
        Object.hasOwn(params, key) || value === false || value === 'false' || key === 'branch' || key === 'image_tag',
    )
  );
}
export function acceptReceipt(ticket: Ticket, reply: Data): Pick<Build, 'remaining' | 'note' | 'queueId'> {
  const url = typeof reply.queue_url === 'string' ? URL.parse(reply.queue_url) : null;
  const queueId = url?.pathname.match(/\/queue\/item\/([1-9]\d{0,19})\/?$/)?.[1];
  const jobUrl = typeof reply.job_url === 'string' ? URL.parse(reply.job_url) : null;
  ensure(
    reply.triggered === true &&
      reply.job_name === ticket.job &&
      url &&
      queueId &&
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (reply.job_url == null || jobUrl?.origin === url.origin) &&
      paramsMatch(object(reply.params_sent), ticket.params),
    '触发回执与确认内容不符。',
  );
  if (ticket.target.kind === 'project' && Array.isArray(reply.built_components)) {
    const requested = Object.keys(ticket.params).filter((k) => k.startsWith('cps_') && ticket.params[k] === true);
    const built = reply.built_components.map((v) => String(v).replace(/^cps_/, ''));
    ensure(
      built.length === requested.length && requested.every((k) => built.includes(k.slice(4))),
      '实际构建范围与请求不符。',
    );
  }
  const remaining = integer(reply.expected_wait_seconds);
  return { queueId, remaining, note: remaining === null ? clean(reply.expected_wait, 80) : '' };
}
export function advance(run: Build, latest: Status): Build {
  const expected = (run.baseline ?? 0) + 1;
  if (
    run.job !== latest.job ||
    latest.state === '未创建' ||
    (latest.number !== expected && (run.number !== null || latest.number !== run.baseline))
  ) {
    return {
      ...run,
      state: '已被取代',
      note: '最新编号与本次不匹配，已停止跟踪。请在 Jenkins 核对。',
      remaining: null,
    };
  }
  if (latest.number !== expected) return { ...run, state: '排队中' };
  if (latest.state === '排队中')
    return { ...run, state: '待核对', note: '同一流水线已有其他构建入队，请在 Jenkins 核对。', remaining: null };
  return {
    ...run,
    number: expected,
    state: latest.state,
    duration: latest.duration,
    remaining: latest.remaining,
    note: '',
  };
}
export function redactLog(text: string) {
  return text
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[已隐藏密钥]')
    .replace(
      /^.*(?:authorization|bearer\s|password|passwd|token|secret|credential|cookie|api[_-]?key|private[_-]?key|access[_-]?key|令牌|密码|密钥).*$/gim,
      '[已隐藏敏感行]',
    )
    .replace(/(https?:\/\/)(?:[^/\s]+@)/gi, '$1[已隐藏]@')
    .replace(/(https?:\/\/[^?\s]+)\?[^\s]*/gi, '$1?[已隐藏]')
    .replace(/[^\S\n\t]+/g, ' ')
    .replace(/[\p{Cf}\u0000-\u0008\u000b-\u001f]/gu, '')
    .slice(-30000);
}
export async function log(call: Call, { target, job, number }: LogTarget) {
  const data = await call('get_build_log', { ...selector(target), lines: 200 });
  ensure(
    jobMatches(target, job) && data.job_name === job && data.build_number === number && typeof data.text === 'string',
    '平台仅提供最新日志，当前编号已变化，未显示其他构建的日志。',
  );
  return redactLog(data.text);
}
export async function workloads(call: Call, short_name: string): Promise<Workload[]> {
  const { items } = await call('list_workloads', { short_name });
  ensure(Array.isArray(items));
  return items
    .slice(0, 60)
    .map(object)
    .map((v) => ({
      name: clean(v.name),
      replicas: clean(String(v.replicas ?? ''), 50),
      images: (Array.isArray(v.images) ? v.images : [v.images])
        .slice(0, 4)
        .map((x) => clean(x, 190))
        .filter(Boolean),
    }));
}
