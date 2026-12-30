import type { JSONValue, WorkerAPI } from '../src/sdk.ts';
import type { Build, Library } from '../shared/builds.ts';
import type { Requests } from '../shared/rpc.ts';
import { createService } from '../worker/index.ts';
import type { Call, Data } from '../worker/mcp.ts';

export const mono = { kind: 'product', key: 'dt_cps_mono' } as const;
export const project = { kind: 'project', key: 'wmzn' } as const;
export const baseValues = {
  BRANCH: '9.3.0.release',
  IMAGE_TAG: 'latest',
  cps_frontend: false,
  cps_backend: false,
  cps_h5: false,
  cps_hmi: false,
  cps_vision: false,
  copy_to_minio: false,
};
export const front = { target: mono, values: { ...baseValues, cps_frontend: true } };
export const sampleJob = 'project_wmzn_示例制造';
export const extraJobs = Array.from({ length: 30 }, (_, i) => 'dt_demo_' + String(i + 1).padStart(2, '0'));
const jobs = [
  'dt_cps_mono',
  'dt_cps_dmp',
  'dt_unimetra_crm',
  'dt_unimetra_fms',
  'dt_crm',
  'phoenix_test_web',
  'phoenix_test_api_3.0',
  'phoenix_test_dmp16',
  'dt_license',
  'dt_digital',
  'dt_tdi_project_前端',
  'prod_release',
  'phoenix_release_web',
];
const timestamp = Date.parse('2026-12-24T02:24:00Z');
export function records(): Library {
  const runs: Build[] = Array.from({ length: 7 }, (_, i): Build => {
    const dmp = i === 1 || i === 5;
    return {
      id: 'ba13ee08-7455-43b1-9914-d65aa969023' + i,
      job: dmp ? 'dt_cps_dmp' : mono.key,
      title: dmp ? 'CPS DMP' : 'CPS 主线',
      started: timestamp - i * 4380000,
      baseline: 286 - i,
      number: 287 - i,
      branch: dmp ? 'release' : i === 2 ? 'dev' : '9.3.0.release',
      tag: dmp ? '' : 'latest',
      duration: 154000 + i * 29000,
      state: i === 0 || i === 4 ? '失败' : i === 3 ? '已中止' : '成功',
      components: dmp ? ['DMP 全量包'] : ['前端 Web', '后端 API'],
      deploy: false,
      k8s: false,
      impact: dmp ? '仅构建产物，不部署' : '仅构建并推送镜像，不部署',
      remaining: null,
      note: '',
      target: dmp ? { kind: 'product', key: 'dt_cps_dmp' } : mono,
      values: dmp
        ? { BRANCH: 'release', build_dmp: true, build_dll: false }
        : { ...front.values, BRANCH: i === 2 ? 'dev' : '9.3.0.release', cps_backend: true },
    };
  });
  return { runs, presets: [{ id: '12c4048f-b81f-4bbc-8601-fb7081c85e2e', name: '前端日常构建', ...front }] };
}
export function sampleOps() {
  const calls: { tool: string; args: Data }[] = [];
  const state = {
    jobs: [...jobs],
    projects: [{ short_name: 'wmzn', full_name: '示例制造', version: '9.3', status: 0 }],
    number: 287,
    building: false,
    inQueue: false,
    triggered: false,
    success: true,
    configured: true,
    identity: 'local',
    logNumber: 287,
    overrides: {} as Data,
    receipt: {} as Data,
    params: undefined as Data[] | undefined,
  };
  const call: Call = async (tool, args) => {
    calls.push({ tool, args });
    const job = String(args.job_name ?? sampleJob);
    switch (tool) {
      case 'list_dev_jobs': {
        if (!args.job_name)
          return { jobs: state.jobs.map((job_name) => ({ job_name, description: 'Pipeline for ' + job_name })) };
        const defaults: Data =
          job === mono.key
            ? baseValues
            : job === 'dt_cps_dmp'
              ? { BRANCH: 'release', build_dmp: true, build_dll: false }
              : job === 'phoenix_test_dmp16'
                ? { BRANCH: 'master', build_dmp: true, build_dll: false, deploy_to: '不部署' }
                : { BRANCH: 'dev' };
        return {
          job_name: job,
          params:
            state.params ??
            Object.entries(defaults).map(([name, value]) => ({
              name,
              type: typeof value === 'boolean' ? 'BooleanParameterDefinition' : 'StringParameterDefinition',
              default: value,
              ...(name === 'deploy_to' ? { choices: ['不部署', '测试环境'] } : {}),
              description: name === 'copy_to_minio' ? '将所选组件的 JAR 或 ZIP 复制到制品仓库。' : '',
            })),
        };
      }
      case 'list_projects': {
        const start = Number(args.offset ?? 0),
          end = start + Number(args.limit ?? 30);
        return {
          total: state.projects.length,
          has_more: end < state.projects.length,
          items: state.projects.slice(start, end),
        };
      }
      case 'get_project':
        return {
          short_name: 'wmzn',
          full_name: '示例制造',
          version: '9.3',
          status: 0,
          os_type: 'k8s',
          git_web: 'demo-web',
          git_blade: 'demo-api',
          git_hmi: 'demo-hmi',
          server_test: 'do-not-pass',
          ...state.overrides,
        };
      case 'get_build_status':
        return {
          job_name: job,
          exists: state.configured,
          in_queue: state.inQueue,
          building: state.building,
          number: state.number,
          result: state.building ? null : state.success ? 'SUCCESS' : 'FAILURE',
          timestamp,
          duration: 291000,
          finished: !state.building && !state.inQueue,
          remaining_estimate_seconds: null,
        };
      case 'trigger_dev_build':
      case 'trigger_build': {
        state.triggered = true;
        state.number++;
        state.logNumber = state.number;
        return {
          job_name: job,
          triggered: true,
          params_sent: args.params,
          expected_wait_seconds: 130,
          queue_url: 'https://ci.example.org/queue/item/21/',
          ...state.receipt,
        };
      }
      case 'get_build_log':
        return {
          job_name: job,
          build_number: state.logNumber,
          text: [
            '[Pipeline] stage (Build Web)',
            '  > pnpm build',
            '  > tsc --noEmit && vite build',
            'src/views/orders/index.tsx(84,19): error TS2339',
            "Property 'deliveryDate' does not exist on type 'Order'.",
            'Authorization: Bearer BEHIND_THE_SCENES',
            '[Pipeline] End of Pipeline',
            'ERROR: script returned exit code 2',
            'Finished: FAILURE',
          ].join('\n'),
        };
      case 'list_workloads':
        return { items: [{ name: 'cps-web', replicas: '1/1', images: ['demo/cps-web:latest'] }] };
    }
  };
  return { state, call, calls };
}
export function fixture(initial?: Library) {
  const { call, calls, state } = sampleOps();
  const saved = new Map<string, JSONValue>([['build-center.library.v1', initial ?? null]]);
  const storage: WorkerAPI['storage'] = {
    get: async (key) => structuredClone(saved.get(key) ?? null),
    set: async (key, value) => {
      saved.set(key, structuredClone(value));
    },
    delete: async () => {},
    keys: async () => [],
    onDidChange: () => ({ dispose() {} }),
  };
  const service = createService(
    {
      host: {
        has: () => true,
        call: async () => {
          throw Error('unexpected host call');
        },
      },
      storage,
    },
    async () => ({ identity: state.identity, source: '示例', allowed: () => true, call, close: async () => {} }),
  );
  const bridge = (name: string, input: unknown) =>
    service(name.replace(/^build\./, '') as keyof Requests, input, new AbortController().signal);
  return { state, bridge, calls, storage, call, service };
}
