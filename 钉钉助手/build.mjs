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
import { createHash } from 'node:crypto';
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
    throw new Error('仅支持 work-plugin.json v0，请移除旧版插件清单');
  }
  const data = files.get(name);
  if (!data || data.length > 512 * 1024) throw new Error(name + ' 缺失或超过 512 KiB');
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  if (value?.manifestVersion !== 0 || value.pluginApi !== 0 || value.engines?.work !== '>=0.1.0') {
    throw new Error(name + ' 需要 manifestVersion: 0、pluginApi: 0 和 engines.work: ">=0.1.0"');
  }
  if (value.service !== undefined) {
    const v = value.service;
    if (
      !v ||
      v.scope !== 'application' ||
      v.protocol !== 0 ||
      value.execution !== 'trusted-worker' ||
      !value.main ||
      Object.keys(v).some((k) => !['scope', 'protocol'].includes(k))
    )
      throw Error('应用级服务需要 trusted-worker、main 和协议 0');
  }
  if (
    value.queries !== undefined &&
    (!Array.isArray(value.queries) ||
      value.queries.some(
        (q) => !q || typeof q.id !== 'string' || !Array.isArray(q.methods) || q.methods.some((m) => typeof m !== 'string' || !m),
      ))
  )
    throw Error('插件查询声明无效');
  const { capabilities = [] } = value;
  if (!Array.isArray(capabilities) || capabilities.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(name + ' 的 capabilities 必须是权限名称字符串数组');
  }
  const { commands, leftSidebar, automationActions, settings } = value;
  const groups = [
    ...Object.entries(value.contributes ?? {}),
    ...Object.entries({ commands, leftSidebar, automationActions, settings }),
  ];
  for (const [kind, items] of groups) {
    if (items === undefined) continue;
    if (!Array.isArray(items)) throw new Error(name + ' 的 ' + kind + ' 必须是数组');
    for (const item of items) {
      if (item?.defaultEnabled === undefined) continue;
      if (typeof item.defaultEnabled !== 'boolean' || kind === 'settings' || kind === 'keybindings')
        throw new Error(name + ' 中 ' + kind + ' 的 defaultEnabled 无效，请仅在可独立开关的功能上填写 true 或 false');
    }
  }
  return value;
}

function developmentFiles(runtime) {
  const files = new Map();
  for (const [name, data] of runtime) files.set('src/' + name, data);
  for (const dir of ['ui', 'tests', 'worker']) {
    for (const [name, data] of readSource(join(root, dir))) files.set(dir + '/' + name, data);
  }
  for (const name of [
    'AGENTS.md',
    'README.md',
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
  if (stat(join(root, 'package.json'))) {
    const { runtimeFiles } = await import('./worker/runtime-files.mjs');
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const expected = runtimeFiles(work, version);
    for (const path of files.keys()) if (!expected.has(path)) throw new Error('安装包包含未声明文件 ' + path);
    for (const path of expected) if (!files.get(path)?.length) throw new Error('缺少插件资源 ' + path);
    for (const { path, sha256 } of [work.cover, ...work.screenshots]) {
      if (createHash('sha256').update(files.get(path)).digest('hex') !== sha256)
        throw new Error('图片校验失败 ' + path);
    }
  }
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
  for (const { entry, frame = 'iframe' } of contributes?.panels ?? []) {
    if (frame !== 'iframe' || typeof entry !== 'string' || !entry.endsWith('.html') || !files.has(entry)) {
      throw new Error('侧栏面板入口必须是包内已有的 HTML 文件 ' + entry);
    }
  }
  const links = new Set();
  for (const { panel, title, entry, frame = 'iframe' } of leftSidebar) {
    if (
      !contributes?.panels?.some((item) => item.id === panel) ||
      links.has(panel) ||
      typeof title !== 'string' ||
      !title.trim()
    ) {
      throw new Error('左侧菜单需提供标题并绑定未重复使用的面板 ID');
    }
    links.add(panel);
    if (
      frame !== 'iframe' ||
      (entry !== undefined && (typeof entry !== 'string' || !entry.endsWith('.html') || !files.has(entry)))
    ) {
      throw new Error('左侧菜单入口必须是包内已有的 HTML 文件 ' + entry);
    }
  }
  const pages = contributes?.customEditors ?? [];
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
      writeFileSync(dest, bytes, { flag: 'wx', mode: path === 'tests/fixture/dws.cjs' ? 0o755 : 0o644 });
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
