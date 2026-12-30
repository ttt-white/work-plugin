// Work uses the registered panel icon. The toolbar also embeds the local image.
export function runtimeFiles(work, version) {
  if (
    work?.manifestVersion !== 2 ||
    work.engines?.work !== '>=1.11.0' ||
    Object.keys(work.engines).length !== 1 ||
    Object.hasOwn(work, 'icon')
  )
    throw new Error('请使用 work-plugin.json v2 和 engines.work，图标应声明在面板中');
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
    command?.id !== 'tapd-fix' ||
    command.slash !== 'tapd-fix' ||
    command.template !== '{{input}}' ||
    command.messageAction
  ) {
    throw new Error('请保留 TAPD 的 /tapd-fix 任务命令和输入模板');
  }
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
    page.entry !== 'page.html'
  )
    throw new Error('TAPD 需要独立的面板和整页入口');
  if (!work.cover || !Array.isArray(work.screenshots) || !work.screenshots.length)
    throw new Error('请提供 TAPD 封面和截图');
  const images = ['assets/icon.png', work.cover.path, ...work.screenshots.map(({ path }) => path)];
  for (const path of images) {
    if (typeof path !== 'string' || !/^assets\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/.test(path))
      throw new Error('TAPD 图片路径无效 ' + path);
  }
  return new Set([
    'work-plugin.json',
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
