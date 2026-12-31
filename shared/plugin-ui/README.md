# 插件共用界面

[work-plugin](../../work-plugin/README.md) 提供 SDK、`work-ui.json` 锁定的原始组件和 `ui/theme.css`。每个插件都带一份离线源码。运行和独立导出无需读取参考目录。

- `panel-layout.tsx` 提供右侧抽屉、侧栏和停靠式面板的标题、间距与滚动布局。整页使用独立布局。
- `components/ui/` 提供搜索、空态和状态标记。钉钉助手另用命令菜单，TAPD 另用进度条。
- `themes/研发协作.css` 为工单的六种状态补充颜色映射，优先采用 Work 的主题变量。

旧的 `shared/plugin-ui/theme.css` 和其他插件专用扩展保留供查阅。修改参考包或共用组合后，在仓库根目录执行以下命令。

```sh
node scripts/sync-plugin-ui.mjs
node scripts/sync-plugin-ui.mjs --check
```

同步脚本先校验参考包的组件哈希，再按 [开发目标](../../scripts/plugins.mjs) 更新两个插件的本地文件。插件层扩展不能覆盖锁定快照。`--check` 只检查差异。新增定向组件时更新脚本的 `sharedFiles`。

各插件仍独立执行 `pnpm check:ui`、`pnpm typecheck`、`pnpm build` 和 `pnpm test`。仓库整体交付前执行 `node scripts/build.mjs --check`，会同时检查共用源码是否同步和各插件 `dist/` 是否完整。

行为回归：

```sh
node scripts/plugin-ui.browser.mjs
node scripts/panel-layout.browser.mjs
```

两个脚本均可追加插件目录名，仅验证该插件。前者检查共用组件行为、主题和窄窗口，后者检查 Panel 的尺寸、滚动、关闭和焦点。预览与截图只使用内存示例数据。
