import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { connectionInput } from './settings.ts';
import type { JSONValue, WorkerAPI } from '../src/sdk.ts';
import {
  BuildError,
  ensure,
  parameterName,
  pending,
  privateKey,
  productName,
  projectName,
  type Build,
  type Library,
  type Preset,
} from '../shared/builds.ts';

const text = z
  .string()
  .max(260)
  .regex(/^[^\p{Cc}\p{Cf}]*$/u);
const name = text.trim().min(1).max(50);
const id = z.uuid();
export const target = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('product'), key: text.regex(productName) }),
  z.strictObject({ kind: z.literal('project'), key: text.regex(projectName) }),
]);
const values = z
  .record(
    text.regex(parameterName).refine((k) => !privateKey.test(k) && !Object.hasOwn(Object.prototype, k)),
    z.union([text.max(240), z.boolean()]),
  )
  .refine((o) => Object.keys(o).length <= 48);
const draft = z.strictObject({ target, values });
const preset = draft.extend({ id, name });
const build = draft.extend({
  id,
  job: text.min(1),
  title: text,
  components: z.array(text).max(48),
  branch: text,
  tag: text,
  impact: text,
  deploy: z.boolean(),
  started: z.int().positive(),
  automationRun: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,80}$/)
    .optional(),
  baseline: z.int().positive().nullable(),
  queueId: z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .optional(),
  number: z.int().positive().nullable(),
  duration: z.int().nonnegative().nullable(),
  remaining: z.int().nonnegative().nullable(),
  k8s: z.boolean(),
  note: text,
  state: z.enum([
    '未创建',
    '暂无构建',
    '排队中',
    '构建中',
    '成功',
    '失败',
    '已中止',
    '不稳定',
    '未知',
    '待核对',
    '已被取代',
    '已核对',
  ]),
});
const library = z.strictObject({ presets: z.array(preset).max(40), runs: z.array(build).max(50) });
const byId = z.strictObject({ id });
export const inputs = {
  connection: z.strictObject({}),
  configure: connectionInput,
  catalog: z.strictObject({
    kind: z.enum(['product', 'project']),
    keyword: text.trim().max(80),
    offset: z.int().min(0).max(100000),
  }),
  describe: target,
  latest: target,
  review: draft,
  start: byId.extend({ confirmed: z.literal(true), previousChecked: z.literal(true).optional() }),
  follow: byId,
  log: z.strictObject({ target, job: text.min(1), number: z.int().positive() }),
  workloads: byId,
  library: z.strictObject({}),
  save: preset.partial({ id: true }),
  remove: byId,
};
const key = 'build-center.library.v1';
export function unresolved(runs: Build[], job: string, baseline: number | null) {
  return runs.filter((r) => r.job === job && r.baseline === baseline && (pending(r.state) || r.state === '待核对'));
}
// A worker is shared by the full page and the narrow panel. Serialize only local edits, never network calls.
export function createLibrary(work: Pick<WorkerAPI, 'storage' | 'host'>) {
  let tail: Promise<void> = Promise.resolve();
  async function currentValue() {
    ensure(work.host.has('storage.get'), '请允许构建中心使用插件私有存储。');
    return work.storage.get(key);
  }
  function parse(result: JSONValue): Library {
    if (result == null) return { presets: [], runs: [] };
    const data = library.safeParse(result);
    ensure(data.success, '本地流水线记录损坏，已保留原数据，未覆盖。');
    return data.data;
  }
  const read = async () => parse(await currentValue());
  function edit<T>(update: (current: Library) => T) {
    const task = tail.then(async () => {
      // Retry a local transformation after a concurrent panel/background write, never a remote request.
      for (let attempt = 0; attempt < 10; attempt++) {
        const previous = await currentValue();
        const current = parse(previous);
        const result = update(current);
        ensure(
          (work.storage.compareAndSet || work.host.has('storage.set')) && library.safeParse(current).success,
          '保存记录失败，请检查插件私有存储和参数。',
        );
        ensure(Buffer.byteLength(JSON.stringify(current)) < 240 * 1024, '本地记录容量已满，请减少已保存的流水线。');
        try {
          if (work.storage.compareAndSet) {
            if (!(await work.storage.compareAndSet(key, previous, current as JSONValue))) continue;
          } else await work.storage.set(key, current as JSONValue);
        } catch {
          throw new BuildError('未能保存本地记录，请检查插件存储权限。');
        }
        return result;
      }
      throw new BuildError('执行记录正在更新，请稍后重试。');
    });
    tail = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  return {
    read,
    async find(id: string) {
      const run = (await read()).runs.find((r) => r.id === id);
      ensure(run, '没有找到该执行记录，请刷新。');
      return run;
    },
    save(input: Omit<Preset, 'id'> & { id?: string }) {
      return edit(({ presets }) => {
        const item = { ...input, id: input.id ?? randomUUID() };
        const index = presets.findIndex((p) => p.id === item.id);
        ensure(!input.id || index !== -1, '该流水线已被删除，请另存。');
        ensure(!presets.some((p) => p.name === item.name && p.id !== item.id), '此名称已被使用。');
        ensure(index >= 0 || presets.length < 40, '最多保存 40 条常用流水线。');
        if (index >= 0) presets.splice(index, 1);
        presets.unshift(item);
        return item;
      });
    },
    remove(id: string) {
      return edit((data) => {
        data.presets = data.presets.filter((p) => p.id !== id);
        return true;
      });
    },
    put(run: Build, reserve?: { previous?: string[] }) {
      return edit(({ runs }) => {
        const index = runs.findIndex((r) => r.id === run.id);
        if (reserve) {
          ensure(
            !run.automationRun || !runs.some((r) => r.automationRun === run.automationRun),
            '该次自动化已经提交，未重复触发。',
          );
          for (const prior of unresolved(runs, run.job, run.baseline)) {
            ensure(
              !run.automationRun && reserve.previous?.includes(prior.id) && prior.started + 80_000 <= Date.now(),
              '同一流水线还有未确认的提交。请在 Jenkins 核对后，从构建中心重新预览。',
            );
            prior.state = '已核对';
            prior.note = '已人工核对该请求未执行，允许重新手动提交。';
            prior.remaining = null;
          }
        }
        if (index >= 0 && !pending(runs[index]!.state) && runs[index]!.state !== '待核对') return runs[index]!;
        if (index < 0) {
          if (runs.length >= 50) {
            const last = runs.findLastIndex((r) => !pending(r.state) && r.state !== '待核对');
            ensure(last >= 0, '请先核对未结束的构建。');
            runs.splice(last, 1);
          }
          runs.unshift(run);
        } else runs[index] = run;
        return run;
      });
    },
  };
}
