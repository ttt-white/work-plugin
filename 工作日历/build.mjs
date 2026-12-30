// Distribute only the runtime in dist/. A project also needs the editable
// shadcn sources, the local skill, the lockfile and the build tools.
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fingerprint } from './check-ui.mjs';

const root = import.meta.dirname;
const skill = '.agents/skills/work-plugin-ui';

const device = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i;
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

function readSource(root) {
  const files = new Map();
  let count = 0;
  let bytes = 0;
  function visit(dir) {
    const seen = new Set();
    for (const name of readdirSync(join(root, dir))) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const path = dir + name;
      if (
        device.test(name) ||
        /[\\<>:"|?*\p{Cc}]|[. ]$/u.test(name) ||
        Buffer.byteLength(path) > 1024 ||
        seen.has(name.toLowerCase())
      ) {
        throw new Error('插件路径无效或重复 ' + path);
      }
      seen.add(name.toLowerCase());
      if (++count > 2000) throw new Error('插件不能超过 2000 项');
      const source = join(root, path);
      const info = lstatSync(source);
      if (info.isDirectory()) {
        visit(path + '/');
        continue;
      }
      if (!info.isFile()) throw new Error('插件只允许普通文件 ' + path);
      bytes += info.size;
      if (bytes > 50 * 1024 * 1024) throw new Error('插件不能超过 50 MiB');
      files.set(path, readFileSync(source));
    }
  }
  if (!lstatSync(root).isDirectory()) throw new Error('插件源码必须为普通目录 ' + root);
  visit('');
  return files;
}

