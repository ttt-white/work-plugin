// Build integration in a disposable copy. Never change another working tree,
// user plugin settings, application bundles, project data or signing identity.
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { buildRunner } from '../runner/build.mjs'
import { connectedBundle, plugin } from './connected.mjs'
const root = resolve(process.env.WORK_ROOT || join(plugin, '../../应用/chat'))
const read = (p) => readFileSync(p, 'utf8')
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const goos = process.platform === 'win32' ? 'windows' : process.platform
const platform = goos + '-' + (process.arch === 'x64' ? 'amd64' : process.arch)
function copyFolder(source, destination) {
  if (process.platform === 'darwin') execFileSync('/bin/cp', ['-cR', source, destination])
  else cpSync(source, destination, { recursive: true, verbatimSymlinks: true })
}
export function stage({ lab = false, tools } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'work-api-check-'))
  try {
    console.log('Work 隔离副本', dir)
    for (const name of [
      'main.go',
      'go.mod',
      'go.sum',
      'mygo.config.ts',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'vite.config.ts',
      'vite.mobile.config.ts',
      'tsconfig.json',
      'tsconfig.app.json',
      'tsconfig.node.json',
      'index.html',
      'CHANGELOG.md',
    ])
      copyFileSync(join(root, name), join(dir, name))
    for (const name of ['internal', 'src', 'public', 'scripts', 'cmd', 'packages', 'node_modules', 'resources'])
      copyFolder(join(root, name), join(dir, name))
    const support = 'tests/browser/support'
    mkdirSync(join(dir, 'tests/browser'), { recursive: true })
    copyFolder(join(root, support), join(dir, support))
    // Work's pane grid uses Array.with and toSpliced. Supply the ambient
    // types only to this disposable checkout if its declared lib is still 2022.
    if (read(join(dir, 'tsconfig.app.json')).includes('"lib": ["ES2022"'))
      writeFileSync(join(dir, 'src/work-api-check-env.d.ts'), '/// <reference lib="es2023.array" />\n')
    const program = join(dir, 'resources', platform, 'work-testing', goos === 'windows' ? 'workrunner.exe' : 'workrunner')
    buildRunner(program, { lab, toolsHash: tools ? hash(tools) : undefined })
    if (tools) copyFileSync(tools, join(dir, 'resources', platform, 'work-testing', 'web-tools.zip'))
    const pane = join(dir, 'src/chat/plugins'),
      backend = join(dir, 'internal/backend')
    for (const file of ['bridge', 'buffers', 'pipes', 'export'])
      writeFileSync(
        join(backend, 'plugin_api_' + file + '.go'),
        read(join(import.meta.dirname, file + '.go')).replace('__API_RUNNER_SHA256__', hash(program)),
      )
    copyFileSync(join(import.meta.dirname, 'api-review.tsx'), join(pane, 'api-review.tsx'))
    for (const file of ['host_test.go', 'window_test.go'])
      if (existsSync(join(import.meta.dirname, file)))
        copyFileSync(join(import.meta.dirname, file), join(backend, 'plugin_api_' + file))
    if (existsSync(join(import.meta.dirname, 'work-window.mjs')))
      copyFileSync(join(import.meta.dirname, 'work-window.mjs'), join(dir, support, 'api-window.mjs'))
    function replace(file, find, value) {
      const before = read(file),
        after = before.replace(find, () => value)
      if (before === after) throw Error('Work 代码已变化，请核对 ' + file.replace(dir, '') + ' 中的 ' + String(find).slice(0, 80))
      writeFileSync(file, after)
    }
    const go = (unit, find, value) => replace(join(backend, 'plugin_' + unit + '.go'), find, value)
    const ui = (unit, find, value) => replace(join(pane, unit), find, value)
    replace(
      join(dir, 'internal/plugins/manifest.go'),
      'case "testing:desktop":',
      'case "testing:api":\n if semver.Compare("v"+strings.TrimPrefix(m.Engine,">="),"v1.7.0")<0 {return m,errors.New("接口测试需要 Work 插件接口 >=1.7.0")}\n if m.Execution!="sandboxed-ui" {return m,errors.New("接口测试只能用于沙箱界面")}\ncase "testing:desktop":',
    )
    go('service', /desktopTests\s+\*desktoptest.Manager/, 'desktopTests *desktoptest.Manager\n apiTests *apiHost')
    go('service', 's.desktopTests = desktoptest.New', 's.apiTests = newAPIHost(s.root)\n s.desktopTests = desktoptest.New')
    go(
      'service',
      's.desktopTests.Close()',
      's.desktopTests.Close()\n if s.apiTests!=nil&&s.apiTests.pipe!=nil {s.apiTests.pipe.close()}',
    )
    go('service', 's.revisions[key]++', 's.revisions[key]++\n s.revokeAPILocked(key)')
    go('permissions', '"agent:read", desktopTestCapability, trialCapability}', '"agent:read", desktopTestCapability, trialCapability,apiCapability}')
    go(
      'host',
      'methods := []string{}',
      'methods := slices.Clone(apiMethodsFor(surface,i))\n if methods==nil {methods=[]string{}}',
    )
    go(
      'host',
      'if desktopTestMethod(surface, method) && i.has(desktopTestCapability) {',
      'if slices.Contains(apiMethodsFor(surface,i),method) {\n owner,e:=s.apiOwnerLocked(instance,frame,i);s.mu.Unlock();if e!=nil{return nil,e};return s.callAPI(ctx,owner,method,params)\n }\n if desktopTestMethod(surface, method) && i.has(desktopTestCapability) {',
    )
    go('desktop', 'f.desktopEpoch++', 's.detachAPILocked(instance)\n f.desktopEpoch++')
    ui(
      'model.ts',
      "'testing:desktop':",
      "'testing:api': '读写 Work 项目的接口用例与脱敏报告，经逐次审阅后发送 HTTP 请求或采集网页调用',\n  'testing:desktop':",
    )
    ui('model.ts', "'agent:read', 'testing:desktop'", "'agent:read', 'testing:api', 'testing:desktop'")
    ui('frame-shell.ts', "method==='worklog.generate'||", "method.startsWith('testing.')||method==='worklog.generate'||")
    ui('frame.tsx', 'import ', "import {useAPIReview} from './api-review';\nimport ")
    ui(
      'frame.tsx',
      "const desktopInstance = useRef('');",
      "const { review:reviewAPI,dismiss:dismissAPI,granted:apiGranted,dialog:apiDialog }=useAPIReview(visible,scope,manifest);\nconst apiInstance=useRef('');\n const desktopInstance = useRef('');",
    )
    ui(
      'frame.tsx',
      'const desktopGranted = useDesktopGrant(scope);',
      "const priorAPIGrant = useRef(apiGranted);\n useLayoutEffect(()=>{if(priorAPIGrant.current!==apiGranted){priorAPIGrant.current=apiGranted;if(ready&&manifest.capabilities.includes('testing:api'))emit('host.methodsChanged',{});}},[apiGranted,ready,manifest,emit]);\n const desktopGranted = useDesktopGrant(scope);",
    )
    ui(
      'frame.tsx',
      'const hide = () => {',
      'const hide = () => {\n if(apiInstance.current && (!visible || document.hidden)){dismissAPI();void PluginService.hideDesktopFrame(apiInstance.current).catch(()=>{});} ',
    )
    ui('frame.tsx', '[visible, dismissDesktop]', '[visible, dismissDesktop,dismissAPI]')
    ui(
      'frame.tsx',
      /if \(desktopInstance.current\s*===\s*nonce\)/,
      "if(apiInstance.current===nonce){apiInstance.current='';dismissAPI();}\n if (desktopInstance.current===nonce)",
    )
    ui(
      'frame.tsx',
      "if (page && list.includes('testing.desktop.select'))",
      "if (page && list.includes('testing.api.debug')) apiInstance.current=nonce;\n if (page && list.includes('testing.desktop.select'))",
    )
    ui(
      'frame.tsx',
      "if (['testing.drafts.importSelection'",
      "const api=apiInstance.current===nonce;\n if(api && method.startsWith('testing.') && (!node || document.hidden || !node.getClientRects().length || previewTheme))throw Error('请在可见的接口测试整页中操作');\n if (!api && ['testing.drafts.importSelection'",
    )
    ui(
      'frame.tsx',
      'result = await callPanel(current, surface, nonce, method, params, ctrl.signal);',
      "result = await callPanel(current, surface, nonce, method, params, ctrl.signal);\n if(api && method.startsWith('testing.')) result=await reviewAPI(nonce,result,()=>channel.current===port && isVisible() && !document.hidden && !ctrl.signal.aborted);\n if((result as {apiReview?:unknown})?.apiReview)throw Error('请在接口测试整页审阅');",
    )
    ui('frame.tsx', 'attempt, reviewDesktop, dismissDesktop]', 'attempt, reviewDesktop, dismissDesktop,reviewAPI,dismissAPI]')
    ui('frame.tsx', '{desktopDialog}', '{desktopDialog}\n {apiDialog}')
    execFileSync('gofmt', [
      '-w',
      ...['host', 'desktop', 'service', 'permissions'].map((s) => join(backend, 'plugin_' + s + '.go')),
      join(dir, 'internal/plugins/manifest.go'),
    ])
    return { dir, program }
  } catch (e) {
    rmSync(dir, { force: true, recursive: true })
    throw e
  }
}
export function verify({ dir, program }, render = false) {
  const env = {
    ...process.env,
    API_WORK_WINDOW: '1',
    // Verification must never replace the install folder of a working development build.
    API_PACKAGE: connectedBundle(join(dir, 'api-install/test-api')),
    API_PROGRAM: program,
    WORK_PLUGIN_SHOTS: join(plugin, 'dist/screenshots'),
  }
  const run = (tool, args) => execFileSync(tool, args, { cwd: dir, stdio: 'inherit', env })
  run('pnpm', ['generate'])
  run('pnpm', ['typecheck'])
  run('go', ['test', './internal/backend', '-run', '^TestAPIWorkHost', '-count=1', '-v'])
  if (render) {
    run('pnpm', ['exec', 'vite', 'build', '--logLevel', 'error'])
    run('go', ['test', './internal/backend', '-run', '^TestAPIWorkWindow', '-count=1', '-v'])
  }
  return env.API_PACKAGE
}
if (import.meta.main) {
  const work = stage()
  try {
    verify(work, process.argv.includes('--window'))
  } finally {
    if (!process.argv.includes('--keep')) rmSync(work.dir, { recursive: true, force: true })
  }
}
