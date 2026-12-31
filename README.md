# Work 插件目录

## 插件市场

[市场目录](work-catalog.json)提供以下六个插件，要求 Work 支持插件协议 `0` 和接口 `>=0.1.0`。接口版本与桌面应用版本独立。仅支持旧目录协议的 Work 无法加载此目录。

在 Work 的「插件市场」选择插件，核对版本、来源和权限后安装。也可以[在本地构建](#本地安装与开发)，在「添加插件 → 从文件夹」中选择[对应插件的安装目录](docs/packaging.md#安装位置)。

| 插件 | 版本 | 市场标识 | 入口与功能 |
| --- | --- | --- | --- |
| [钉钉助手](钉钉助手/README.md) | 0.1.4 | `ttt-white.chat-dingtalk` | 整理待办、消息、资料和表格，支持 `/ding-task` |
| [TAPD](研发协作/README.md) | 0.1.5 | `ttt-white.tapd` | 浏览迭代、筛选和处理工单，支持 `/tapd-story-doc` |
| [预览扩展](预览扩展/README.md) | 0.1.1 | `ttt-white.preview-extension` | 从文件预览入口离线查看 Office、PSD、图片及音视频 |
| [AI 测试助手](智能测试助手/README.md) | 0.2.0 | `ttt-white.test-trial` | 网页试跑、录屏、回放和脚本复跑，支持 `/test-trial`、`/test-trial-review` |
| [网页自动化测试](网页自动化测试/README.md) | 0.2.0 | `ttt-white.test-web` | 管理用例、数据集和回归套件，录制操作、按行复测，支持 `/test-web` |
| [终端](终端/README.md) | 0.1.0 | `ttt-white.terminal` | 原生终端，支持多标签、分屏和搜索，适用于 Apple 芯片 Mac |

- 终端当前提供 macOS arm64 原生运行程序，需要支持原生页面的 Work。Windows 和 Linux 暂无终端运行程序。
- 钉钉助手和 TAPD 需要 Node.js 24 或更高版本。钉钉助手的市场包只包含 macOS arm64 原生服务，适用于 Apple 芯片 Mac。Windows x64 需在对应平台构建后从文件夹安装。
- AI 测试助手通过本机 Worker 运行内置的 Playwright 和 Midscene。启用前请核对 Worker 信任。在「运行环境」中选择 Work 模型或自定义模型，按需准备 Chromium 和开启连续录屏。
- 网页自动化测试通过 Work 的网页测试服务录制和执行。在整页「测试设置 → 检查运行组件」中按需准备。两个测试插件都可从侧栏查看进度和停止运行。

各入口可以在「插件功能」中独立开关。整页和侧栏分别排版，整页的编辑、设置和确认操作从右侧展开。

## 添加目录与检查更新

如果市场中没有这些插件，打开「插件设置 → 目录来源」，选中以下仓库并点「刷新目录」。如果还没有这个来源，先添加仓库，分支填 `main`。Work 从仓库根目录读取[目录清单](work-catalog.json)。

```text
https://github.com/ttt-white/work-plugin.git
```

- Work 默认每天检查一次。可在已安装插件的「更多操作 → 检查更新」中立即查询。更新需要用户确认，移除目录后将停止从它检查更新。
- 更新取决于同一来源的更高版本和新的内容哈希。下载时，Work 会校验固定提交、身份、版本、执行类型和整个安装目录的哈希。更新后需重新核对授权和 Worker 信任。

## 本地安装与开发

[开发目标](scripts/plugins.mjs)包括「钉钉助手」「研发协作」「预览扩展」「智能测试助手」「网页自动化测试」和「终端」。宿主 SDK、组件快照和基础主题来自 `work-plugin/`。共用搜索、状态、空态和面板组合由 [shared/plugin-ui](shared/plugin-ui/README.md) 维护。界面规范见[桌面界面说明](docs/desktop-plugin-ui.md)和[界面设计记录](docs/plugin-design-system.md)。

在仓库根目录执行以下命令，同步公共源码后构建并核对插件。终端的原生编译需要 Apple 芯片 Mac 和 Xcode。

```sh
node scripts/sync-plugin-ui.mjs
node scripts/build.mjs
node scripts/build.mjs --check
node --test scripts/build.test.mjs scripts/catalog.test.mjs
node scripts/plugin-ui.browser.mjs
node scripts/panel-layout.browser.mjs
```

[打包约定](docs/packaging.md)规定每个插件只交付一份 `dist/`，清单、入口和资源直接放在其中。开发监听时加载 `src/`。文件夹来源使用 `local.` 标识，市场来源使用 `ttt-white.` 标识。两者的授权、私有存储和日志相互独立，切换来源前请备份数据。

终端使用独立的原生构建流程。在仓库根目录运行以下命令，构建后直接加载 `终端/dist/`。完整验证步骤见[终端说明](终端/README.md#构建与验证)。

```sh
node scripts/build.mjs 终端
node scripts/build.mjs 终端 --check
```

带网页界面的插件在资源与源码一致时，可于对应目录运行 `node build.mjs` 离线导出 `dist/`。修改源码后，在该目录执行以下命令，提交 `src/` 内的构建产物和 `ui-build.json`。不要提交本机连接配置。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
# 有界面测试脚本的插件还需运行 pnpm test:ui
```

## 发布新版本

1. 同步提高插件 `package.json` 和 `src/work-plugin.json` 中的版本，完成构建、测试并先提交插件代码。保持目录中的 ID、仓库地址和分支稳定。源码目录更名时，同步调整生成器中的路径，并在提交后重新生成清单。
2. 在 [scripts/catalog.mjs](scripts/catalog.mjs) 中补充对应版本的更新说明。在 [scripts/plugins.mjs](scripts/plugins.mjs) 登记要发布的插件。生成器只列出已登记的插件，删除登记后下次发布将从市场移除对应条目。使用完整 Git 历史，在仓库根目录生成和检查清单。

   ```sh
   node scripts/catalog.mjs
   node scripts/catalog.mjs --check
   node --test scripts/catalog.test.mjs
   ```

3. 如有 Work 源码，可用宿主加载器核对所有安装包。将 `/path/to/work` 换成宿主源码目录。

   ```sh
   WORK_PLUGIN_FIXTURES="$PWD" go -C /path/to/work test -count=1 -run '^TestWorkCatalogSnapshot$' ./internal/plugins
   ```

4. 将 `work-catalog.json` 和更新说明另行提交，再把两次提交一起推送到 `main`。生成器按插件读取最后修改 `src/` 的 Git 提交和原始文件，计算包与预览图的 SHA-256。只改了说明的提交不会改变插件版本。

终端发布时一并提交 `src/runtime/`、`src/resources/` 和 `src/licenses/`，包含 Shell 集成所需的 `.zshenv`。市场从固定提交的 `终端/src/` 安装，并校验完整目录的内容哈希。GitHub Releases 使用 `terminal-v0.1.0` 标签，安装包为 `terminal-0.1.0-darwin-arm64.zip`，ZIP 根目录直接放置 `dist/` 内的清单、入口和资源。
