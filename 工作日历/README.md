# ![工作日历图标](src/work-calendar.svg) 工作日历 0.1.3 · Work 插件

左侧「工作日历」默认打开今日日志。左侧月历和本月日志可切换日期。宽屏下，手写补充和 AI 总结并排显示，窗口变窄时上下排列。下方的时间线展示当天的工作记录。工作台右侧的「今日工作」面板提供速记和任务跳转。两个入口共享同一份本机日志，按本机时区计算日期。

## 安装到 Work

在支持插件接口 1.4.0 或以上版本的 Work 中全新安装。插件使用单份 [Work v2 清单](src/work-plugin.json)。

1. 在 Work 的「插件市场」搜索「工作日历」，核对标识 `ttt-white.work-calendar` 和所需权限。可在「更多操作」中检查更新。详见[目录来源说明](../README.md)。
2. 在支持合并授权的 Work 中可直接选择「安装并授权工作日志」。也可以只安装，之后从左侧菜单打开「工作日历」，阅读权限说明并点「授权本机所有项目」。授权涵盖已经存在及以后新增的本机项目。不会扫描、回填授权前的工作。
3. 开始使用工作台、编排或自动化。记录会在开始和完成时更新，无需一直打开日历。跨午夜任务在开始日标记为「跨日继续」，在完成日记录结果。无可靠最终答复的任务仅保留可用信息，终端内容不会作为结果导入。

**从文件夹安装**　在本机项目中打开「插件 → 添加插件 → 从文件夹」，选择 `dist/work-calendar/`。核对标识 `local.work-calendar`、版本 **0.1.3** 和所需权限。如果只有开发源码，先在插件根目录执行 `node build.mjs`。

## 在 Work 中接入日历图标

工作日历整页和「今日工作」面板内嵌[日历时钟图标](src/work-calendar.svg)。插件市场、左侧菜单和右侧栏通过 `work-calendar` 从 Work 的内置图标表加载同一图案。如果市场仍显示灰色面板图标，请使用已注册此图标的 Work 版本。已有的 0.1.2 市场条目也能显示该图标，无需重装插件。

若 Work 源码尚未注册此图标，宿主维护者可以使用[接入补丁](host/work-calendar-icon.patch)。在本插件源码目录执行以下命令，将 `/path/to/work` 换成 Work 仓库路径。补丁会新增 `src/chat/icons/work-calendar.svg` 并在 `src/chat/plugins/brand-icon.tsx` 注册图标。应用后重新构建 Work。

```sh
git -C /path/to/work apply --check "$PWD/host/work-calendar-icon.patch"
git -C /path/to/work apply "$PWD/host/work-calendar-icon.patch"
```

## 写日志与回到原任务

- 打开即可输入。点击日期或本月日志，在原位切换内容。桌面上点空白日期后可以直接打字。方向键浏览时焦点留在日历内，按 Enter 选中空白日期即可开始手写。窄屏默认显示一周，用箭头切换周，向下展开可选整月。「今天」随时回到当天。⌘S 或 Ctrl+S 可立即保存。
- 工作台右上角「插件面板 → 今日工作」可随时速记，点击右上角的展开按钮进入完整日历。切换前等待保存，写入失败或冲突时会保留当前草稿。
- 输入会自动保存到本机。多窗口同时编辑时，选择「载入新内容」放弃当前草稿，或选择「保存我的修改」只提交当前改动过的分区。
- 点击一条工作记录返回对应工作台会话、编排子任务或自动化运行。来源已删除、未保存或原工作区无法打开时，保留日志摘录。
- 在有工作记录的日期选择智能体和模型，点击「生成总结」。在 Work 弹出的确认框中核对日期、所用模型和任务数量。确认过程中记录有变化时，请重新确认。宿主只将当天的任务标题、状态、用户需求和最终结果必要摘录交给该模型。宿主排除工具事件、推理过程和终端输出，并过滤摘录中的代码与命令。手写补充和现有总结不作为模型输入。模型调用可能消耗所选服务的额度。
- 手改过的总结会显示保护标记。后续生成只出现「新版预览」。「保留原文」会维持保护，「采用新版」会替换总结并恢复自动更新。手写区始终单独保存。
- 日志右上角「导出」可选择 Markdown 文件位置。导出含生效的总结、手写内容及工作记录，不含未采用的预览和宿主跳转参数。

## 在已有自动化中配置

本插件不会创建定时任务。打开「自动化」，编辑一个已有任务，在「任务成功后执行」中选择「工作日历 · 汇总当天工作」并保存。如果动作显示未授权，请先打开工作日历完成授权。

任务成功保存后，应用按本机的完成日期，使用该次任务实际选择的模型额外总结一次，不复用原会话。原任务的提示、输出和状态保持不变。未成功的任务不会触发总结。可在运行详情中查看插件动作是否写入、生成预览或失败。若模型不可用，请在配置好智能体后回到当天日志重试，无需重跑原任务。

## 存储和授权

工作日历采用 `sandboxed-ui` 模式。权限 `worklog:manage` 用于在授权后读写本机日志、生成总结、跳转来源和导出，`storage:own` 用于记住模型选择。

宿主按插件标识在本机应用数据目录保存日志。市场安装使用 `worklogs/ttt-white.work-calendar/YYYY-MM-DD.json`，文件夹安装使用 `worklogs/local.work-calendar/YYYY-MM-DD.json`。两种来源的日志独立保存，切换来源前请先备份。macOS 默认使用 `~/Library/Application Support/com.ttjl.work/`。模型偏好只存在插件私有存储中。

