# Work MD Bot 插件开发

先读 [.agents/skills/work-plugin-ui/SKILL.md](.agents/skills/work-plugin-ui/SKILL.md) 和 [.agents/skills/work-messages/SKILL.md](.agents/skills/work-messages/SKILL.md)。控件使用本地 shadcn/ui，保留 Work 主题、中文输入和可见性处理。

Go 业务归 worker/messages，禁止导入宿主 internal 包。worker/index.ts 只承担运输桥接。宿主只提供按插件归属的通用模型、执行、审批、工作区和交付接口。不要把助手规则或调度逻辑搬回宿主。

执行 pnpm check:ui、pnpm typecheck、pnpm test、pnpm test:go、pnpm build。协议修改同时验证宿主 Go 测试、类型检查、生成绑定和构建。src/sdk.ts 与两仓库公共 SDK 保持接口 1.14.0 一致。src 下 UI 和 Worker 是生成资源，应修改 ui/ 或 worker/ 后构建。

迁移必须可重试且不删除旧数据；派发保留原 requestId。排空期间不可恢复定时器或丢弃审批入口。保持应用生命周期独立于窗口。使用隔离 fixture 测试，不读取实际消息或调用真实模型。Git 提交、推送与发布另行执行。

这是独立 fork：不得调用原 Work Bot Migrate、不得声明 work.messages.v1。MD 计划只能经 MDPreview/MDConfirm 派发，面板 RPC 保持白名单；定时 tick 仅核对执行，禁止恢复原自动派单路径。
