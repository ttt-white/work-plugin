# AI 测试助手 0.1.2 本地验证

2026 年 12 月 29 日，在 Apple 芯片 Mac 上使用包含[录屏补丁](integration/work-video.patch)的 Work 源码副本、随包运行组件、临时项目、本地待办页和模型替身验证。Work Trial 使用独立配置，应用包已通过本地签名和运行包摘要检查。没有覆盖现有 Work 安装或修改真实项目的录屏策略。

- Chromium 和 WebKit 均完成取消与确认录屏设置、AI 试跑、脚本复跑和历史回看。两次执行分别得到 1920 × 1080 视频，Work 的播放器能自动播放、暂停和跳转到中间。回看时从第二步打开录屏，网页访问和模型调用次数保持不变。[录屏设置](../.artifacts/checks/work-chromium-recording.png) · [运行历史](../.artifacts/checks/work-chromium-history.png) · [播放窗口](../.artifacts/checks/work-webkit-video.png)
- 两种浏览器各验证了 22 步回放的第 19 步、失败重新定位和窗口缩小，确认仅滚动步骤列表。模拟接口测试还覆盖无录像、缺少步骤索引、播放起点和步骤偏移量，以及缺少 FFmpeg 时单独准备组件。
- 联调用 Work 生产前端和 Go 服务，窗口通信由测试管道连接。未在日常 Work 项目内安装或使用业务网站、外部模型验证。

# AI 测试助手 0.1.1 验证记录

2026 年 12 月 29 日，在 Apple 芯片 Mac 上用 Work 的 Go 插件服务、生产前端和随包分发的独立网页运行组件验证。测试在临时项目中执行，以本地管道代替窗口通信，使用本地待办页、计数模型替身和已缓存的 Chromium。没有访问业务站点或使用真实模型密钥。

- `pnpm test:runner` 在 Chromium 和 WebKit 分别打开 Work，点击页面顶部的两项授权，取消再确认离线组件安装，配置临时模型，取消再确认网页试跑。取消后访问与模型请求均为零。两次验证各完成一次 AI 试跑和一次生成脚本复跑，待办实际添加两次，模型请求共四次，均发生于 AI 试跑。
- `pnpm test:work` 验证整页具备试跑入口，侧栏无启动接口。工作区授权和网页试跑授权独立。`pnpm test` 的 30 项测试包含撤权、重授和首次安装。运行包由 Work 校验、安装和启动。
- 还没有验证真实外部模型、从网络下载浏览器以及其他操作系统。[授权入口](../.artifacts/checks/work-chromium-grant.png)和[审阅窗口](../.artifacts/checks/work-chromium-review.png)由上述测试生成。

# 0.1.0 历史验证记录

2026 年 12 月 28 日，在 macOS 27.2.1 arm64、Node.js 26.15.1、pnpm 12.18.0、Go 1.27.5、Playwright 1.66.1 和 Midscene 1.21.2 上验证。Work 与 Test 分别使用本机开发目录，基线提交为 `49aaa83` 和 `01de687`，均包含开发中的修改。所有测试项目均为临时项目。没有使用付费模型、真实业务站点、个人浏览器配置或现有测试账号。

## 可以复现的结果

| 层次 | 命令 | 结果 |
| --- | --- | --- |
| 组件和构建 | `pnpm check:ui`、`pnpm typecheck`、`pnpm build` | 通过，安装目录和 `src/` 内容一致 |
| 单元 | `pnpm test` | 28 项通过，覆盖无依赖离线构建、解析、凭据拦截、请求恢复、脚本来源和版本、草稿冲突、同名副本并发另存、旧索引恢复、可见性、停止竞态、回放分页及缺图 |
| 浏览器 | `pnpm test:ui` | 16 项通过。Chromium 和 WebKit 使用安装包与模拟 Work 接口，覆盖浅色、深色、360 像素、输入法、焦点、拒绝、导出取消、跨项目消息、跨页更新后关闭旧导出确认、历史对照和侧栏 |
| 演示 | `pnpm test:preview` | 4 项通过，本地待办、模拟模式及缺少接口时的模式均可打开。两种浏览器都通过了断网状态下的单文件演示、回放、编辑、导出预览及刷新清空检查 |
| 共享协议 | `pnpm test:contracts` | 4 项通过，读取四组插件各自提供的数据样例，按执行行区分证据与状态 |
| 图标 | `pnpm test:icon` | 2 项通过。Chromium 和 WebKit 离线加载 Work 实际图标表、菜单样式与插件市场组件，两个主题都能显示 16、20、24、36、80 像素的专属图标。覆盖已安装清单和未安装的市场摘要 |
| Work 加载 | `pnpm test:work` | 真实 Go 插件服务与 WebKit 中的 Work iframe 通信脚本。在隔离项目中验证安装、两个入口的独立开关、聊天任务开关、私有存储、YAML 副本、重开、复制导出内容、停用、升级、回滚及重装 |
| Test 执行 | `pnpm test:runner` | 使用真实 Test 运行服务、Chromium、Midscene、Playwright 和本地计数模型。由测试程序扮演宿主审批、存储、媒体转交与原生文件选择。结果见下表 |

