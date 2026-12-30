// Optional integration for a Work build that also ships the web test runtime.
// Apply both patches only in a temporary tree. The user checkout stays intact.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const root = resolve(import.meta.dirname, '..');
// Go canonicalizes package directories on macOS, including /var -> /private/var.
const work = realpathSync(resolve(process.env.WORK_ROOT || join(root, '../../应用/chat')));
const web = resolve(process.env.WORK_WEB_DIR || join(root, '../网页自动化测试'));
const patch = join(web, '.artifacts/integration/work-web.patch');
const bins = join(web, '.artifacts/runtime');
const temp = mkdtempSync(join(tmpdir(), 'desktop-slot-'));
const read = (path) => readFileSync(path, 'utf8');
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};
function replace(text, match, str) {
  const next = text.replace(match, str);
  if (next === text) throw Error('共享运行接口已变化，请核对 ' + match);
  return next;
}
try {
  const files = [...read(patch).matchAll(/^diff --git a\/(\S+) b\/\1$/gm)].map((m) => m[1]);
  const stage = join(temp, 'combined');
  for (const path of files) {
    if (!/^(internal\/(backend|plugins)\/\w+\.go|src\/chat\/plugins\/[\w-]+\.tsx?)$/.test(path))
      throw Error('未知集成路径 ' + path);
    if (existsSync(join(work, path))) write(join(stage, path), read(join(work, path)));
  }
  execFileSync('git', ['apply', '--whitespace=nowarn', patch], { cwd: stage, stdio: 'inherit' });
  const Replace = {};
  for (const path of files.filter((p) => p.endsWith('.go'))) Replace[join(work, path)] = join(stage, path);
  const add = (name, fn, test = false) => {
    const path = 'internal/backend/' + name + '.go';
    const original = join(stage, path);
    if (!test && existsSync(original)) write(join(temp, 'old', path), read(original));
    const dest = join(temp, test ? 'test' : 'new', path);
    write(dest, fn(existsSync(original) ? read(original) : ''));
    execFileSync('gofmt', ['-w', dest]);
    Replace[join(work, path)] = dest;
  };
  add('plugin_service', (s) =>
    replace(
      s,
      'desktoptest.New(filepath.Join(s.root, "testing-desktop"), nil)',
      'desktoptest.New(filepath.Join(s.root, "testing-desktop"), s.webTests.desktopSlot)',
    ),
  );
  add('plugin_web_runtime', (s) => {
    s = replace(s, /done\s+chan error/, 'done chan struct{}\n localDesktop bool');
    s = replace(s, 'done := make(chan error, 1)', 'done := make(chan struct{})');
    s = replace(s, 'done <- cmd.Wait()', '_ = cmd.Wait(); close(done)');
    s = replace(
      s,
      'p.Kind = "web"',
      'if p.Kind != "desktop" || (p.Method != "internal.acquire" && p.Method != "internal.release") {p.Kind="web"}',
    );
    return replace(
      s,
      'if r.cmd == nil && !start {',
      'if r.cmd==nil && r.localDesktop {return nil,errors.New("本机测试正在运行，请在结束后重试")}\n if r.cmd == nil && !start {',
    );
  });
  add('plugin_desktop_slot', () => read(join(import.meta.dirname, 'desktop_slot.go')));
  add('plugin_desktop_slot_test', () => read(join(import.meta.dirname, 'desktop_slot_test.go')), true);
  const diff = spawnSync('git', ['diff', '--no-index', '--', 'old', 'new'], { cwd: temp, encoding: 'utf8' });
  if (diff.status !== 1) throw Error(diff.stderr);
  const slot = join(root, '.artifacts/integration/work-desktop-slot.patch');
  write(slot, diff.stdout.replaceAll(/([ab])\/(?:old|new)\//g, '$1/'));
  execFileSync('git', ['apply', '--check', slot], { cwd: stage });
  const overlay = join(temp, 'overlay.json');
  write(overlay, JSON.stringify({ Replace }));
  const log = execFileSync(
    'go',
    [
      'test',
      '-race',
      '-count=1',
      '-overlay=' + overlay,
      '-run',
      '^TestDesktop(SharedSlot|SandboxGrant|InstalledBundle)$',
      '-v',
      './internal/backend',
    ],
    {
      cwd: work,
      env: { ...process.env, WORK_DESKTOP_PLUGIN: join(root, 'dist'), WORK_DESKTOP_BINS: bins },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  process.stdout.write(log);
  for (const name of ['SharedSlot', 'SandboxGrant', 'InstalledBundle']) {
    if (!log.includes('--- PASS: TestDesktop' + name + ' (')) throw Error('未执行调度联调测试 TestDesktop' + name);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
