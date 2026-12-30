import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { sampleOps } from './fixtures.mts';

// Isolated loopback MCP. No user config, real Jenkins or real access token is used.
export async function localOps(t: TestContext, authorization: string | undefined = 'Bearer test-only') {
  const root = await mkdtemp(join(tmpdir(), 'build-center-test-'));
  const { state, calls, call } = sampleOps();
  const sessions = new Set<string>();
  let seq = 0;
  const server = createServer(async (req, res) => {
    if (req.url !== '/mcp' || req.headers.authorization !== (authorization || undefined)) {
      res.writeHead(401).end();
      return;
    }
    const session = String(req.headers['mcp-session-id']);
    if (req.method === 'GET') {
      res.writeHead(405).end();
      return;
    }
    if (req.method === 'DELETE') {
      sessions.delete(session);
      res.writeHead(204).end();
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    const { id, method, params } = JSON.parse(raw);
    const send = (result: unknown, stream = false) => {
      const data = JSON.stringify({ jsonrpc: '2.0', id, result });
      res.setHeader('content-type', stream ? 'text/event-stream' : 'application/json');
      res.end(stream ? 'event: message\ndata: ' + data + '\n\n' : data);
    };
    if (method === 'initialize') {
      const key = 'local-' + ++seq;
      sessions.add(key);
      res.setHeader('mcp-session-id', key);
      send({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'local-ops', version: '0.1.0' },
      });
      return;
    }
    if (!sessions.has(session)) {
      res.writeHead(400).end();
      return;
    }
    if (method === 'notifications/initialized') {
      res.writeHead(202).end();
      return;
    }
    if (method === 'tools/call') {
      const result = await call(params.name, params.arguments);
      send({ content: [{ type: 'text', text: JSON.stringify(result) }] }, params.name === 'list_dev_jobs');
      return;
    }
    res.writeHead(400).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port + '/mcp';
  const configure = async (extra = '') =>
    writeFile(
      join(root, 'config.toml'),
      [
        '[mcp_servers.masterlink-ops]',
        'url="' + url + '"',
        extra,
        '[mcp_servers.masterlink-ops.http_headers]',
        'Authorization="Bearer test-only"',
      ].join('\n'),
    );
  await configure();
  const env = { ...process.env, CODEX_HOME: root, PI_CODING_AGENT_DIR: root, HOME: root };
  return { state, calls, env, sessions, configure, url, root };
}
