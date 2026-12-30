# Work MD Bot

独立插件 work-md-bot，版本 0.1.0。基于当前 Work Bot 的 Go 服务、SQLite、任务窗格和离线 UI 构建能力扩展；与原 work-messages 共存，使用独立插件私有数据目录，不申领或导入 work.messages.v1。

MD 定义角色、权限、精确路由、固定依赖图和验收。程序编译并校验结构化规则；Markdown 正文作为指令。每份计划必须预览并由用户确认，模型不能改图、扩大权限或自行宣告人工验收通过。

## 使用

1. 构建包含通用验收能力的 Work 宿主。配套 Work 0.3.7，最低插件接口 1.14.0；插件还会检查三个 verification RPC，能力缺失时拒绝启动。应用服务协议仍为 1。
2. 把 templates/research/.workbot 或 templates/implementation/.workbot 复制到目标 Git 项目根目录。每次只复制一个模板的目录，随后按项目编辑。
3. 从 dist/work-md-bot/ 安装插件并审阅信任和权限。该目录由本地构建生成；本次未安装到实际 Work 配置。
4. 打开 Work MD Bot，选择项目并读取规则，为角色选择本机 Work 智能体、模型和推理强度。
5. 选择工作流，填写目标，生成预览。检查工作区、角色、权限、依赖、命令 argv 和验收条件后确认执行。
6. 宿主继续要求可见任务窗格才能启动智能体。任务执行结束后自动检查版本化交付；有人工验收时，通过界面确认或退回。

文件或命令检查要求可用 Git 交付快照。markdown/text 格式检查只验证可读取文本与可选非空；内容质量依赖人工验收。git diff --check 只检查差异格式，开发模板应按实际项目补充单测和构建命令。

## 规则格式

规则目录固定为项目 .workbot/，只接受 Markdown 普通文件，不接受符号链接。YAML frontmatter 使用 schema: 1，kind 分 policy、role、workflow；正文写职责或流程说明。示例见 templates/。

- policy：max_tasks 1..16、concurrency 1..9、permissions、allow_commands。
- role：id、name、permission（read/edit/ask），正文为职责。模型保存在本机绑定中，不写入共享 MD。
- workflow：id、task_type、steps；每步有 id、role、prompt、needs、verification。显式选择工作流或精确匹配 task_type；不会用模型模糊路由。
- verification：artifacts（path、nonempty、format）、commands（argv、timeout_seconds）、manual。每步必须声明至少一种验收。文件格式支持 json、text、markdown。
- commands 需要 policy.allow_commands: true 和角色 edit；单条命令超时 1..600 秒，总超时最多 900 秒，输出最多 64 KiB。命令直接按 argv 启动，不自动使用 shell；显式声明的程序仍拥有该本机用户的权限。
- when 可省略，或为 failure/always，引用 needs 的有效结果。未声明自动重试，不会无限循环。retry 可声明 max_retries: 1..3 与 repair 模板 ID；模板位于 workflow.repairs，每项定义 id、role、prompt、verification。省略 retry 时不重试。

规则最多 64 份，每份 1 MiB，总计 4 MiB；目录条目最多 256。未知字段/版本、重复 ID、缺失角色或依赖、循环、越界路径和权限均拒绝。角色 ID 直接引用同目录文档 ID，不读取外部规则文件。

## 快照与恢复

预览保存原始文件、内容摘要、编译器版本、绑定、授权、工作区身份及宿主准备后的请求。确认时重新读取规则、绑定和工作区，变化后必须重新预览。运行中继续使用原快照。规则正文不能改变宿主授权；自然语言行为的正确性不能仅凭文件存在证明。

派发沿用持久化计划 ID 作为 requestId，响应丢失后复用。宿主按插件归属核对任务，插件重连后从执行变更重建关联。数据库位于该插件的私有 data/<plugin-key>/messages.db；文件名复用不代表共享原插件数据库。

宿主分别保存执行结果与验收记录。只有执行成功且验收通过才放行依赖。检查中保留工作区占用，人工等待释放占用，人工决定前重新核对交付版本。检查中断必须显式重试；文件已经改变时，重复检查仍显示 stale，需要重新生成计划预览并派发，以生成新的交付。人工决定不能覆盖失败的自动检查。已停止的运行不会因重启或验收操作复活。

## 开发与验证

在本目录执行 pnpm install --frozen-lockfile、pnpm check:ui、pnpm typecheck、pnpm test:go、pnpm build、pnpm test。Go 版本与依赖锁定在 worker/go.mod；UI 修改 ui/，Go 修改 worker/，src/ 的 UI、Worker 和六平台压缩服务由构建生成。

计划及宿主变更说明见 ../docs/workbot-md-development-plan.md。实际验证范围见 VALIDATION.md，版本说明见 RELEASE_NOTES.md。修复与尝试会在确认前展开，展开后的全部节点受 max_tasks 和宿主 16 项上限约束。结果后继依赖只读汇合节点：任一尝试执行与验收均成功才可汇合；首次成功跳过修复，耗尽次数不放行。修复自身失败即停止该链。未知、中断或失效状态要求人工处理。变更模型、目标、权限或重新派发必须重新预览。

不自动提交、推送、发布或安装；自动化测试只使用临时数据和模拟宿主，不读取真实消息、不调用真实模型。
