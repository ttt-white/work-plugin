// Build a separate, local Work sidecar. No developer libraries, npm prefix,
// machine paths, cookies, project state, browser cache or model keys are copied.
import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { buildRunner, testRoot } from './build.mjs';
import { protocol } from '../ui/shared/contracts/runs.ts';
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const data = (value) => JSON.stringify(value, null, 2) + '\n';
const platform = process.platform === 'win32' ? 'windows' : process.platform;
const arch = process.arch === 'x64' ? 'amd64' : process.arch;
export const target = platform + '-' + arch;
export const outDir = resolve(import.meta.dirname, '../.artifacts/runtime', target);
const name = process.platform === 'win32' ? 'workrunner.exe' : 'workrunner';
function enumerate(dir) {
  const files = {};
  for (const path of readdirSync(dir, { recursive: true }).sort()) {
    const file = join(dir, path),
      stat = lstatSync(file);
    if (stat.isDirectory()) continue;
    assert.ok(stat.isFile(), '运行组件必须为普通文件 ' + path);
    if (path !== 'integrity.json') files[path.split(sep).join('/')] = sha(readFileSync(file));
  }
  return files;
}
export function verify(dir, expected) {
  const raw = readFileSync(join(dir, 'integrity.json'));
  assert.equal(sha(raw), expected, '运行清单校验失败');
  const meta = JSON.parse(raw);
  assert.equal(meta.protocol, protocol);
  assert.equal(meta.target, target);
  assert.ok(meta.files[name] && meta.files['runner/runtime/manifest.json']);
  assert.deepEqual(enumerate(dir), meta.files, '运行包不完整');
  return meta;
}
export async function packageRuntime({ out = outDir, offline = true, baseOnly = false, localOnly = false } = {}) {
  mkdirSync(out, { recursive: true });
  const lock = join(out, '.build');
  mkdirSync(lock);
  const temp = mkdtempSync(join(out, 'staging-'));
  try {
    const built = join(temp, name);
    buildRunner(built);
    const root = join(temp, 'runner');
    const { prepareRunner } = await import(pathToFileURL(join(testRoot, 'scripts/package-runner.mjs')).href);
    await prepareRunner(root);
    const m = json(join(root, 'runtime/manifest.json'));
    let nodeVersion = null;
    const tools = join(root, 'tools');
    if (!baseOnly && !localOnly) {
      mkdirSync(tools);
      const node = join(tools, process.platform === 'win32' ? 'node.exe' : 'node');
      const native = realpathSync(process.env.WORK_NODE_BINARY || process.execPath);
      copyFileSync(native, node);
      try {
        nodeVersion = execFileSync(node, ['--version'], {
          encoding: 'utf8',
          env: {
            PATH: tools,
            HOME: process.env.HOME,
            SystemRoot: process.env.SystemRoot,
          },
        })
          .trim()
          .replace(/^v/, '');
      } catch {
        throw Error(
          '请选择可独立分发的 Node.js 二进制（WORK_NODE_BINARY）和对应许可（WORK_NODE_LICENSE），不能复制依赖本机动态库的 Node',
        );
      }
      assert.ok(Number(nodeVersion.split('.')[0]) >= m.node, 'Node 低于最低版本');
      const license = [
        process.env.WORK_NODE_LICENSE,
        join(dirname(dirname(native)), 'LICENSE'),
        join(dirname(native), 'LICENSE'),
        join(dirname(dirname(native)), 'share/doc/node/LICENSE'),
      ].find((f) => f && existsSync(f));
      if (!license || !readFileSync(license, 'utf8').includes('Node.js'))
        throw Error('请用 WORK_NODE_LICENSE 指定与 Node.js 对应的许可文件');
      copyFileSync(license, join(tools, 'NODE-LICENSE.txt'));
      const pw = realpathSync(join(testRoot, 'node_modules/playwright'));
      for (const packageName of ['playwright', 'playwright-core']) {
        const dir = realpathSync(join(dirname(pw), packageName));
        assert.equal(json(join(dir, 'package.json')).version, m.playwright);
        cpSync(dir, join(tools, 'node_modules', packageName), {
          recursive: true,
          filter: (path) => !relative(dir, path).split(sep).includes('node_modules'),
        });
      }
      for (const part of ['base', 'midscene']) {
        const dest = join(tools, part);
        mkdirSync(dest);
        for (const f of ['package-lock.json', 'package.json']) copyFileSync(join(root, 'runtime', part, f), join(dest, f));
        execFileSync(
          'npm',
          [
            'ci',
            '--ignore-scripts',
            '--legacy-peer-deps',
            '--no-audit',
            '--no-fund',
            '--no-bin-links',
            '--omit=dev',
            ...(offline ? ['--offline'] : []),
          ],
          {
            cwd: dest,
            stdio: 'inherit',
            shell: process.platform === 'win32',
            env: {
              ...process.env,
              npm_config_registry: 'https://registry.npmjs.org/',
            },
          },
        );
      }
      for (const feature of ['base', 'playwright', 'midscene']) {
        execFileSync(
          node,
          ['--import=' + pathToFileURL(join(root, 'e2e/runtime-loader.mjs')).href, join(root, 'e2e/runtime-check.mjs'), feature],
          {
            cwd: root,
            env: {
              HOME: process.env.HOME,
              PATH: dirname(node),
              SystemRoot: process.env.SystemRoot,
              WB_BASE_ROOT: join(tools, 'base'),
              WB_SDK_ROOT: join(tools, 'midscene'),
              WB_PLAYWRIGHT_ROOT: join(tools, 'node_modules/playwright'),
            },
          },
        );
      }
    }
    const meta = {
      schema: 1,
      protocol,
      target,
      web: !baseOnly,
      credentials: 'local-files-v1',
      versions: { ...m, node: nodeVersion },
      files: enumerate(temp),
    };
    writeFileSync(join(temp, 'integrity.json'), data(meta));
    const active = sha(data(meta));
    verify(temp, active);
    const dest = join(out, active);
    if (!existsSync(dest)) renameSync(temp, dest);
    else verify(dest, active);
    const path = join(out, 'current.json');
    const old = existsSync(path) ? json(path) : {};
    const previous = old.active === active ? old.previous : old.active;
    writeFileSync(join(lock, 'next.json'), data({ schema: 1, protocol, target, active, previous }));
    renameSync(join(lock, 'next.json'), path);
    console.log('运行包校验通过', target, Object.keys(meta.files).length, '个文件', active.slice(0, 12));
    return { dest, active, previous };
  } finally {
    rmSync(temp, { recursive: true, force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const baseOnly = process.argv.includes('--base');
  await packageRuntime({
    offline: !process.argv.includes('--online'),
    baseOnly,
    localOnly: process.argv.includes('--local'),
    out: baseOnly ? resolve(outDir, '../../base', target) : outDir,
  });
}
