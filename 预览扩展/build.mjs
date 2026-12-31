// Distribute only the runtime in dist/. A project also needs the editable
// shadcn sources, the local skill, the lockfile and the build tools.
import { isUtf8 } from 'node:buffer';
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
  if (value.mcpServers !== undefined) {
    const id = (text) => typeof text === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text) && text.length <= 64;
    const servers = value.mcpServers;
    if (
      !Array.isArray(servers) ||
      servers.length > 16 ||
      (servers.length && (value.execution !== 'trusted-worker' || value.service?.scope !== 'application'))
    ) {
      throw Error('MCP 需要可信应用级 Worker');
    }
    const seen = new Set();
    for (const server of servers) {
      if (
        !server ||
        !id(server.id) ||
        seen.has(server.id) ||
        typeof server.title !== 'string' ||
        !server.title.trim() ||
        !value.contributes?.panels?.some((panel) => panel.id === server.panel) ||
        (server.defaultEnabled !== undefined && typeof server.defaultEnabled !== 'boolean') ||
        !Array.isArray(server.tools) ||
        !server.tools.length ||
        server.tools.length > 16
      )
        throw Error('MCP 服务声明无效');
      seen.add(server.id);
      const names = new Set();
      for (const tool of server.tools) {
        if (
          !tool ||
          !id(tool.name) ||
          tool.name.length > 32 ||
          names.has(tool.name) ||
          typeof tool.description !== 'string' ||
          !tool.description.trim() ||
          tool.description.length > 2000 ||
          tool.inputSchema?.type !== 'object' ||
          Buffer.byteLength(JSON.stringify(tool.inputSchema)) > 16384
        )
          throw Error('MCP 工具声明无效');
        names.add(tool.name);
      }
    }
  }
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

const validID = (s) =>
  typeof s === 'string' && s.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && !['prototype', 'constructor'].includes(s);
const title = (s) => typeof s === 'string' && !!s.trim() && Buffer.byteLength(s) <= 1024 && !/[\p{Cc}\p{Cf}]/u.test(s);
const keys = (item, names) =>
  item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).every((k) => names.includes(k));

// This mirrors the host schema. No expressions, markup or user-specified actions.
function validateDeclarative(bytes, entry) {
  const invalid = () => {
    throw new Error('声明式界面配置无效 ' + entry);
  };
  if (!bytes || bytes.length > 32 * 1024 || !entry.endsWith('.json')) invalid();
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!title(data?.title)) invalid();
  if (data.view === 'chat') {
    if (
      !keys(data, ['view', 'extends', 'title', 'provider', 'tools']) ||
      data.extends !== 'work.workspace.chat@0' ||
      !validID(data.provider) ||
      (data.tools !== undefined && !validID(data.tools))
    )
      invalid();
    return data;
  }
  if (!validID(data.field)) invalid();
  if (['note', 'list'].includes(data.view)) {
    if (
      !keys(data, ['view', 'title', 'field', 'placeholder']) ||
      (data.placeholder !== undefined && data.placeholder !== '' && !title(data.placeholder))
    )
      invalid();
    return;
  }
  const form = data.view === 'form';
  if (
    (!form && data.view !== 'dashboard') ||
    !keys(data, ['view', 'title', 'field', 'fields']) ||
    !Array.isArray(data.fields) ||
    !data.fields.length ||
    data.fields.length > 32
  )
    invalid();
  const seen = new Set();
  for (const field of data.fields) {
    if (
      !keys(field, form ? ['label', 'id', 'type'] : ['label', 'id']) ||
      !validID(field.id) ||
      !title(field.label) ||
      seen.has(field.id)
    )
      invalid();
    if (form && !['text', 'textarea', 'switch'].includes(field.type)) invalid();
    seen.add(field.id);
  }
}

