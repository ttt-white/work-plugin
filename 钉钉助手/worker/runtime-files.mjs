// Restrict distributed binaries only. The Go service remains portable.
export const supportedTargets = ['darwin-amd64', 'darwin-arm64', 'linux-amd64', 'linux-arm64', 'windows-amd64', 'windows-arm64'];
export function packageTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin' && arch === 'arm64') return 'darwin-arm64';
  if (platform === 'win32' && arch === 'x64') return 'windows-amd64';
  throw new Error('安装包仅支持 macOS arm64 与 Windows x64，当前为 ' + platform + '-' + arch);
}

export function runtimeFiles(work, version) {
  if (
    work?.manifestVersion !== 0 ||
    work.pluginApi !== 0 ||
    work.id !== 'chat-dingtalk' ||
    work.publisher !== 'local' ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    work.version !== version ||
    work.engines?.work !== '>=0.1.0' ||
    Object.keys(work.engines).length !== 1 ||
    Object.hasOwn(work, 'icon') ||
    work.execution !== 'trusted-worker' ||
    work.main !== 'worker.mjs'
  )
    throw new Error('请核对钉钉助手的标识、版本和 Worker 入口');
  const capabilities = ['notifications:show', 'agent:launch', 'automation:write'];
  if (
    !Array.isArray(work.capabilities) ||
    work.capabilities.length !== capabilities.length ||
    !capabilities.every((name) => work.capabilities.includes(name))
  )
    throw new Error('请核对钉钉助手的通知、任务和自动化权限');
  const command = work.commands?.[0];
  if (
    work.commands?.length !== 1 ||
    command?.id !== 'follow-up' ||
    command.slash !== 'ding-task' ||
    command.template !== '{{input}}' ||
    command.messageAction
  )
    throw new Error('请保留 /ding-task 命令和任务模板');
  const panels = work.contributes?.panels;
  const page = work.leftSidebar?.[0];
  if (
    panels?.length !== 2 ||
    panels.some((p) => p.icon !== 'dingtalk') ||
    !panels.some((p) => p.id === 'tasks' && p.entry === 'panel.html' && p.frame === 'iframe') ||
    !panels.some((p) => p.id === 'inbox' && p.entry === 'inbox.html' && p.frame === 'iframe') ||
    work.leftSidebar?.length !== 1 ||
    page?.panel !== 'tasks' ||
    (page.frame !== undefined && page.frame !== 'iframe') ||
    page.entry !== 'page.html'
  )
    throw new Error('钉钉助手需要待办、消息面板和待办整页入口');
  if (!work.cover || !Array.isArray(work.screenshots) || !work.screenshots.length)
    throw new Error('请提供钉钉封面和截图');
  const images = [work.cover, ...work.screenshots].map(({ path }) => {
    if (!/^assets\/[a-z-]+\.(?:png|webp)$/.test(path)) throw new Error('钉钉图片路径无效 ' + path);
    return path;
  });
  return new Set([
    'work-plugin.json',
    'sdk.ts',
    work.main,
    'GEIST-LICENSE.txt',
    'SHADCN-LICENSE.md',
    'THIRD-PARTY.md',
    'THIRD_PARTY_NOTICES.txt',
    'assets/icon.png',
    ...images,
    ...['inbox', 'page', 'panel'].flatMap((name) => ['html', 'js', 'css'].map((ext) => name + '.' + ext)),
    'bin/checksums.json',
    'bin/' + packageTarget() + '.br',
  ]);
}
