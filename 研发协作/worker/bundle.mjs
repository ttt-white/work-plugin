// The Node worker runs outside the iframe. Keep Node APIs and TAPD dependencies
// out of both browser entry points, and ship no runtime package manager files.
import { build } from 'esbuild';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function bundleWorker(root) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['worker/index.ts'],
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    write: false,
    outfile: 'src/worker.mjs',
    metafile: true,
    legalComments: 'inline',
    banner: {
      js: "import { createRequire as createNodeRequire } from 'node:module'; const require = createNodeRequire(import.meta.url);",
    },
  });
  const dependencies = new Set(['node_modules/tailwindcss']);
  for (const file of Object.keys(result.metafile.inputs)) {
    const path = file.replaceAll('\\', '/');
    const index = path.lastIndexOf('node_modules/');
    if (index < 0) continue;
    const relative = path.slice(index + 'node_modules/'.length);
    const pkg = relative
      .split('/')
      .slice(0, relative.startsWith('@') ? 2 : 1)
      .join('/');
    dependencies.add(path.slice(0, index) + 'node_modules/' + pkg);
  }
  const notices = new Map([
    [
      'TAPD',
      'Official site icon, bundled unchanged from https://www.tapd.cn/favicon_new.png. All rights belong to the respective owner.',
    ],
    ['shadcn/ui', 'See SHADCN-LICENSE.md.'],
    ['Geist', 'See GEIST-LICENSE.txt.'],
  ]);
  for (const folder of dependencies) {
    const read = (file) => readFile(join(root, folder, file), 'utf8');
    const meta = JSON.parse(await read('package.json'));
    const license = (await readdir(join(root, folder))).find((name) => /^licen[cs]e(\.[\w-]+)?$/i.test(name));
    const body = license ? await read(license) : meta.license;
    if (!body) throw new Error('缺少第三方声明 · ' + meta.name);
    notices.set(meta.name + ' ' + meta.version, body);
  }
  return {
    assets: new Map([['worker.mjs', result.outputFiles[0].contents]]),
    notices: [...notices]
      .sort()
      .map(([name, license]) => '## ' + name + '\n\n' + license)
      .join('\n\n'),
  };
}
