---
name: work-plugin-ui
description: 在 Work 插件开发公共包或由它生成的插件中，新建、迁移、修改或审查 React 面板、左侧菜单独立页面、日历、表单和主题时使用。按 Work 现有 shadcn/ui 组件与 Tailwind v4 主题实现，检查原生控件、权限、键盘操作和离线构建。
---

# Work 插件界面开发

从本目录向上三级找到插件根目录。先读 `README.md`、`src/work-plugin.json` 及其对应的界面入口。SDK 和初始模板版本为 `0.1.0`。在同一份清单中显式声明 `manifestVersion: 0`、`pluginApi: 0`、`engines.work: ">=0.1.0"`、入口、命令、设置和字符串数组 `capabilities`。判断协议用 `work.api.protocol === 0`，不能用真假值判断。确认入口是侧面板、左侧全页还是编辑器，沿用已有清单 ID、数据结构、权限与用户编辑。使用 `src/sdk.ts` 的类型。iframe 用 `getPanelAPI()` 访问宿主，宿主 React 用组件参数 `work`。

## 选择界面入口

- 在 `src/work-plugin.json` 的 `contributes.panels` 注册右侧「侧栏面板」（`panel`），在顶层 `leftSidebar` 引用同一面板 ID 注册左侧「菜单面板」（`page`）。两个入口共用权限和存储。宿主为侧栏、菜单和顶层 `commands` 中的每个任务分别提供开关。
- `defaultEnabled` 是布尔值。面板、菜单和任务省略时开启，MCP 省略时关闭。要默认只显示菜单，保留对应面板并将它的 `defaultEnabled` 设为 `false`。更新时保留已有 ID，让用户的选择继续生效。不要在插件设置中重复实现宿主已有的开关。
- 订阅 `host.methodsChanged` 后用 `host.has` 重新检查打开整页与草稿的方法，卸载时调用 `dispose()`。分别验证只开侧栏、只开菜单、关闭任务和重新启用，确保其他入口的未保存文字保留。
- 需要不同界面时指定 `leftSidebar[].entry` 为独立的包内 HTML，例如 `page.html`。分别编辑 `ui/panel.tsx`、`ui/page.tsx`。每个 `src/<名称>.html` 对应 `ui/<名称>.tsx`，引用构建生成的同名 JS 和 CSS。两个入口分别导入主题，把可复用的业务逻辑放在共享模块中。
- 需要共用页面时省略 `leftSidebar[].entry`。可用 `getPanelAPI().surface` 区分 `panel` 和 `page`。在用户点击右侧面板按钮时可以检查 `host.has('work.openPage')`，保存草稿后调用 `host.call('work.openPage')` 打开本面板的整页。
- 工作台面板优先展示当天内容和高频操作。整页为编辑和回看留出空间，按实际任务选择布局。用 `pnpm dev` 监听源码，分别验证两个入口、共享数据、切换时保存和错误恢复。

## 声明式界面、宿主 React 与菜单缓存

- 笔记、清单、表单和只读仪表盘可选择 `frame: "declarative"`。用随包 `src/note.json` 或 README 中的清单示例，按 `DeclarativeView` 配置包内 JSON。声明 `storage:own`，只访问 `field` 指定的键，仪表盘仅可读。选择新键前先检查已有数据类型。配置不能含脚本或任意操作。
- 纯数据面板选 `execution: "declarative"`。与 iframe 混用时保留 `sandboxed-ui`。仅改 JSON 时直接验证开发目录并运行 `node build.mjs`，编辑 TSX 时按下方组件规范与构建流程操作。

