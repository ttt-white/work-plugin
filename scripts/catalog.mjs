// Build Work's protocol 0 catalog from committed blobs. No checkout filters, dist/ files
// or untracked local settings can become part of an install or its digest.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { root, allPlugins as packages } from './plugins.mjs';
const catalog = 'work-catalog.json';
const owner = 'ttt-white';
const url = 'https://github.com/' + owner + '/work-plugin.git';
const notes = {
  'chat-dingtalk@0.1.4': '适配 Work 插件协议 0，支持从待办整页和消息面板处理钉钉任务。本次市场安装包包含 macOS arm64 原生服务，仅适用于 Apple 芯片 Mac。',
  'tapd@0.1.5': '适配 Work 插件协议 0，支持在整页和侧栏浏览迭代、筛选工单、处理评论和编辑字段。',
  'tapd@0.1.6': '富文本解析改用 parse5 与 parse5-sax-parser，移除 htmlparser2 和 domutils 依赖链。补充原文位置、隐藏内容及深层、宽文档回归测试，保留描述编辑、Markdown 转换和预览能力。',
  'tapd@0.1.7': '默认按个人 token 对应的当前用户筛选，统一显示“与我相关”，工时登记人同步使用当前身份。身份无法识别时显示全部人员并提示原因，避免沿用固定姓名。封面和全部预览截图改用匿名示例数据。',
  'preview-extension@0.1.0': '新增 Office、Photoshop、图片和音视频的离线预览，可在工作区及插件内使用。',
  'preview-extension@0.1.1': '新增预览扩展 SVG 与 512 × 512 透明 PNG 图标资源，并通过目录封面在插件库列表展示图标。',
  'test-trial@0.2.1': '合并网页快速试跑、用例管理与回归测试，共用步骤、截图和视频回放。Playwright 与 Midscene 使用外部组件，支持仅错误节点截图，与录屏开关独立。使用现有可信 Worker，无需宿主补丁。',
  'terminal@0.1.0': '首次发布原生终端，支持多标签、分屏、搜索和 Shell 集成。包含 macOS arm64 程序、Ghostty 资源与许可证，需要支持原生页面的 Work。',
};

function git(...args) {
  return execFileSync('git', args, { cwd: root, maxBuffer: 50 << 20 });
}

