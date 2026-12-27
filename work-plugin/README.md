# Work 插件开发公共包

`work-plugin` 是可独立分发的 Work 插件开发包。随包提供 React 19、shadcn/ui、Tailwind CSS v4 的示例源码、宿主接口、开发 Skill 和已构建好的「随手记」面板与独立整页。预览需要支持 Work v2 清单的桌面端（内置公共包 1.4 或更高版本）。修改代码使用 Node.js 24 和 pnpm，无需 Work 源码、Go 或 MyGo。

## 使用开发 Skill

在解压后的公共包或生成的 `plugins/<id>/` 根目录中打开开发助手。支持本地 Skill 的工具可自动发现 [work-plugin-ui](.agents/skills/work-plugin-ui/SKILL.md)，也可以直接输入下面的指令。

> 使用 $work-plugin-ui，把随手记改成一个待办清单，沿用 Work 界面风格，并运行组件检查和构建。

业务控件统一使用 `@/components/ui/*` 中的 shadcn/ui 组件。禁止直接编写原生按钮、输入框、选择框、弹窗、可点击的 div 或浏览器 `alert/confirm/prompt`。语义布局和文本标签可保留。基础组件负责渲染底层元素、焦点与键盘行为。颜色、圆角和表面使用 `ui/theme.css` 映射的 Work 主题变量，明暗模式由宿主同步。核心控件与工作台的 `src/chat/ui` 同源，扩展组件采用 Radix 版 Nova 和 Lucide 图标。

| 目标                       | 使用的组件                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------ |
| 主操作、图标按钮、提示     | `Button`、`Tooltip`、`Spinner`                                                       |
| 文本、开关、模型选择       | `FieldGroup`、`FieldLabel`、`Input`、`Textarea`、`Switch`、`Checkbox`、`SelectField` |
| 信息卡、状态、错误、空数据 | `Card`、`Badge`、`Alert`、`Empty`、`Skeleton`                                        |
| 抽屉、模态框、菜单、滚动   | `Sheet`、`Dialog`、`Popover`、`DropdownMenu`、`ScrollArea`、`Separator`              |

## 先运行示例

1. 解压 ZIP，在 Work 中打开一个本机项目。进入「插件 → 插件设置 → 开发文件夹」，添加公共包里的 `src` 目录，核对来源与权限后确认安装。
2. 打开工作台右上角的「插件面板 → 随手记」，输入便签并保存。在左侧菜单打开「随手记」，完整编辑页显示刚才的便签。两个界面共享已保存的内容。存储按插件区分，同一插件在不同项目中共享，卸载会清空。请勿存放密钥。
3. 在聊天输入 `/quick-note 明天核对合同`，或选中一条消息后从右键菜单选择「整理为笔记」。检查草稿后可以修改、取消或审阅发送。命令不会自动发送消息，也不会改写便签。

## 改成自己的插件

| 文件 | 开发入口 |
| --- | --- |
| [`src/work-plugin.json`](src/work-plugin.json) | 唯一的插件清单。设置标识、版本、入口、权限、斜杠命令、消息菜单和参数 |
| `ui/panel.tsx` | 工作台右侧速记面板 |
| `ui/page.tsx` | 左侧菜单打开的完整笔记页 |
| `ui/use-note.ts` | 两处共用的便签读写逻辑 |
| `ui/components/ui/`、`ui/lib/class-names.ts` | 可离线阅读和复用的组件源码与 `cn()` |
| `ui/theme.css`、`components.json` | Tailwind v4 主题与组件配置，`@/` 映射到 `ui/` |
| `src/sdk.ts` | 导出 `getPanelAPI()`、`PanelAPI` 和 `WorkerAPI`，提供宿主方法和类型提示 |
| `src/panel.html`、`src/page.html` | 两个独立文档，各自挂载 React 根节点并引用同名本地脚本和样式 |
| `src/panel.{js,css}`、`src/page.{js,css}`、`src/THIRD-PARTY.md`、`ui-build.json` | 离线构建产物、依赖许可与源码校验信息，随构建更新 |

