import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { digestOf } from '../runner/archive.mjs';
import { target, verify } from '../runner/package.mjs';
import { retryRequest } from '../ui/planning.ts';
import { createClient, prepare, until } from './service.mjs';

// Test exactly the files in the release, including the Chinese .command filename,
// spaces in Application Support, Node executable permissions, and the fixed URL.
test('解压体验套件 · 无全局 Node 的示例启动、八项回归和单行复测', { timeout: 160000 }, async (t) => {
  assert.equal(target, 'darwin-arm64');
  const root = resolve(import.meta.dirname, '..'),
    release = join(root, 'dist/release');
  const { version } = JSON.parse(readFileSync(join(root, 'package.json')));
  const kit = 'test-web-' + version + '-macos-arm64.zip';
  const runtime = JSON.parse(readFileSync(join(release, 'runtime.json')));
  assert.match(runtime.pin, /^[a-f0-9]{64}$/);
  assert.equal(runtime.name, 'work-testing-' + target + '-' + runtime.pin.slice(0, 12) + '.zip');
  const home = mkdtempSync(join(tmpdir(), 'web-kit-'));
  const contents = join(home, '网页自动化测试体验套件');
  const env = { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: tmpdir() };
  const command = join(contents, '启动订单示例.command');
  const unpack = (zip, dir) => execFileSync('/usr/bin/ditto', ['-x', '-k', zip, dir]);
  try {
    execFileSync('/usr/bin/shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: release });
    unpack(join(release, kit), home);
    assert.equal(spawnSync(command, [], { env, encoding: 'utf8', timeout: 3000 }).status, 1);
    const resources = join(contents, 'Work Web Lab.app/Contents/Resources');
    const archive = join(resources, 'work-testing', runtime.name);
    assert.equal(digestOf(archive), runtime.sha256);
    const installed = join(
      home,
      'Library/Application Support/local.work.web-lab/plugins/testing-web/runtime',
      target,
      runtime.pin,
    );
    unpack(archive, installed);
    assert.equal(verify(installed, runtime.pin).web, true);
    const sample = join(contents, 'examples/orders.json');
    for (const f of ['orders.json', 'orders.mjs', 'orders.html'])
      assert.equal(digestOf(join(contents, 'examples', f)), digestOf(join(root, 'examples', f)));
    const text = readFileSync(sample, 'utf8'),
      example = JSON.parse(text);
    assert.equal(example.cases[0].url, 'http://127.0.0.1:4178/orders');
    const demo = spawn(command, [], { cwd: home, env });
    const stopped = once(demo, 'exit');
    let output = '',
      error = '';
    demo.stdout.setEncoding('utf8').on('data', (c) => (output += c));
    demo.stderr.setEncoding('utf8').on('data', (c) => (error += c));
    let session;
    try {
      await until(
        () => {
          if (demo.exitCode != null) throw Error(error || '订单示例启动失败');
          return output;
        },
        (value) => value.includes(example.cases[0].url),
        8000,
      );
      const duplicate = spawnSync(command, [], { env, encoding: 'utf8', timeout: 4000 });
      assert.equal(duplicate.status, 1);
      assert.match(duplicate.stderr, /4178 端口正在使用/);
      const local = await prepare(t, installed);
      session = await local.start({ PATH: env.PATH });
      const { client, save, run } = createClient(session.call);
      await save('import', { ids: [example.cases[0].id], text });
      const { suites } = await client.open();
      assert.equal(suites.length, 1);
      const first = await run({ suiteID: suites[0].id });
      assert.deepEqual(first.counts, { passed: 7, failed: 1 });
      const row = first.rows[first.firstFailed];
      assert.deepEqual(row.profile, example.suites[0].profiles[3]);
      const evidence = await client.call('replay.list', { runId: first.runId, rowId: row.rowId });
      assert.match(evidence.error, /02/);
      assert.ok(evidence.screenshot);
      demo.stdin.write('\n');
      await until(
        () => output,
        (s) => s.includes('已修复'),
        3000,
      );
      const retry = await run(retryRequest(first.runId, row));
      assert.equal(retry.total, 1);
      assert.equal(retry.parentId, first.runId);
      assert.equal(retry.rows[0].rowId, row.rowId);
      assert.deepEqual(retry.counts, { passed: 1 });
      assert.equal((await client.call('runs.get', { runId: first.runId })).counts.failed, 1);
      assert.equal(error, '');
      t.diagnostic('使用 ZIP 内的私有 Node 和运行程序，7 项通过、1 项按预期失败，回车后原行单独通过');
    } finally {
      if (demo.exitCode == null) demo.kill('SIGINT');
      await stopped;
      await session?.close();
    }
  } finally {
    if (existsSync(home)) rmSync(home, { recursive: true, force: true });
  }
});
