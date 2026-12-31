# 预览扩展

在 Work 中打开 Office 文档、PSD、图片或音视频时，宿主按[清单](src/work-plugin.json)选择相应的预览入口。插件仅读取当前文件，离线运行，无需面板权限。

图标采用蓝色预览窗口、白色眼睛与青色叠页，提供可编辑的 [SVG](src/icon.svg) 和 512 × 512 透明底 [PNG](src/icon.png)，随插件复制到 `dist/`。当前宿主仅从面板声明读取图标，纯预览插件暂不在插件列表展示该图标。

从文件夹安装时选择 [dist/](dist/)。已有生成资源可用 Node.js 24 或更高版本运行 `node build.mjs` 离线重建。修改界面后，在本目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
```
