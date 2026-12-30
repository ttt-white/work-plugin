# Work MD Bot 开发计划与宿主影响

更新：2026-12-30。交付形式为独立插件 work-md-bot，与 work-messages 共存；沿用 Work 内 AI 智能体执行、原生可见窗格、审批和交付能力。本次已依次实现 M0—M5，先固定 DAG 与验收，再补全确认前的有界修复展开；真实宿主界面和模型仍需人工验收。

## 已确定边界

角色、流程、路由、依赖和验收由 MD 中的结构化字段定义；正文表达职责和质量要求。程序严格编译校验，模型只执行任务，不修改图或授权、不替代人工验收。每次派发先预览并人工确认。规则目录固定为项目 .workbot/，本机模型绑定与项目规则分开保存。

## 分阶段交付

| 阶段 | 交付与验收标准 | 当前实现 |
| --- | --- | --- |
| M0 独立 fork | 独立 ID、私有数据、共存、无旧迁移、无旧自动派单入口 | 已实现；面板 RPC 使用白名单，定时 tick 仅核对执行 |
| M1 MD 编译 | policy/role/workflow、严格字段、精确路由、DAG/权限/路径/模型校验、快照 | 已实现；源码原文和摘要随计划保存 |
| M2 宿主验收 | 可选 verification、自动文件/argv/人工检查、依赖闸门、归属及 CAS/回执 | 已实现；宿主通用接口，不读取 MD |
| M3 集成 UI | WorkModelPicker、本机绑定、预览确认、状态/证据/人工验收、原生任务窗格 | 已实现；跟随 Work 主题，可见时才请求数据 |
| M4 恢复与交付 | 不确定派发幂等、重启不越过验收、排空仍可处理验收、隔离回归、六平台包与文档 | 本地检查与打包结果见 VALIDATION.md；实机/真实模型验收仍待进行 |
| M5 有界修复 | 声明 success/failure 分支、预定义修复任务、max_retries、展开后任务上限、收敛规则、新授权重新确认 | 已实现 failure/always、预定义 repairs、1..3 次有界重试与只读成功汇合；展开后完整图受 policy 与 16 项上限约束 |

M5 将每个声明重试的逻辑步骤展开为“初次尝试 → 失败时修复 → 再次尝试”，最多追加 3 次。修复模板必须在同一 workflow.repairs 声明角色、指令与验收。每次尝试保留自己的自动与人工验收，人工退回也会触发确认图中已声明的修复。修复本身失败则停止该链；结果未知、stale、interrupted 不会自动修复或重发。

逻辑步骤的后继统一依赖只读 any_success 汇合任务，只有至少一个尝试执行成功且验收通过，汇合才可执行。它引用已验收的交付、保留失败历史；成功汇合后，宿主将声明覆盖的先前失败视为已恢复。所有尝试失败时汇合直接失败，不启动模型。首次成功时修复和后续尝试跳过，不消耗额外派发。未配置 retry 时不重试。模型无法新增尝试、改图或替换修复模板。

同一工作区的可写组按逻辑汇合结果串行，避免依赖某个被跳过的内部修复节点。并行可写条件节点要求作者明确依赖顺序，编译器不会通过补边改变 failure 谓词。修复角色、权限、绑定及全部检查会出现在同一次执行预览；运行中改变权限、目标或图必须重新生成并确认计划。手动重派同样走新的 MD 预览，不能用单任务 retry 绕过展开上限。

## 插件设计

worker/messages/md_rules.go 与 md_expand.go 负责加载、编译、确定路由、持久化预览、确认及验收 RPC 适配。Node 仅启动 Go 进程、检查宿主能力并转发消息。规则使用 YAML frontmatter schema: 1；未知字段与版本直接拒绝，正文不会被解析为任意可执行配置。

规则文件通过受限目录句柄读取，拒绝符号链接，限制文件大小、总大小和目录条目。角色与步骤引用使用 ID，不能跨出规则目录。产物只允许工作区相对规范路径，宿主从版本化 Git 树读取普通文件，不把模型描述当作文件证据。

预览冻结原文、内容 SHA-256、编译器版本、模型与推理强度、任务图、权限、检查和工作区身份。确认复核上述输入，宿主准备结果变化也拒绝启动。运行不热换规则。为避免同一工作区写入冲突，会在预览中展示新增的串行依赖；用户确认最终图后才执行。

每份预览的 ID 是派发 requestId；本地保存后才能调用 execution.start。丢失响应时复用原 ID。宿主变更流把运行和本地预览重新关联。验收操作另有 requestId，绑定插件、任务、dispatch、交付版本和记录修订，记录操作回执及检查历史。

## 宿主需要改哪些代码

会修改宿主。改动集中于通用执行与验收层，不新增另一套 MD 调度引擎。

