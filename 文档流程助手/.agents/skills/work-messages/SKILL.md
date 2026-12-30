---
name: work-messages
description: 修改 Work Bot 插件的 Go 服务、消息 UI、迁移、任务投影或排空生命周期时使用。
---

# Work Bot 插件维护

读取根 README、src/work-plugin.json 及目标模块。Go 服务是唯一业务所有者，Host 仅提供通用能力。Node 不得存储消息、推导计划或执行调度。

保留 SQLite 序号、receipt 唯一约束、卡片版本与任务身份。迁移先备份、检查和事务提交，失败不写成功标记。派发结果不确定时按 requestId 核对，不生成新 ID。多窗口只广播失效通知，不传递私人正文。

启动先迁移和 reconcile，再启动定时；排空标志在第一个 tick 前生效。停用期间保留 read、reply、approval、stop，拒绝新任务。不得绕过 host 所有权和用户授权。

消息页保留原 Work 组件的风格与交互；原生工作区聊天通过公共 ui.WorkspaceChat 打开，通用聊天按需使用 ui.Chat。使用 WorkModelPicker、本地 shadcn/ui 与 Tailwind 语义主题。隐藏页面停止请求，保存显式草稿和交付打开状态。执行前等待宿主可见性确认。

运行 pnpm test:go、pnpm test、pnpm check:ui、pnpm typecheck、pnpm build。协议修改补充宿主所有权、取消、多窗口和崩溃恢复回归。如实更新 VALIDATION.md 与 RELEASE_NOTES.md。