function manifest(files) {
  const name = 'work-plugin.json';
  if (files.has('orca-plugin.json') || files.has('chat-plugin.json')) {
    throw new Error('仅支持 work-plugin.json v2，请移除旧版插件清单');
  }
  const data = files.get(name);
  if (!data || data.length > 512 * 1024) throw new Error(name + ' 缺失或超过 512 KiB');
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  if (value?.manifestVersion !== 2) throw new Error(name + ' 需要清单版本 2');
  if (!/^>=(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(value.engines?.work)) {
    throw new Error(name + ' 需要有效的 engines.work，例如 >=1.4.0');
  }
  const { capabilities = [] } = value;
  if (!Array.isArray(capabilities) || capabilities.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(name + ' 的 capabilities 必须是权限名称字符串数组');
  }
  return value;
}

function checkCalendar(work, files, version) {
  if (
    work.publisher !== 'local' ||
    work.id !== 'work-calendar' ||
    work.engines.work !== '>=1.4.0' ||
    Object.keys(work.engines).length !== 1 ||
    Object.hasOwn(work, 'icon') ||
    work.execution !== 'sandboxed-ui' ||
    work.main !== undefined ||
    work.version !== version ||
    !/^\d+\.\d+\.\d+$/.test(version)
  ) {
    throw new Error('请核对工作日历的标识、版本和沙箱声明');
  }
  if (
    work.capabilities?.length !== 2 ||
    !work.capabilities.includes('worklog:manage') ||
    !work.capabilities.includes('storage:own')
  ) {
    throw new Error('请核对工作日历的日志和存储权限');
  }
  const panel = work.contributes?.panels?.[0];
  const page = work.leftSidebar?.[0];
  if (
    work.contributes?.panels?.length !== 1 ||
    panel?.id !== 'calendar' ||
    panel.icon !== 'work-calendar' ||
    panel.frame !== 'iframe' ||
    panel.entry !== 'panel.html' ||
    work.leftSidebar?.length !== 1 ||
    page?.panel !== panel.id ||
    page.entry !== 'page.html'
  ) {
    throw new Error('工作日历需要今日面板和日历整页入口');
  }
  const action = work.automationActions?.[0];
  if (
    work.automationActions?.length !== 1 ||
    action?.id !== 'daily-summary' ||
    action.handler !== 'worklog.summarize'
  ) {
    throw new Error('请保留工作日历的汇总当天工作动作');
  }
  if (work.cover?.path !== 'assets/cover.png' || work.screenshots?.length !== 1 || work.screenshots[0].path !== 'assets/panel.png') {
    throw new Error('请核对工作日历整页和侧栏的预览图');
  }
  const expected = new Set([
    work.cover.path,
    work.screenshots[0].path,
    'work-calendar.svg',
    'work-plugin.json',
    'sdk.ts',
    'GEIST-LICENSE.txt',
    'SHADCN-LICENSE.md',
    'THIRD-PARTY.md',
    'panel.html',
    'panel.js',
    'panel.css',
    'page.html',
    'page.js',
    'page.css',
  ]);
  for (const path of files.keys()) if (!expected.has(path)) throw new Error('安装包包含未声明文件 ' + path);
  for (const path of expected) if (!files.get(path)?.length) throw new Error('缺少插件资源 ' + path);
}

function developmentFiles(runtime) {
  const files = new Map();
  for (const [name, data] of runtime) files.set('src/' + name, data);
  for (const dir of ['ui', 'tests']) {
    for (const [name, data] of readSource(join(root, dir))) files.set(dir + '/' + name, data);
  }
  for (const name of [
    'AGENTS.md',
    'README.md',
    'host/work-calendar-icon.patch',
    'package.json',
    'pnpm-lock.yaml',
    'components.json',
    'tsconfig.json',
    'build.mjs',
    'styles.mjs',
    'check-ui.mjs',
    'check-work-ui.mjs',
    'work-ui.json',
    'ui-build.json',
    skill + '/SKILL.md',
    skill + '/agents/openai.yaml',
  ]) {
    const path = join(root, name);
    if (!lstatSync(path).isFile() || realpathSync(path) !== path) throw new Error('开发文件不支持符号链接 ' + name);
    files.set(name, readFileSync(path));
  }
  return files;
}

async function build() {
  const {
    values: { project },
  } = parseArgs({ options: { project: { type: 'string' } } });
  // Unchanged sources and bundled assets can be exported without node_modules.
  const stamp = join(root, 'ui-build.json');
  if (!stat(stamp) || JSON.parse(readFileSync(stamp, 'utf8')).fingerprint !== fingerprint()) {
    try {
      await import('./styles.mjs');
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND')
        throw new Error('面板源码有改动，请先运行 pnpm install，再运行 pnpm build');
      throw error;
    }
  }
  let files = readSource(join(root, 'src'));
  const work = manifest(files);
  const { id, name, contributes, main, leftSidebar = [] } = work;
  const pkg = join(root, 'package.json');
  if (stat(pkg)) checkCalendar(work, files, JSON.parse(readFileSync(pkg, 'utf8')).version);
  if (
    typeof id !== 'string' ||
    id.length > 64 ||
    !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) ||
    device.test(id) ||
    ['prototype', 'constructor'].includes(id)
  ) {
    throw new Error('插件 ID 无效，请使用小写字母、数字和单个连字符');
  }
  if (typeof name !== 'string' || !name.trim() || Buffer.byteLength(name) > 1024 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new Error('请输入有效的插件名称');
  }
  const links = new Set();
  for (const { panel, title, entry } of leftSidebar) {
    if (
      !contributes?.panels?.some((item) => item.id === panel) ||
      links.has(panel) ||
      typeof title !== 'string' ||
      !title.trim()
    ) {
      throw new Error('左侧菜单需提供标题并绑定未重复使用的面板 ID');
    }
    links.add(panel);
    if (entry !== undefined && (typeof entry !== 'string' || !entry.endsWith('.html') || !files.has(entry))) {
      throw new Error('左侧菜单入口必须是包内已有的 HTML 文件 ' + entry);
    }
  }
  const pages = [...(contributes?.panels ?? []), ...(contributes?.customEditors ?? [])];
  for (const path of [...pages.map((page) => page.entry), ...(main ? [main] : [])]) {
    if (!files.has(path)) throw new Error('缺少插件入口 ' + path);
  }

  if (project !== undefined && !project.trim()) throw new Error('请提供目标项目路径');
  if (project !== undefined) files = developmentFiles(files);
  const parent =
    project === undefined ? root : join(realpathSync(resolve(project)), 'plugins');
  const target = join(parent, project === undefined ? 'dist' : id);
  if (!stat(parent)) mkdirSync(parent);
  if (!lstatSync(parent).isDirectory()) throw new Error('输出目录不能是符号链接或文件 ' + parent);
  const previous = stat(target);
  if (previous?.isDirectory() && project !== undefined) {
    const existing = readSource(target);
    // Only these two hidden files are part of the developer kit. Never read
    // project secrets, an arbitrary .agents directory or a linked skill.
    for (const name of [skill + '/SKILL.md', skill + '/agents/openai.yaml']) {
      const path = join(target, name);
      if (stat(path)?.isFile() && realpathSync(path) === path) existing.set(name, readFileSync(path));
    }
    if (existing.size === files.size && [...files].every(([path, data]) => existing.get(path)?.equals(data))) {
      console.log('插件内容未变，已保留 ' + target);
      return;
    }
  }
  if (previous && (project !== undefined || !previous.isDirectory())) throw new Error('目标已存在，未覆盖 ' + target);

  const stage = mkdtempSync(join(parent, '.work-import-'));
  try {
    for (const [path, bytes] of files) {
      const dest = join(stage, path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes, { flag: 'wx' });
    }
    // Only the SDK's own dist/ is disposable. Project folders are editable sources.
    if (previous) rmSync(target, { recursive: true });
    renameSync(stage, target);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log('已生成插件 ' + target);
}

try {
  await build();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