为新插件选择唯一 ID，使用 1 至 64 位小写字母、数字或单连字符，连字符只能位于字母或数字之间。避开 `constructor`、`prototype` 和系统保留名称（如 `aux`、`com1`）。同步更改 `commands[].slash` 以免与示例冲突。本地安装标识为 `local.<id>`，通过 Git 安装时使用仓库所有者作为发布者。首次加载前确定 ID，已加载的插件改 ID 后要重新添加。

## Work 插件清单

公共包 1.4 使用 `work-plugin.json` v2。`engines.work` 表示最低 Work 插件接口版本，示例使用 `">=1.4.0"`。`capabilities` 是权限名称的字符串数组。只做便签面板时，可删除 `commands` 和 `settings`，将权限缩减为 `["storage:own"]`。

宿主只接受这一份 v2 清单。旧格式和混合清单无法安装。面板通过 `getPanelAPI()` 访问宿主注入的 `window.work`，主题使用 `--work-*` 变量。修改界面、权限或命令后重新构建并在 Work 中审核新版本。

## 分别开发右侧面板和左侧菜单页

在 `src/work-plugin.json` 的 `contributes.panels` 中保留面板声明。

```json
[{ "id": "notes", "title": "随手记", "entry": "panel.html", "frame": "iframe" }]
```

将以下 `leftSidebar` 合并到同一清单顶层。同一面板只能绑定一个左侧菜单。路径以 `src/` 为根目录。

```json
{
  "leftSidebar": [{ "panel": "notes", "title": "随手记", "entry": "page.html" }]
}
```

- **两套界面**。右侧使用 `ui/panel.tsx`，整页使用 `ui/page.tsx`。每个 `src/<名称>.html` 有同名 `ui/<名称>.tsx` 时，构建会分别输出 `src/<名称>.js` 和 `src/<名称>.css`。可以改成其他名字或子目录，保持 HTML、TSX 与资源引用相符。每个入口都要引入主题文件。宿主只加载已声明的包内 HTML。
- **共用同一文件**。省略 `leftSidebar[].entry`，两处都会打开 `panel.html`。需要局部差异时用 `getPanelAPI().surface` 判断 `'page'` 或 `'panel'`。无需按窗口宽度猜测入口。
- **只用右侧面板**。移除 `leftSidebar` 即可。若不需要整页示例，可以一起移除 `ui/page.tsx` 和 `src/page.html`、`src/page.js`、`src/page.css`。
- **共享数据**。两个界面拥有独立的 React 状态和沙箱，共用一个插件标识、权限、设置和存储。示例通过 `ui/use-note.ts` 读写同一个 `note`。切换入口前保存修改，需要实时刷新时订阅 `storage.onDidChange`，卸载组件时释放订阅。
- **从右侧进入整页**。在可见面板的按钮点击事件里检查 `host.has('work.openPage')` 后调用 `await host.call('work.openPage')`。宿主只会打开该面板自己声明的菜单页。不传路径或目标插件 ID。调用前保存草稿，失败时在原面板提示用户。

## 本地联调

在插件根目录首次执行 `pnpm install --frozen-lockfile`，再运行 `pnpm dev`，保持终端打开。在 Work 的「插件 → 插件设置 → 开发文件夹」添加 `src/`。修改任一入口或共享组件都会编译两个界面。也可用 `pnpm styles` 做单次编译。宿主接口由 Work 注入，直接打开 HTML 无法联调。

编辑开发目录后，宿主约每 3 秒检查一次。清单校验失败时保留上个可用版本，错误见插件详情的日志。每次成功重载都会清除项目授权、工作日志授权和 Worker 信任。切换到同 ID 的另一个来源前，请先备份数据并卸载旧来源。

## 生成插件

在解压后的 `work-plugin` 目录运行。未改动的示例可直接使用以下两条命令，不需要安装开发依赖。

```sh
# 生成到公共包内的 dist/<id>/。重新构建会替换此目录。
node build.mjs

# 生成到已有项目的 plugins/<id>/。请替换为实际项目路径。
node build.mjs --project "/path/to/project"
```

生成到项目时，`plugins/<id>/` 包含源码、Skill、测试、开发脚本和离线面板。相同内容会跳过，已有不同内容的目录会保留。市场的「审核并加载」会选择 `plugins/<id>/src/`。手动调试也应选择 `src/`，避免开发文件或依赖变化触发重新授权。

