export const targets = [
  "darwin-amd64",
  "darwin-arm64",
  "linux-amd64",
  "linux-arm64",
  "windows-amd64",
  "windows-arm64",
];
export function runtimeFiles(work, version) {
  if (
    work.id !== "work-md-bot" ||
    work.version !== version ||
    work.engines?.work !== ">=1.14.0" ||
    work.service?.protocol !== 1 ||
    work.service?.scope !== "application" ||
    work.execution !== "trusted-worker" ||
    work.main !== "worker.mjs"
  )
    throw Error("消息服务清单无效");
  return new Set([
    "work-plugin.json",
    "sdk.ts",
    work.main,
    "messages.react.js",
    "THIRD-PARTY.md",
    "LICENSE-agent-icons.txt",
    "work-bot.svg",
    ...work.contributes.themes.map(({ path }) => path),
    ...(work.cover ? [work.cover.path] : []),
    ...work.screenshots.map(({ path }) => path),
    "bin/checksums.json",
    ...targets.map((t) => "bin/" + t + ".br"),
  ]);
}
