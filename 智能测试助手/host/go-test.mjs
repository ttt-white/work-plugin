import { spawnSync } from 'node:child_process';

// An empty Go test selection returns success. Verify the named tests actually
// ran, including in temporary checkouts under macOS's /var symlink.
export function goTest(args, options, required) {
  const run = spawnSync('go', ['test', ...args], {
    ...options,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 16 << 20,
    encoding: 'utf8',
  });
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.error) throw run.error;
  if (run.status !== 0) throw Error('Go 测试未通过');
  const passed = new Set(Array.from(run.stdout.matchAll(/^--- PASS: (\w+) /gm), (m) => m[1]));
  for (const name of required) if (!passed.has(name)) throw Error('未实际通过测试 ' + name);
}
