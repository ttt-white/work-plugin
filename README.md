# Work 插件目录

在 [Work](https://github.com/ttt-white/work) 桌面端打开「插件市场」，搜索下表中的插件。选择「安装」后核对来源、版本和权限。表中的最低版本指 Work 插件接口版本，与桌面应用版本分开管理。

| 插件 | 市场标识 | 最低接口版本 | 用途 |
| --- | --- | --- | --- |
| [钉钉助手](dingtalk/README.md) | `ttt-white.chat-dingtalk` | 1.4.0 | 从群聊、单聊和近期表格中整理待办 |
| [TAPD](tapd/README.md) | `ttt-white.tapd` | 1.4.0 | 浏览迭代、需求和 Bug，处理评论及修复草稿 |
| [工作日历](工作日历/README.md) | `ttt-white.work-calendar` | 1.4.0 | 记录工作、补充日志、生成总结和导出 Markdown |
| [构建中心](构建中心/README.md) | `ttt-white.build-center` | 1.8.0 | 手动或定时构建、只读巡检、任务成功后构建、查看结果和日志 |
| [知识库](知识库/README.md) | `ttt-white.knowledge-base` | 1.9.0 | 定时文档巡检、流程清单、原文预览和任务草稿。配套 Work 支持多项目源码检索与已关联模型的实时回答 |
| [接口测试](test-api/README.md) | `ttt-white.test-api` | 1.6.0 | 导入 OpenAPI，编辑 HTTP 请求和断言，复制 JSON |
| [网页自动化测试](test-web/README.md) | `ttt-white.test-web` | 1.6.0 | 编写网页用例，管理数据集和回归套件 |
| [AI 测试助手](test-trial/README.md) | `ttt-white.test-trial` | 1.7.0 | 编排网页任务，确认试跑，查看回放并导出脚本 |
| [本机应用测试](test-desktop/README.md) | `ttt-white.test-desktop` | 1.7.0 | 在 macOS 上选择窗口，编排并确认执行应用操作 |

## 切换项目与授权

在配套的 Work 中，点插件整页右上角的项目名，输入名称或路径，点击结果或按 Enter 即可切换。网页自动化测试的用例库上方也有同一个下拉入口。新项目需要权限时，页面顶部会列出待授权项。切回已授权项目会沿用原有权限。

安装或更新时可一次授予列出的当前项目权限，也可以只安装，之后在插件详情中逐项开启或撤销。工作日志涉及所有本机项目，需单独选择。测试执行由支持该功能的 Work 统一审阅，旧版保留原来的预览流程。

项目下拉和授权入口由 Work 提供。只更新插件时，旧版 Work 会保留原有交互。构建前可用 `git apply --check` 在 Work 源码目录核对对应补丁。已包含这些改动的源码无需再应用。

- [Work 开发版增量补丁](shared/work-plugin-projects.patch) 适用于已有项目选择弹框和 AI 试跑的宿主。
- [独立测试版兼容补丁](shared/work-plugin-projects-lab.patch) 适用于已接入本机应用测试、尚无项目选择器的 Work 插件接口 1.7 源码。先应用此补丁，再构建网页或接口测试的独立运行版。两份补丁按源码版本选用其一。

## 共用 Work 模型选择器

知识库的检索模型设置与工作日历的总结模型统一使用 Work 的智能体 / 模型浮层，支持搜索、智能体切换与推理强度。共用组件位于 [work-plugin/ui/components/ui/work-model-picker.tsx](work-plugin/ui/components/ui/work-model-picker.tsx)，新插件可从开发公共包复用。Midscene 测试模型仍使用独立配置。

配套宿主通过 `model.pick` 打开现有 `AgentLaunchPicker`，窄侧栏中的浮层也由 Work 渲染。宿主需同时接入 [模型选择器增量补丁](shared/work-plugin-model-picker.patch)，构建前可在对应 Work 源码上运行 `git apply --check`。只更新插件而未更新 Work 时保留原下拉框。选模不会启动模型调用。

## 添加目录与检查更新

如果市场中没有这些插件，打开「插件设置 → 目录来源」，选中以下仓库并点「刷新目录」。如果还没有这个来源，先添加仓库，分支填 `main`。Work 从仓库根目录读取[目录清单](work-catalog.json)。

```text
https://github.com/ttt-white/work-plugin.git
```

- Work 默认每天检查一次。可在已安装插件的「更多操作 → 检查更新」中立即查询。更新需要用户确认，移除目录后将停止从它检查更新。
- 更新取决于同一来源的更高版本和新的内容哈希。下载时，Work 会校验固定提交、身份、版本、执行类型和整个安装目录的哈希。更新后需重新核对授权和 Worker 信任。
- 钉钉助手、TAPD、构建中心和知识库的原生 Worker 需要 Node.js 24+，以当前用户身份运行。请先核对代码及本机配置。知识库默认读取 `~/Desktop/文档` 下的 CPS、DMP、FMS 文档，可在源码目录运行 `node 知识库/tools/setup.mjs --help` 查看配置选项。工作日历在沙箱中运行，需单独授予日志访问权限。
- 市场提供接口测试和网页自动化测试的编辑版。实际执行需使用各自说明中的配套版本和宿主服务。AI 测试助手 0.1.0 仅支持预览。运行版 0.1.1 需要支持 `testing:trial` 的 Work 接口 1.7.0，可在助手顶部允许当前项目使用网页试跑。本机应用测试需要宿主支持 `testing:desktop`，操作窗口时还需授予 macOS 辅助功能权限。

## 本地安装与开发

九个插件的桌面尺寸、轻量浮层边界、构建目录与移动端／SDK 后续事项见 [桌面界面调整说明](docs/desktop-plugin-ui.md)。

也可以在「添加插件 → 从文件夹」中选择对应插件的 `src/` 目录，例如 [知识库/src](知识库/src/) 或 [test-web/src](test-web/src/)。文件夹安装的标识以 `local.` 开头，检查更新时读取原文件夹。市场安装以 `ttt-white.` 开头，两种安装的授权、私有存储和日志相互独立。切换来源前请备份数据。

未修改源码时，在对应插件目录运行 `node build.mjs` 可离线导出 `dist/<id>/`。修改源码后，在该目录执行以下命令，提交 `src/` 内的构建产物和 `ui-build.json`。不要提交本机连接配置。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
pnpm test:ui
```

## 发布新版本

1. 同步提高插件 `package.json` 和 `src/work-plugin.json` 中的版本，完成构建、测试并先提交插件代码。保持目录中的 ID、仓库地址、分支和安装路径稳定。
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
