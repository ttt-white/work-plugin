# 预览扩展

修改界面前阅读 [.agents/skills/work-plugin-ui/SKILL.md](.agents/skills/work-plugin-ui/SKILL.md)。沿用 Work SDK、统一控件和主题。入口为 src/work-plugin.json 中的 previewProviders，仅读取当前文件，不联网、不申请面板权限。修改 ui/ 源码后运行 pnpm check:ui、pnpm typecheck、pnpm build 和 pnpm test。按仓库规则只交付根目录 dist/。
