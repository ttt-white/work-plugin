# Work MD Bot 0.1.0 验证记录

## 2026-12-30：统一页面 Panel 布局

任务编辑、跟进设置、协作卡片、关闭确认、清理入口和交付详情改用本地 `ui/panel-layout.tsx`。统一右侧展开、560px 默认宽度、800px 加宽布局、14px 标题及 20px 边距；正文独立滚动，操作区固定在底部。

UI 规范、TypeScript、离线构建、17 项 Node／打包服务测试和 Go 测试通过。本轮未进行真实账号或原生 WebView 验收。

## 2026-12-30：统一打包验证

按根目录 AGENTS.md，仅生成可直接加载的 `dist/`，清单与入口直接位于其中；截图、日志与联调资料使用 `.artifacts/`。本插件的 UI 规范、TypeScript、Go 测试、六平台构建及 17 项 Node／打包服务测试全部通过。

仓库全部 12 个插件的 UI 规范、类型检查、构建和测试通过；合计 343 项 Node 测试通过，另有钉钉助手、消息、文档流程助手的 Go 测试通过。12 个插件均验证源码导出后在无 `node_modules` 的目录中离线重建，成品文件、入口与版本检查通过。结果汇总见 [本轮验证记录](../.artifacts/packaging/validation.json)，统一命令见 [打包说明](../docs/packaging.md)。

本轮未重新进行真实 Work 安装、原生 WebView、外部账号与其他操作系统的实机验收。下文保留此前开发与发布的验证记录，不计入本轮通过数。

验证日期：2026-12-30（Asia/Shanghai）。本文件只记录新插件及配套宿主的本轮结果，不沿用原 Work Bot 的历史发布结论。

环境：macOS / arm64，Go 1.27.5，Node.js 26.15.1，pnpm 12.31.0。MD schema 为 1，编译器为 1.1.0，最低 Work 插件接口为 1.14.0，应用服务协议为 1。

## 检查结果

| 目录 | 实际命令 | 结果 |
| --- | --- | --- |
| work-md-bot | pnpm check:ui | 通过；本地 shadcn/UI 规范 |
| work-md-bot | pnpm typecheck | 通过 |
| work-md-bot | pnpm test:go | 全部通过；使用临时规则、SQLite 和模拟宿主 |
| work-md-bot | pnpm build | 通过；六平台独立 Go 服务、离线 React UI 和安装目录 |
| work-md-bot | pnpm test | 17 项通过，0 失败，0 跳过；包含实际打包 Go 子进程与包一致性检查 |
| 配套 Work 宿主 | pnpm generate | 通过；生成的 src/mygo.ts 已更新 |
| 配套 Work 宿主 | pnpm typecheck | 通过 |
| 配套 Work 宿主 | pnpm plugin:check-contracts | 通过；宿主 canonical SDK、公共插件包、原 Work Bot、新插件声明一致 |
| 配套 Work 宿主 | go test ./internal/backend ./internal/plugins ./packages/plugin-sdk | 全部通过，包含最新验收及恢复回归 |
| 配套 Work 宿主 | node --test tests/browser/md-bot.mjs | WebKit 明暗主题 2 项通过，0 跳过 |
| 配套 Work 宿主 | WORK_PREVIEW_BROWSER=chromium node --test tests/browser/md-bot.mjs | Chromium 明暗主题 2 项通过，0 跳过 |
| 配套 Work 宿主 | pnpm build | 通过；包含最新 M5 与重启边界修复的 macOS arm64 Work.app / DMG |
| 两仓库 | git diff --check | 通过 |

宿主完整打包有资源块体积提示，以及未配置更新签名私钥的提示；构建退出码为 0。本轮没有生成可用于自动更新发布的签名，不代表正式发布包已完成发布验证。

## 已覆盖行为

