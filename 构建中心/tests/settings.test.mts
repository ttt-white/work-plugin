import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { connectionKey } from '../shared/connection.ts';
import { createService } from '../worker/index.ts';
import { fixture, front } from './fixtures.mts';
import { localOps } from './server.mts';

const signal = () => AbortSignal.timeout(15000);
test('插件连接持久保存，返回脱敏信息，保留、清除和更换地址时正确处理授权', async () => {
  const { service, storage } = fixture();
  assert.deepEqual((await service('connection', {}, signal())).value, { mode: 'local', url: '', hasAuthorization: false });
  const input = { mode: 'plugin', url: 'https://example.invalid/mcp', authorization: 'Bearer settings-only' } as const;
  const saved = await service('configure', input, signal());
  assert.deepEqual(saved.value, { mode: 'plugin', url: input.url, hasAuthorization: true });
  assert.doesNotMatch(JSON.stringify(saved), /settings-only/);
  await service('configure', { mode: 'plugin', url: input.url }, signal());
  assert.equal((await storage.get(connectionKey) as { authorization: string }).authorization, input.authorization);
  await service('configure', { mode: 'plugin', url: input.url, clearAuthorization: true }, signal());
  assert.equal((await service('connection', {}, signal())).value?.hasAuthorization, false);
  await service('configure', input, signal());
  await service('configure', { mode: 'plugin', url: 'https://other.invalid/mcp' }, signal());
  assert.equal((await service('connection', {}, signal())).value?.hasAuthorization, false);
  assert.ok((await service('configure', { ...input, authorization: 'secret\r\ninjected' }, signal())).error);
  assert.equal((await service('configure', { mode: 'local' }, signal())).value?.mode, 'local');
  assert.doesNotMatch(JSON.stringify(await storage.get(connectionKey)), /settings-only/);
});
test('保存连接使旧的构建确认失效且不触发提交', async () => {
  const { service, state } = fixture();
  const ticket = (await service('review', front, signal())).value!;
  await service('configure', { mode: 'plugin', url: 'https://example.invalid/mcp' }, signal());
  assert.ok((await service('start', { id: ticket.id, confirmed: true }, signal())).error);
  assert.equal(state.triggered, false);
});
test('新 Worker 使用插件保存的 MCP 完成查询及后台自动化构建，凭据不进入结果和构建记录', async (t) => {
  const { url, calls } = await localOps(t);
  const { storage } = fixture();
  storage.compareAndSet = async (key, expected, value) => {
    if (!isDeepStrictEqual(await storage.get(key), expected)) return false;
    await storage.set(key, value);
    return true;
  };
  const work = { storage, host: { has: () => true, call: async () => { throw Error('unexpected host call'); } } };
  const first = createService(work);
  const saved = await first('configure', { mode: 'plugin', url, authorization: 'Bearer test-only' }, signal());
  assert.ok(saved.value?.hasAuthorization);
  const restarted = createService(work);
  const result = await restarted('catalog', { kind: 'product', keyword: '', offset: 0 }, signal());
  assert.equal(result.value?.source, '插件内配置');
  assert.ok(result.value?.items.length);
  const preview = await restarted.automation({ kind: 'preview', input: { mode: 'build', draft: front } }, { signal: signal() });
  assert.ok('plan' in preview && preview.plan);
  assert.doesNotMatch(JSON.stringify([result, preview, await storage.get('build-center.library.v1')]), /test-only/);
  assert.ok(calls.every((c) => !c.tool.startsWith('trigger')));
  const completed = await createService(work).automation({ kind: 'run', runId: 'plugin-run', plan: preview.plan }, { signal: signal() });
  assert.ok('ok' in completed && completed.ok, JSON.stringify(completed));
  assert.equal(calls.filter((c) => c.tool.startsWith('trigger')).length, 1);
  assert.doesNotMatch(JSON.stringify([completed, await storage.get('build-center.library.v1')]), /test-only/);
});
