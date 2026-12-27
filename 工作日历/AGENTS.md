# Work 插件开发

涉及插件界面时，先读 [work-plugin-ui](.agents/skills/work-plugin-ui/SKILL.md)。业务层统一使用 `ui/components/ui` 中的 shadcn/ui 组件与 Work 主题，禁止直接编写原生交互控件或浏览器弹窗。按入口修改 `ui/panel.tsx` 或 `ui/page.tsx` 等源码，保留 `src/` 下的清单和宿主接口。

在本目录用 `pnpm dev` 监听 Work 开发文件夹，用 `pnpm preview` 启动隔离的浏览器预览。两个入口复用相同的界面源码。预览适配器、示例和本地存储只在 `tests/preview/` 中使用，禁止连接真实项目、日志或模型。

从本目录执行 `pnpm check:ui`、`pnpm typecheck`、`pnpm build` 和 `pnpm test`。修改预览后用 `pnpm test:preview` 验证。面板产物由构建生成，交付目录为 `dist/<id>/`。
