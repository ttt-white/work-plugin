// Use Go's non-mutating overlay while the Test workspace and the Work API are
// being integrated. If a service already has a fix, prefer its implementation.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

export const testRoot = resolve(process.env.WORK_TEST_ROOT || join(import.meta.dirname, '../../../应用/test'))
const backend = join(testRoot, 'backend')
const read = (p) => readFileSync(join(backend, p), 'utf8')
export function withService(fn, { toolsHash } = {}) {
  if (!existsSync(join(backend, 'work_service.go'))) throw Error('请用 WORK_TEST_ROOT 指向含 workrunner 服务的 Test 源码')
  const temp = mkdtempSync(join(tmpdir(), 'test-api-build-'))
  try {
    const Replace = {}
    const overlay = (name, content) => {
      const target = join(temp, name)
      writeFileSync(target, content)
      Replace[join(backend, name)] = target
    }
    const source = readdirSync(backend)
      .filter((p) => p.endsWith('.go') && !p.endsWith('_test.go') && p !== 'main.go')
      .map(read)
      .join('\n')
    if (!/func\s*\(\w+\s+\*workSession\)\s*importAssets\s*\(/.test(source)) {
      Replace[join(backend, 'work_api_assets.go')] = join(import.meta.dirname, 'work_assets.go')
    }
    if (!/func\s+packagedRuntime\s*\(/.test(source) && source.includes('packagedRuntime(exe)')) {
      const helper = read('main.go').match(/func packagedRuntime\(exe string\) string \{[\s\S]*?\n\}/)?.[0]
      if (!helper) throw Error('Test 的运行目录接口已变更，请核对')
      overlay('work_api_paths.go', '//go:build workrunner\n\npackage main\nimport ("path/filepath"; "runtime")\n' + helper + '\n')
    }
    const runs = read('work_runs.go')
    let patched = runs.replace(/w\.MediaURL\(r\.ID,\s*i\)/g, 'w.MediaURL(r.ID,"video",i)')
    // A whole-flow rerun must stay in the original environment. A report
    // about several data rows should not be labelled as its first row.
    if (!/"environmentID"\s*:\s*r\.EnvironmentID/.test(patched)) {
      patched = patched.replace(
        /("parentId"\s*:\s*r\.ParentID)/,
        '$1,"environmentID":r.EnvironmentID,"environmentName":r.EnvironmentName',
      )
      if (!patched.includes('"environmentID":r.EnvironmentID')) throw Error('请核对批次环境字段')
    }
    if (!patched.includes('workBatchName(r)')) {
      const next = patched.replace(
        /name\s*[:]=\s*r\.SuiteName;?\s*if\s+name\s*==\s*""\s*&&\s*len\(r\.Cases\)\s*>\s*0\s*\{\s*name\s*=\s*r\.Cases\[0\]\.Name\s*\}/,
        'name:=workBatchName(r)',
      )
      if (next !== patched) {
        patched = next
        overlay('work_api_names.go', readFileSync(join(import.meta.dirname, 'work_names.go'), 'utf8'))
      }
    }
    if (patched !== runs) overlay('work_runs.go', patched)
    const actions = read('work_actions.go')
    let writes = actions
      .replace(/w\.saveDataset\(a\.Dataset,\s*nil\)/g, 'v.editShared(p,a,true)')
      .replace(/w\.saveShared\(a\.Shared,\s*nil\)/g, 'v.editShared(p,a,false)')
    // Pair each asset snapshot with the workspace generation under the same lock.
    // History completion must not create a conflict for the editor that started it.
    if (!source.includes('func (v *workSession) apiAssetSnapshot(')) {
      overlay('work_api_versions.go', readFileSync(join(import.meta.dirname, 'work_versions.go'), 'utf8'))
      writes = writes
        .replace(
          /s\s*:=\s*w\.Library\(\)[;\s]+return\s+workMap\{\s*"revision"\s*:\s*v\.version\(\)/,
          's,revision:=v.apiAssetSnapshot();return workMap{"revision":revision',
        )
        .replace(/if\s+a\.Revision\s*!=\s*v\.version\(\)/, 'if _,revision:=v.apiAssetSnapshot();a.Revision!=revision')
      if (!writes.includes('s,revision:=v.apiAssetSnapshot()') || !writes.includes('a.Revision!=revision'))
        throw Error('请核对 Test 的资产版本字段')
    }
    if (writes.includes('v.editShared(') && !source.includes('func (v *workSession) editShared(')) {
      overlay(
        'work_api_shared.go',
        readFileSync(join(import.meta.dirname, 'work_shared.go'), 'utf8').replace('//go:build workrunner', ''),
      )
    }
    if (!/"catalogs"\s*:\s*s\.Catalogs/.test(writes))
      writes = writes.replace(/"flowSites"\s*:\s*s\.FlowSites/, '"flowSites":s.FlowSites,"catalogs":s.Catalogs')
    // Reuse Test's own stable recording selection and digest. Only passed
    // recordings older than 30 days are candidates. Keep all result data.
    if (!writes.includes('"testing.reports.recordings"')) {
      writes = writes.replace(
        'case "testing.reports.list":',
        'case "testing.reports.recordings":return v.apiRecordingCleanup(p,a)\n case "testing.reports.list":',
      )
      if (!writes.includes('return v.apiRecordingCleanup')) throw Error('请核对报告服务入口')
      overlay('work_api_recordings.go', readFileSync(join(import.meta.dirname, 'work_recordings.go'), 'utf8'))
    }
    // Bind the private confirmation to the actual, expanded debug target. The
    // sandbox never receives this digest or supplies the final approval.
    if (!writes.includes('target.PreviewKey')) {
      writes = writes
        .replace(/return workApproval\("确认发送一次请求",([^\n]+?),\s*""\)/, 'return apiDebugApproval(target,$1)')
        .replace(
          /(case "testing\.api\.debug":[\s\S]*?)(return v\.job\()/,
          '$1if a.Debug.PreviewKey=="" || a.Debug.PreviewKey!=target.PreviewKey {return nil,errors.New("调试目标已变化，请重新预览")}\n $2',
        )
      if (!writes.includes('apiDebugApproval(') || !writes.includes('target.PreviewKey'))
        throw Error('请核对 Test 的调试审批协议')
      writes +=
        '\nfunc apiDebugApproval(target APITarget, detail string)(any,error){v,e:=workApproval("确认发送一次请求",detail,"");if e!=nil{return nil,e};v.(workMap)["approval"].(workMap)["previewKey"]=target.PreviewKey;return v,nil}\n'
    }
    const service = read('work_service.go')
    const local = service
      .replace(/mygo\.Secrets\.Service\("com\.ttjl\.work\.testing\."\s*\+\s*id\)/, 'newWorkLocalKeys(home,id)')
      .replace(/^\s*"github\.com\/egoist\/mygo"\s*$/m, '')
    if (local === service || local.includes('mygo.Secrets')) throw Error('请核对测试服务的本地凭据接口')
    overlay('work_service.go', local)
    overlay('work_local_credentials.go', readFileSync(join(import.meta.dirname, 'local_credentials.go'), 'utf8'))
    if (toolsHash) {
      if (!/^[a-f0-9]{64}$/.test(toolsHash)) throw Error('网页工具归档摘要不正确')
      const main = read('work_main.go')
        .replace(/filepath\.Join\(filepath\.Dir\(exe\),\s*"runner"\)/, 'apiRunnerRoot(os.Args[1])')
        .replace(/exe,\s*err\s*:=\s*os.Executable\(\)/, '_,err:=os.Executable()')
      if (!main.includes('apiRunnerRoot(')) throw Error('请核对运行程序初始化入口')
      overlay('work_main.go', main)
      overlay(
        'work_api_tools.go',
        readFileSync(join(import.meta.dirname, 'work_tools.go'), 'utf8').replace('__WEB_TOOLS_SHA256__', toolsHash),
      )
      writes = writes.replace(
        /if\s+a\.Component\s*!=\s*"tools"\s*\{/,
        'if a.Component=="tools" {if err:=prepareAPITools(ctx,w);err!=nil{return nil,err}};if a.Component!="tools" {',
      )
      if (!writes.includes('prepareAPITools(')) throw Error('请核对网页组件确认入口')
    }
    if (writes !== actions) overlay('work_actions.go', writes)
    const file = join(temp, 'overlay.json')
    writeFileSync(file, JSON.stringify({ Replace }))
    const changes = Object.keys(Replace).map((p) => p.slice(backend.length + 1))
    if (changes.length) console.log('临时编译补充文件', changes.join('、'))
    return fn({ file, temp, changes })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
export function buildRunner(path, options) {
  path = resolve(path)
  mkdirSync(dirname(path), { recursive: true })
  return withService(({ file, changes }) => {
    execFileSync('go', ['build', '-trimpath', '-overlay', file, '-tags', 'workrunner', '-o', path, './backend'], {
      cwd: testRoot,
      stdio: 'inherit',
    })
    return changes
  }, options)
}
if (import.meta.main) buildRunner(resolve(import.meta.dirname, '../.artifacts/checks/workrunner'))