给用户分发时只需交付 `dist/<id>/`。它只包含 `src/` 下的普通文件，跳过隐藏项和 `node_modules`。安装时在「插件 → 添加插件 → 从文件夹」选择含 `work-plugin.json` 的成品目录。保持包内相对路径，整个插件最多 2,000 项、50 MiB。分享公共包时请直接交付 ZIP，以免遗漏隐藏的 Skill 目录。

## 修改界面和验证

在公共包或项目生成的插件根目录运行以下命令。`pnpm build` 先检查界面，再通过 Vite 将 React、shadcn、字体和样式编译为沙箱可读取的本地资源。仅刷新开发面板时可以运行 `pnpm styles`。宿主只会重载 `src/` 的实际变化。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
```

`pnpm check:ui` 检查业务 TSX、JS、HTML 和 CSS，发现常见原生交互控件、浏览器弹窗、直接使用底层控件或硬编码色值时会指出文件与位置。`ui/components/ui/` 仅放 shadcn 底层实现。新增控件后还应在浅色、深色和窄屏中验证键盘和输入法操作。

## 调用宿主接口

```ts
import { getPanelAPI } from '../src/sdk.ts';

const { host, storage } = getPanelAPI();
if (host.has('storage.set')) {
  await storage.set('draft', { title: '下一步' });
}
```

- 面板在受限 iframe 中运行。TSX 可以导入依赖，构建会将其打包。交付的 HTML 只用相对路径引用包内文件。运行时无法加载宿主源码、CDN 或 `node_modules`。
- `storage:own` 允许读写插件私有数据。每个值最多 256 KiB，总计 5 MiB。调用前可用 `host.has()` 检查方法是否可用。项目授权和操作确认仍由宿主检查，调用失败时应提示用户。
- `{{input}}` 代表本次参数或用户选中的内容，`{{setting.instruction}}` 读取插件设置。消息操作需要 `chat:read`，发送草稿需要 `agent:launch`。使用 `{{workspace}}` 或 `{{branch}}` 要声明 `workspace:read` 并获得项目授权。
- 示例不启动原生进程。如确实需要原生 Worker，请在清单中选择 `trusted-worker` 并指定 `main`，入口导出 `activate(work: WorkerAPI)`。Worker 拥有当前系统用户的权限，需单独审查与信任。仅声明实际需要的能力。

### 从面板打开任务草稿

在当前本机项目的面板按钮点击事件中，先检查 `host.has('work.openTask')`。可用时调用 `host.call('work.openTask', { command, input, destination })`。传入本插件已声明斜杠命令的 ID、最多 64 KiB 的非空文字，以及目标 `workbench`、`orchestration` 或 `automation`。前两项需声明 `agent:launch`，自动化需声明 `automation:write`。

宿主套用该命令的模板并显示可编辑的草稿。用户确认后才能新建聊天草稿、进入编排编辑器或配置自动化。返回的 `opened` 只表示已请求打开审阅窗口。面板无法读取后续编辑结果。

### 打开宿主任务审阅框

面板需要让用户在立即执行和保存为自动化之间选择时，先检查 `host.has('task.openDraft')`，再从可见面板的点击事件调用 `host.call('task.openDraft', { taskId, input })`。taskId 是本插件已声明的斜杠命令 ID，input 是不超过 64 KiB 的非空文本。声明 `agent:launch` 和 `automation:write` 以启用对应操作。宿主校验当前插件和本机工作区，用户可修改草稿、切换目标并逐次确认。返回值只表示已请求打开，取消不会执行任务。

## 给已有自动化添加成功动作

在 `src/work-plugin.json` 顶层加入 `automationActions`。每个插件最多声明 32 个动作，`id` 在插件内唯一。用户编辑自动化时从「任务成功后执行」选择一个动作并保存。只有原任务成功且已保存结果后，宿主才执行该动作。动作不会改变原任务的提示、输出或状态，不会创建新任务。插件关闭面板后仍可接收结果。插件停用或升级后，宿主会检查授权与版本，内容变更需重新选择。

普通插件可以声明 `storage:own` 并采用下面的动作。将示例中的属性与已有清单合并。

```json
{
  "automationActions": [{ "id": "latest", "title": "接收完成结果", "handler": "storage.receive" }]
}
```

宿主把最新一条结果写入 `automation.<动作 ID>`。类型 `AutomationReceipt` 包含 `runId`、`title`、`status`、`completedAt` 和 `result`。时间为 Unix 毫秒，没有可靠最终答复时结果摘录为空。任务指令、终端输出和工具过程不会写入收件箱。示例使用同一收件箱接收多次运行，后一次覆盖前一次。

```tsx
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { getPanelAPI } from '../src/sdk.ts';

