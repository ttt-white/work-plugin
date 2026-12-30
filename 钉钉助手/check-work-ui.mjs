// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Verify local snapshots without requiring the host checkout or network access.
export function checkWorkUI(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'work-ui.json'), 'utf8'));
  if (manifest.schema !== 1 || manifest.source !== 'packages/work-ui' || !Object.keys(manifest.files ?? {}).length)
    throw new Error('公共 UI 快照清单无效，请从 Work UI 维护源重新同步');
  for (const [path, expected] of Object.entries(manifest.files)) {
    if (!/^ui\/(?:components\/ui\/[a-z-]+\.tsx?|lib\/class-names\.ts|work-ui(?:-interactions)?\.css)$/.test(path))
      throw new Error('公共 UI 快照路径无效：' + path);
    const file = join(root, path);
    if (!lstatSync(file).isFile()) throw new Error('公共 UI 快照必须是普通文件：' + path);
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (actual !== expected) throw new Error('公共 UI 快照已改变：' + path + '；请修改维护源并同步，业务扩展放在独立组件中');
  }
}
