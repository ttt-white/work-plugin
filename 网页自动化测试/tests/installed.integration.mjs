import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream, readFileSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { outDir, target, verify } from '../runner/package.mjs';
import { prepare, createClient, makeScope, until } from './service.mjs';
import { orders } from '../examples/orders.mjs';
import { orderExample } from '../ui/model.ts';

// Serve the exact installed browser revisions to a fresh, temporary cache.
// The loopback mirror is selected by this child process's environment only.
test('已打包运行程序 · 空浏览器目录、私有组件安装中断和重试、首跑和重启', { timeout: 160000 }, async (t) => {
  assert.equal(target, 'darwin-arm64');
  const { active } = JSON.parse(readFileSync(join(outDir, 'current.json'), 'utf8'));
  const bundle = join(outDir, active);
  assert.ok(verify(bundle, active).web);
  const env = await prepare(t, bundle),
    cache = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), 'Library/Caches/ms-playwright');
  const { browsers } = JSON.parse(readFileSync(join(env.root, 'tools/node_modules/playwright-core/browsers.json'), 'utf8'));
  const assets = new Map();
  for (const name of ['ffmpeg', 'chromium-headless-shell']) {
    const { revision, browserVersion } = browsers.find((b) => b.name === name);
    const dir = join(cache, name.replaceAll('-', '_') + '-' + revision);
    const zip = join(env.home, name + '.zip');
    execFileSync(
      '/usr/bin/zip',
      ['-X', '-q', '-r', '-1', zip, '.', '-x', 'DEPENDENCIES_VALIDATED', 'INSTALLATION_COMPLETE', '.DS_Store'],
      { cwd: dir },
    );
    assets.set(name, { revision: name === 'ffmpeg' ? revision : browserVersion, zip });
  }
  const requests = [];
  let pause = true;
  const mirror = createServer((req, res) => {
    const name = req.url.includes('ffmpeg') ? 'ffmpeg' : 'chromium-headless-shell';
    const { zip, revision } = assets.get(name);
    if (!req.url.includes('/' + revision + '/')) {
      res.writeHead(404);
      res.end();
      return;
    }
    requests.push(name);
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': statSync(zip).size });
    if (pause) {
      res.flushHeaders();
      return;
    }
    const stream = createReadStream(zip);
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
  mirror.listen(0, '127.0.0.1');
  await once(mirror, 'listening');
  t.after(() => {
    mirror.closeAllConnections();
    mirror.close();
  });
  const site = await orders();
  site.fix();
  t.after(() => site.close());
  const directory = join(env.home, 'isolated-browsers');
  assert.equal(existsSync(directory), false);
  const settings = {
    PATH: '/usr/bin:/bin',
    PLAYWRIGHT_BROWSERS_PATH: directory,
    PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:' + mirror.address().port,
    PLAYWRIGHT_SKIP_BROWSER_GC: '1',
  };
  const first = await env.start(settings);
  const { call } = first;
  const status = () => call('testing.runtime.status');
  const start = (component) => call('testing.runtime.ensure', { component }, { Approved: true });
  const end = async (job) => {
    assert.equal(job.status, 'running');
    return until(
      () => call('testing.runtime.progress', { id: job.id }),
      (j) => j.status !== 'running',
      65000,
    );
  };
  const before = await status();
  assert.equal(before.tools, true);
  assert.equal(before.browsers.ffmpeg, false);
  assert.equal(before.browsers['chromium-headless-shell'], false);
  const proposed = await call('testing.runtime.ensure', { component: 'ffmpeg' });
  assert.ok(proposed.approval);
  assert.deepEqual(requests, []);
  const job = await start('ffmpeg');
  await until(
    () => requests.length,
    (x) => x > 0,
    13000,
  );
  await assert.rejects(
    call('testing.runtime.ensure', { component: 'ffmpeg' }, { Approved: true, Scope: makeScope() }),
    /正在安装|占用|BUSY/,
  );
  await call('testing.runtime.cancel', { id: job.id });
  const cancelled = await end(job);
  assert.equal(cancelled.status, 'canceled');
  pause = false;
  for (const name of ['ffmpeg', 'chromium-headless-shell']) {
    const result = await end(await start(name));
    assert.equal(result.status, 'done', JSON.stringify({ result, requests }));
    assert.equal((await status()).browsers[name], true);
  }
  const api = createClient(call);
  const library = await api.client.open();
  const example = { ...orderExample(library.projects[0]?.id), url: site.url };
  const row = await api.save('save', { case: example });
  const run = await api.run({ browser: 'headless', caseIDs: [row.id], workers: 1 });
  assert.deepEqual(run.counts, { passed: 2 });
  await first.close();
  const next = await env.start(settings);
  assert.equal((await next.call('testing.runtime.status')).browsers['chromium-headless-shell'], true);
  assert.equal((await next.call('testing.runs.get', { runId: run.runId })).status, 'passed');
  assert.equal(site.log.length, 2);
  t.diagnostic('私有 Node 与 Playwright、FFmpeg 中断重试、Chromium 无头首跑成功，仅本地镜像请求 ' + requests.join('、'));
});
