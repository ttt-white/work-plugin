# AI 测试助手

在一个 Work 插件中使用网页快速试跑、用例管理和回归测试。名称为「AI 测试助手」，插件 ID 为 `test-trial`，发布版本为 `0.2.1`，使用清单与插件协议 `0`。

## 安装与宿主

唯一安装目录为 [dist/](dist/)。直接在 Work 中通过「添加插件 → 从文件夹」选择此目录，并核对权限与可信 Worker 授权。

合并不需要修改宿主源码或安装宿主补丁。插件沿用现有可信 Worker、应用级服务和 iframe 接口。网页执行器随插件交付，由 Worker 通过私有管道调用，整页和侧栏均使用现有 `plugin.request` 接口。详见[宿主说明](docs/host.md)。

| 入口 | 用途 |
| --- | --- |
| 左侧菜单「AI 测试助手」 | 切换「快速试跑」和「用例与回归」，编辑、执行和回看 |
| 右侧面板「AI 测试助手」 | 查看进度、停止任务、返回整页 |
| `/test-trial` | 将聊天需求整理为试跑草稿 |
| `/test-trial-review` | 分析脱敏的失败摘要 |
| `/test-web` | 生成可审阅的网页用例草稿 |

两个模式独立保存界面草稿。隐藏模式停止轮询，切回时恢复。未保存的用例和核对面板参与项目切换保护，数据按当前 Work 项目隔离。

## 外部运行组件

插件不内置 Playwright 和 Midscene SDK，只携带组件版本清单与适配脚本。打开页面、启动 Worker 和查看环境不会自动安装 SDK。缺失时，在「运行环境」或「测试设置 → 检查运行组件」中点击准备，安装需要网络。

当前最低要求为 Node.js 24、Playwright 1.66.1 和 Midscene 1.21.2。优先复用本机兼容版本与已有 Midscene Workbench 的组件，再使用 Work 共享安装。只复用依赖，不读取其他应用的项目、模型或凭据，不修改全局 npm 包。

| 平台 | 共享目录 |
| --- | --- |
| macOS | `~/Library/Application Support/Work/testing-runtime` |
| Windows | `%APPDATA%/Work/testing-runtime` |
| Linux | `$XDG_CONFIG_HOME/Work/testing-runtime`，未设置时使用 `~/.config/Work/testing-runtime` |

每个组件独立安装，使用跨进程安装锁和原子指针。浏览器与录屏所需 FFmpeg 按需准备。只随包交付 macOS arm64 与 Windows x64 执行器，源码保留 Linux 等平台适配。

## 快速试跑

1. 在「运行环境」选择 Work 模型或自定义视觉模型，检查外部组件和浏览器。
2. 输入网址、操作和通过条件，点击「核对试跑」，核对后确认执行。
3. 在统一回放中查看步骤、当前画面与缩略图，点击步骤或缩略图定位。放大画面从右侧展开 Panel。
4. 通过后整理 Playwright 脚本，审阅并确认复跑。脚本拥有本机账号的文件和网络权限，复跑会再次执行操作。
5. 另存为用例，或通过 Work 选择目录导出，同名文件不会被覆盖。

AI 操作会向所选模型发送截图和测试指令，可能产生费用。单次试跑最长 180 秒。停止不会撤销已发生的写入，请使用有授权的测试环境。选择模型本身不会发起调用，脚本复跑无需模型。

## 用例与回归

维护用例、分组、数据集、环境和套件，支持录制操作、AI 与脚本执行、视口组合、批次历史、失败行复测及视觉基线审阅。执行前在右侧 Panel 核对计划，确认后提交，取消预览不会执行。

定时回归仅在已授权且可见的「用例与回归」整页中检查。隐藏、切换模式或仅打开侧栏时暂停，错过的时间不补跑，没有新增宿主后台调度。需要整页保持可见才能按时触发。

本机订单示例通过 `pnpm demo:orders` 启动，详见 [examples/](examples/) 和[体验说明](docs/体验说明.txt)。

## 截图、录屏与凭据

截图策略可以选择「每一步」或「仅错误节点」。错误截图策略保留步骤、错误说明与可提取脚本，清理成功节点的持久化图片。AI 识别仍会临时使用截图。AI 被取消或达到硬超时时，无法保证获得终态错误截图。

录屏独立选择关闭、全部保留或仅保留失败。更改截图策略不会更改录屏策略。Playwright 录屏保留原始 WebM，ego 录屏使用本机 FFmpeg。共用播放器通过有界 PNG 分页流读取录屏，支持暂停、进度拖动、倍速、步骤定位和右侧放大，宽容器左右排列，窄容器上下排列。iframe 不接收本地路径、媒体 URL 或原始报告 HTML。

截图和视频可能包含敏感信息，保存在本机。快速试跑的自定义模型密钥仅在运行服务内存中保存。用例与回归的模型密钥和网站账号保存在当前项目的插件私有文件中，未接入系统凭据库，也未额外加密。请使用专用测试账号，并保护本机账号与项目数据目录。

## 开发与验证

使用 Node.js 24+、pnpm 和 Go，在本目录执行。

```sh
pnpm install --frozen-lockfile
pnpm build:runner
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
pnpm test:ui
pnpm test:contracts
pnpm test:native
pnpm test:web:go
pnpm test:web:runtime
pnpm test:web:runner
pnpm test:web:ui
pnpm test:web:e2e
pnpm test:web:recovery
pnpm test:web:base
pnpm test:web:installed
pnpm test:host
```

- 界面入口为 `ui/page.tsx` 与 `ui/panel.tsx`，两个模式位于 `ui/trial-*.tsx` 和 `ui/web/`，共用回放位于 `ui/shared/replay/` 与 `ui/video.tsx`。
- 网页执行器源码位于 `runner/service/`，适配脚本位于 `runner/assets/`。修改后先运行 `pnpm build:runner`，再构建插件。源码不依赖外部 Test 工程。
- `pnpm build` 更新资源并生成唯一 `dist/`，已有资源一致时可用 `node build.mjs` 离线导出。SDK、开发依赖、文档与测试不进入安装包，执行器及其许可证随包交付。
- `pnpm preview` 与 `pnpm preview:web` 提供模拟界面，不调用外部模型。
- `pnpm test:host` 通过只读 Go 测试 overlay 验证宿主安装与既有接口，可用 `WORK_ROOT` 指定宿主源码，不写入宿主代码。普通安装不需要宿主源码。
- 验证结果与范围见[验证说明](docs/verification.md)。