- 独立插件 ID 与私有数据，不申领 work.messages.v1，不调用原迁移；预览不会启动任务，旧派单 RPC 被拒绝，缺少验收 RPC 的宿主被拒绝。
- policy / role / workflow 严格字段和版本校验；精确路由、角色和依赖引用、循环、权限、相对路径、规则大小、摘要及符号链接约束。
- 规则与绑定快照、确认时重新核对、模型绑定过期保护、不同工作区的绑定隔离、双窗口重复确认，以及丢失响应后复用 requestId。
- 开发模板实际展开 6 个节点；只读 any_success 汇合、recoveryOf 映射、逻辑组串行、有界重试及展开后任务上限。
- 首次成功跳过修复；执行或验收失败后进入确认图中的修复；修复失败或尝试耗尽不放行下游；跳过的后续尝试不会触发额外修复。
- 文件、JSON、文本与非空检查，固定 argv 不做隐式 shell 展开，命令超时和输出上限，检查期间工作区占用，以及快照深复制。
- 交付版本、dispatch、插件归属、记录修订和操作回执；自动失败不能被人工“通过”覆盖；交付改变后人工确认失效。
- 重启后运行中的检查变为 interrupted；验收失败不会被执行成功覆盖；成功恢复组重启仍为成功；取消运行不会复活；显式重试检查会重置尚未启动的派生汇合失败。
- 旧任务未启用 verification 时的失败分支、取消与跳过语义，以及停用排空期间拒绝新预览和派发。
- 浏览器运行实际打包 React 入口，宿主 RPC 使用隔离夹具。覆盖项目选择、规则原文、模型选择器与 Esc、中文文本、预览不提交、显式确认、验收退回、检查重试、停止运行、600px 窄窗口、明暗主题、切页暂停轮询与草稿保留。检查了本轮截图，无横向溢出。

打包集成最初发现测试将两个项目错误映射到同一工作区身份，触发模型绑定过期保护。已改为每个工作区独立身份，补上绑定隔离断言，重跑 17 项全部通过。浏览器测试也已按实际组件语义和响应式菜单修正定位后全部通过。

## 产物与复现

- 插件运行目录：[dist/](dist/)。包含 darwin、linux、windows 的 amd64 / arm64 服务，逐一解压核对 SHA-256；安装目录与 src 运行资源逐文件一致。
- 模板：[templates/](templates/)，包括调研报告和带一次有界修复的开发流程。
- 配套宿主：/Users/tu/Desktop/应用/chat/build/darwin-arm64/Work.app 与同目录 work-0.3.6-arm64.dmg。
- 宿主浏览器测试：tests/browser/md-bot.mjs；通过 WORK_MD_BOT_PACKAGE 可指定其他插件安装目录。
- 架构、宿主文件改动和回退步骤：[开发计划](../docs/workbot-md-development-plan.md)。

## 尚未覆盖

本轮没有替换用户实际安装，没有读取真实消息或旧数据库，没有调用真实模型或外部业务账号，没有提交、推送或发布。浏览器通过不等于原生桌面 WebView 验收；中文文本测试不等于真实输入法组合输入验证。真实 Work 中的多窗口视觉交互、完整模型交付、权限拒绝流程及停用/卸载实机操作仍需人工验收。

六平台编译通过不等于六平台实机运行。宿主只打包了当前 macOS arm64 平台；本轮未做 Windows、Linux 或 Intel macOS 的实机验证，也未声称宿主 Go 全仓库测试已运行。markdown/text 检查只证明普通文本和可选非空，不能证明内容质量，需人工验收。

## 0.3.7 配套发布复核

本次重新执行界面检查、类型检查、Go 测试、六平台构建及 17 项插件测试，全部通过。宿主全仓库 Go 测试、418 项 Node 测试与 SDK 检查通过；MD Bot 和公共浮层在 WebKit、Chromium 各 7 项通过。正式 Work 六平台包及更新签名由对应 v0.3.7 发布工作流验证。此处历史“未提交、未发布”的描述仅对应前述开发验证阶段。