// internal/plugins/tree.go visits each directory in UTF-16 order. A flat sort
// of full paths would incorrectly place "assets.png" before "assets/icon.png".
function comparePaths(a, b) {
  const left = a.split('/');
  const right = b.split('/');
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

function readPackage(rev) {
  const files = new Map();
  const listing = git('ls-tree', '-r', '-t', '-l', '-z', rev).toString().split('\0').filter(Boolean);
  if (listing.length > 2000) throw new Error('插件超过 2000 项 ' + rev);
  let size = 0;
  for (const row of listing) {
    const separator = row.indexOf('\t');
    const header = row.slice(0, separator);
    const name = row.slice(separator + 1);
    const [mode, type, oid, length] = header.split(/\s+/);
    if (!name || /[\x00-\x1f\\<>:"|?*]/.test(name) || name.split('/').some((part) => part.toLowerCase() === '.git')) {
      throw new Error('不支持的插件文件名 ' + row);
    }
    if (type === 'tree') continue;
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) throw new Error('只允许普通文件 ' + name);
    size += Number(length);
    if (size > 50 * 1024 * 1024) throw new Error('插件超过 50 MiB ' + rev);
    files.set(name, git('cat-file', 'blob', oid));
  }
  const manifest = JSON.parse(files.get('work-plugin.json'));
  for (const name of files.keys()) {
    if (name.split('/').some((part) => part.startsWith('.')) &&
      !(manifest.execution === 'trusted-native' && name === 'resources/ghostty/shell-integration/zsh/.zshenv')) {
      throw new Error('不支持的插件文件名 ' + name);
    }
  }
  const entries = [
    ...(manifest.contributes?.panels ?? []).map((panel) => panel.entry),
    ...(manifest.contributes?.previewProviders ?? []).map((provider) => provider.entry),
    ...(manifest.main ? [manifest.main] : []),
  ];
  for (const entry of entries) if (!files.has(entry)) throw new Error('缺少插件入口 ' + entry);
  if (manifest.execution === 'trusted-native') {
    const native = JSON.parse(files.get('native.json') ?? '{}');
    const executable = native.executable;
    const binary = files.get(executable);
    if (native.protocolVersion !== 0 || native.platform !== 'darwin' || native.arch !== 'arm64' ||
      native.resources !== 'resources' || !/^runtime\/darwin-arm64\/[^/]+$/.test(executable ?? '') ||
      !binary || binary.length < 32 || binary.readUInt32LE(0) !== 0xfeedfacf ||
      binary.readUInt32LE(4) !== 0x0100000c || binary.readUInt32LE(12) !== 2) {
      throw new Error('原生插件缺少有效的 macOS arm64 可执行程序 ' + rev);
    }
    if ([...files.keys()].some((name) => name.startsWith('runtime/') && name !== executable) ||
      !listing.some((row) => row.startsWith('100755 blob ') && row.endsWith('\t' + executable))) {
      throw new Error('原生插件须包含单个带执行权限的程序 ' + rev);
    }
    if (!files.has('resources/ghostty/shell-integration/zsh/.zshenv') ||
      !files.has('licenses/Ghostty.txt') || !files.has('licenses/ThirdParty.txt')) {
      throw new Error('原生插件缺少 Shell 集成资源或许可证 ' + rev);
    }
  }
  const hash = createHash('sha256').update('work-plugin-tree-v1\0');
  const length = Buffer.alloc(8);
  for (const name of [...files.keys()].sort(comparePaths)) {
    for (const bytes of [Buffer.from(name), files.get(name)]) {
      length.writeBigUInt64BE(BigInt(bytes.length));
      hash.update(length).update(bytes);
    }
  }
  return { files, contentHash: hash.digest('hex') };
}

function listing(folder, previous) {
  const path = folder + '/src';
  if (git('status', '--porcelain', '--', path, folder + '/package.json').length) {
    throw new Error('请先提交插件版本和安装文件 ' + folder);
  }
  const [commit, updatedAt] = git('log', '-1', '--format=%H%n%cI', 'HEAD', '--', path)
    .toString()
    .trim()
    .split('\n');
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('缺少插件提交 ' + path);
  const { files, contentHash } = readPackage(commit + ':' + path);
  const m = JSON.parse(files.get('work-plugin.json'));
  const id = owner + '.' + m.id;
  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  if (
    m.manifestVersion !== 0 ||
    m.pluginApi !== 0 ||
    !stable.test(m.version) ||
    m.engines?.work !== '>=0.1.0' ||
    m.version !== JSON.parse(git('show', 'HEAD:' + folder + '/package.json')).version
  ) {
    throw new Error('请核对插件清单、接口和版本 ' + id);
  }
  const old = previous.find((plugin) => plugin.id === id)?.releases[0];
  if (
    old &&
    old.contentHash !== contentHash &&
    m.version.localeCompare(old.version, 'en', { numeric: true }) <= 0
  ) {
    throw new Error('安装内容有变化，请将 ' + id + ' 的版本升至 ' + old.version + ' 以上');
  }
  function preview(img) {
    const data = files.get(img.path);
    if (!data?.length || data.length > 5 * 1024 * 1024) throw new Error('预览图缺失或过大 ' + img.path);
    const sha256 = createHash('sha256').update(data).digest('hex');
    if (img.sha256 && img.sha256 !== sha256) throw new Error('预览图摘要不符 ' + img.path);
    // The host reads previews from the catalog root, not the package root.
    return { ...img, path: path + '/' + img.path, sha256 };
  }
  // The host reads executable contributions from the package at review.
  const contributes = (m.contributes?.panels ?? []).map((panel) => {
    const page = m.leftSidebar?.find((item) => item.panel === panel.id);
    return {
      kind: 'panels',
      name: panel.title,
      detail: page ? '左侧菜单 · ' + page.title : '侧栏面板',
      icon: panel.icon,
    };
  });
  const providers = m.contributes?.previewProviders ?? [];
  for (const provider of providers) {
    contributes.push({ kind: 'previewProviders', name: provider.title ?? provider.id, detail: provider.extensions.join(' · ') });
  }
  for (const task of m.commands ?? []) {
    contributes.push({ kind: 'chat', name: task.title, detail: task.slash ? '/' + task.slash : '消息操作' });
  }
  for (const server of m.mcpServers ?? []) contributes.push({ kind: 'mcpServers', name: server.title, detail: '对话工具 · 默认' + (server.defaultEnabled === true ? '开启' : '关闭') });
  // Preview-only plugins have no panel icon. The host can display their bundled
  // PNG through its verified catalog-cover fallback without adding a panel.
  const previewOnly = providers.length > 0 && !m.main && contributes.every((item) => item.kind === 'previewProviders');
  const cover = m.cover ?? (previewOnly && files.has('icon.png') ? { path: 'icon.png', alt: m.name + ' 图标' } : undefined);
  const release = {
    name: m.name,
    version: m.version,
    commit,
    contentHash,
    updatedAt,
    changelog: notes[m.id + '@' + m.version],
    minimumWork: m.engines.work.slice(2),
    pluginApi: m.pluginApi,
    ...(providers.length && { fileTypes: [...new Set(providers.flatMap(provider => provider.extensions))] }),
    execution: m.execution,
    capabilities: m.capabilities,
    contributes,
    images: { cover: cover && preview(cover), screenshots: (m.screenshots ?? []).map(preview) },
  };
  return {
    id,
    description: m.description,
    categories: [
      ...(m.contributes?.panels?.length ? ['panels'] : []),
      ...(providers.length ? ['preview'] : []),
      ...(m.main ? ['integrations'] : []),
    ],
    source: { kind: 'git', url, ref: 'main', path },
    releases: [release],
  };
}

const { values } = parseArgs({ options: { check: { type: 'boolean' }, plugin: { type: 'string', multiple: true } } });
const previous = git('ls-tree', 'HEAD', '--', catalog).length
  ? JSON.parse(git('show', 'HEAD:' + catalog)).plugins
  : [];
// The previous catalog is only used to enforce version bumps for changed packages.
const selected = values.plugin ?? packages;
for (const folder of selected) if (!packages.includes(folder)) throw new Error('未登记的插件 ' + folder);
const generated = selected.map((folder) => listing(folder, previous));
// A targeted release keeps every other published package pinned to its reviewed commit.
const replacements = new Map(generated.map((plugin) => [plugin.id, plugin]));
const plugins = values.plugin ? [
  ...previous.map((plugin) => replacements.get(plugin.id) ?? plugin),
  ...generated.filter((plugin) => !previous.some((old) => old.id === plugin.id)),
] : generated;
if (new Set(plugins.map((plugin) => plugin.id)).size !== plugins.length) throw new Error('目录中有重复插件 ID');
const contents = JSON.stringify({ catalogVersion: 0, name: 'Work 插件', plugins }, null, 2) + '\n';
const file = resolve(root, catalog);
if (values.check) {
  if (readFileSync(file, 'utf8') !== contents) throw new Error('目录已过期，请运行 node scripts/catalog.mjs');
} else {
  writeFileSync(file, contents);
}
for (const { id, releases } of plugins) {
  const [r] = releases;
  console.log(id, r.version, r.commit, r.contentHash);
}
