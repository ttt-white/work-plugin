import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runtimeArchive } from '../runner/archive.mjs';
import { outDir, verify } from '../runner/package.mjs';

export function prepareSharedHost(workRoot, { check = true, install = false } = {}) {
  const archive = runtimeArchive();
  verify(join(outDir, archive.pin), archive.pin);
  const temp = mkdtempSync(join(tmpdir(), 'work-shared-runtime-'));
  const plugin = resolve(import.meta.dirname, '..');
  const read = (path) => readFileSync(join(import.meta.dirname, path), 'utf8');
  const put = (file, data) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  };
  try {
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
    const files = {
      'internal/backend/plugin_web_runtime.go': read('web_runtime.go').replace(
        '/* pinned at build */',
        JSON.stringify(archive.pin),
      ),
      'internal/backend/plugin_web_provision.go': read('web_provision.go').replace(
        '/* release at build */',
        Object.entries(release)
          .map(([key, value]) => key + ':' + JSON.stringify(value))
          .join(','),
      ),
      'internal/backend/plugin_web_bridge.go': read('web_bridge.go'),
    };
    const Replace = {};
    for (const [path, text] of Object.entries(files)) {
      put(join(temp, 'old', path), readFileSync(join(workRoot, path)));
      const target = join(temp, 'new', path);
      put(target, text);
      execFileSync('gofmt', ['-w', target]);
      Replace[join(workRoot, path)] = target;
    }
    const diff = spawnSync('git', ['diff', '--no-index', '--', 'old', 'new'], {
      cwd: temp,
      encoding: 'utf8',
      maxBuffer: 4 << 20,
    });
    if (![0, 1].includes(diff.status)) throw Error(diff.stderr);
    const patch = join(plugin, 'dist/integration/work-web.patch');
    put(patch, diff.stdout.replaceAll(/([ab])\/(?:old|new)\//g, '$1/'));
    if (diff.status === 1)
      execFileSync('git', ['apply', '--check', patch], {
        cwd: workRoot,
        stdio: 'inherit',
      });
    if (install) {
      for (const [path, source] of Object.entries(Replace)) copyFileSync(source, path);
      const resource = join(workRoot, 'resources', archive.target, 'work-testing', archive.name);
      mkdirSync(dirname(resource), { recursive: true });
      copyFileSync(archive.file, resource);
      console.log('已准备 Work 内置共享运行环境', resource);
    }
    if (check) {
      Replace[join(workRoot, 'internal/backend/plugin_shared_runtime_test.go')] = join(
        import.meta.dirname,
        'shared_runtime_test.go',
      );
      const overlay = join(temp, 'overlay.json');
      put(overlay, JSON.stringify({ Replace }));
      execFileSync(
        'go',
        [
          'test',
          ...(process.argv.includes('--race') ? ['-race'] : []),
          '-overlay',
          overlay,
          './internal/backend',
          '-run',
          '^Test(SharedRuntimeProvisionAndReuse|TrialSandboxGrant|WebTesting)',
          '-count=1',
          '-v',
          '-timeout=120s',
        ],
        {
          cwd: workRoot,
          stdio: 'inherit',
          env: { ...process.env, WEB_ARCHIVE: archive.file },
        },
      );
      execFileSync('pnpm', ['typecheck'], { cwd: workRoot, stdio: 'inherit' });
    }
    console.log('共享运行环境接入已验证', archive.target, archive.pin.slice(0, 12));
    return { archive, patch };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
