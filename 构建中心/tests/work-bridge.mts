import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { dir, inlineEntry } from './entry.mts';
import { extraJobs, front } from './fixtures.mts';

import { test } from 'node:test';
import { localOps } from './server.mts';
test('真实 Work 调度器在未打开面板时运行插件、跟踪回执、处理成功动作和重复投递', async (t) => {
  const { root, calls, sessions } = await localOps(t);
  const work = process.env.WORK_SOURCE || join(import.meta.dirname, '../../../应用/chat');
  const overlay = join(root, 'integration.json');
  await writeFile(
    overlay,
    JSON.stringify({
      Replace: {
        [join(work, 'internal/backend/local_pipeline_test.go')]: join(import.meta.dirname, 'automation.test.go.txt'),
      },
    }),
  );
  const { stdout } = await promisify(execFile)(
    'go',
    [
      'test',
      '-mod=readonly',
      '-overlay',
      overlay,
      '-count=1',
      '-run',
      '^TestBuildCenterBackgroundIntegration$',
      '-v',
      './internal/backend',
    ],
    {
      cwd: work,
      timeout: 120_000,
      env: {
        ...process.env,
        GOPROXY: 'off',
        BUILD_CENTER_FOLDER: dir,
        BUILD_CENTER_TEST_PROFILE: root,
        BUILD_CENTER_TEST_DRAFT: JSON.stringify({ mode: 'build', draft: front }),
      },
    },
  ).catch((e) => {
    throw Error(e.stdout || e.stderr || e.message);
  });
  assert.match(stdout, /--- PASS/);
  const triggers = calls.filter((c) => c.tool.startsWith('trigger_'));
  assert.equal(triggers.length, 2);
  for (const c of triggers)
    assert.deepEqual(c.args, {
      job_name: front.target.key,
      params: { BRANCH: '9.3.0.release', IMAGE_TAG: 'latest', cps_frontend: true },
    });
  assert.equal(sessions.size, 0);
});