- 保持已有插件的渲染选择。默认使用 iframe。明确要在宿主运行时，用 `trusted-ui`（有 Worker 时为 `trusted-worker`），对应入口声明 `frame: "react"` 和编译后的 JS 模块。菜单未声明的 `entry`、`frame` 各自继承面板配置。工作日志保持 `sandboxed-ui`。
- 参考 `ui/notebook.react.tsx` 默认导出接收 `ReactPanelProps` 的组件，引入 `./theme.css`。直接导入 React 和 hooks，使用 `work`、`visible`，由宿主负责挂载。不要调用 `createRoot` 或写入宿主全局。禁止将沙箱插件静默升级为宿主代码。宿主 React 具备完整工作台和本机接口访问能力，其信任与 Worker 分别管理。
- 最近 4 个菜单页可在后台保留。脚本菜单可用 `work.pageState?.get()` 和 `work.pageState?.set(value)` 暂存淘汰后仍需恢复的 JSON 草稿，保存后传 `null` 清除。每个工作区最多 16 条，每条序列化后不超过 131,072 个 UTF-16 代码单元，重要数据用 `storage` 显式保存。
- 宿主调用需在可见时发起。用 `visible`、`visibility.changed` 或 SDK 的 `whilePanelVisible` 暂停轮询，监听存储更新，恢复时避免覆盖本地草稿。检查切回、缓存淘汰、撤销信任、切换项目及版本变更时的清理。

## 宿主请求、授权和聊天

- `work.host.has(method)` 或 `work.host.describe(method)` 检查当前入口是否提供方法，不能代替实际授权检查。`work.host.call(method, params, { signal })` 失败时捕获异常。需要结构化结果时使用 `work.host.request({ id, method, params }, { signal })`，按 `ok` 读取 `result` 或 `error.code`、`error.message`。同一实例的在途请求 ID 不可重复。取消或超时后先核对写入结果。
- 面板先检查 `plugin.request`，再用 `work.plugin.request(name, input, { signal })` 调用本插件的 `work.panels.handle(name, handler)`。处理函数监听 `context.signal`，结束前完成宿主调用。跨窗口服务声明 `execution: "trusted-worker"`、`main`、`service: { scope: "application", protocol: 0 }`。监听 `onDrain`，用 `status` 报告活动数。不要依赖启动窗口或已返回的面板请求。
- 首次安装默认开启已声明的常驻权限和适用的代码信任。撤销后，更新、回滚、重新启用、开发重载和重启都会保留撤销选择。验证项目切换、同名面板重建、撤权和迟到结果；旧连接失效后应保留用户输入，停止重试。
- 声明式聊天使用 `work.workspace.chat@0`，需要 `trusted-worker`、`main`、`storage:own`、`agent:launch`。固定注册 `work.chat.<provider>`，按 `context.panel.instance` 和 `requestId` 隔离状态。
- 项目历史需要可信应用级 Worker 和 `chat:read` 统一授权。由面板请求 Worker 调用 `execution.sessions`；原宿主 React 实例用 `work.host.call('work.openSession', { sessionRef })` 打开用户选中的记录。只用宿主原样返回的引用，不传路径或会话 ID。引用过期或记录变化时刷新列表，让用户重新选择。

## 用项目组件搭界面

业务控件全部从 `@/components/ui/*` 导入。先查 `ui/components/ui/` 和 `components.json`。已提供的组件与 Work 工作台同源，使用 React 19、Radix 和 Lucide。缺少组件时，在插件根目录用 `pnpm dlx shadcn@latest add <组件名>` 补齐匹配的 shadcn/ui 源码，检查新增依赖、导入路径与主题。确认 `cn` 来自 `@/lib/class-names`，保留已有组件的定制和输入法处理。

