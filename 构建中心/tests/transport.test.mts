import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config, connect } from '../worker/mcp.ts';
import { localOps } from './server.mts';

test('本机模式读取启用的用户级 Jenkins MCP 连接并兼容旧名，拒绝不安全的网址', async (t) => {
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
  await writeFile(join(root, 'config.toml'), '[mcp_servers.jenkins]\nurl="' + url + '"\nhttp_headers={Authorization="Bearer test-only"}');
  assert.equal((await config(root, env)).source, 'Codex');
});
test('插件内配置绕过损坏的本机配置，支持可选授权并校验地址与授权格式', async (t) => {
  const { env, root, url } = await localOps(t);
  await writeFile(join(root, 'config.toml'), 'invalid [');
  const plugin = { mode: 'plugin', url, authorization: 'Bearer test-only' } as const;
  assert.equal((await config(root, env, plugin)).source, '插件内配置');
  assert.equal((await config(root, env, { ...plugin, authorization: '' })).auth, '');
  for (const address of ['https://user:pass@example.invalid/mcp', 'http://example.invalid/mcp', 'https://example.invalid/mcp?token=private']) {
    await assert.rejects(config(root, env, { ...plugin, url: address }), /HTTPS/);
  }
  await assert.rejects(config(root, env, { ...plugin, authorization: 'Bearer test\r\nInjected: x' }), /授权值/);
  const connection = await connect(AbortSignal.timeout(12000), plugin);
  try { assert.ok(Array.isArray((await connection.call('list_dev_jobs', {})).jobs)); }
  finally { await connection.close(); }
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
test('插件连接允许无需授权的 MCP 服务，不发送空 Authorization 请求头', async (t) => {
  const { url, sessions } = await localOps(t, '');
  const connection = await connect(AbortSignal.timeout(12000), { mode: 'plugin', url, authorization: '' });
  try { assert.ok(Array.isArray((await connection.call('list_dev_jobs', {})).jobs)); }
  finally { await connection.close(); }
  assert.equal(sessions.size, 0);
});
