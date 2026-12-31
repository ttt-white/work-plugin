import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Materialize just the changed Go files under .artifacts. The Work checkout stays read-only.
export function workOverlay(host, dir) {
  const patch = join(import.meta.dirname, 'work-trial-models.patch');
  const source = readFileSync(patch, 'utf8');
  const files = {};
  mkdirSync(join(dir, 'internal/backend'), { recursive: true });
  for (const [, path] of source.matchAll(/^\+\+\+ b\/(internal\/backend\/\w+\.go)$/gm)) {
    const from = join(host, path), to = join(dir, path);
    if (!source.includes('new file mode 100644\n--- /dev/null\n+++ b/' + path)) copyFileSync(from, to);
    files[from] = to;
  }
  execFileSync('git', ['apply', '--no-index', patch], { cwd: dir, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir) } });
  return files;
}
