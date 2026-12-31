import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, 'service');
const licenseName = /^(?:licen[sc]e|copying|notice|patents)(?:[.-].*)?$/i;

export function generateRunnerLicenses() {
  const groups = new Map();
  const add = (label, dir, base = dir) => {
    if (!existsSync(dir)) return;
    const group = groups.get(label) || new Map();
    groups.set(label, group);
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (!file.isFile() || !licenseName.test(file.name)) continue;
      const path = join(dir, file.name);
      group.set(relative(base, path).split('\\').join('/'), readFileSync(path, 'utf8').trim());
    }
  };
  const goroot = execFileSync('go', ['env', 'GOROOT'], { cwd: root, encoding: 'utf8' }).trim();
  add('Go standard library', goroot);
  for (const [GOOS, GOARCH] of [['darwin', 'arm64'], ['windows', 'amd64']]) {
    const packages = execFileSync('go', ['list', '-deps', '-tags', 'workrunner', '-f', '{{.Dir}}|{{if .Module}}{{.Module.Path}}|{{.Module.Version}}|{{.Module.Dir}}{{end}}', './backend'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, CGO_ENABLED: '0', GOOS, GOARCH },
    });
    for (const line of packages.trim().split('\n')) {
      const [dir, module, version, base] = line.split('|');
      if (!module || !version || !base) continue;
      const label = module + ' ' + version;
      for (let current = dir; ; current = dirname(current)) {
        add(label, current, base);
        if (current === base || dirname(current) === current) break;
      }
      if (!groups.get(label)?.size) throw Error('Missing license for ' + label);
    }
  }
  let output = '# Web executor third-party notices\n\nGenerated from the packages linked for macOS arm64 and Windows x64. External Playwright and Midscene SDKs, Node.js and browsers are installed separately.\n';
  for (const [name, files] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    output += '\n## ' + name + '\n';
    for (const [file, body] of [...files].sort(([a], [b]) => a.localeCompare(b))) output += '\n### ' + file + '\n\n' + body + '\n';
  }
  const destination = resolve(import.meta.dirname, '../src/web-runtime');
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(destination, 'THIRD-PARTY.md'), output);
}

if (import.meta.main) generateRunnerLicenses();
