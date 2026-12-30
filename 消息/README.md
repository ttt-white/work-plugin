# Work Bot

<img src="src/work-bot.svg" alt="Work Bot 图标" width="64" height="64">

Work Bot 提供助手对话、收件箱、任务派发与定时跟进。插件标识 `work-messages`，版本 `0.1.2`，需要 Work 插件接口 `1.13.0` 和 Node.js 24 以上。消息 UI、SQLite 数据库、助手、收件箱、规划、提醒、定时跟进及查询适配均在此目录维护。Go 业务服务作为插件子进程运行；Node 只负责启动、校验文件和转发标准输入输出。

## 构建与安装

在本目录执行：

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm test:go
pnpm build
pnpm test
```

Go 使用 `worker/go.mod` 锁定的版本与依赖，CGO 关闭。构建生成 macOS、Windows、Linux 的 amd64、arm64 六份压缩可执行文件，SQLite WASM 引擎嵌入各二进制，无需另装数据库。产物为 `dist/work-messages/`。在 Work 插件管理中选择该目录，审阅权限后安装，分别确认 Worker 与 React 界面信任，再打开左侧「Work Bot」。主程序不内置或自动安装此插件。

`pnpm build` 从源码构建全部平台；`node build.mjs --project <目录>` 可导出包含 worker 源码的开发副本。安装包必须来自 `dist/work-messages/`，不可安装整个源码目录。引用项目会话需单独授予 `chat:read`；读取插件查询继续受目标插件的信任和功能开关控制。

## 名称与图标

显示名称统一为 **Work Bot**，侧栏、菜单、详情及插件页使用同一标识。图标以青绿色对话气泡结合机器人眼睛、天线和 W 形微笑，表达对话、助手与工作协作；透明背景适配浅色和深色主题。原稿为 [src/work-bot.svg](src/work-bot.svg)，插件页内联打包同一资源，宿主通过内置 `work-bot` 图标名注册导航及市场图标。

源码目录仍为「消息」，插件 ID `work-messages`、入口 ID `messages`、应用服务协议、迁移键、数据库和存储路径保持兼容。更名不会创建另一份插件或迁移用户数据。旧宿主如尚未包含 `work-bot` 图标注册，会显示通用图标；新版 Work 与插件源码需一起构建。

## 目录

- `ui/`：消息、任务、卡片、助手和定时编辑器，本地 shadcn/ui 与 Work Tailwind 主题。
- `worker/messages/`：独立 Go 业务，唯一宿主依赖为 `Host.Call` 通用 RPC。
- `worker/service.go`：并发 stdio RPC、取消、启动迁移与核对、排空状态。
- `worker/index.ts`：Node 薄桥接；`worker/bundle.mjs`：六平台打包与完整性校验。
- `src/`：清单、公共 SDK 和生成的离线 UI、Worker、二进制资源。
- `tests/`、`worker/**/*_test.go`：工具函数、消息存储、迁移、调度与服务回归。`tests/legacy/` 保存抽离前依赖旧 BotService 的场景，供跨仓库端到端回归对照，不计作已运行测试。

## 数据和迁移

数据位于 Work 为本插件分配的私有目录 `data/<plugin-key>/messages.db`，不随项目或窗口切换。首次启动显式请求 `work.messages.v1` 迁移。宿主原样备份旧 `messages/bots.db`、WAL、`automations.json`，完整备份原子发布后保持不变；插件在临时副本 checkpoint、检查完整性，事务导入定时记录并写完成标记，再提交任务所有权接管。任一阶段失败可重试。原始数据不删除，序号、已读、卡片、引用、派发关联保留。

仅插件已安装并获信任后才请求迁移。未安装插件的 Work 不打开旧消息数据库。卸载默认保留插件私有数据；重新安装相同来源后继续使用。需要清空时先备份私有目录，再由用户手动处理。

## 生命周期

应用服务跨项目、跨窗口存在。关闭单个视图仅取消该视图请求。停用、卸载、更新、回滚或撤销 Worker 信任会先持久化排空意图，停止定时触发并拒绝新任务；原有任务仍可答复、审批、停止，结果完成核对与回传后才结束服务。排空意图跨进程崩溃恢复。异常退出后宿主重新启动服务，先迁移和核对已有执行，再恢复订阅与调度。

定时 occurrence 在派发前落库，使用固定 requestId 调用宿主，通信结果不确定时核对后复用同一 ID。错过的周期合并为一次，后续游标推进到未来，避免恢复后逐次补跑。定时仅使用已确认的只读快照。任务经过宿主授权、归属验证、工作区检查和可见性确认。

## 原 Work 界面与公共能力

消息页迁入原 Work 的会话列表、头像、消息气泡、提及、引用、底部输入区和右侧设置，保留原来的风格与交互。移除插件中重复的宿主标题栏占位，分类栏和工作区对话从顶部正常起排；窄窗口分类栏、会话标题及任务队列横向避让右侧工具，不再预留整行空白。原消息引用保留业务序号，发送失败时保留草稿和引用；取消或切换会话时清除引用。

“在话题中回复”通过公共 `work.openChat` 与 `ui.WorkspaceChat` 打开原生工作区聊天。同一插件的同一话题复用已有会话，打开时仅提供上下文，不自动发送。模型选择复用公共 WorkModelPicker。插件不静态导入宿主源码。公共声明来自宿主 `packages/plugin-sdk/src/sdk.ts`，同步后运行宿主 `pnpm plugin:check-contracts` 并重建。

## 主题、主图与截图

通用安装包保留六个平台的独立 Go 服务，使用 Brotli 压缩；Worker 解压后核对程序的 SHA-256，再在本机启动。构建只保留清单声明的 React 入口，避免同时携带相同的 `.js` 与 `.mjs`。封面和截图使用无损 WebP，普通构建及运行无需额外的压缩或图像工具。

安装包包含 `themes/work-light.json`、`themes/work-dark.json`，在 Work 的主题设置中手动选择“Work 原生浅色 / 深色”。安装插件不会自动切换全局主题；消息界面跟随用户当前的 Work 主题。原 Work 的布局与聊天样式随 UI 一同离线编译。

`src/assets/` 保存重新生成的 1600 × 1000 主图和 6 张 1280 × 800 实际界面截图，覆盖浅色、深色、右侧偏好、任务审批与交付差异。所有消息、任务和文件均为隔离示例数据，未读取用户真实记录。清单中登记图片的 alt、caption 和 SHA-256，资源直接随插件交付。

更新截图与主图的步骤见 [media/README.md](media/README.md)。

## 验证范围

实际结果见 `VALIDATION.md`。跨平台编译不等同于三个操作系统的实机验证。真实模型、TAPD/钉钉账户和用户旧数据不用于自动化测试；自动回归采用隔离数据和模拟宿主。
