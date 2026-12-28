export function runtimeFiles(work, version) {
  if (
    work.id !== 'build-center' ||
    work.version !== version ||
    work.main !== 'worker.mjs' ||
    work.execution !== 'trusted-worker'
  )
    throw new Error('请核对构建中心的标识、版本和 Worker 入口');
  return new Set([
    'sdk.ts',
    'work-plugin.json',
    'worker.mjs',
    'panel.html',
    'panel.css',
    'panel.js',
    'GEIST-LICENSE.txt',
    'JENKINS-LICENSE.md',
    'SHADCN-LICENSE.md',
    'THIRD-PARTY.md',
    ...[work.cover, ...(work.screenshots ?? [])].filter(Boolean).map((item) => item.path),
  ]);
}