export function LatestTask() {
  const [title, setTitle] = useState('暂无结果');
  useEffect(() => {
    const { storage } = getPanelAPI();
    let active = true;
    async function refresh() {
      const item = await storage.get('automation.latest');
      if (active && item && typeof item === 'object' && 'title' in item && typeof item.title === 'string') setTitle(item.title);
    }
    const read = () =>
      void refresh().catch(() => {
        if (active) setTitle('读取失败');
      });
    const listener = storage.onDidChange(({ key }) => {
      if (key === 'automation.latest') read();
    });
    read();
    return () => {
      active = false;
      listener.dispose();
    };
  }, []);
  return <Badge variant="secondary">{title}</Badge>;
}
```

## 工作日志面板

仅在需要跨项目记录工作的 `sandboxed-ui` 面板中向 `capabilities` 添加 `"worklog:manage"`。在 `work-plugin.json` 的 `contributes.panels` 中注册 `calendar` 面板，再将以下左侧菜单与成功动作合并到同一清单顶层。

```json
{
  "leftSidebar": [{ "panel": "calendar", "title": "工作日历", "entry": "page.html" }],
  "automationActions": [{ "id": "daily-summary", "title": "汇总当天工作", "handler": "worklog.summarize" }]
}
```

授权界面由宿主提供。每个插件的日志独立保存在本机应用数据目录。授权从确认时开始，覆盖现有和以后新增的本机项目，不扫描历史。停用、撤权和卸载后停止采集。工作日志在更新和卸载后保留，重新授权可以继续使用。用户选择成功动作后，宿主按原任务完成时的本机日期，使用该次实际选定的智能体和模型独立总结一次。失败信息单独显示在运行详情。

```ts
import { getPanelAPI, getWorklogAPI } from '../src/sdk.ts';

const panel = getPanelAPI();
if (panel.host.has('worklog.day')) {
  const log = getWorklogAPI(panel);
  const date = new Date().toLocaleDateString('sv-SE');
  const day = await log.day(date);
  // 用户修改后只提交变化的字段。遇到版本冲突应保留草稿并请求用户选择。
  const saveNotes = (notes: string) => log.edit({ date, revision: day.revision, notes });
  // 保存后请使用返回值中的新 revision。
}
```

| 接口 | 行为 |
| --- | --- |
| `month('YYYY-MM')`、`day('YYYY-MM-DD')` | 按本机日期读取卡片、读取当天内容。月份结果的 `warning` 可能包含存储异常提示 |
| `edit({ date, revision, summary, notes })` | 分区更新，每个分区不超过 48 KiB。手改总结后，新生成的内容进入 `preview` |
| `edit({ date, revision, decision })` | `accept` 采用新版并恢复自动更新，`dismiss` 丢弃预览并保留手改保护 |
| `models()`、`generate(date, agent, model)` | 从可用模型中选择，点击生成后由 Work 的 shadcn 对话框确认日期、模型和记录数。仅发送任务标题、状态、用户需求和最终结果的必要摘录。确认期间记录变化时需要重试 |
| `openSource(date, id)` | 点击后由宿主打开记录来源。面板只获得是否打开的结果，不获得文件路径或跳转参数 |
| `exportMarkdown(date)` | 点击后弹出原生保存对话框，导出已保存内容与工作记录，不含未采用的预览 |
| `onDidChange(listener)` | 工作记录或日志变更时通知面板重新读取。提醒刷新时应保留尚未提交的编辑 |
