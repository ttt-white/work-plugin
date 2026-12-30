// Exercise the exact signed example bundle through Work's existing fixture
// assertions. Only start a new child process, never target an existing app.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const work = realpathSync(process.env.WORK_ROOT || join(root, '../../应用/chat'));
const app = join(root, '.artifacts/examples/本机测试示例.app');
if (process.platform !== 'darwin' || !existsSync(app)) throw Error('请在 macOS 中先执行 pnpm build:demo');
execFileSync('codesign', ['--verify', '--strict', '--deep', app]);
const dir = mkdtempSync(join(tmpdir(), 'desktop-demo-check-'));
try {
  const source = join(dir, 'demo.go');
  const file = join(work, 'internal/desktoptest/testdata/fixture/open_darwin.go');
  const overlay = join(dir, 'overlay.json');
  writeFileSync(overlay, JSON.stringify({ Replace: { [file]: source } }));
  writeFileSync(
    source,
    [
      'package fixture',
      'import ("bufio"; "context"; "os/exec"; "testing"; "time")',
      'func Open(t *testing.T, _ string) (string,int32) {',
      'ctx,cancel:=context.WithTimeout(t.Context(),24*time.Second); t.Cleanup(cancel)',
      'cmd:=exec.CommandContext(ctx,' + JSON.stringify(join(app, 'Contents/MacOS/DesktopExample')) + ')',
      'pipe,e:=cmd.StdoutPipe(); if e!=nil{t.Fatal(e)}',
      'if e:=cmd.Start();e!=nil{t.Fatal(e)}',
      't.Cleanup(func(){ _=cmd.Process.Kill(); _=cmd.Wait() })',
      'reader:=bufio.NewScanner(pipe);if !reader.Scan() || reader.Text()!="ready" {t.Fatal("demo not ready")}',
      'return "本机测试示例",int32(cmd.Process.Pid)',
      '}',
    ].join('\n'),
  );
  const log = execFileSync(
    'go',
    [
      'test',
      '-v',
      '-count=1',
      '-timeout=45s',
      '-overlay=' + overlay,
      '-run',
      '^TestDesktopApplicationFixture$',
      './internal/desktoptest',
    ],
    {
      cwd: work,
      env: { ...process.env, WORK_DESKTOP_TEST_FIXTURE: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  process.stdout.write(log);
  if (!log.includes('--- PASS: TestDesktopApplicationFixture (')) throw Error('本机示例未执行，请核对辅助功能授权');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