### 同一个本地待办任务

| 脱敏记录 | 操作 | 结果 | 累计添加待办 | 累计模型请求 |
| --- | --- | --- | ---: | ---: |
| 预览 | 取消试跑、撤销未确认预览 | 无网页访问 | 0 | 0 |
| A | AI 输入「准备周报」并按回车 | 通过，生成报告、7 帧和独立脚本稿 | 1 | 4 |
| A 回看 | 播放、暂停、拖动到结尾、按时间读取录屏 | 只读 | 1 | 4 |
| B | V1 复跑 | 通过 | 2 | 4 |
| C | V2 加入错误断言 | 失败，定位实际断言并显示结尾截图 | 3 | 4 |
| D | V3 修正复跑 | 通过 | 4 | 4 |
| 独立文件 | 用 Playwright CLI 执行插件导出的完整 `.spec.ts` | 通过 | 5 | 4 |
| E | 页面导航期间停止新试跑 | 已取消，拒绝生成成功脚本 | 5 | 4 |
| F | 移除临时项目唯一的模拟模型，重开已保存的 V3 | 脚本复跑通过，新 AI 试跑提示配置模型 | 6 | 4 |

首次运行有 3 次规划请求和 1 次断言请求，共记录 8 个模拟 Token。刷新界面和按原请求号重复查询均未创建新批次。更换项目后无法读取原记录。同名脚本和 YAML 保存为两个独立用例。Test 的 YAML 解析器验证了入口、断言和模型需求，没有执行 YAML。删除临时报告后仍能从独立草稿恢复，再删除草稿和索引后明确返回缺失。

## 联调边界

- Work 的插件接口版本为 1.7.0。真实加载结果中，整页和侧栏的 `testing.runs.preview` 均不可用。实际安装后可以编辑、预览、私有另存和复制文件内容。生产版网页试跑仍需要 Work 将本插件接入 Test 服务并提供相应授权。
- `test:work` 使用 Work 的实际安装服务、资产组装、iframe 脚本和存储处理。测试程序负责转发消息，未在用户日常使用的 Work 项目中安装或更改配置。
- `test:runner` 使用临时 Go overlay 引入服务的专用管道传输代码。只有编译器报告下列已知错误时才使用对应的临时兼容处理。当前 Test 开发目录的 `work_runs.go` 还在用旧的录屏方法参数个数，测试构建补入 `video` 类型。`work_actions.go` 尚无资产导入实现，测试构建只对该未测试分支返回不可用。覆盖仅存在于临时测试构建，未修改 Test 源码。视频验证检查了帧对应的毫秒偏移和本机媒体字节范围响应。原生播放器窗口和文件对话框仍待宿主联调。
- Test 原有 `node --test e2e/prompt-trial.test.ts` 通过 5 项。直接运行 Go 基础回归因 `pollJob`、`importAssets` 及 `MediaURL` 编译错误受阻。另用临时 overlay 排除上述两份未完成服务文件后，`TestTrialUsesOnlyConfirmedInput`、`TestDraftWithoutReport`、`TestDraftFromLegacyIndex`、`TestScrolledTrialDraft` 和 `TestPromptTrialCustomAndStop` 均通过。后两项实际启动 Chromium，包含超出重规划上限和主动停止。
- 尚未验证生产环境模型接入、原生网页试跑审批、从零安装运行组件、跨插件资产授权复制、四类真实任务共享并发上限及其他操作系统。共享协议测试使用样例，不作为这些功能的上线证明。

## 本机检查截图

[Chromium 图标对照](../.artifacts/checks/icon-chromium.png) 和 [WebKit 图标对照](../.artifacts/checks/icon-webkit.png) 分别展示两种主题。Work 安装测试同时核对两个入口的图标名，并在实际沙箱中解码整页与侧栏标题图标。安装包内的 SVG 与 Work 同名资源逐字节相同。Work 的全量 TypeScript 检查和临时目录下的生产前端构建通过，未替换本机安装的 Work 应用。

重新运行上述命令后可查看 [Work 双入口](../.artifacts/checks/work-frames.png)、[Midscene 记录](../.artifacts/checks/real-midscene.png)、[错误断言](../.artifacts/checks/real-failed.png)、[窄屏](../.artifacts/checks/narrow.png) 和 [深色](../.artifacts/checks/dark.png)。这些截图位于构建检查目录，不会作为用户历史记录显示。
