import { readFileSync } from 'node:fs';
import { storyDocId } from '../shared/protocol.ts';

const skill = 'skills/' + storyDocId + '/';
const instructions = skill + 'SKILL.md';
const downloader = skill + 'scripts/download-images.mjs';

// Work uses the registered panel icon. The toolbar also embeds the local image.
export function runtimeFiles(work, version) {
  if (
    work?.manifestVersion !== 0 ||
    work.pluginApi !== 0 ||
    work.engines?.work !== '>=0.1.0' ||
    Object.keys(work.engines).length !== 1 ||
    Object.hasOwn(work, 'icon')
  )
    throw new Error('请使用 work-plugin.json v0、pluginApi 0 和 engines.work >=0.1.0，图标应声明在面板中');
  if (
    work.publisher !== 'local' ||
    work.id !== 'tapd' ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    work.version !== version ||
    work.main !== 'worker.mjs' ||
    work.execution !== 'trusted-worker'
  )
    throw new Error('请核对 TAPD 标识、版本和 Worker 入口');
  const permissions = ['storage:own', 'agent:launch', 'automation:write'];
  if (
    !Array.isArray(work.capabilities) ||
    work.capabilities.length !== permissions.length ||
    !permissions.every((name) => work.capabilities.includes(name))
  ) {
    throw new Error('请核对 TAPD 的存储、任务和自动化权限');
  }
  const command = work.commands?.[0];
  if (
    work.commands?.length !== 1 ||
    command?.id !== storyDocId ||
    command.slash !== storyDocId ||
    command.title !== '一键修复' ||
    command.defaultEnabled !== true ||
    command.template !== '{{input}}' ||
    command.messageAction
  ) {
    throw new Error('请核对 TAPD 的 /tapd-story-doc 一键修复命令');
  }
  const skillSource = readFileSync(new URL('../src/' + instructions, import.meta.url), 'utf8');
  if (!skillSource.split(/\r?\n/).includes('name: ' + storyDocId) || !skillSource.includes('scripts/download-images.mjs'))
    throw new Error('请核对 tapd-story-doc 技能名称与下载工具路径');
  const panels = work.contributes?.panels;
  const panel = panels?.[0];
  const page = work.leftSidebar?.[0];
  if (
    panels?.length !== 1 ||
    panel?.id !== work.id ||
    panel.icon !== 'tapd' ||
    panel.entry !== 'panel.html' ||
    panel.frame !== 'iframe' ||
    work.leftSidebar?.length !== 1 ||
    page?.panel !== panel.id ||
    (page.frame !== undefined && page.frame !== 'iframe') ||
    page.entry !== 'page.html'
  )
    throw new Error('TAPD 需要独立的面板和整页入口');
  const query = work.queries?.[0];
  if (
    work.queries?.length !== 1 ||
    query?.id !== 'related' ||
    query.panel !== panel.id ||
    !Array.isArray(query.methods) ||
    query.methods.length !== 2 ||
    !query.methods.includes('tapd.connect') ||
    !query.methods.includes('tapd.list')
  )
    throw new Error('请保留 TAPD 相关工单的只读查询入口');
  if (!work.cover || !Array.isArray(work.screenshots) || !work.screenshots.length)
    throw new Error('请提供 TAPD 封面和截图');
  const images = ['assets/icon.png', work.cover.path, ...work.screenshots.map(({ path }) => path)];
  for (const path of images) {
    if (typeof path !== 'string' || !/^assets\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/.test(path))
      throw new Error('TAPD 图片路径无效 ' + path);
  }
  return new Set([
    'work-plugin.json',
    instructions,
    downloader,
    'sdk.ts',
    work.main,
    'GEIST-LICENSE.txt',
    'SHADCN-LICENSE.md',
    'THIRD-PARTY.md',
    panel.entry,
    'panel.js',
    'panel.css',
    page.entry,
    'page.js',
    'page.css',
    ...images,
  ]);
}
