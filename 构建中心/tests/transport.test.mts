import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config, connect } from '../worker/mcp.ts';
import { localOps } from './server.mts';

test('仅读取启用的用户级 masterlink-ops 连接，支持 Codex 和 Pi，拒绝携带凭据的网址与非本机明文连接', async (t) => {
  const { env, configure, root, url } = await localOps(t);
  assert.equal((await config(root, env)).source, 'Codex');
  await configure('enabled=false');
  await assert.rejects(config(root, env), /启用/);
  async function pi(address: string) {
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        mcpServers: { 'masterlink-ops': { url: address, headers: { Authorization: 'Bearer test-only' } } },
      }),
    );
  }
  await pi(url);
  assert.equal((await config(root, env)).source, 'Pi');
  for (const wrong of [
    'https://user:pass@example.invalid/mcp',
    'http://example.invalid/mcp',
    'https://example.invalid/mcp?token=private',
    'file:///tmp',
  ]) {
    await pi(wrong);
    await assert.rejects(config(root, env), /HTTPS/);
  }
  await configure('disabled_tools=["trigger_build"]');
  assert.equal((await config(root, env)).allowed('trigger_build'), false);
});
test('SDK 收发本地 Streamable HTTP 会话、SSE 与 JSON，关闭会话，拦截回显的凭据', async (t) => {
  const { env, sessions, state } = await localOps(t);
  const old = process.env.CODEX_HOME;
  process.env.CODEX_HOME = env.CODEX_HOME;
  t.after(() => {
    if (old === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = old;
  });
  const connection = await connect(AbortSignal.timeout(12000));
  try {
    assert.equal(sessions.size, 1);
    assert.ok(Array.isArray((await connection.call('list_dev_jobs', {})).jobs));
    assert.equal((await connection.call('get_build_status', { job_name: 'dt_cps_mono' })).number, 287);
    state.overrides = { message: 'Bearer test-only' };
    await assert.rejects(connection.call('get_project', { short_name: 'wmzn' }), /已拦截/);
  } finally {
    await connection.close();
  }
  assert.equal(sessions.size, 0);
});
