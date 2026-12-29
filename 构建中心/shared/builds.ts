export type Kind = 'product' | 'project';
export type Target = { kind: Kind; key: string };
export type Entry = Target & { title: string; description: string };
export type Catalog = { items: Entry[]; total: number; more: boolean; source: string };
export type Values = Record<string, string | boolean>;
export type Parameter = {
  key: string;
  label: string;
  type: 'component' | 'toggle' | 'branch' | 'tag' | 'choice' | 'text';
  fallback: string | boolean;
  choices?: string[];
  help?: string;
};
export type Definition = Entry & { fields: Parameter[]; blocked?: string; k8s?: boolean };
export type Draft = { target: Target; values: Values };
export type Preset = Draft & { name: string; id: string };
export type Summary = {
  title: string;
  branch: string;
  tag: string;
  components: string[];
  impact: string;
  deploy: boolean;
};
export type Plan = Summary & { params: Values; images: string[] };
export type Ticket = Plan & { id: string; target: Target; job: string; source: string; expires: number; previous?:string[] };
export type Status = {
  job: string;
  number: number | null;
  state: '未创建' | '暂无构建' | '排队中' | '构建中' | '成功' | '失败' | '已中止' | '不稳定' | '未知';
  timestamp: number | null;
  duration: number | null;
  remaining: number | null;
};
export type Build = Draft &
  Summary & {
    id: string;
    job: string;
    started: number;
    automationRun?: string;
    baseline: number | null;
    queueId?: string;
    number: number | null;
    state: Status['state'] | '待核对' | '已被取代' | '已核对';
    duration: number | null;
    remaining: number | null;
    note: string;
    k8s: boolean;
  };
export type Library = { presets: Preset[]; runs: Build[] };
export type Workload = { name: string; replicas: string; images: string[] };
export type LogTarget = { target: Target; job: string; number: number };

export const productName = /^(?:dt_|phoenix_test_)[\p{L}\p{N}_.-]{1,140}$/u;
export const projectName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
export const parameterName = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
export const privateKey = /passw|secret|credential|token|auth|private|api_?key|ssh_?key|cookie|bearer|signature/i;
export const componentNames: Record<string, string> = {
  cps_backend: '后端 API',
  cps_frontend: '前端 Web',
  cps_web: '前端 Web',
  cps_api: '后端 API',
  cps_blade: '后端 Blade',
  cps_h5: 'H5',
  cps_hmi: 'HMI',
  cps_vision: 'Vision',
  cps_adaptor: 'Adaptor',
  cps_dmp: 'DMP',
  cps_digital: 'Digital',
  cps_posting: 'Posting',
  build_dmp: 'DMP 全量包',
  build_dll: 'DLL 组件',
};
const images: Record<string, string> = {
  cps_backend: 'api',
  cps_frontend: 'web',
  cps_h5: 'h5',
  cps_hmi: 'hmi',
  cps_vision: 'vision',
};
export function defaults(def: Definition): Values {
  return Object.fromEntries(def.fields.map((f) => [f.key, f.fallback]));
}
export function targetOf({ kind, key }: Target): Target {
  return { kind, key };
}
export function same(a: Target | undefined, b: Target) {
  return a?.kind === b.kind && a.key === b.key;
}
export function pending(state: Build['state']) {
  return state === '排队中' || state === '构建中';
}
export function duration(seconds: number | null) {
  if (seconds === null) return '—';
  const n = Math.round(seconds);
  return n < 60 ? n + ' 秒' : Math.floor(n / 60) + ' 分' + (n % 60 ? ' ' + (n % 60) + ' 秒' : '');
}
export class BuildError extends Error {}
export function ensure(value: unknown, msg = '平台返回格式有误，请核对流水线后重试。'): asserts value {
  if (!value) throw new BuildError(msg);
}
export function validateText(field: Parameter, input: string) {
  if (!input) return;
  if (field.choices) {
    ensure(field.choices.includes(input), '请重新选择「' + field.label + '」。');
    if (field.type === 'choice') return;
  }
  if (field.type === 'branch') {
    ensure(
      /^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,199}$/u.test(input) &&
        !input.includes('..') &&
        input.split('/').every((v) => v && !v.startsWith('.') && !v.endsWith('.') && !v.endsWith('.lock')),
      '分支格式无效。请输入分支名或 refs/tags/标签名。',
    );
  } else if (field.type === 'tag') {
    ensure(/^[a-z0-9_][a-z0-9_.-]{0,127}$/i.test(input), '镜像标签只支持字母、数字、下划线、点和短横线，最长 128 位。');
  } else {
    ensure(
      /^[\p{L}\p{N}][\p{L}\p{N}_./:+,@-]{0,239}$/u.test(input) && !input.includes('..') && !input.includes('://'),
      '请检查「' + field.label + '」的格式，不能包含命令、网址或空白。',
    );
  }
}