可从插件详情的「可访问」撤销授权。停用、撤权、卸载期间不记录工作。更新和卸载都会保留本机日志，重新安装同一标识的插件并授权后可继续查看。插件内容变更后，需要重新授权并在自动化编辑器重新选择动作。

## 在浏览器里单独运行

在工作日历源码目录操作。安装 Node.js 24 或更高版本及 pnpm 即可。

```sh
pnpm install --frozen-lockfile
pnpm preview
```

装过依赖后只需运行 `pnpm preview`。打开 [日历整页](http://127.0.0.1:5173/) 或 [今日工作面板](http://127.0.0.1:5173/?surface=panel)，也可以用顶部工具栏切换。修改 `ui/page.tsx`、`ui/panel.tsx` 或共用组件时，Vite 会自动刷新界面。按 Ctrl+C 停止服务。

- **数据隔离**　两个入口共用当前浏览器、当前地址下的预览日志，写入 `localStorage` 的 `work-calendar:preview:v1:` 前缀。刷新或重启服务后仍保留。不会读写 Work 的日志、项目或登录信息。更换浏览器、主机名、端口或无痕窗口会看到另一份数据。清除网站数据会移除预览日志。
- **示例和主题**　默认在今天展示三条虚拟任务，点击可看需求和结果。工具栏可以切换深浅色，关闭「示例记录」可测试空白状态。示例不写入历史。右上角的重置按钮需要再次确认，只清空本预览的日志与模型选择，并恢复示例。
- **生成与导出**　「简报」和「分项」在本地模拟总结，不调用模型。手改总结后可测试新版预览和取舍。点击「导出」会下载真实的 Markdown 文件。真实任务采集、模型调用、来源跳转和自动化需在 Work 中联调。
- **端口占用**　服务固定监听本机地址。若 5173 已占用，可运行 `pnpm preview --port 5180`，并用终端显示的新地址访问。

## 开发和验证

[Work v2 清单](src/work-plugin.json) 注册右侧面板、左侧整页及 `daily-summary` 自动化动作。两个入口通过 [Work SDK](src/sdk.ts) 的 `getPanelAPI()` 与 `getWorklogAPI()` 访问宿主。用 `$work-plugin-ui` 调用 [work-plugin-ui 开发 Skill](.agents/skills/work-plugin-ui/SKILL.md)。业务控件统一使用公共包的 shadcn/ui 组件与 Work 主题。

- `ui/panel.tsx` 生成右侧 `src/panel.html` 引用的脚本与样式。只读取单日数据。
- `ui/page.tsx` 生成左侧 `src/page.html` 引用的脚本与样式。`ui/month.tsx` 负责日期选择与最近日志，`ui/summary.tsx` 负责模型选择与预览。
- `ui/journal.ts` 和 `ui/editor.tsx` 共用自动保存、版本冲突与实时更新逻辑，`ui/records.tsx` 支持点击记录返回来源。
- `tests/preview/` 只在浏览器调试时加载。`main.tsx` 启动同一组插件界面，`host.ts` 仅提供日历所需的 SDK 方法，`worklog.ts` 管理本地数据、示例和模拟总结。

使用 Node.js 24 或更高版本及 pnpm，在工作日历目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
pnpm test:ui
pnpm test:preview
```

- `pnpm dev` 监听源码，`pnpm styles` 单次编译。用 Work 的「插件 → 插件设置 → 开发文件夹」加载 `src/`，重载后按宿主提示授权。开发文件夹和成品使用相同标识，选择其中一种来源即可。
- `pnpm build` 更新离线资源和 `dist/work-calendar/`。源码与资源匹配时，`node build.mjs` 可直接离线生成安装目录。`node build.mjs --project "/项目路径"` 将含 SDK、Skill、测试和离线资源的可编辑项目导出到 `plugins/work-calendar/`，保留已有不同内容的目录。
- 浏览器测试使用 Playwright。首次运行缺少浏览器时，执行 `pnpm exec playwright install chromium webkit`。
- `pnpm test:ui` 使用实际安装包、模拟 Work 接口和临时日志，检查权限、保存、冲突、总结保护、导出及来源跳转。`pnpm test:preview` 检查预览的存储、重置、双入口和宿主隔离。设置 `WORK_CALENDAR_PREVIEW_SHOTS` 可指定预览截图目录。


## 统一选择 Work 模型

选择 Work 聊天模型时使用公共组件 `WorkModelPicker`（`ui/components/ui/work-model-picker.tsx`）。组件调用宿主 `model.pick`，直接复用 Work 的智能体图标栏、跨智能体搜索、模型列表和推理强度浮层；浮层由宿主定位，不受 iframe 或窄侧栏裁切。选中模型后点击外部或按 Esc 关闭并返回结果，按 Enter 也可确认；只浏览后关闭返回 `null`。选择器本身不调用模型，也不修改聊天默认设置。

传入 `models`（每项含 `agent`、`model`、`value` 和 `label`）、`value`、`effort` 与 `change(value, effort)`，业务按原有方式保存并应用。旧版 Work 未提供 `model.pick` 时保留已有下拉框。此入口用于 Work 聊天模型；Midscene 测试模型继续由独立测试配置管理。
