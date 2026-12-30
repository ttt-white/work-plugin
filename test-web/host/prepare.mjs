// Materialise a reviewable patch and compile it using Go overlays and a temporary
// copy of the Work frontend. Never rewrite the developer's Work checkout.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  realpathSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { outDir, target, verify } from '../runner/package.mjs';
import { runtimeArchive } from '../runner/archive.mjs';
import { testRoot } from '../runner/build.mjs';
import { goTest } from './go-test.mjs';
import { buildWebVariant } from './variant.mjs';
import { prepareSharedHost } from './shared.mjs';
export { buildWebVariant };
const root = resolve(import.meta.dirname, '..');
const source = resolve(process.env.WORK_ROOT || join(root, '../../应用/chat'));
export const workRoot = existsSync(source) ? realpathSync(source) : source;
const out = join(root, 'dist/integration');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
function replace(text, from, to) {
  const next = text.replace(from, to);
  if (next === text) throw Error('Work 接口已变化，请核对 ' + String(from).slice(0, 160));
  return next;
}
function put(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}
export function prepareHost({ check = true } = {}) {
  if (readFileSync(join(workRoot, 'internal/backend/plugin_web_bridge.go'), 'utf8').includes('func trialMethodsFor')) {
    return prepareSharedHost(workRoot, { check, install: process.argv.includes('--install') });
  }
  const marker = json(join(outDir, 'current.json'));
  if (marker.target !== target) throw Error('请先构建当前平台的运行包');
  const pins = [marker.active, marker.previous].filter(Boolean);
  for (const hash of pins) verify(join(outDir, hash), hash);
  const pkg = buildWebVariant();
  const archive = runtimeArchive();
  const location = process.env.WORK_WEB_RELEASE_URL || '';
  if (location) {
    const u = new URL(location);
    if (u.protocol !== 'https:' || u.search || u.hash || u.username || u.password || !u.pathname.endsWith('/' + archive.name))
      throw Error('请使用固定运行包文件的 HTTPS 地址');
  }
  const temp = mkdtempSync(join(tmpdir(), 'web-work-'));
  try {
    const files = {};
    const read = (path) => readFileSync(join(workRoot, path), 'utf8');
    const input = (path) => readFileSync(join(import.meta.dirname, path), 'utf8');
    const change = (path, fn) => {
      files[path] = fn(read(path));
    };
    files['internal/backend/plugin_web_runtime.go'] = replace(
      input('web_runtime.go'),
      '/* pinned at build */',
      pins.map((p) => JSON.stringify(p)).join(','),
    );
    const release = {
      Name: archive.name,
      Target: archive.target,
      Pin: archive.pin,
      SHA: archive.sha256,
      Size: archive.size,
      Node: archive.versions.node,
      Playwright: archive.versions.playwright,
      Midscene: archive.versions.midscene,
    };
    files['internal/backend/plugin_web_provision.go'] = replace(
      input('web_provision.go'),
      '/* release at build */',
      Object.entries(release)
        .map(([k, v]) => k + ':' + JSON.stringify(v))
        .join(','),
    );
    files['internal/backend/plugin_web_bridge.go'] = input('web_bridge.go');
    files['src/chat/plugins/web-review.tsx'] = replace(
      input('web-review.tsx'),
      /\/\* model families \*\/\s*\[[^;]+\]/,
      JSON.stringify(json(join(testRoot, 'e2e/families.json')).map((m) => m.family)),
    );
    change('internal/plugins/manifest.go', (s) =>
      replace(
        s,
        'case "testing:desktop":',
        `case "testing:web":
      if semver.Compare("v"+strings.TrimPrefix(m.Engine,">="),"v1.7.0")<0 || m.Execution!="sandboxed-ui" || slices.Contains(m.Capabilities,"testing:desktop") {return m,errors.New("网页测试仅可由独立沙箱面板使用")}
    case "testing:desktop":`,
      ),
    );
    change('internal/backend/plugin_permissions.go', (s) =>
      replace(s, '"agent:read", desktopTestCapability, trialCapability}', '"agent:read", desktopTestCapability, trialCapability,webTestingCapability}'),
    );
    change('internal/backend/plugin_service.go', (s) => {
      s = replace(
        s,
        'type PluginService struct {',
        `type PluginService struct {
        webTests *webRuntime
        webReviews map[string]webTicket
        webTimed,webProjects,webOwners map[string]webOwner`,
      );
      s = replace(
        s,
        's.desktopTests = desktoptest.New(',
        `s.webTests = newWebRuntime(filepath.Join(s.root,"testing-web"))
        s.webReviews=map[string]webTicket{};s.webTimed=map[string]webOwner{};s.webProjects=map[string]webOwner{};s.webOwners=map[string]webOwner{}
        go s.webClock()
        s.desktopTests = desktoptest.New(`,
      );
      s = replace(s, 's.desktopTests.Close()', 's.desktopTests.Close()\n if s.webTests!=nil{s.webTests.close()}');
      return replace(s, 's.revisions[key]++', 's.revisions[key]++\n s.webRevokeLocked(key)');
    });
    change('internal/backend/plugin_events.go', (s) =>
      replace(
        replace(
          s,
          's.invalidateDesktopLocked(instance, frame)',
          's.webDetachLocked(instance)\n s.invalidateDesktopLocked(instance, frame)',
        ),
        's.invalidateDesktopLocked(instance, s.frames[instance])',
        's.webDetachLocked(instance)\n s.invalidateDesktopLocked(instance, s.frames[instance])',
      ),
    );
    change('internal/backend/plugin_host.go', (s) => {
      s = replace(s, 'methods := []string{}', 'methods := webMethodsFor(surface,i)');
      s = replace(
        s,
        'v, err := s.host(ctx, scope, ref.Key, ref.Hash, surface, instance, method, []byte(raw), nil)',
        `var v any
      if method=="work.reviewWebTest" {v,err=s.resolveWebReview(ctx,scope,ref,instance,surface,raw)} else {v,err=s.host(ctx,scope,ref.Key,ref.Hash,surface,instance,method,[]byte(raw),nil)}`,
      );
      s = replace(
        s,
        'limit := 128 << 10',
        `limit := 128 << 10
      if method=="testing.assets.import"{limit=16<<20}else if strings.HasPrefix(method,"testing.assets."){limit=2<<20}`,
      );
      return replace(
        s,
        'if desktopTestMethod(surface, method) && i.has(desktopTestCapability) {',
        `if i.has(webTestingCapability)&&slices.Contains(webMethodsFor(surface,i),method) {
        owner,e:=s.webOwnerLocked(instance,frame,i);if e!=nil{s.mu.Unlock();return nil,e}
        if method=="testing.drafts.importSelection"{s.mu.Unlock();if !i.granted(scope,"chat:read"){return nil, errors.New("请先统一授权读取选中文字")};return true,nil}
        s.webOwners[instance]=owner;s.webProjects[owner.scope]=owner
        s.mu.Unlock()
        return s.webDispatch(ctx,owner,webEnvelope{Scope:owner.scope,Frame:instance,Method:method,Params:slices.Clone(params)})
      }
      if desktopTestMethod(surface, method) && i.has(desktopTestCapability) {`,
      );
    });
    change('src/chat/plugins/model.ts', (s) =>
      replace(
        replace(
          s,
          "'testing:desktop':",
          "'testing:web': '管理 Work 项目的网页测试资产和证据，经审阅运行本机脚本、录制浏览器及配置定时回归',\n  'testing:desktop':",
        ),
        "'testing:desktop'].includes(name)",
        "'testing:desktop','testing:web'].includes(name)",
      ),
    );
    change('src/chat/plugins/desktop-draft.ts', (s) =>
      replace(
        s,
        "['testing:desktop', 'chat:read']",
        "[manifest.capabilities.includes('testing:web')?'testing:web':'testing:desktop', 'chat:read']",
      ),
    );
    change('src/chat/plugins/frame-shell.ts', (s) =>
      replace(s, "method==='testing.runs.start'?300000", "method.startsWith('testing.')?300000"),
    );
    change('src/chat/plugins/panel-host.ts', (s) =>
      replace(
        replace(s, "'testing.runs.changed',", "'testing.runs.changed','testing.assets.changed',"),
        "raw.length > (method === 'plugin.request'",
        "raw.length > (method === 'testing.assets.import' ? 16 << 20 : method.startsWith('testing.assets.') ? 2 << 20 : method === 'plugin.request'",
      ),
    );
    change('src/chat/plugins/frame.tsx', (s) => {
      s = `import {useWebReview} from './web-review';\n` + s;
      s = replace(
        s,
        "const desktopInstance = useRef('');",
        `const desktopInstance = useRef('');
      const {granted:webGranted,review:reviewWeb,dismiss:dismissWeb,dialog:webDialog}=useWebReview(visible,scope,manifest);`,
      );
      s = replace(
        s,
        'const previousDesktopGrant = useRef(desktopGranted);',
        `const previousWebGrant=useRef(webGranted);
      useLayoutEffect(()=>{if(previousWebGrant.current===webGranted)return;previousWebGrant.current=webGranted;
        if(ready&&manifest.capabilities.includes('testing:web'))emit('host.methodsChanged',{});
      },[webGranted,ready,manifest,emit]);
      const previousDesktopGrant = useRef(desktopGranted);`,
      );
      s = replace(
        s,
        'if (ctrl.signal.aborted) return;\n      clearTimeout(watchdog);',
        'if (ctrl.signal.aborted) return;\n      dismissWeb();\n      clearTimeout(watchdog);',
      );
      s = replace(
        s,
        /if\s*\(\s*\[\s*'testing.drafts.importSelection'/,
        `const web=methods.includes('testing.runtime.status') && method.startsWith('testing.');
          if(web&&(!page||!node||previewTheme||document.hidden||!node.getClientRects().length))throw Error('请从网页测试整页操作');
          if(web&&['testing.drafts.importSelection','testing.runs.preview','testing.runs.start','testing.capture.start','testing.visual.approve','testing.replay.openVideo'].includes(method)&&(!navigator.userActivation?.isActive||document.activeElement!==node)) throw Error('请在可见的网页测试整页中点击操作');
          if (!web && ['testing.drafts.importSelection'`,
      );
      s = replace(
        s,
        'result = await callPanel(current, surface, nonce, method, params, ctrl.signal);',
        `result = await callPanel(current, surface, nonce, method, params, ctrl.signal);
          if (web) result=await reviewWeb(current,nonce,method,result,()=>channel.current===port&&isVisible()&&!document.hidden&&!ctrl.signal.aborted);`,
      );
      s = replace(s, 'attempt, reviewDesktop, dismissDesktop]', 'attempt,reviewWeb,dismissWeb, reviewDesktop, dismissDesktop]');
      return replace(s, '{desktopDialog}', '{desktopDialog}{webDialog}');
    });
    const Replace = {};
    for (const [path, s] of Object.entries(files)) {
      const file = join(workRoot, path),
        dest = join(temp, 'new', path);
      if (existsSync(file)) put(join(temp, 'old', path), read(path));
      put(dest, s);
      if (path.endsWith('.go')) {
        execFileSync('gofmt', ['-w', dest]);
        Replace[file] = dest;
      }
    }
    const diff = spawnSync('git', ['diff', '--no-index', '--', 'old', 'new'], {
      cwd: temp,
      encoding: 'utf8',
      maxBuffer: 4 << 20,
    });
    if (diff.status !== 1) throw Error('无法生成 Work 补丁 ' + diff.stderr);
    const patch = join(out, 'work-web.patch');
    put(patch, diff.stdout.replaceAll(/([ab])\/(?:old|new)\//g, '$1/'));
    execFileSync('git', ['apply', '--check', patch], { cwd: workRoot, stdio: 'inherit' });
    console.log('可独立应用的 Work 接入补丁已生成，通过 git apply --check');
    if (!check) return;
    const cache =
      process.env.PLAYWRIGHT_BROWSERS_PATH ||
      join(
        process.platform === 'darwin'
          ? join(homedir(), 'Library', 'Caches')
          : process.platform === 'win32'
            ? process.env.LOCALAPPDATA
            : process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
        'ms-playwright',
      );
    const test = join(import.meta.dirname, 'web_bridge_test.go');
    if (existsSync(test)) Replace[join(workRoot, 'internal/backend/plugin_web_integration_test.go')] = test;
    const overlay = join(temp, 'overlay.json');
    put(overlay, JSON.stringify({ Replace }));
    goTest(
      [
        ...(process.argv.includes('--race') ? ['-race'] : []),
        '-overlay=' + overlay,
        './internal/backend',
        '-count=1',
        '-run',
        '^Test(WebTesting|DesktopSandboxGrant)',
        '-v',
      ],
      {
        cwd: workRoot,
        env: { ...process.env, WEB_PACKAGE: pkg, WEB_ARCHIVE: archive.file, WEB_BINS: dirname(outDir), WEB_TEST_CACHE: cache },
      },
      [
        'TestWebTestingEndToEnd',
        'TestWebTestingRejectsMismatchedComponents',
        'TestWebTestingPipeIsolation',
        'TestWebTestingInstallOffline',
        'TestDesktopSandboxGrant',
      ],
    );
    const ui = join(temp, 'ui');
    cpSync(join(workRoot, 'src'), join(ui, 'src'), { recursive: true });

    for (const file of ['package.json', 'tsconfig.app.json']) cpSync(join(workRoot, file), join(ui, file));
    cpSync(join(workRoot, 'packages/plugin-sdk/src/sdk.ts'), join(ui, 'packages/plugin-sdk/src/sdk.ts'));
    symlinkSync(join(workRoot, 'node_modules'), join(ui, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    // Compare the exact same frozen source tree before/after staging. A live
    // Work checkout may be changing independently while the tests are running.
    const typecheck = () => {
      const proc = spawnSync(
        join(workRoot, 'node_modules/.bin/tsc'),
        ['--noEmit', '--pretty', 'false', '-p', 'tsconfig.app.json'],
        { cwd: ui, encoding: 'utf8', maxBuffer: 16 << 20 },
      );
      if (proc.error || proc.status == null) throw proc.error ?? Error('Work 类型检查被中断');
      return { status: proc.status, log: proc.stdout + proc.stderr };
    };
    const before = typecheck();
    cpSync(join(temp, 'new/src'), join(ui, 'src'), { recursive: true });
    const after = typecheck();
    put(join(root, 'dist/checks/work-baseline.log'), before.log);
    put(join(root, 'dist/checks/work-integrated.log'), after.log);
    if (after.status === 0) console.log('Work 整页与宿主审阅接入通过类型检查');
    else if (
      before.status === after.status &&
      before.log === after.log &&
      /error TS\d+/.test(before.log) &&
      !before.log.includes('src/chat/plugins/') &&
      process.argv.includes('--compare-baseline')
    ) {
      console.warn(
        'Work 原工程和补丁后仍有完全相同的既有类型错误，未新增诊断。详情见 dist/checks/work-baseline.log 与 work-integrated.log',
      );
    } else {
      process.stderr.write(after.log);
      throw Error('Work 前端类型检查未通过');
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
if (import.meta.main) prepareHost({ check: !process.argv.includes('--patch-only') });
