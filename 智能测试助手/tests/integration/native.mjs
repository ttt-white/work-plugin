// These tests use only the built plugin, a disposable project, and loopback
// servers. Run with pnpm test:native after building the plugin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { activate } from '../../dist/worker.mjs';
import { digest, engine, startInstall } from '../../dist/native/runtime.mjs';
import { Playback } from '../../dist/native/video.mjs';
import { localSite } from './local-site.mjs';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '../..');
const artifacts = resolve(root, '../.artifacts');
const fresh = (t) => {
  mkdirSync(artifacts, { recursive: true });
  const path = mkdtempSync(join(artifacts, 'trial-native-'));
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 4 }));
  return path;
};
const requestId = () => randomBytes(16).toString('hex');
function setup(dir) {
  const handlers = new Map();
  const destination = join(dir, 'exports');
  mkdirSync(destination, { recursive: true });
  const state = { workspaceId: 'example', destination, allowed: true };
  const panel = { id: 'trial', view: 'page', windowId: 1 };
  activate({
    service: {
      dataDirectory: dir,
      status: (handler) => { state.status = handler; },
      onDrain: (handler) => { state.drain = handler; },
    },
    grantedCapabilities: ['storage:own', 'workspace:read', 'agent:launch'],
    panels: { handle: (name, handler) => handlers.set(name, handler) },
    host: { async call(name) {
      if (name === 'workspace.readContext') return { workspaceId: state.workspaceId };
      if (name === 'directory.list') return [{ id: 'out', path: destination, available: state.allowed }];
      if (name === 'execution.catalog') return { models: [] };
      assert.fail(name);
    } },
  });
  state.call = (name, input, view, signal = new AbortController().signal) =>
    handlers.get('trial.' + name)(input, { panel: { ...panel, ...view }, signal });
  return state;
}

