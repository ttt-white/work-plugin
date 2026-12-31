import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Compile shared resolution into the sidecar without changing the Test app.
export function sharedRuntime(read, overlay) {
  const change = (name, edits) => {
    let text = read(name);
    for (const [from, to] of edits) {
      const next = text.replace(from, to);
      if (next === text) throw Error('请核对共享运行环境接口 ' + name + ': ' + from);
      text = next;
    }
    overlay(name, text);
  };
  change('runtime.go', [
    [
      'if w.work != nil {return w.work.server.home}; return w.home',
      'if w.work != nil {return sharedRuntimeHome()}; return w.home',
    ],
    [
      'f, err := os.OpenFile(filepath.Join(w.runtimeHome(), "runtime.lock"), os.O_CREATE|os.O_RDWR, 0600)',
      'if err := os.MkdirAll(w.runtimeHome(),0700); err != nil { return nil,err }; f, err := os.OpenFile(filepath.Join(w.runtimeHome(), "runtime.lock"), os.O_CREATE|os.O_RDWR, 0600)',
    ],
    [
      /if w\.work != nil \{ path = filepath\.Join\(w\.root, "tools", nodeName\);[^\n]+?return \};/,
      'if w.work != nil {return w.sharedNode(ctx)};',
    ],
    [
      'return filepath.Join(w.home, "runtime", component, version)',
      'if component == "playwright" { version = verified.Playwright }; return filepath.Join(w.runtimeHome(), "runtime", component, version)',
    ],
    [
      'if w.work != nil {return filepath.Join(w.root, "tools", component)};',
      'if w.work != nil {return w.sharedComponent(component)};',
    ],
    [
      'type runtimePaths struct{ node, npm, playwright, base, sdk, loader, channel string }',
      'type runtimePaths struct{ node, npm, playwright, base, sdk, loader, channel, sharedHome, fallback string }',
    ],
    [
      'func (w *Workbench) paths(node string) runtimePaths {',
      'func (w *Workbench) paths(node string) runtimePaths { if w.work != nil {return w.sharedPaths(node)};',
    ],
    [
      'func (p *runtimePaths) locateNPM(ctx context.Context, home string) {',
      'func (p *runtimePaths) locateNPM(ctx context.Context, home string) { if p.sharedHome != "" {p.locateSharedNPM(ctx);return};',
    ],
    [
      'packageVersion(filepath.Join(modules, "@midscene", pkg)) != verified.Midscene',
      'compareVersions(packageVersion(filepath.Join(modules, "@midscene", pkg)), verified.Midscene) < 0',
    ],
    [
      'return id == "base" && packageVersion(filepath.Join(modules, "js-yaml"))+"-"+packageVersion(filepath.Join(modules, "dotenv")) == verified.Base',
      'versions := strings.SplitN(verified.Base,"-",2); return id == "base" && len(versions)==2 && compareVersions(packageVersion(filepath.Join(modules,"js-yaml")),versions[0])>=0 && compareVersions(packageVersion(filepath.Join(modules,"dotenv")),versions[1])>=0',
    ],
    ['if runtime.GOOS != "windows" {\n\t\t\t\treturn p, missing("Chromium Headless Shell")\n\t\t\t}', ''],
  ]);
  change('runtime_install.go', [
    [
      'func (w *Workbench) runInstall(ctx context.Context, component string) error {',
      'func (w *Workbench) runInstall(ctx context.Context, component string) error { unlock,err:=w.sharedInstallLock(ctx);if err!=nil{return err};defer unlock();',
    ],
    [/i := &w\.installer/g, 'i := w.runtimeInstaller()'],
    ['w.installer.update(', 'w.runtimeInstaller().update('],
    ['if p.npm == "" {', 'if p.npm == "" && w.work == nil {'],
    [
      'if p.playwright == "" && component != "base" && component != "midscene" {',
      'if p.playwright == "" && component != "base" && component != "midscene" && w.work == nil {',
    ],
    [
      'case "playwright":\n',
      'case "playwright":\n            if w.work != nil {if err:=w.installSharedPlaywright(ctx,p,progress);err!=nil{return err};p.locateNPM(ctx,w.home);continue}\n',
    ],
    ['if component == "all" && componentMatches(w.activeDir(id), id) {', 'if componentMatches(w.activeDir(id), id) {'],
    ['if previous != "" && previous != next {', 'if w.work == nil && previous != "" && previous != next {'],
    ['if browsers[id].Ready && component == "all" {', 'if browsers[id].Ready {'],
    [
      'if browsers[id].Ready {',
      'if browsers[id].Ready || (id == "chromium" || id == "chromium-headless-shell") && (browsers["chrome"].Ready || browsers["msedge"].Ready || id == "chromium-headless-shell" && browsers["chromium"].Ready) {',
    ],
  ]);
  change('work_actions.go', [
    [
      /func\(v \*workSession\)runtime\(ctx context.Context,p workPacket,a workArgs\)\(any,error\)\{[\s\S]*?\n\}/,
      'func(v *workSession)runtime(ctx context.Context,p workPacket,a workArgs)(any,error){return v.sharedRuntime(ctx,p,a)}',
    ],
    ['"path/filepath"', ''],
    ['"slices"', ''],
  ]);
  overlay('work_shared_runtime.go', readFileSync(join(import.meta.dirname, 'shared_runtime.go'), 'utf8'));
  for (const platform of ['unix', 'windows'])
    overlay('work_shared_lock_' + platform + '.go', readFileSync(join(import.meta.dirname, 'shared_lock_' + platform + '.go'), 'utf8'));
  change('runner.go', [['w.installer.close()', 'w.runtimeInstaller().close()']]);
}
