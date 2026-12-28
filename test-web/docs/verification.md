# 网页自动化测试 0.1.0 验收记录

2026 年 12 月 28 日在 macOS Apple 芯片设备上验证。构建使用 Node.js 24.2.0、pnpm 12.18.0、Go 1.27.5、Playwright 1.66.1 和 Midscene 1.21.2。独立 Work Web Lab 0.2.2 使用本地临时签名。运行包名称与完整 SHA-256 见交付目录的 `runtime.json` 和 `SHA256SUMS`。

## 订单示例

使用 [本机表单](../examples/orders.html) 和 [两笔虚构订单](../examples/orders.json)，Playwright Chromium 无头、并行数 2。取消宿主审阅没有发出订单请求。单个用例两行均通过，套件第一次共八行。桌面与手机均为视口模拟。

| 订单 | 1280×800 浅色 | 1280×800 深色 | 390×844 浅色 | 390×844 深色 |
| --- | --- | --- | --- | --- |
| 01 | 通过 | 通过 | 通过 | 通过 |
| 02 | 通过 | 通过 | 通过 | 预期失败，修复后单行通过 |

首次故障来自页面返回「待处理」。修复示例站点后仅复测 02 的手机深色组合，保留初次记录和截图。单独的运行程序测试还在失败后编辑了套件，复测仍使用原来的组合。

![订单失败证据](../src/assets/failure.png)
![订单单行重跑](../src/assets/retry.png)

## 复现入口和范围

先按[接入说明](host.md)准备依赖与运行组件。在插件根目录执行下列命令。真实网页执行使用专用测试项目和本地表单。界面夹具仅用于交互和布局检查。

| 命令 | 实测范围 |
| --- | --- |
| `pnpm check:ui`、`pnpm typecheck`、`pnpm build`、`pnpm test` | 界面规范、类型、两种清单以及 30 项单元测试。包括执行器切换、矩阵限制、数据导入、草稿、冲突和项目隔离 |
| `pnpm test:ui`、`pnpm test:preview` | 9 项界面和 1 项开发预览。覆盖浅深色、360 像素、键盘、输入法组合事件、拒绝授权和首次准备组件 |
| `pnpm build:icons`、`pnpm test:icon` | 12 种透明 PNG 与 macOS ICNS。Chromium 和 WebKit 加载 Work 的菜单、面板、市场和详情组件，核对 SVG 与实际颜色 |
| `pnpm test:work` | Work 加载器安装兼容版，测试开关、更新、回退及重装 |
| `pnpm test:runner` | 8 项测试计数，含分组。录制草稿，实际 Chromium、Firefox 和 WebKit，YAML、环境、共享引用、视觉基线、失效遮罩、模拟请求及跨项目取消 |
| `pnpm test:ego` | 外部 ego lite 的一个独立任务空间完成两笔订单，检查截图、步骤及清理。测试需要本机可用的 ego lite |
| `pnpm test:regression` | Test 的 12 项 Node 和 26 项顶层 Go 测试。实际 Chromium 与 Midscene 使用本机模拟模型，覆盖损坏报告回退、临时账号、资产版本、定时、任务恢复和共享调度 |
| `pnpm test:recovery`、`pnpm test:e2e` | 中断后已完成行及媒体仍可读，原请求不重放。安装目录中的 iframe 经私有管道连接运行程序，执行订单矩阵与单行复测 |
| `pnpm test:base`、`pnpm test:installed` | 无 Node 环境下基础包处理 HTTP。网页包在空浏览器目录用同版本本地镜像安装，验证中断、重试、首跑和重启 |
| `pnpm test:host`、`pnpm test:scheduler` | Work 类型检查，5 项启用 Go 竞争检测的宿主测试及 3 项调度集成测试。四类工作共享上限 2，验证排队取消、占用释放与断开回收 |
| `pnpm build:lab --desktop-slot` | Chromium 和 WebKit 加载真实 Work 前端与插件沙箱，接入真实 Go 审阅、运行程序和浏览器。测试管道替代 MyGo 窗口传输。编译 macOS 应用，验证签名、应用标识、图标和运行包摘要 |
| `pnpm release` | 解压比对两个安装包、图标及源码。未安装依赖的源码目录重建两版并逐文件比对。在 macOS 解压体验套件后检查应用、脚本权限与内置运行包 |
| `pnpm test:kit` | 在临时用户目录解压实际交付的 ZIP，从独立应用资源提取运行包，使用私有 Node 启动示例。验证缺少组件提示、端口占用、7 项通过与 1 项预期失败，以及回车修复后的单行复测。浏览器沿用本机已安装的同版本缓存 |

## 尚待独立环境确认

- 仅交付 macOS Apple 芯片运行包。未在 Windows、Intel Mac 或一台全新机器上安装。未验证公网组件分发、Apple 公证或正式签名。
- 窗口联调有真实界面和 WebKit 引擎，未做人工原生桌面全流程。真实 ego 单空间成功，部分创建失败和取消另有生命周期测试，未让用户接管实际空间。
- 模型响应由本地服务提供，使用临时测试账号。未调用付费模型或使用个人账号。共享调度验证覆盖执行服务和桌面名额，未同时人工操作四个已发布插件。
