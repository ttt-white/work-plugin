# Work 插件目录

在 [Work](https://github.com/ttt-white/work) 桌面端打开「插件市场」，搜索下表中的插件。选择「安装」后核对来源、版本和权限。表中的最低版本指 Work 插件接口版本，与桌面应用版本分开管理。

当前 11 个业务插件及公共 SDK／随手记示例的完整功能、权限与运行条件，见[插件功能与统一授权规则](docs/plugin-permissions-and-features.md)。下表列出本次市场版本，安装内容与固定提交以[市场目录](work-catalog.json)为准；公共 SDK／随手记示例单独维护。

| 插件 | 市场标识 | 版本 | 最低接口版本 | 用途 |
| --- | --- | --- | --- | --- |
| [钉钉助手](钉钉助手/README.md) | `ttt-white.chat-dingtalk` | 0.1.3 | 1.4.0 | 从群聊、单聊和近期表格中整理待办 |
| [TAPD](研发协作/README.md) | `ttt-white.tapd` | 0.1.4 | 1.11.0 | 浏览迭代、需求和 Bug，处理评论及修复草稿 |
| [工作日历](工作日历/README.md) | `ttt-white.work-calendar` | 0.1.4 | 1.4.0 | 记录工作、补充日志、生成总结和导出 Markdown |
| [构建中心](构建中心/README.md) | `ttt-white.build-center` | 0.3.2 | 1.8.0 | 手动或定时构建、只读巡检、任务成功后构建、查看结果和日志 |
| [知识库](知识库/README.md) | `ttt-white.knowledge-base` | 0.8.1 | 1.14.0 | 独立多目录 Markdown、知识库 MCP、原文预览和定时巡检 |
| [Work Bot](消息/README.md) | `ttt-white.work-messages` | 0.1.3 | 1.13.0 | 助手对话、收件箱、任务派发、审批、交付和定时跟进 |
| [Work MD Bot](文档流程助手/README.md) | `ttt-white.work-md-bot` | 0.1.0 | 1.14.0 | 用 Markdown 定义角色与流程，预览确认后执行并验收 |
| [接口测试](接口测试/README.md) | `ttt-white.test-api` | 0.1.2 | 1.6.0 | 导入 OpenAPI，编辑 HTTP 请求和断言，复制 JSON |
| [网页自动化测试](网页自动化测试/README.md) | `ttt-white.test-web` | 0.1.4 | 1.12.0 | 编写网页用例，管理数据集和回归套件 |
| [AI 测试助手](智能测试助手/README.md) | `ttt-white.test-trial` | 0.1.4 | 1.12.0 | 编排网页任务，确认试跑，查看回放并导出脚本 |
| [本机应用测试](本机应用测试/README.md) | `ttt-white.test-desktop` | 0.1.3 | 1.12.0 | 在 macOS 上选择窗口，编排并确认执行应用操作 |

本地插件源码文件夹统一使用中文名称。其中「研发协作」对应 TAPD，「文档流程助手」对应 Work MD Bot，「插件开发包」维护公共 SDK 与随手记示例。插件标识与目录名称分别管理。市场清单固定到历史 Git 提交，其路径与预览图地址保留该提交中的原目录名；提交目录改名后，可按发布流程重新生成清单。

钉钉助手 0.1.3、Work Bot 0.1.2、TAPD 0.1.4 缩减了安装资源，ZIP 分别约 17.05、22.77、1.81 MB。钉钉助手与 Work Bot 继续提供六平台通用包；方法、对照数据及发布复核见[安装包体积记录](docs/plugin-package-size.md)。

## 切换项目与授权

统一规则是：**按插件及能力授权，覆盖 Work 已加入的项目，不再单独授权某个项目。** 项目切换、任务目标和知识库资料关联用于选择业务范围；测试执行、版本信任、外部账号及系统权限仍分别处理。新增和移除项目的范围规则见[完整权限文档](docs/plugin-permissions-and-features.md)。

**当前源码已统一授权：** 详情、整页和安装入口均覆盖 Work 已加入及以后加入的全部项目。旧单项目授权保留供清理，但不再生效，需要确认新的统一范围。项目切换后不重复授权。知识库 0.8.0 要求 Work 0.3.5（插件接口 1.14）；文档目录在插件内独立关联，无需加入 Work 项目。详见[实施记录](docs/unified-file-permissions.md)。

项目下拉和授权入口由 Work 提供。只更新插件时，旧版 Work 会保留原有交互。构建前可用 `git apply --check` 在 Work 源码目录核对对应补丁。已包含这些改动的源码无需再应用。

- [Work 开发版增量补丁](shared/work-plugin-projects.patch) 适用于已有项目选择弹框和 AI 试跑的宿主。
- [独立测试版兼容补丁](shared/work-plugin-projects-lab.patch) 适用于已接入本机应用测试、尚无项目选择器的 Work 插件接口 1.7 源码。先应用此补丁，再构建网页或接口测试的独立运行版。两份补丁按源码版本选用其一。

## 共用 Work 模型选择器

知识库的检索模型设置与工作日历的总结模型统一使用 Work 的智能体 / 模型浮层，支持搜索、智能体切换与推理强度。共用组件位于 [插件开发包/ui/components/ui/work-model-picker.tsx](插件开发包/ui/components/ui/work-model-picker.tsx)，新插件可从开发公共包复用。Midscene 测试模型仍使用独立配置。

配套宿主通过 `model.pick` 打开现有 `AgentLaunchPicker`，窄侧栏中的浮层也由 Work 渲染。宿主需同时接入 [模型选择器增量补丁](shared/work-plugin-model-picker.patch)，构建前可在对应 Work 源码上运行 `git apply --check`。只更新插件而未更新 Work 时保留原下拉框。选模不会启动模型调用。

## 添加目录与检查更新

如果市场中没有这些插件，打开「插件设置 → 目录来源」，选中以下仓库并点「刷新目录」。如果还没有这个来源，先添加仓库，分支填 `main`。Work 从仓库根目录读取[目录清单](work-catalog.json)。

```text
https://github.com/ttt-white/work-plugin.git
```

- Work 默认每天检查一次。可在已安装插件的「更多操作 → 检查更新」中立即查询。更新需要用户确认，移除目录后将停止从它检查更新。
- 更新取决于同一来源的更高版本和新的内容哈希。下载时，Work 会校验固定提交、身份、版本、执行类型和整个安装目录的哈希。更新后需重新核对授权和 Worker 信任。
- 钉钉助手、TAPD、构建中心和知识库的原生 Worker 需要 Node.js 24+，以当前用户身份运行。请先核对代码及本机配置。知识库 0.8.0 可在插件内关联多个文档目录，递归读取 Markdown；CPS、DMP、FMS 保留分类，其他资料归入「其他」。可在源码目录运行 `node 知识库/tools/setup.mjs --help` 查看配置选项。工作日历在沙箱中运行，需单独授予日志访问权限。
- 本地接口测试与网页自动化测试统一交付完整插件，实际执行需要宿主提供对应测试服务；接口测试声明 `testing:api` 并要求接口 1.12.0。市场清单仍描述其固定提交。AI 测试助手历史市场版 0.1.0 仅支持预览，0.1.1 的运行能力始于接口 1.7.0。当前市场版网页测试 0.1.3、AI 测试助手 0.1.4、本机测试 0.1.3 均要求接口 1.12 并采用统一授权；旧 Lab 体验应用仍须使用其配套旧插件。本机应用测试另需宿主 `testing:desktop`，操作窗口还需 macOS 辅助功能权限。

## 本地安装与开发

宿主与插件的能力边界、版本差异、完整对话区复用方案及分期实施清单，见 [Work 宿主与插件统一优化计划](docs/work-plugin-host-optimization.md)。当前全部插件的权限盘点及统一授权差异，见[插件功能与统一授权规则](docs/plugin-permissions-and-features.md)。

九个插件的桌面尺寸、轻量浮层边界、构建目录与移动端／SDK 后续事项见 [桌面界面调整说明](docs/desktop-plugin-ui.md)。

在「添加插件 → 从文件夹」中选择对应插件的 `dist/` 目录，例如 [知识库/dist](知识库/dist/) 或 [网页自动化测试/dist](网页自动化测试/dist/)。开发监听时使用 `src/`。文件夹安装的标识以 `local.` 开头，检查更新时读取原文件夹。市场安装以 `ttt-white.` 开头，两种安装的授权、私有存储和日志相互独立。切换来源前请备份数据。

全部 12 个插件（含插件开发包）统一按[打包约定](docs/packaging.md)构建：每个插件只有一份 `dist/`，清单与入口直接位于其中。截图、演示、日志及宿主联调资料存放在 `.artifacts/`。仓库根目录执行 `node scripts/build.mjs` 构建全部插件，执行 `node scripts/build.mjs --check` 核对全部成品。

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
2. 在 [scripts/catalog.mjs](scripts/catalog.mjs) 中补充对应版本的更新说明。新增插件时也要登记目录。使用完整 Git 历史，在仓库根目录生成和检查清单。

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

## Work Bot

[Work Bot](消息/README.md) 提供助手对话、收件箱、任务派发与定时跟进，使用青绿色对话机器人图标，需要 Work 接口 1.13.0。可从市场安装，或构建后从「消息」目录中的 `dist/` 安装。首次启用备份并迁移旧数据；更名保留插件标识与数据路径。

本次插件更新与 Work 0.3.7 配套发布：新增 Work MD Bot 0.1.0；知识库 0.8.1 提供结论式问答与统一结果侧栏；Work Bot 为 0.1.3，公共 SDK 为 1.14.1。网页测试 0.1.4 采用按需下载的独立共享运行服务 testing-runtime-v0.1.1（13.67 MB），优先使用本机组件，不包含在 Work 主安装包中。测试凭据继续使用隔离的本地文件。
