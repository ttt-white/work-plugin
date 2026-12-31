// Build Work's v2 catalog from committed blobs. No checkout filters, dist/ files
// or untracked local settings can become part of an install or its digest.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { root, plugins as packages } from './plugins.mjs';
const catalog = 'work-catalog.json';
const owner = 'ttt-white';
const url = 'https://github.com/' + owner + '/work-plugin.git';
const notes = {
  'preview-extension@0.1.0': '新增 Office、Photoshop、图片和音视频的离线预览，可在工作区及插件内使用。',
  'work-md-bot@0.1.0': '新增 Markdown 角色、策略和固定依赖图，支持计划预览确认、版本化交付验收、人工确认及有界修复重试。需要 Work 0.3.7。',
  'work-messages@0.1.3': '同步公共 SDK 1.14.1 的执行验收类型，保留已有会话、任务身份、权限和私有数据。',
  'knowledge-base@0.8.1': '改用插件内问答与结果侧栏，集中呈现结论、流程和引用，改善窄屏布局、目录管理与模型设置。保留多目录资料和 MCP。',
  'test-web@0.1.4': '配合 Work 0.3.7 按需下载固定摘要的共享运行服务，优先使用本机组件，减少独立运行包体积。',
  'chat-dingtalk@0.1.3': '缩减六平台通用安装包，原生服务采用 Brotli 压缩，主图和截图改为无损 WebP。保留现有功能、账号、权限和数据。',
  'work-messages@0.1.2': '缩减六平台通用安装包，原生服务采用 Brotli 压缩，移除重复界面资源，主图和截图改为无损 WebP。保留会话、任务身份、权限与数据。',
  'tapd@0.1.4': '压缩 Worker 及依赖，截图改为无损 WebP，减少安装包体积。保留现有功能、连接配置、需求和 Bug 草稿。',
  'test-desktop@0.1.3': '同步公共 UI、目标选择与窄屏步骤编辑，保留原有授权、方案和脱敏记录；配合 Work 0.3.5 使用不依赖钥匙串的宿主。',
  'test-trial@0.1.4': '同步公共 UI，与网页测试共用运行组件。配合 Work 0.3.5 使用按项目及入口隔离的本地凭据，不再访问系统钥匙串；旧登录和模型认证需重新保存。',
  'test-web@0.1.3': '统一编辑、录制、执行与回放，复用本机或共享组件，原位切换工作区。配合 Work 0.3.5 使用本地凭据，不再访问系统钥匙串；旧登录需重新保存。',
  'test-api@0.1.2': '同步公共 UI 与共享测试服务。配合 Work 0.3.5 将凭据保存在本地文件，按项目隔离，不再访问系统钥匙串；旧认证需重新保存，用例与报告保留。',
  'build-center@0.3.2': '同步公共控件与浮层，保留插件内 Jenkins MCP 连接、手动构建及自动化配置。',
  'work-calendar@0.1.4': '同步 Work 公共 UI，改善日历编辑、浮层焦点和中文输入，保留工作日志与草稿。',
  'tapd@0.1.3': '同步 Work 公共 UI，改善轻量浮层、中文输入与键盘操作，保留已有需求和 Bug 草稿。',
  'chat-dingtalk@0.1.2': '同步 Work 公共 UI，统一浮层、键盘焦点与中文输入处理，保留现有账号和数据。',
  'work-messages@0.1.1': '同步公共 SDK 1.14 与 Work 公共 UI，改善浮层、焦点和中文输入，保留会话、任务身份与授权。',
  'work-messages@0.1.0': 'Work Bot 助手对话、收件箱、派单和定时跟进独立交付，支持原生工作区聊天、审批、交付与可选主题，首次启用备份并迁移旧消息记录。需要 Work 插件接口 1.13.0。',
  'chat-dingtalk@0.1.0': '从钉钉群聊、单聊和近期表格收集待办，支持在 Work 中继续处理。',
  'chat-dingtalk@0.1.1': '统一桌面控件密度，改进待办、消息、表格与设置中的轻量操作浮层，保留草稿、中文输入及现有账号和数据。',
  'tapd@0.1.1': '需求和 Bug 列表接近底部时自动加载下一页。读取失败后可原位重试。',
  'tapd@0.1.2': '改进紧凑控件与字段编辑，需求描述仅供预览，新增与我相关的工单查询供 Work Bot 调用。需要 Work 插件接口 1.11.0。',
  'work-calendar@0.1.1': '宽屏下并排编辑手写补充和总结，窄屏下改为上下排列。工作时间线在编辑区下方。',
  'work-calendar@0.1.2': '工作日历整页和今日工作面板新增日历时钟图标。已内置该图标的 Work 也会在菜单、侧栏和插件市场显示它。',
  'work-calendar@0.1.3': '改进日历与时钟图标、桌面控件密度和工作日志编辑，共用 Work 模型选择器。市场和侧栏图标由 Work 内置提供。',
  'build-center@0.2.2': '支持产品和项目流水线、参数确认、构建跟踪、失败日志及离线记录对照。',
  'build-center@0.3.0': '新增独立定时构建、只读巡检和任务成功后构建，按授权快照执行，保留流水线预览、部署确认及回执核对。需要 Work 插件接口 1.8.0。',
  'build-center@0.3.1': '界面统一使用 Jenkins 名称，支持在插件内配置 MCP 地址和授权，也可选择读取本机连接；手动构建与后台自动化共用所选配置。',
  'knowledge-base@0.2.0': '检索本地文档，核对原文并将选中的证据加入 Work 任务草稿。',
  'knowledge-base@0.3.0': '新增智能检索，可选本地模型或 Work 宿主模型。配套 Work 支持逐次确认并按原文重排，全文搜索始终在本机完成。',
  'knowledge-base@0.4.1': '整页和侧栏支持连续追问、停止、重试与原文引用。配套 Work 可实时显示宿主模型返回的正文。更新后请重新信任并启动知识库 Worker。',
  'knowledge-base@0.5.0': '新增流程核对清单和文件名预览。配套 Work 支持多选项目检索源码，已关联模型直接流式回答。更新后请重新信任并启动 Worker。',
  'knowledge-base@0.5.1': '新增流程清单和文件名预览，修复设置页定位。配套 Work 支持多项目源码检索，已关联模型直接流式回答。更新后请重新信任并启动 Worker。',
  'knowledge-base@0.8.0': '支持在插件内关联多个目录并递归读取 Markdown，无需加入 Work 项目。新增默认关闭的知识库 MCP，可在功能中启用，让应用内编程对话查询和读取原文。需要 Work 0.3.5，更新后请重新信任 Worker 并关联目录。',
  'knowledge-base@0.7.2': '修正文档目录不可用的误导性权限提示，区分未加入 Work、路径不存在、目录结构不匹配和系统权限不足，在状态、提问与同步中显示具体原因。已授权的文档目录仍须加入 Work 项目；模型菜单定位修复由 Work 0.3.2 提供。',
  'knowledge-base@0.7.1': '使用 Work 原生聊天入口，资料与设置独立打开；统一授权并从 Work 获取项目目录，资料须位于已加入的项目内，支持文档巡检。需要 Work 插件接口 1.12.0，更新后请重新信任 Worker。',
  'test-api@0.1.0': '导入 OpenAPI，编辑 HTTP 请求和断言，复制 JSON。执行和回归报告需使用接入版及宿主接口测试服务。',
  'test-api@0.1.1': '改进接口编辑、回归记录及报告的紧凑布局和轻量浮层，保留窄屏操作与草稿。市场提供编辑版，实际执行仍需配套宿主服务。',
  'test-web@0.1.0': '编写网页用例，管理数据集和回归套件。录制、执行和回放需使用运行版及宿主网页测试服务。',
  'test-web@0.1.1': '支持从用例库切换工作区项目，按项目授权并加载用例。存在未保存的用例或正在录制时会提示先处理。',
  'test-web@0.1.2': '统一提供编辑、录制、执行和回放。共享本地运行环境，本机组件达到最低版本直接复用，缺失或过低再准备。工作区原位切换，保留页面避免闪烁。需要支持共享运行环境的 Work。',
  'test-trial@0.1.3': '网页试跑采用覆盖全部 Work 项目的统一授权，改进窄屏编辑与回放控件，切换项目不重复授权，执行仍逐次审阅。需要 Work 插件接口 1.12.0。',
  'test-trial@0.1.1': '在助手顶部为当前项目开启网页试跑。Work 负责安装组件、配置模型与逐次确认，支持回放和脚本复跑。当前运行包适用于 Apple 芯片 Mac。',
  'test-trial@0.1.0': '用自然语言整理网页测试步骤，预览回放并导出脚本。实际执行需宿主提供网页试跑服务。',
  'test-desktop@0.1.0': '在 macOS 上选择应用窗口，编排操作和检查步骤。经 Work 确认后执行，可回看脱敏记录。',
  'test-desktop@0.1.1': '改进窄屏下的步骤编排和方案查找。调整窗口宽度时保留控件筛选和草稿，运行时自动滚动到当前步骤并保持停止按钮可见。',
  'test-desktop@0.1.2': '本机测试采用覆盖全部 Work 项目的统一授权，改进紧凑控件与目标选择。需要 Work 插件接口 1.12.0、本机测试服务及 macOS 辅助功能权限，执行仍逐次审阅。',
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
    if (!name || /[\x00-\x1f\\<>:"|?*]/.test(name) || name.split('/').some((part) => part.startsWith('.'))) {
      throw new Error('不支持的插件文件名 ' + row);
    }
    if (type === 'tree') continue;
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) throw new Error('只允许普通文件 ' + name);
    size += Number(length);
    if (size > 50 * 1024 * 1024) throw new Error('插件超过 50 MiB ' + rev);
    files.set(name, git('cat-file', 'blob', oid));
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
    !m.engines?.work?.startsWith('>=') ||
    !stable.test(m.engines.work.slice(2)) ||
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
    images: { cover: m.cover && preview(m.cover), screenshots: (m.screenshots ?? []).map(preview) },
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

const { values } = parseArgs({ options: { check: { type: 'boolean' } } });
const previous = git('ls-tree', 'HEAD', '--', catalog).length
  ? JSON.parse(git('show', 'HEAD:' + catalog)).plugins
  : [];
// Keep releases outside this working tree pinned to their commits, paths and positions.
const updates = packages.map((folder) => listing(folder, previous));
const active = new Map(updates.map(plugin => [plugin.id, plugin]));
if (active.size !== updates.length) throw new Error('目录中有重复插件 ID');
const plugins = previous.map(plugin => active.get(plugin.id) ?? plugin);
for (const plugin of updates) {
  if (!previous.some(item => item.id === plugin.id)) plugins.push(plugin);
}
if (new Set(plugins.map((plugin) => plugin.id)).size !== plugins.length) throw new Error('目录中有重复插件 ID');
const contents = JSON.stringify({ catalogVersion: 2, name: 'Work 插件', plugins }, null, 2) + '\n';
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
