import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { screenshots: { type: 'string' }, tools: { type: 'string' } } });
if (!values.screenshots || !values.tools) throw Error('用法：node media/build.mjs --screenshots <新截图目录> --tools <已安装 Playwright 的开发目录>');
const { chromium } = createRequire(join(resolve(values.tools), 'package.json'))('playwright');
const assets = join(root, 'src/assets');
mkdirSync(assets, { recursive: true });
const scenes = [
  ['messages-light', '浅色主题的 Work Bot 会话列表、消息气泡与输入区', '消息与助手 · 浅色'],
  ['messages-dark', '深色主题的 Work Bot 会话列表、消息气泡与输入区', '消息与助手 · 深色'],
  ['settings-light', '浅色主题中在原 Work 右侧栏设置派单确认和主动提醒', '助手偏好 · 浅色'],
  ['settings-dark', '深色主题中在原 Work 右侧栏设置派单确认和主动提醒', '助手偏好 · 深色'],
  ['task-approval', '工作区任务记录与允许本次、拒绝审批入口', '任务记录与审批'],
  ['delivery', '任务交付的文件差异与验证命令', '交付差异与验证'],
];
for (const [name] of scenes) {
  const source = join(resolve(values.screenshots), name + '.png');
  const bytes = readFileSync(source);
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || bytes.length > 5 * 1024 * 1024) throw Error('截图不是有效的包内 PNG：' + name);
  execFileSync('cwebp', ['-quiet', '-lossless', '-exact', '-m', '6', source, '-o', join(assets, name + '.webp')]);
  rmSync(join(assets, name + '.png'), { force: true });
}
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--disable-partial-raster'] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(join(root, 'media/cover.html')).href);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
  });
  await page.screenshot({ path: join(assets, 'cover.png'), animations: 'disabled' });
} finally {
  await browser.close();
}
execFileSync('cwebp', ['-quiet', '-lossless', '-exact', '-m', '6', join(assets, 'cover.png'), '-o', join(assets, 'cover.webp')]);
rmSync(join(assets, 'cover.png'));
const digest = path => createHash('sha256').update(readFileSync(join(root, 'src', path))).digest('hex');
const manifestPath = join(root, 'src/work-plugin.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.cover = { path: 'assets/cover.webp', alt: 'Work Bot 主图，展示修复顶部留白后的原 Work 消息界面；内容为示例数据', sha256: digest('assets/cover.webp') };
manifest.screenshots = scenes.map(([name, alt, caption]) => {
  const path = 'assets/' + name + '.webp';
  return { path, alt: alt + '，使用示例数据', caption, sha256: digest(path) };
});
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('已更新主图、6 张截图及清单 SHA-256；重新构建插件后生效。');