| 宿主区域 | 文件 | 改动与原因 |
| --- | --- | --- |
| 类型与快照 | internal/backend/orchestration_types.go | WorkerTask 增加可选 verification 和 recoveryOf；worker/dispatch 保存独立验收记录；深复制配置和证据，避免快照共享可变指针 |
| 准备及授权 | orchestration_prepare.go、orchestration_coordinator.go | 校验路径、检查数量、超时和 argv；命令检查需要明确编辑授权；已有 grant 不能授权新的验收命令或恢复覆盖范围 |
| 调度与占用 | orchestration_scheduler.go、orchestration_recovery.go | 执行成功且验收通过才视为前置成功；最终完成等待验收；自动检查保留工作区，结束后唤醒等待者；通用 any_success/recoveryOf 汇合，保留原尝试结果 |
| 恢复 | orchestration_store.go | 执行报告恢复不代表验收通过；验收失败不能恢复为成功；运行中的检查恢复为 interrupted；已取消运行保持取消，不自动重发命令；成功恢复组重启后仍保持成功 |
| 通用验收服务 | execution_verification.go | 文件、固定 argv、人工检查、版本核对、CAS、回执、证据和检查历史；独立于原 AcceptanceService 的手动 shell 命令入口 |
| Worker RPC | plugin_host.go、plugin_application.go | 注册 execution.verification.read/decide/retry；worker-only、agent:launch、真实插件归属；写操作要求交互窗口上下文 |
| 任务投影 | execution_tasks.go | 返回独立 verification；未验收时显示 verifying，避免被成功窗格回收逻辑当作已完成；stopRun 可停止待人工验收的整个运行 |
| 界面与 SDK | packages/plugin-sdk/src/sdk.ts、src/mygo.ts、src/chat/lib/plugin-panes.ts、src/chat/components/orchestration/run.tsx | SDK 与绑定增加通用类型，任务状态显示执行结束但待验收；新插件提供决定和重试控件 |
| 合约同步 | scripts/check-plugin-sdk.mjs | 原公共包、Work Bot、新插件三份 SDK 与宿主 canonical SDK 一致 |
| 回归验证 | execution_verification_test.go、orchestration_recovery_test.go、tests/browser/md-bot.mjs | 验收与旧任务兼容、失败修复、重启、取消和检查重试；运行实际插件包验证预览确认、人工验收、明暗/窄屏与切页 |

宿主不修改原 Work Bot 的规则、默认设置和私有数据，不解析 .workbot/，不按 work-md-bot ID 写业务分支。旧任务没有 verification 时保留原执行成功/失败语义；新任务选择启用后受验收关卡约束。回归需同时覆盖旧任务的取消、跳过与 failure 条件语义。

## 验收状态和运行约束

验收状态为 pending、running、waiting_human、passed、failed、interrupted、stale；智能体原始 completed/failed、worker_done 和 dispatch 结果分别保留。文件/命令检查要求已有可用 Git 交付快照；纯人工检查可以只针对任务输出。所有自动项通过后才可人工确认，通过按钮不能覆盖自动失败。

自动检查启动前与结束后核对交付版本。人工等待期间释放工作区，决定前再次读取版本。交付改变会失效，不允许拿旧版本结果解锁。任务的旧 dispatch 不能验收新一轮执行。显式重试检查继续使用同一交付，不能把后来修改的文件当作原始交付；只重置尚未启动的派生节点，后续任务已启动则拒绝重试先前检查。修正产物后应重新生成计划预览并派发。

命令使用固定 argv，无字符串插值和隐式 shell，输出上限 64 KiB，单命令 1..600 秒，总预算最多 900 秒。配置的程序仍按本机用户权限运行；这是确认过的本机命令，不是操作系统沙箱。规则制定者需要审阅实际程序与参数。检查产生的受 Git 跟踪内容变更也会令交付版本失效。

停用/卸载保持既有执行、审批、停止（包括 stopRun）、查询与验收入口，拒绝新预览和新派发。自动检查随宿主生命周期取消，恢复后被中断的命令要求显式重试。人工待验收期间运行不算完成，排空仍需处理这些运行。

## 兼容、发布与回退

最低插件接口为 1.14.0，当前宿主源码中的 supportedWorkVersion 已为 v1.14.0，无须重复提高同一版本号；新插件启动还检查三个验收 RPC，防止同版本旧构建静默丢弃检查。应用服务协议保持 1。SDK 同步不会把验收要求自动加到原 Work Bot 的任务上。

本地构建、测试及打包均不代表已更新用户正在运行的 Work。必须用本次宿主源码重新构建应用，再安装新插件。当前不会自动安装、写用户实际消息数据库、提交、推送或发布。

回退前先停止/排空含 verification 的运行并备份宿主执行库和插件私有库。旧宿主可能忽略新字段，不保证能够安全恢复验收中的新格式运行；不能直接用旧宿主打开尚未排空的新格式执行库。

## 交付与剩余验收

插件产物为 [work-md-bot/dist/work-md-bot/](../work-md-bot/dist/work-md-bot/)；模板为 [work-md-bot/templates/](../work-md-bot/templates/)。实际检查命令和结果见 [VALIDATION.md](../work-md-bot/VALIDATION.md)。插件 17 项 Node/打包测试、Go 回归、宿主指定 Go 包与完整桌面构建均已通过；实际插件 UI 在 WebKit、Chromium 各通过 2 项明暗主题测试，使用隔离宿主 RPC。

发布前仍需在真实 Work 中验证原生 WebView、实际中文输入法、权限拒绝、多窗口、停用排空和至少一次真实模型的完整交付；三种操作系统的编译产物不等于三种系统实机验证。当前宿主产物为 macOS arm64 Work.app / DMG，未安装到用户实际配置。