function developmentFiles(runtime) {
  const files = new Map();
  for (const [name, data] of runtime) files.set('src/' + name, data);
  for (const dir of ['ui', 'tests', ...['examples', 'native'].filter((dir) => stat(join(root, dir)))]) {
    for (const [name, data] of readSource(join(root, dir))) files.set(dir + '/' + name, data);
  }
  for (const name of [
    'AGENTS.md',
    'README.md',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'components.json',
    'tsconfig.json',
    'build.mjs',
    'styles.mjs',
    'offline-office.mjs',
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
  // The unmodified ZIP works without a package install. Never silently ship
  // stale assets when a developer edits the panel or the shared components.
  const stamp = join(root, 'ui-build.json');
  if (!stat(stamp) || JSON.parse(readFileSync(stamp, 'utf8')).fingerprint !== fingerprint()) {
    try {
      await import('./styles.mjs');
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND') throw new Error('面板源码有改动，请先运行 pnpm install，再运行 pnpm build');
      throw error;
    }
  }
  let files = readSource(join(root, 'src'));
  const { id, name, contributes, main, leftSidebar = [], execution, capabilities = [] } = manifest(files);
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
  if (capabilities.includes('testing:desktop')) {
    if (execution !== 'sandboxed-ui' || main) throw new Error('本机应用测试仅支持 沙箱面板');
  }
  function validateView(label, entry, frame = 'iframe') {
    if (execution === 'declarative' && frame !== 'declarative') throw new Error('声明式插件只能使用声明式界面');
    if (frame === 'declarative') {
      if (
        !['declarative', 'sandboxed-ui', 'trusted-ui', 'trusted-worker'].includes(execution) ||
        !capabilities.includes('storage:own') ||
        capabilities.includes('worklog:manage')
      )
        throw new Error('声明式界面需声明 storage:own，且不能用于工作日志');
      const view = validateDeclarative(files.get(entry), entry);
      if (view?.view === 'chat') {
        if (execution !== 'trusted-worker' || !main || !capabilities.includes('agent:launch'))
          throw new Error('声明式聊天需要trusted-worker、main 和 agent:launch');
        if (
          view.tools &&
          !contributes?.panels?.some((panel) => panel.id === view.tools && (panel.frame ?? 'iframe') === 'iframe')
        )
          throw new Error('聊天 tools 必须引用当前插件注册的 iframe 面板');
      }
    } else if (frame === 'react') {
      if (!['trusted-ui', 'trusted-worker'].includes(execution))
        throw new Error(label + '使用 React 需声明 trusted-ui 或 trusted-worker');
      if (capabilities.includes('worklog:manage')) throw new Error('工作日志仅可由沙箱面板使用');
      if (typeof entry !== 'string' || !/\.m?js$/.test(entry) || !files.has(entry))
        throw new Error(label + '入口必须是包内已有的 JS 模块 ' + entry);
    } else if (frame !== 'iframe' || typeof entry !== 'string' || !entry.endsWith('.html') || !files.has(entry)) {
      throw new Error(label + '入口必须是包内已有的 HTML 文件 ' + entry);
    }
  }
  for (const panel of contributes?.panels ?? []) validateView('侧栏面板', panel.entry, panel.frame);
  // A provider is an independent sandbox entry, never a panel or a Worker.
  const providers = contributes?.previewProviders ?? [];
  if (providers.length > 256) throw new Error('文件预览器不能超过 256 个');
  if (providers.length && (execution !== 'sandboxed-ui' || main)) throw new Error('文件预览仅支持 sandboxed-ui 的 iframe 入口');
  const providerIDs = new Set();
  for (const provider of providers) {
    if (
      !keys(provider, ['id', 'title', 'entry', 'extensions', 'frame', 'defaultEnabled']) ||
      !validID(provider.id) ||
      providerIDs.has(provider.id) ||
      (provider.title !== undefined && provider.title !== '' && !title(provider.title)) ||
      (provider.frame !== undefined && provider.frame !== 'iframe')
    )
      throw new Error('文件预览声明无效或标识重复');
    providerIDs.add(provider.id);
    const { extensions, entry } = provider;
    if (!Array.isArray(extensions) || !extensions.length || extensions.length > 256)
      throw new Error('文件预览需声明 1 至 256 个扩展名');
    const seen = new Set();
    for (const ext of extensions) {
      if (
        typeof ext !== 'string' ||
        ext.length > 64 ||
        !/^\.[a-z0-9+_-][a-z0-9+_.-]*$/i.test(ext) ||
        ext.endsWith('.') ||
        ext.includes('..') ||
        seen.has(ext.toLowerCase())
      )
        throw new Error('文件预览扩展名无效或重复');
      seen.add(ext.toLowerCase());
    }
    validateView('文件预览', entry, 'iframe');
    const html = files.get(entry);
    if (html.length > 16 * 1024 * 1024 || html.includes(0) || !isUtf8(html))
      throw new Error('文件预览入口过大或编码无效 ' + entry);
  }
  const links = new Set();
  for (const { panel, title, entry, frame } of leftSidebar) {
    const linked = contributes?.panels?.find((item) => item.id === panel);
    if (!linked || links.has(panel) || typeof title !== 'string' || !title.trim()) {
      throw new Error('左侧菜单需提供标题并绑定未重复使用的面板 ID');
    }
    links.add(panel);
    validateView('左侧菜单', entry === undefined ? linked.entry : entry, frame === undefined ? linked.frame : frame);
  }
  const pages = contributes?.customEditors ?? [];
  if (execution === 'declarative' && (main || pages.length)) throw new Error('声明式插件不支持脚本入口');
  for (const path of [...pages.map((page) => page.entry), ...(main ? [main] : [])]) {
    if (!files.has(path)) throw new Error('缺少插件入口 ' + path);
  }

  if (project !== undefined && !project.trim()) throw new Error('请提供目标项目路径');
  if (project !== undefined) files = developmentFiles(files);
  const parent = project === undefined ? root : join(realpathSync(resolve(project)), 'plugins');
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
