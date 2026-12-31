import { syncRunnerAssets } from './runner/build.mjs';
syncRunnerAssets();
// SDK installation is explicit and uses the external platform shared runtime.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { minimumVersions } from './src/native/runtime.mjs';

for (const component of ['playwright','midscene']) {
  const dir = join(import.meta.dirname, 'src','native','components',component);
  const manifest = JSON.parse(readFileSync(join(dir,'package.json'),'utf8'));
  const lock = JSON.parse(readFileSync(join(dir,'package-lock.json'),'utf8'));
  const names = component === 'playwright' ? ['playwright'] : ['@midscene/core','@midscene/shared','@midscene/web'];
  for (const name of names)
    if (manifest.dependencies[name] !== minimumVersions[component] || lock.packages['']?.dependencies?.[name] !== minimumVersions[component] ||
        lock.packages['node_modules/' + name]?.version !== minimumVersions[component])
      throw Error('请更新 ' + component + ' 外部运行组件的锁文件。');
}
const archive = join(import.meta.dirname,'src','native','engine.gz');
if (existsSync(archive)) throw Error('插件包含内置运行组件，请移除 native/engine.gz 后再构建。');
console.log('已验证外部运行组件依赖清单，插件不包含 Playwright 或 Midscene。');
