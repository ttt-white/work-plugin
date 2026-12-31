# Work 插件目录

## 当前开发版

本地维护 [钉钉助手](钉钉助手/README.md) 和 [TAPD](研发协作/README.md)。两者使用当前目录中的 [work-plugin](work-plugin/README.md) 作为 SDK 和界面参考，要求 Work 插件协议 `0`、接口 `>=0.1.0`。参考包中的「随手记」示例不参与本地构建。

在 Work 的「添加插件 → 从文件夹」分别选择 [钉钉助手/dist](钉钉助手/dist/) 和 [研发协作/dist](研发协作/dist/)。两个插件都需要 Node.js 24 以上版本。钉钉还包含与系统架构匹配的 Go 服务。安装前请核对来源、权限和 Worker 信任。

| 插件 | 左侧菜单 | 右侧面板 | 任务命令 |
| --- | --- | --- | --- |
| 钉钉助手 | 待办、消息、资料和表格 | 钉钉任务待办、钉钉消息监听 | `/ding-task` |
| TAPD | 迭代、工单列表与详情 | 工单筛选及处理 | `/tapd-story-doc` |

各入口在宿主「插件功能」中独立开关。页面和侧栏分别排版，整页的编辑、设置和确认操作从右侧展开。构建与检查见[本地安装与开发](#本地安装与开发)。

## 市场版本记录

下表记录 [work-catalog.json](work-catalog.json) 中的历史版本及其接口要求。本地重构尚未发布。

在 [Work](https://github.com/ttt-white/work) 桌面端打开「插件市场」，搜索下表中的插件。选择「安装」后核对来源、版本和权限。表中的最低版本指 Work 插件接口版本，与桌面应用版本分开管理。

市场中 11 个业务插件及公共 SDK／随手记示例的完整功能、权限与运行条件，见[插件功能与统一授权规则](docs/plugin-permissions-and-features.md)。

| 插件 | 市场标识 | 版本 | 最低接口版本 | 用途 |
| --- | --- | --- | --- | --- |
| [钉钉助手](钉钉助手/README.md) | `ttt-white.chat-dingtalk` | 0.1.3 | 1.4.0 | 从群聊、单聊和近期表格中整理待办 |
| [TAPD](研发协作/README.md) | `ttt-white.tapd` | 0.1.4 | 1.11.0 | 浏览迭代、需求和 Bug，处理评论及修复草稿 |
| 工作日历 | `ttt-white.work-calendar` | 0.1.4 | 1.4.0 | 记录工作、补充日志、生成总结和导出 Markdown |
| 构建中心 | `ttt-white.build-center` | 0.3.2 | 1.8.0 | 手动或定时构建、只读巡检、任务成功后构建、查看结果和日志 |
| 知识库 | `ttt-white.knowledge-base` | 0.8.1 | 1.14.0 | 独立多目录 Markdown、知识库 MCP、原文预览和定时巡检 |
| Work Bot | `ttt-white.work-messages` | 0.1.3 | 1.13.0 | 助手对话、收件箱、任务派发、审批、交付和定时跟进 |
| Work MD Bot | `ttt-white.work-md-bot` | 0.1.0 | 1.14.0 | 用 Markdown 定义角色与流程，预览确认后执行并验收 |
| 接口测试 | `ttt-white.test-api` | 0.1.2 | 1.6.0 | 导入 OpenAPI，编辑 HTTP 请求和断言，复制 JSON |
| 网页自动化测试 | `ttt-white.test-web` | 0.1.4 | 1.12.0 | 编写网页用例，管理数据集和回归套件 |
| AI 测试助手 | `ttt-white.test-trial` | 0.1.4 | 1.12.0 | 编排网页任务，确认试跑，查看回放并导出脚本 |
| 本机应用测试 | `ttt-white.test-desktop` | 0.1.3 | 1.12.0 | 在 macOS 上选择窗口，编排并确认执行应用操作 |

历史版的功能、授权、宿主补丁和安装包体积可查阅[授权记录](docs/unified-file-permissions.md)、[宿主集成计划](docs/work-plugin-host-optimization.md)和[安装包体积记录](docs/plugin-package-size.md)。市场目录固定到原提交，其他插件移出工作目录后仍保留其发布记录、路径和预览图。

## 添加目录与检查更新

如果市场中没有这些插件，打开「插件设置 → 目录来源」，选中以下仓库并点「刷新目录」。如果还没有这个来源，先添加仓库，分支填 `main`。Work 从仓库根目录读取[目录清单](work-catalog.json)。

```text
https://github.com/ttt-white/work-plugin.git
```

- Work 默认每天检查一次。可在已安装插件的「更多操作 → 检查更新」中立即查询。更新需要用户确认，移除目录后将停止从它检查更新。
- 更新取决于同一来源的更高版本和新的内容哈希。下载时，Work 会校验固定提交、身份、版本、执行类型和整个安装目录的哈希。更新后需重新核对授权和 Worker 信任。

## 本地安装与开发

[开发目标](scripts/plugins.mjs)限定为「钉钉助手」和「研发协作」。宿主 SDK、组件快照和基础主题来自 `work-plugin/`。共用搜索、状态、空态和面板组合由 [shared/plugin-ui](shared/plugin-ui/README.md) 维护。界面规范见[桌面界面说明](docs/desktop-plugin-ui.md)和[界面设计记录](docs/plugin-design-system.md)。

在仓库根目录执行以下命令，同步公共源码后构建并核对两个插件。

```sh
node scripts/sync-plugin-ui.mjs
node scripts/build.mjs
node scripts/build.mjs --check
node --test scripts/build.test.mjs scripts/catalog.test.mjs
node scripts/plugin-ui.browser.mjs
node scripts/panel-layout.browser.mjs
```

[打包约定](docs/packaging.md)规定每个插件只交付一份 `dist/`，清单、入口和资源直接放在其中。开发监听时加载 `src/`。文件夹来源使用 `local.` 标识，市场来源使用 `ttt-white.` 标识。两者的授权、私有存储和日志相互独立，切换来源前请备份数据。

未修改源码时，在对应插件目录运行 `node build.mjs` 可离线导出 `dist/`。修改源码后，在该目录执行以下命令，提交 `src/` 内的构建产物和 `ui-build.json`。不要提交本机连接配置。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
pnpm test:ui
```

## 发布新版本

1. 同步提高插件 `package.json` 和 `src/work-plugin.json` 中的版本，完成构建、测试并先提交插件代码。保持目录中的 ID、仓库地址和分支稳定；源码目录更名时，同步调整生成器中的路径，并在提交后重新生成清单。
2. 在 [scripts/catalog.mjs](scripts/catalog.mjs) 中补充对应版本的更新说明。新增插件时在 [scripts/plugins.mjs](scripts/plugins.mjs) 登记目录。使用完整 Git 历史，在仓库根目录生成和检查清单。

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

## Work Bot 历史记录

Work Bot 提供助手对话、收件箱、任务派发与定时跟进，使用青绿色对话机器人图标，需要 Work 接口 1.13.0。可从市场安装，也可从对应提交构建后安装。首次启用备份并迁移旧数据；更名保留插件标识与数据路径。

此前配合 Work 0.3.7 发布的版本中，新增 Work MD Bot 0.1.0；知识库 0.8.1 提供结论式问答与统一结果侧栏；Work Bot 为 0.1.3，公共 SDK 为 1.14.1。网页测试 0.1.4 采用按需下载的独立共享运行服务 testing-runtime-v0.1.1（13.67 MB），优先使用本机组件，不包含在 Work 主安装包中。测试凭据继续使用隔离的本地文件。