function effect(def: Definition, values: Values): Pick<Summary, 'impact' | 'deploy'> {
  const safe = (impact: string) => ({ impact, deploy: false });
  const warn = (impact: string) => ({ impact, deploy: true });
  if (def.kind === 'project') return values.deploy ? warn('构建后部署至该项目测试环境') : safe('仅构建，不部署');
  const targets = Object.entries(values).filter(
    ([key, value]) => /deploy/i.test(key) && !!value && !/^(?:false|none|no|不部署|不发布|跳过)$/i.test(String(value)),
  );
  if (targets.length) return warn('已开启部署 · ' + targets.map(([k, v]) => (v === true ? k : k + '=' + v)).join('、'));
  switch (def.key) {
    case 'dt_cps_mono':
      return safe('仅构建并推送镜像，不部署');
    case 'dt_cps_dmp':
    case 'phoenix_test_dmp16':
      return safe('仅构建产物，不部署');
    case 'dt_unimetra_crm':
      return warn('构建后自动部署到 20.222 开发环境');
    case 'dt_unimetra_fms':
      return warn('构建后自动部署到 FMS 开发环境');
    case 'dt_crm':
      if (values.deploy_to_test_server === false) return safe('已关闭测试服务器部署');
      break;
    case 'phoenix_test_web':
      return safe(
        String(values.build_image_name).endsWith(':nobuild') ? '默认不推送镜像，不部署' : '按指定镜像构建，不部署',
      );
  }
  return warn('可能包含自动部署，请核对流水线用途');
}
export function summary(def: Definition, values: Values): Summary {
  const effective = { ...values };
  for (const field of def.fields) {
    if (effective[field.key] === '' || !Object.hasOwn(effective, field.key)) effective[field.key] = field.fallback;
  }
  const components = def.fields.filter((f) => f.type === 'component' && effective[f.key]).map((f) => f.label);
  const read = (type: Parameter['type']) => {
    const field = def.fields.find((f) => f.type === type);
    return field ? String(effective[field.key] || '流水线默认') : '';
  };

  return { title: def.title, branch: read('branch'), tag: read('tag'), components, ...effect(def, effective) };
}
// The same planner powers the live form and the trusted Worker's single-use review.
export function plan(def: Definition, values: Values): Plan {
  ensure(!def.blocked, def.blocked);
  ensure(
    Object.keys(values).length === def.fields.length && def.fields.every((f) => Object.hasOwn(values, f.key)),
    '流水线参数已变化，请刷新后重新选择。',
  );
  const params: Values = {};
  for (const f of def.fields) {
    const value = values[f.key];
    ensure(value !== undefined && typeof value === typeof f.fallback, '参数类型不匹配，请刷新流水线。');
    if (typeof value === 'boolean') {
      // Project builds must always specify deploy. Omitting params would build and deploy everything.
      if (value || f.fallback === true || f.key === 'deploy') params[f.key] = value;
    } else {
      ensure(value === value.trim(), '请移除「' + f.label + '」首尾的空格。');
      const v = value || String(f.fallback);
      validateText(f, v);
      if (v) params[f.key] = v;
    }
  }
  const info = summary(def, values);
  if (
    def.kind === 'project' ||
    def.fields.some((f) => f.type === 'component') ||
    ['dt_cps_mono', 'dt_cps_dmp'].includes(def.key)
  ) {
    ensure(info.components.length, '请至少选择一个构建组件。');
  }
  const refs =
    def.kind === 'product' && def.key === 'dt_cps_mono' && info.tag && info.tag !== '流水线默认'
      ? Object.entries(images)
          .filter(([k]) => values[k])
          .map(([, app]) => 'harbor.masterlink.cloud/phoenix/cps-' + app + '-stable:' + info.tag)
      : [];
  return { ...info, params, images: refs };
}
