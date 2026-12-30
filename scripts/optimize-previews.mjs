// Optional media maintenance. Ordinary builds use the committed WebP files.
// Requires cwebp and ImageMagick only when converting new PNG screenshots.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (!process.argv[2]) throw Error('用法：node scripts/optimize-previews.mjs <插件目录> [更多目录]');
for (const folder of process.argv.slice(2)) {
  const root = resolve(folder);
  const path = join(root, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const stage = mkdtempSync(join(tmpdir(), 'work-previews-'));
  const converted = [];
  try {
    for (const image of [manifest.cover, ...(manifest.screenshots ?? [])]) {
      if (!image?.path.endsWith('.png')) continue;
      if (!/^assets\/[a-zA-Z0-9_-]+\.png$/.test(image.path)) throw Error('图片路径无效 ' + image.path);
      const source = join(root, 'src', image.path);
      const target = join(stage, image.path.slice(7, -4) + '.webp');
      execFileSync('cwebp', ['-quiet', '-lossless', '-exact', '-m', '6', source, '-o', target]);
      // Prove dimensions, alpha and every decoded pixel survive the conversion.
      execFileSync('magick', ['compare', '-metric', 'AE', source, target, 'null:'], { stdio: 'pipe' });
      if (statSync(target).size >= statSync(source).size) continue;
      converted.push({ image, source, target, original: image.path });
    }
    let saved = 0;
    let readme = readFileSync(join(root, 'README.md'), 'utf8');
    for (const { image, source, target, original } of converted) {
      image.path = original.slice(0, -4) + '.webp';
      const bytes = readFileSync(target);
      image.sha256 = createHash('sha256').update(bytes).digest('hex');
      copyFileSync(target, join(root, 'src', image.path));
      saved += statSync(source).size - bytes.length;
      readme = readme.replaceAll('src/' + original, 'src/' + image.path);
    }
    if (converted.length) {
      writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
      writeFileSync(join(root, 'README.md'), readme);
      for (const { source } of converted) rmSync(source);
    }
    console.log(folder + '：无损转换 ' + converted.length + ' 张图片，减少 ' + saved + ' 字节');
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
