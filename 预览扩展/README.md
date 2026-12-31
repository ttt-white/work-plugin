# 预览扩展

在 Work 中打开 Office 文档、PSD、图片或音视频时，宿主按[清单](src/work-plugin.json)选择相应的预览入口。插件仅读取当前文件，离线运行，无需面板权限。

图标采用蓝色预览窗口、白色眼睛与青色叠页，提供可编辑的 [SVG](src/icon.svg) 和 512 × 512 透明底 [PNG](src/icon.png)，随插件复制到 `dist/`。目录生成器将纯预览插件的 `icon.png` 用作默认封面，填写已提交文件的路径和 SHA-256，供插件库列表显示；显式声明的封面优先。目录发布后，在 Work 中刷新插件目录即可读取。宿主的专用图标读取仍限于面板，因此详情页标题图标和仅从文件夹加载的插件仍使用默认图形。

从文件夹安装时选择 [dist/](dist/)。已有生成资源可用 Node.js 24 或更高版本运行 `node build.mjs` 离线重建。修改界面后，在本目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
```
