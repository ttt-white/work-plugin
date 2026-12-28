import { randomUUID } from 'node:crypto';
import { z } from 'zod';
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
  ]),
});
const library = z.strictObject({ presets: z.array(preset).max(40), runs: z.array(build).max(50) });
const byId = z.strictObject({ id });
export const inputs = {
  catalog: z.strictObject({
    kind: z.enum(['product', 'project']),
    keyword: text.trim().max(80),
    offset: z.int().min(0).max(100000),
  }),
  describe: target,
  latest: target,
  review: draft,
  start: byId.extend({ confirmed: z.literal(true) }),
  follow: byId,
  log: z.strictObject({ target, job: text.min(1), number: z.int().positive() }),
  workloads: byId,
  library: z.strictObject({}),
  save: preset.partial({ id: true }),
  remove: byId,
};
const key = 'build-center.library.v1';
// A worker is shared by the full page and the narrow panel. Serialize only local edits, never network calls.
export function createLibrary(work: Pick<WorkerAPI, 'storage' | 'host'>) {
  let tail: Promise<void> = Promise.resolve();
  async function read(): Promise<Library> {
    ensure(work.host.has('storage.get'), '请允许构建中心使用插件私有存储。');
    const result = await work.storage.get(key);
    if (result == null) return { presets: [], runs: [] };
    const data = library.safeParse(result);
    ensure(data.success, '本地流水线记录损坏，已保留原数据，未覆盖。');
    return data.data;
  }
  function edit<T>(update: (current: Library) => T) {
    const task = tail.then(async () => {
      const current = await read();
      const result = update(current);
      ensure(
        work.host.has('storage.set') && library.safeParse(current).success,
        '保存记录失败，请检查插件私有存储和参数。',
      );
      ensure(Buffer.byteLength(JSON.stringify(current)) < 240 * 1024, '本地记录容量已满，请减少已保存的流水线。');
      try {
        await work.storage.set(key, current as JSONValue);
      } catch {
        throw new BuildError('未能保存本地记录，请检查插件存储权限。');
      }
      return result;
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
    put(run: Build) {
      return edit(({ runs }) => {
        const index = runs.findIndex((r) => r.id === run.id);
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