test('Work 沙箱内预览构建记录', async () => {
  const work = process.env.WORK_SOURCE || join(import.meta.dirname, '../../../应用/chat');
  const { outputFiles } = await build({
    entryPoints: [join(work, 'src/chat/plugins/frame-shell.ts')],
    write: false,
    format: 'esm',
    bundle: true,
    platform: 'node',
    loader: { '.txt': 'text' },
  });
  const { frameHTML } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0]!.contents).toString('base64')
  );
  const html = frameHTML(await inlineEntry(), [], 'watch-test', 'page') as string;
  const browser = await chromium.launch();

  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent('<iframe sandbox="allow-scripts" style="width:900px;height:680px"></iframe>');
    await page.evaluate((html) => {
      window.addEventListener('message', (event) => {
        if (event.data?.nonce !== 'watch-test') return;
        const port = event.ports[0]!;
        port.onmessage = () => {
          throw Error('离线预览不应调用宿主');
        };
        port.postMessage({ event: 'hello', payload: { theme: { colorScheme: 'light', tokens: {} } } });
      });
      document.querySelector('iframe')!.srcdoc = html;
    }, html);
    const frame = page.frameLocator('iframe');
    await frame.getByRole('button', { name: '查看离线示例' }).click();
    assert.match(await frame.getByRole('textbox', { name: '任务草稿' }).inputValue(), /上次 #346/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Work 桥接真实沙箱、原生 Worker 和插件内配置的 Jenkins MCP，保存与构建只在隔离环境中执行', async (t) => {
  const { env, calls, sessions, state, url, configure } = await localOps(t);
  await configure('enabled=false');
  state.jobs.push(...extraJobs);
  const stored = new Map<string, unknown>();
  const work = process.env.WORK_SOURCE || join(import.meta.dirname, '../../../应用/chat');
  const bootstrap = await readFile(join(work, 'internal/backend/plugin/worker.mjs'), 'utf8');
  const { outputFiles } = await build({
    entryPoints: [join(work, 'src/chat/plugins/frame-shell.ts')],
    write: false,
    format: 'esm',
    bundle: true,
    platform: 'node',
    loader: { '.txt': 'text' },
  });
  const { frameHTML } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0]!.contents).toString('base64')
  );
  const html = frameHTML(
    await inlineEntry(),
    ['plugin.request', 'storage.get', 'storage.set'],
    'watch-test',
    'panel',
  ) as string;
  const browser = await chromium.launch();
  const worker = spawn(process.execPath, ['--input-type=module', '--eval', bootstrap], {
    cwd: dir,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const closed = once(worker, 'close');
  const output = createInterface({ input: worker.stdout });
  const pending = new Map<number, { resolve: (result: unknown) => void; reject: (e: Error) => void }>();
  let id = 0;
  const errors: string[] = [];
  const seen: string[] = [];
  function send(data: unknown) {
    worker.stdin.write(JSON.stringify(data) + '\n');
  }
  function request(method: string, params: object) {
    return new Promise<unknown>((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => reject(new Error('No Work reply for ' + method)), 7000);
      pending.set(key, {
        resolve: (out) => {
          clearTimeout(timer);
          resolve(out);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      send({ id: key, method, params });
    });
  }
  worker.stderr.on('data', () => errors.push('Worker printed to stderr'));
  output.on('line', (line) => {
    const data = JSON.parse(line);
    if (data.type === 'host' && data.method === 'storage.get')
      send({ type: 'answer', id: data.id, value: { value: stored.get(data.params.key) ?? null } });
    else if (data.type === 'host' && data.method === 'storage.set') {
      stored.set(data.params.key, data.params.value);
      send({ type: 'answer', id: data.id, value: { ok: true } });
    } else if (data.type === 'reply') {
      const target = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) target?.reject(new Error(data.error));
      else target?.resolve(data.value);
    } else errors.push('Unexpected message ' + data.type);
  });
  try {
    assert.deepEqual(
      await request('activate', {
        entry: 'worker.mjs',
        capabilities: ['storage:own', 'agent:launch'],
        methods: ['storage.get', 'storage.set'],
      }),
      [],
    );
    const page = await browser.newPage({ viewport: { width: 1100, height: 750 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    page.on('pageerror', (err) => errors.push(err.message));
    await page.exposeFunction('respond', async (method: string, params: { name: string; input: unknown }) => {
      assert.equal(method, 'plugin.request');
      seen.push(params.name);
      return request('panel.request', { ...params, panel: { id: 'builds', surface: 'panels' } });
    });
    await page.setContent(
      '<!doctype html><body style="min-height:1200px"><iframe title="构建中心" sandbox="allow-scripts" style="width:478px;height:630px"></iframe></body>',
    );
    await page.evaluate((html) => {
      window.addEventListener('message', (event) => {
        if (event.data?.protocol !== 'work.plugin.1' || event.data?.nonce !== 'watch-test') return;
        const port = event.ports[0]!;
        port.onmessage = async ({ data }) => {
          if (data.kind !== 'req') return;
          const bridge = (window as unknown as { respond: (method: string, params: unknown) => Promise<unknown> })
            .respond;
          const result = await bridge(data.method, data.params);
          port.postMessage({ kind: 'res', id: data.id, result });
        };
        port.postMessage({ event: 'hello', payload: { theme: { colorScheme: 'light', tokens: {} } } });
      });
      document.querySelector('iframe')!.srcdoc = html;
    }, html);
    const panel = page.frameLocator('iframe');
    const btn = (name: string) => panel.getByRole('button', { name, exact: true });
    await btn('Jenkins 连接设置').click();
    await panel.getByRole('combobox', { name: '配置来源' }).click();
    await panel.getByRole('option', { name: '插件内配置', exact: true }).click();
    await panel.getByRole('textbox', { name: 'MCP 地址' }).fill(url);
    await panel.getByLabel('Authorization（可选）', { exact: true }).fill('Bearer test-only');
    await btn('保存并重新连接').click();
    await panel.getByRole('checkbox', { name: '前端 Web' }).click();
    await btn('切换流水线').click();
    const list = panel.getByRole('region', { name: '流水线列表' });
    const fixed = panel.getByRole('textbox', { name: '搜索产品流水线' });
    const before = await fixed.boundingBox();
    await list.hover();
    await page.mouse.wheel(0, 3000);
    const child = await page
      .locator('iframe')
      .elementHandle()
      .then((el) => el.contentFrame());
    await child!.waitForFunction(() => {
      const el = document.querySelector('[aria-label="流水线列表"]')!;
      return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    });
    await page.mouse.wheel(0, 500);
    await page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
    assert.deepEqual(await fixed.boundingBox(), before);
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.equal(await child!.evaluate(() => scrollY), 0);
    await btn('返回详情').click();
    assert.ok(await panel.getByRole('checkbox', { name: '前端 Web' }).isChecked());
    await page.locator('iframe').evaluate((frame) => {
      frame.style.width = '1000px';
    });
    await btn('保存为常用').click();
    await btn('保存').click();
    await btn('编辑常用').waitFor();
    await btn('预览构建').click();
    await panel
      .getByRole('dialog')
      .getByText(/cps_frontend=true/)
      .waitFor();
    assert.equal(
      calls.some((c) => c.tool.startsWith('trigger')),
      false,
    );
    await btn('确认构建').click();
    await panel.getByRole('heading', { name: 'CPS 主线 #288' }).waitFor();
    await btn('查看日志').click();
    await panel.getByText(/TS2339/).waitFor();
    assert.equal(calls.filter((c) => c.tool === 'trigger_dev_build').length, 1);
    assert.ok(seen.includes('build.follow'));
    assert.doesNotMatch(JSON.stringify(stored.get('build-center.library.v1')), /TS2339|test-only|BEHIND_THE_SCENES/);
    assert.equal(sessions.size, 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    worker.stdin.end();
    await closed;
    assert.equal(worker.exitCode, 0);
  }
});