- 操作用 `Button`。工具栏优先 `size="toolbar"`、`size="icon-toolbar"` 和 `variant="ghost"` 或 `outline`。每组只突出主操作。图标按钮提供中文 `aria-label`，按钮内图标标注 `data-icon`。
- 表单用 `FieldGroup`、`Field`、`FieldLabel` 和 `Input`、`Textarea`、`Switch`、`Checkbox`。`SelectItem` 放在 `SelectGroup` 内。保留输入法组合事件，提交、切换和关闭前处理未保存草稿。
- 选 Work 聊天模型需要运行中的可信 Worker 和 `agent:launch`。iframe 用 `WorkModelPicker`（`@/components/ui/work-model-picker`），通过 `change(value, effort)` 保存。宿主 React 用组件参数 `work`，在按钮点击时直接调用 `work.host.call('model.pick', { anchor: { x, y, width, height } })`，坐标取自按钮位置。`model.list` 在两种面板均可用，选模返回 `null` 时不覆盖原值。宿主 React 不开放 `model.begin`、`model.generate`。不得通过调用模型验证选择。普通字段仍使用 `SelectField`，Midscene 模型保留独立来源。
- 卡片用 `Card` 及其 Header、Title、Content、Footer，数量与状态用 `Badge`。加载、空数据、出错分别用 `Spinner` 或 `Skeleton`、`Empty`、`Alert`。错误需给出可操作的恢复方式。
- 模态框、侧抽屉、选单用 `Dialog`、`Sheet`、`DropdownMenu` 或 `Popover`。触发器用 `asChild` 组合 `Button`，提供标题、描述、Esc 关闭和焦点恢复。让浮层留在当前插件的 iframe 或 React 样式容器内。
- 禁止在业务 TSX、HTML 或 JS 中直接使用原生交互控件、浏览器 `alert/confirm/prompt`、可点击的 div 或原始 Radix 控件。不要通过拼接 HTML、手写 DOM、覆盖基础组件或引入另一套 UI 库规避规范。原生控件只用于 shadcn 底层实现。语义布局与文本可用 `main`、`section`、`header`、`p`、`span` 等标签。

## 对齐工作台

沿用 `ui/theme.css` 的宿主变量映射和圆角，使用 `bg-background`、`bg-card`、`text-foreground`、`text-muted-foreground`、`border-border`、`ring-ring` 等语义类。用组件 variant 表达状态，`cn()` 组合条件类。避免硬编码配色、独立深色主题、额外字体和手工层级。使用紧凑留白、`gap-*` 和 `min-w-0`。长文本需可换行或能查看全文，状态不能只靠颜色传达。

## 构建和验证

- 只声明实际需要的能力，调用前检查 `host.has`。监听器用返回的 `dispose()` 释放。由宿主负责权限审核和系统文件选择。禁止在面板中模拟授权、自动提交任务或使用浏览器原生弹窗代替 shadcn 对话框。
- 将宿主集成写入 `src/work-plugin.json`。左侧入口用 `leftSidebar` 引用已注册的面板。任务草稿用 `work.openTask` 或 `task.openDraft`。已有自动化的成功动作通过 `automationActions` 声明，由用户在自动化编辑器选择，插件无需创建计时器。
- 需要日志时使用 `getWorklogAPI()`。授权前不采集，不扫描历史。使用 `revision` 提交改动过的分区。手写补充不交给模型，手改后的 AI 总结有新版时用 `Card` 展示预览和取舍操作，避免自动替换。
- 面板资源全部随包交付。禁止依赖宿主源码、父页面、CDN 或运行时读取 `node_modules`。编辑 `ui/` 源码，避免手改构建生成的 JS 和 CSS。
- 在插件根目录安装锁定依赖后执行 `pnpm check:ui`、`pnpm typecheck`、`pnpm build` 和 `pnpm test`。修正报错位置的业务代码。用 Work 开发文件夹加载 `src/`，验证浅色、深色、窄屏、键盘焦点、中文输入、权限拒绝和加载失败。交付 `dist/<id>/` 安装目录，分享开发源码时保留 `.agents/skills/work-plugin-ui/`。

## 可选的插件 MCP

需要对话工具时，阅读 examples/mcp/README.md、清单与 Worker 示例。保留默认沙箱模板，只有显式选择可信 Worker 的插件才声明应用服务和 mcpServers。MCP 默认关闭，复用宿主「功能」开关。固定注册 `work.mcp.<服务ID>.<工具名>`，或用 SDK 的 `registerMCPTools`；实现只读检索、参数验证、取消与有界来源结果。不要自动修改用户全局 MCP 配置或为了工具把沙箱插件静默升级。

独立目录需要 `trusted-worker` 和 `storage:own`。用户在 iframe 里点击 `directory.select` 多选，Worker 用 `directory.list`，移除用 `directory.remove`；它们不需要加入 Work 项目。权限变化时刷新列表并清理旧索引引用。项目源码仍需统一项目文件授权。
