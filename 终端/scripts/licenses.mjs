import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Use the notices from the pinned source and dependency trees actually fetched by Zig.
export function installNotices(root, dest) {
  const lock = JSON.parse(readFileSync(join(root, 'upstream/ghostty.lock')));
  const source = join(root, '.cache', 'ghostty-' + lock.version);
  const packages = JSON.parse(readFileSync(join(source, 'build.zig.zon.json')));
  mkdirSync(dest, { recursive: true });
  copyFileSync(join(source, 'LICENSE'), join(dest, 'Ghostty.txt'));
  const notes = ['Ghostty ' + lock.version + ' (' + lock.commit + ')', lock.source.url,
    'Includes modified Metal output for Work Native View. See Ghostty.txt.',
    'Portions of this software are copyright © The FreeType Project (www.freetype.org). All rights reserved.',
    'Dependencies and build tools from the pinned Zig package manifest:'];
  for (const [key, { name, url, hash }] of Object.entries(packages)) {
    const folder = join(source, 'zig-pkg', key);
    if (!existsSync(folder)) continue;
    notes.push('', name + ' — ' + url, hash);
    const notices = readdirSync(folder).filter((file) => /^(licen[cs]e([.-](txt|md|mit|apache|bsd3|unicode))?|copying|ofl.txt|notice)$/i.test(file));
    if (name === 'freetype') notices.push('docs/FTL.TXT');
    if (name === 'gettext') notices.push('gettext-runtime/intl/COPYING.LIB');
    for (const file of notices) {
      const path = join(folder, file);
      if (existsSync(path)) notes.push(file, readFileSync(path, 'utf8').trim());
    }
  }
  assert(notes.some((line) => line.startsWith('jetbrains_mono — ')), '缺少 Zig 依赖包许可，请重新运行 prepare:core');
  writeFileSync(join(dest, 'ThirdParty.txt'), notes.join('\n') + '\n');
}