// Use an isolated local mirror. Each archive contains a placeholder executable
// at the exact relative path expected by this locked Playwright release. The
// real installation CLI and downloader run without touching the user's cache.
test('普通/无头 Chromium 都包含录制能力，部分缺失时同一操作可修复', async (t) => {
  // Playwright captures its cache location on the first require. Run this
  // isolated mirror in a child so later real-browser tests use their own cache.
  if (process.env.TRIAL_NATIVE_INSTALL_CHILD !== '1') {
    execFileSync(process.execPath,['--test','--test-name-pattern','^普通/无头 Chromium',import.meta.filename],{
      cwd:root,env:{ ...process.env,NODE_TEST_CONTEXT:undefined,TRIAL_NATIVE_INSTALL_CHILD:'1' },stdio:'inherit',
    });
    return;
  }
  const dir = fresh(t);
  const cache = join(dir, 'browsers');
  const { yazl } = require('playwright-core/lib/utilsBundle');
  const changes = { PLAYWRIGHT_BROWSERS_PATH: cache, PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: '1',
    TMPDIR: dir, TEMP: dir, TMP: dir, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  const urls = [];
  const zip = new yazl.ZipFile();
  const body = buffer(zip.outputStream);
  const server = createServer(async (req, res) => {
    urls.push(req.url);
    const bytes = await body;
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': bytes.length });
    res.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  changes.PLAYWRIGHT_DOWNLOAD_HOST = changes.PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST = origin;
  for (const [key, value] of Object.entries(changes)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const runtime = engine({ home:join(dir,'runtime'), discover:false, paths:{ playwright:root } });
  assert.equal(typeof runtime.require('playwright/test').expect, 'function');
  const { registry, registryDirectory } = runtime.require('playwright-core/lib/coreBundle').registry;
  assert.equal(registryDirectory, cache);
  const shell = 'chromium-headless-shell';
  for (const name of ['chromium', shell, 'ffmpeg', ...(process.platform === 'win32' ? ['winldd'] : [])]) {
    const exe = registry.findExecutable(name);
    const file = exe.executablePath();
    assert.ok(file.startsWith(cache + sep));
    zip.addBuffer(Buffer.from('placeholder'), relative(exe.directory, file).split(sep).join('/'), { mode: 0o755 });
  }
  zip.end();
  const cli = join(dirname(require.resolve('playwright-core/package.json')), 'cli.js');
  for (const args of [[], ['--only-shell']]) {
    const plan = execFileSync(process.execPath, [cli, 'install', 'chromium', ...args, '--dry-run'], { cwd: dir, encoding: 'utf8' });
    assert.match(plan, /playwright ffmpeg /i);
    assert.match(plan, /playwright chromium-headless-shell /i);
    assert.equal(/playwright chromium /i.test(plan), !args.length);
  }
  assert.equal(runtime.status().browsers.recording, false);
  await assert.rejects(runtime.prepare('ffmpeg', {}, new AbortController().signal), /Chromium/);
  const prepare = async (component) => {
    const task = startInstall(runtime, component, () => {});
    await task.finished;
    assert.equal(task.job.status, 'done', JSON.stringify(task.job));
    assert.doesNotMatch(JSON.stringify(task.job), /ffmpeg/i);
    assert.equal(task.job.progress, 100);
  };
  await prepare(shell);
  assert.equal(runtime.status().browsers.chromium, false);
  assert.equal(runtime.status().browsers.recording, true);
  assert.ok(urls.some((url) => /ffmpeg/.test(url)));
  const saved = runtime.decoder();
  rmSync(saved);
  assert.equal(runtime.status().browsers.recording, false);
  assert.equal(runtime.executable('headless', 'off'), registry.findExecutable(shell).executablePath());
  assert.throws(() => runtime.executable('headless', 'failed'), /准备 Chromium/);
  const playback = new Playback(saved);
  t.after(() => playback.dispose());
  await assert.rejects(playback.read('viewer', join(dir, 'recording.webm'), 800, { offsetMs: 0 }), (error) => {
    assert.match(error.message, /准备 Chromium/);
    assert.doesNotMatch(error.message, /ffmpeg/i);
    return true;
  });
  // A leftover INSTALLATION_COMPLETE marker must not defeat repair.
  const beforeRepair = urls.length;
  await prepare(shell);
  assert.equal(urls.slice(beforeRepair).filter((url) => /chromium|chrome-headless/.test(url)).length, 0);
  assert.equal(urls.slice(beforeRepair).filter((url) => /ffmpeg/.test(url)).length, 1);
  assert.equal(runtime.status().browsers.recording, true);
  rmSync(dirname(saved), { recursive: true });
  await prepare('chromium');
  assert.equal(runtime.status().browsers.chromium, true);
  assert.equal(runtime.status().browsers.recording, true);
  assert.equal(urls.filter((url) => /ffmpeg/.test(url)).length, 3);
});

test('外部浏览器真实试跑、回放、复跑、录屏保留策略和项目隔离', { timeout: 90000 }, async (t) => {
  const dir = fresh(t);
  const fixture = {};
  const { web, origin, counts } = await localSite(fixture);
  t.after(() => web.close());
  const host = setup(dir);
  const { call } = host;
  t.after(() => host.drain());
  const side = { view: 'panel' };
  const workspaceId = host.workspaceId;
  const projectDir = join(dir, 'projects', digest(workspaceId));
  const runDir = (runId) => join(projectDir, 'runs', runId);
  const options = { url: origin + '/', steps: '在待办事项中添加「准备周报」，按回车提交。', expected: '待办列表中出现「准备周报」' };
  const browser = process.env.TRIAL_TEST_HEADED === '1' ? 'headed' : 'headless';
  const request = (trial = options, screenshotPolicy) => ({ trial, workers: 1, browser, environmentID: 'original',
    ...(screenshotPolicy === undefined ? {} : { screenshotPolicy }) });
  const preview = (task) => call('runs.preview', { request: task });
  const update = async (name, values) => {
    const { revision } = await call('assets.list');
    await call(name, { ...values, revision });
  };
  const policy = (video) => update('video.set', { video });
  const run = async (task, beforeWait) => {
    const { previewId, screenshotPolicy, plan } = await preview(task);
    assert.equal(screenshotPolicy, task.screenshotPolicy ?? 'all');
    assert.equal(plan.screenshotPolicy, screenshotPolicy);
    const id = requestId();
    const launch = { previewId, requestId: id };
    await assert.rejects(call('runs.start', launch, side), /整页/);
    await assert.rejects(call('runs.start', launch, { windowId: 2 }), /失效/);
    const started = await call('runs.start', launch);
    assert.deepEqual(await call('runs.start', launch), started);
    assert.equal((await call('runs.get', { requestId: id }, side)).runId, started.runId);
    assert.equal((await host.status()).active, 1);
    await beforeWait?.(started);
    for (let i = 0; i < 600; i++) {
      const result = await call('runs.get', started);
      if (!['running', 'stopping'].includes(result.status)) {
        assert.equal(result.screenshotPolicy, screenshotPolicy);
        assert.equal((await host.status()).active, 0);
        const names = readdirSync(runDir(started.runId));
        assert.ok(!names.includes('work') && !names.includes('capture'));
        assert.equal(names.includes('recording.webm'), result.rows[0].hasVideo);
        return result;
      }
      await delay(50);
    }
    assert.fail('browser task failed to settle');
  };
  const ref = (r) => ({ runId: r.runId, rowId: r.rows[0].rowId });
  assert.equal((await call('runtime.status')).browsers.recording, true);
  const library = await call('assets.list');
  assert.equal(library.video, 'off');
  await assert.rejects(call('video.set', { video: 'all', revision: library.revision }, side), /整页/);
  await assert.rejects(preview(request()), /模型/);
  await update('models.custom', { baseURL: origin + '/v1', model: 'deepseek-flash', key: 'local-fixture-only' });
  assert.doesNotMatch(JSON.stringify(await call('assets.list')), /local-fixture-only/);
  assert.doesNotMatch(readFileSync(join(projectDir, 'library.json'), 'utf8'), /local-fixture-only/);
  const old = await preview(request());
  await policy('all');
  await assert.rejects(call('runs.start', { previewId: old.previewId, requestId: requestId() }), /失效/);
  assert.equal(counts.visits + counts.model, 0);
  const ai = await run(request());
  assert.equal(ai.status, 'passed', ai.error);
  assert.equal(counts.visits, 1);
  assert.equal(counts.added, 1);
  assert.equal(counts.model, 4);
  assert.ok(ai.rows[0].hasVideo);
  const aiRef = ref(ai);
  const steps = await call('replay.list', aiRef);
  assert.ok(steps.videoStarted && steps.items.some((item) => item.title === '输入文字'));
  assert.ok(steps.items.every((item) => item.image));
  const { data } = await call('replay.image', { ...aiRef, seq: 1, offset: 0 });
  assert.equal(Buffer.from(data, 'base64').readUInt16BE(), 0xffd8);
  const { script } = await call('drafts.generated', aiRef);
  assert.match(script, /\.fill\("准备周报"\)/);
  const source = { ...options, trialRunID: ai.runId };
  const verify = script.split('// 预期')[0] + 'await expect(page.getByText("准备周报")).toBeVisible()';
  await assert.rejects(preview(request({ ...source, script: 'await page.title()' })), /断言/);
  await assert.rejects(preview(request({ ...source, url: origin + '/mismatch', script: verify })), /相同任务/);
  const read = await call('video.read', { ...aiRef, offsetMs: 0 });
  assert.ok(read.total > 0 && read.parts.length > 0 && !read.done);
  assert.equal(read.parts[0].time, 0);
  const offsetMs = Math.floor(read.total / 2);
  const seek = await call('video.read', { ...aiRef, offsetMs });
  assert.equal(seek.parts[0].time, offsetMs);
  assert.notEqual(seek.token, read.token);
  await call('video.close', { token: seek.token });
  await assert.rejects(call('video.read', { ...aiRef, token: seek.token }), /中断/);
  await assert.rejects(call('video.read', { ...aiRef, token: read.token }, { windowId: 3 }), /中断/);
  await call('video.close', { token: read.token });
  const dest = { ...aiRef, directoryId: 'out' };
  host.allowed = false;
  await assert.rejects(call('video.export', dest), /导出目录/);
  host.allowed = true;
  const file = await call('video.export', dest);
  assert.equal(file.saved, true);
  assert.deepEqual(readFileSync(join(host.destination, file.name)), readFileSync(join(runDir(ai.runId), 'recording.webm')));
  await assert.rejects(call('video.export', dest), /同名文件/);
  await assert.rejects(call('assets.export', { name: '../escape.yaml', text: 'test', directoryId: 'out' }), /文件名无效/);
  await call('assets.export', { name: '一.spec.ts', text: verify, directoryId: 'out' });
  assert.equal(readFileSync(join(host.destination, '一.spec.ts'), 'utf8'), verify);
  host.workspaceId = 'elsewhere';
  assert.equal((await call('assets.list')).video, 'off');
  assert.equal((await call('reports.list')).total, 0);
  await assert.rejects(call('runs.get', aiRef), /本项目/);
  await assert.rejects(call('video.read', { ...aiRef, offsetMs: 0 }), /本项目/);
  await assert.rejects(call('assets.list', { workspaceId }), /项目已变更/);
  host.workspaceId = workspaceId;

  await policy('failed');
  const pass = await run(request({ ...source, script: verify }));
  assert.equal(pass.status, 'passed', pass.error);
  assert.equal(pass.rows[0].hasVideo, false);
  await assert.rejects(call('video.read', { ...ref(pass), offsetMs: 0 }), /未保留录屏/);
  // Force large frames that cross message boundaries, then fail a real assertion.
  const paint = [
    'await page.evaluate(() => {',
    '  const canvas = document.createElement("canvas");',
    '  canvas.width = 1920; canvas.height = 1080;',
    '  const ctx = canvas.getContext("2d");',
    '  const pixels = ctx.createImageData(1920,1080);',
    '  for (let i=0; i<pixels.data.length; i+=4) { pixels.data[i] = Math.random()*255; pixels.data[i+1] = Math.random()*255; pixels.data[i+3] = 255; }',
    '  ctx.putImageData(pixels,0,0);',
    '  canvas.style.cssText = "position:fixed;inset:0;z-index:200";',
    '  document.body.append(canvas);',
    '})',
    'await page.waitForTimeout(500)',
    'expect(false).toBe(true)',
  ].join('\n');
  const fail = await run(request({ ...source, script: paint }));
  assert.equal(fail.status, 'failed');
  assert.ok(fail.rows[0].hasVideo);
  let token, partial = '', split = false, frames = 0;
  while (true) {
    const batch = await call('video.read', { ...ref(fail), token, offsetMs: 0 });
    token = batch.token;
    for (const part of batch.parts) {
      partial += part.data;
      if (!part.complete) { split = true; assert.ok(!part.data.includes('=')); continue; }
      const png = Buffer.from(partial, 'base64');
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(png.subarray(-8, -4).toString(), 'IEND');
      assert.equal(png.readUInt32BE(16), 1024);
      partial = '';
      frames++;
    }
    if (batch.done) break;
  }
  assert.ok(split && frames > 4 && !partial);
  await policy('off');
  const off = await run(request({ ...source, script: 'expect(true).toBe(false)' }));
  assert.equal(off.status, 'failed');
  assert.equal(off.rows[0].hasVideo, false);
  for (const video of ['all', 'failed']) {
    await policy(video);
    const cancel = await run(request({ ...source, script: 'await page.waitForTimeout(10000); expect(true).toBe(true)' }),
      async (started) => {
        for (let i = 0; i < 200; i++) {
          const current = await call('runs.get', started, side);
          if (current.last === '执行已审阅的 Playwright 脚本') {
            await delay(250);
            await call('runs.stop', started, side);
            return;
          }
          await delay(50);
        }
        assert.fail('script did not start');
      });
    assert.equal(cancel.status, 'canceled');
    assert.equal(cancel.rows[0].hasVideo, video === 'all');
  }
  for (const video of ['off', 'all']) {
    await policy(video);
    for (const failed of [false, true]) {
      const result = await run(request({ ...source, script:'await page.waitForTimeout(300); expect(true).toBe(' + !failed + ')' }, 'failure'));
      assert.equal(result.status, failed ? 'failed' : 'passed', result.error);
      assert.equal(result.rows[0].hasVideo, video === 'all');
      const replay = await call('replay.list', ref(result));
      const images = replay.items.filter((item) => item.image);
      assert.deepEqual(images.map((item) => item.status), failed ? ['failed'] : []);
      assert.equal(readdirSync(runDir(result.runId)).filter((name) => /^\d+\.jpg$/.test(name)).length, failed ? 1 : 0);
      await assert.rejects(call('replay.image', { ...ref(result), seq:1, offset:0 }), /截图不可用/);
      if (failed) {
        const image = await call('replay.image', { ...ref(result), seq:images[0].seq, offset:0 });
        assert.equal(Buffer.from(image.data, 'base64').readUInt16BE(), 0xffd8);
      }
    }
  }
  await policy('off');
  for (const failed of [false, true]) {
    counts.plans = counts.added = 0;
    fixture.failAssertion = failed;
    const result = await run(request(options, 'failure'));
    assert.equal(result.status, failed ? 'failed' : 'passed', result.error);
    assert.equal(result.rows[0].hasVideo, false);
    const replay = await call('replay.list', ref(result));
    assert.ok(replay.items.some((item) => item.title === '输入文字'));
    assert.deepEqual(replay.items.filter((item) => item.image).map((item) => item.status), failed ? ['failed'] : []);
    assert.equal(readdirSync(runDir(result.runId)).filter((name) => /^\d+\.jpg$/.test(name)).length, failed ? 1 : 0);
  }
  assert.equal(counts.model, 12);
  assert.equal((await call('reports.list')).total, 12);
  await host.drain();
  const resumed = setup(dir);
  t.after(() => resumed.drain());
  assert.equal((await resumed.call('assets.list')).selected, '');
  assert.equal((await resumed.call('reports.list')).total, 12);
  assert.equal((await resumed.call('runs.get', aiRef)).rows[0].hasVideo, true);
});
