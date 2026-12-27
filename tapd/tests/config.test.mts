import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig } from '../worker/config.ts';

async function profile(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'tapd-profile-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const write = async (path: string, body: string) => {
    const file = join(home, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
  };
  const json = (entry: unknown) => JSON.stringify({ mcpServers: { 'mcp-server-tapd': entry } });
  return { home, write, json };
}
const env = { TAPD_ACCESS_TOKEN: 'placeholder-only' };
const launch = { command: 'uvx', args: ['mcp-server-tapd'], env };

test('enabled user MCP profiles take precedence and only TAPD settings are forwarded', async (t) => {
  const { home, write, json } = await profile(t);
  await write('.pi/agent/mcp.json', json(launch));
  await write(
    '.codex/config.toml',
    [
      '[mcp_servers.mcp-server-tapd]',
      'command="uvx"',
      'args=["mcp-server-tapd==8.0.81"]',
      '[mcp_servers.mcp-server-tapd.env]',
      'TAPD_ACCESS_TOKEN="placeholder-only"',
      'BOT_URL="ignored"',
      'UNRELATED_VALUE="ignored"',
    ].join('\n'),
  );
  const cfg = await loadConfig('auto', home, {});
  assert.equal(cfg.transport, 'stdio');
  assert.equal(cfg.source, 'codex');
  assert.equal(cfg.env.BOT_URL, undefined);
  assert.equal(cfg.env.UNRELATED_VALUE, undefined);
  assert.equal(cfg.env.TAPD_API_BASE_URL, 'https://api.tapd.cn');
  assert.equal(cfg.web, 'https://www.tapd.cn');
  await write('.config/tapd/mcp.json', json(launch));
  assert.equal((await loadConfig('auto', home, {})).source, 'file');
  assert.equal((await loadConfig('pi', home, {})).source, 'pi');
  assert.equal((await loadConfig('environment', home, env)).source, 'environment');
});

test('missing, disabled and unrelated servers are skipped, an explicit source is respected', async (t) => {
  const { home, write, json } = await profile(t);
  await write('.pi/agent/mcp.json', json({ ...launch, enabled: false }));
  await write('.config/tapd/mcp.json', JSON.stringify({ mcpServers: { unrelated: launch } }));
  await assert.rejects(loadConfig('auto', home, {}), /没有找到/);
  await assert.rejects(loadConfig('pi', home, env), /没有找到/);
  await assert.rejects(loadConfig('environment', home, {}), /缺少凭据/);
  assert.equal((await loadConfig('auto', home, env)).source, 'environment');
});

test('invalid settings give a readable hint without echoing config contents', async (t) => {
  const { home, write, json } = await profile(t);
  await write('.codex/config.toml', 'invalid=\n"placeholder-only"');
  await assert.rejects(
    loadConfig('codex', home, {}),
    (e) => e instanceof Error && e.message.includes('格式') && !e.message.includes('placeholder-only'),
  );
  for (const entry of [
    { ...launch, command: 'other' },
    { ...launch, args: ['other'] },
    { ...launch, command: './uvx' },
    { url: 'http://invalid.example/mcp' },
    { url: 'https://invalid.example/mcp?token=placeholder-only' },
    { url: 'https://user:placeholder-only@invalid.example/' },
    { type: 'sse', url: 'https://invalid.example/sse' },
  ]) {
    await write('.config/tapd/mcp.json', json(entry));
    await assert.rejects(
      loadConfig('file', home, {}),
      (e) => e instanceof Error && !e.message.includes('placeholder-only'),
    );
  }
});

test('Streamable HTTP is separate from the web origin and from local MCP environment credentials', async (t) => {
  const { home, write, json } = await profile(t);
  await write(
    '.config/tapd/mcp.json',
    json({ url: 'http://127.0.0.1:8000/mcp', env: { TAPD_BASE_URL: 'https://tapd.example/portal/' } }),
  );
  const cfg = await loadConfig('file', home, env);
  assert.equal(cfg.transport, 'Streamable HTTP');
  assert.equal(cfg.web, 'https://tapd.example/portal');
  assert.deepEqual(cfg.headers, {});
  await write(
    '.config/tapd/mcp.json',
    json({ url: 'https://tapd.example/mcp', headers: { Authorization: 'Bearer placeholder-only' } }),
  );
  const next = await loadConfig('file', home, {});
  assert.equal(next.transport, 'Streamable HTTP');
  assert.equal(next.headers.Authorization, 'Bearer placeholder-only');
});
