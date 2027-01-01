// Optional macOS/Linux integration test. Use a Python environment with the
// official mcp-server-tapd package installed. All API responses are synthetic.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const pkg = resolve(process.env.TAPD_TEST_PACKAGE || 'dist');
const { activate } = await import(pathToFileURL(join(pkg, 'worker.mjs')));
const temp = await mkdtemp(join(tmpdir(), 'tapd-offline-'));
const methods = new Map();
const stop = activate({
  api: { protocol: 0, major: 0, minor: 1, patch: 0 },
  panels: { handle: (name, fn) => methods.set(name, fn) },
});
const call = (key, args) => methods.get('tapd.' + key)(args, { signal: AbortSignal.timeout(15000) });
const home = process.env.CODEX_HOME;
const log = () => readFile(join(temp, 'offline.log'), 'utf8');
const originalFetch = globalThis.fetch;
let identityRequests = 0;
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:1/users/info');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer placeholder-only');
    identityRequests++;
    return Response.json({ status: 1, data: { nick: '模拟用户' } });
  };
  process.env.CODEX_HOME = temp;
  const command = join(temp, 'mcp-server-tapd');
  await writeFile(command, await readFile(new URL('mock_tapd_stdio.py', import.meta.url)), { mode: 0o700 });
  await writeFile(
    join(temp, 'config.toml'),
    [
      '[mcp_servers.tapd]',
      'command=' + JSON.stringify(command),
      '[mcp_servers.tapd.env]',
      'TAPD_ACCESS_TOKEN="placeholder-only"',
      'TAPD_API_BASE_URL="http://127.0.0.1:1"',
      'TAPD_BASE_URL="http://127.0.0.1:1"',
    ].join('\n'),
  );
  const { session, source, transport, commentDisabledReason, relatedDisabledReason } = await call('connect', { source: 'codex' });
  assert.equal(source, 'codex');
  assert.equal(transport, 'stdio');
  assert.equal(commentDisabledReason, '');
  assert.equal(relatedDisabledReason, '');
  assert.equal(identityRequests, 1);
  assert.match(await log(), /GET \/users\/info\nGET \/workspaces\/get_workspace_info/);
  for (const kind of ['story', 'bug']) {
    const target = { id: '1168905005000000123', session, workspace: '68905005', kind };
    const before = await call('comments', { ...target, page: 1 });
    assert.equal(before.comments.length, 0);
    const msg = {
      ...target,
      confirm: true,
      submissionId: (kind === 'story' ? 'a' : 'b').repeat(32),
      text: '换行\n<标签>& **示例**',
    };
    const out = await call('addComment', msg);
    assert.equal(out.status, 'posted', out.message);
    assert.equal(out.comment.author, '模拟用户');
    assert.equal(out.comment.blocks[0].value, msg.text);
    const after = await call('comments', { ...target, page: 1 });
    assert.deepEqual(after.comments, [out.comment]);
    const cached = await call('comments', { ...target, page: 1 });
    assert.deepEqual(cached, after);
    await assert.rejects(call('addComment', msg), /已处理/);
    console.log(kind, '· mock POST, readback, cached reopen, replay suppression passed');
  }
  const history = (await log()).trim().split('\n');
  assert.equal(history.filter((m) => m === 'POST /comments').length, 2);
  assert.equal(history.filter((m) => m === 'GET /comments').length, 4);
} finally {
  globalThis.fetch = originalFetch;
  await stop();
  if (home === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = home;
  await rm(temp, { recursive: true, force: true });
}
