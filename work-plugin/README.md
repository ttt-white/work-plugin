# Work 插件开发公共包

`work-plugin` **0.1.0** 是 Work 首版插件开发包。随包提供宿主接口、开发 Skill、React 19、shadcn/ui 和 Tailwind CSS v4 源码，以及已构建的「随手记」侧栏和整页。改代码需要 Node.js 24 和 pnpm，不需要 Work 源码、Go 或 MyGo。

| 想实现什么 | 从哪里开始 |
| --- | --- |
| 笔记、清单、表单、仪表盘 | [声明式界面](#声明式界面)，只写包内 JSON |
| 原生 GPU 页面 | 使用独立的 [原生 SDK](#原生-gpu-页面)，不需要 JavaScript 运行时 |
| 自定义页面 | [iframe 或宿主 React](#选择-iframe-或宿主-react)，iframe 可加载由不同框架构建的包内 HTML、CSS 和 JS |
| 让面板调用后台逻辑 | [调用宿主接口](#调用宿主接口)，用 `work.plugin.request` 连接本插件的 Node.js Worker |
| 预览文件或支持新格式 | [共享文件预览](#共享文件预览)，调用内置或已安装的预览器，或注册自己的只读预览入口 |
| 选模型、接入聊天、打开项目历史 | [统一选择 Work 模型](#统一选择-work-模型)、[历史会话](#读取并打开当前项目的历史会话) |
| 让编程对话查询插件资料 | [独立 MCP 示例](examples/mcp/README.md)，安装后按需开启工具 |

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

1. 解压 ZIP，在 Work 中打开一个本机项目。进入「插件 → 插件设置 → 开发文件夹」，添加公共包里的 `src` 目录，点击安装后直接加载，默认授权并启用。
2. 打开工作台右上角的「插件面板 → 随手记」，输入便签并保存。在左侧菜单打开「随手记」，完整编辑页显示刚才的便签。两个界面共享已保存的内容。存储按插件区分，同一插件在不同项目中共享，卸载后保留私有键值数据。请勿存放密钥。
3. 在聊天输入 `/quick-note 明天核对合同`，或选中一条消息后从右键菜单选择「整理为笔记」。检查草稿后可以修改、取消或直接运行。命令不会自动发送消息，也不会改写便签。
4. 打开「插件 → 随手记 → 详情 → 插件功能」。关闭「侧栏面板」后，左侧菜单仍可打开完整笔记页。重新启用侧栏并关闭「菜单面板」，侧栏中的「打开笔记页」按钮会隐藏。关闭「整理为笔记」会同时移除斜杠命令和消息操作。

## 改成自己的插件

| 文件 | 开发入口 |
| --- | --- |
| [`src/work-plugin.json`](src/work-plugin.json) | 唯一的插件清单。设置标识、版本、入口、权限、斜杠命令、消息菜单和参数 |
| `ui/panel.tsx` | 工作台右侧速记面板 |
| `src/note.json` | 声明式笔记的标题、存储键与输入提示 |
| `ui/page.tsx` | 默认 iframe 菜单页的挂载入口 |
| `ui/notebook.react.tsx` | 可直接在宿主 React 中运行的完整笔记组件，iframe 也复用它 |
| `ui/use-note.ts` | 两处共用的便签读写逻辑 |
| `ui/components/ui/`、`ui/lib/class-names.ts` | 可离线阅读和复用的组件源码与 `cn()` |
| `ui/theme.css`、`components.json` | Tailwind v4 主题与组件配置，`@/` 映射到 `ui/` |
| `src/sdk.ts` | 导出 `getPanelAPI()`、`PanelAPI` 和 `WorkerAPI`，提供宿主方法和类型提示 |
| `src/panel.html`、`src/page.html` | 两个独立文档，各自挂载 React 根节点并引用同名本地脚本和样式 |
| `src/panel.{js,css}`、`src/page.{js,css}`、`src/notebook.react.mjs`、`src/THIRD-PARTY.md`、`ui-build.json` | 离线构建产物、依赖许可与源码校验信息，随构建更新 |

为新插件选择唯一 ID，使用 1 至 64 位小写字母、数字或单连字符，连字符只能位于字母或数字之间。避开 `constructor`、`prototype` 和系统保留名称（如 `aux`、`com1`）。同步更改 `commands[].slash` 以免与示例冲突。本地安装标识为 `local.<id>`，通过 Git 安装时使用仓库所有者作为发布者。首次加载前确定 ID，已加载的插件改 ID 后要重新添加。

## Work 插件清单

唯一的入口清单是 [src/work-plugin.json](src/work-plugin.json)。SDK 和示例从 `0.1.0` 开始，清单、宿主调用和应用服务都使用协议 **0**。所有入口采用同一组版本字段。

```json
{
  "manifestVersion": 0,
  "pluginApi": 0,
  "version": "0.1.0",
  "engines": { "work": ">=0.1.0" }
}
```

以上是清单片段。`version` 是插件自己的版本号；`engines.work` 指 Work 插件接口。`manifestVersion`、`pluginApi` 和应用服务的 `protocol` 都要显式写数字 `0`，不可省略、写成字符串或用 `null` 代替。应用服务才需要 `service`，写法为 `{ "scope": "application", "protocol": 0 }`。版本不匹配时，宿主在执行插件代码前拒绝加载。

`capabilities` 是权限名称的字符串数组。只做便签面板时，可删除 `commands` 和 `settings`，将权限缩减为 `["storage:own"]`。iframe 通过 `getPanelAPI()` 访问注入的 `window.work`，宿主 React 使用组件参数 `work`，主题使用 `--work-*` 变量。

### 权限、信任和数据范围

- 首次安装默认开启清单中声明的常驻权限和适用的 Worker、React 信任。用户在详情中撤销后，更新、回滚、重新启用、开发重载和重启都会保留该选择。Worker 与 React 信任分别管理。
- `workspace:read`、`chat:read` 等按插件统一授权，覆盖 Work 已加入及以后加入的本机项目。具体调用仍受当前项目和入口限制。项目移除后，曾获得目录的相关 Worker 会停止；每次读取前重新查询目录，不用缓存路径推断授权。
- `storage:own` 按发布者和插件 ID 区分，在不同项目间共享。卸载后保留私有键值；同一发布者、同一 ID 再安装可以读回，其他发布者即使 ID 相同也读不到。设置、功能选择和授权按新安装初始化。

## 声明式界面

笔记、清单、表单和只读仪表盘可直接使用 Work 内置组件。菜单选择「声明式 · 内置组件」时，Work 生成右侧 iframe 和左侧 `src/note.json`。只改 JSON 即可预览，菜单不加载页面脚本。已有随手记可以保留 `execution: "sandboxed-ui"`、`storage:own` 和右侧面板，将下列字段合并到清单。

```json
{
  "leftSidebar": [{ "panel": "notes", "title": "随手记", "entry": "note.json", "frame": "declarative" }]
}
```

如果两处都只需要数据界面，可使用以下完整的 `src/work-plugin.json`。左侧菜单引用右侧面板的配置，两处读取同一份已保存的数据。纯声明式插件无需 TSX 入口，不能声明 iframe、React、编辑器或原生 Worker 入口。

```json
{
  "manifestVersion": 0,
  "pluginApi": 0,
  "id": "team-list",
  "name": "待办清单",
  "version": "0.1.0",
  "execution": "declarative",
  "engines": { "work": ">=0.1.0" },
  "capabilities": ["storage:own"],
  "contributes": {
    "panels": [{ "id": "tasks", "title": "待办清单", "entry": "tasks.json", "frame": "declarative" }]
  },
  "leftSidebar": [{ "panel": "tasks", "title": "我的待办" }]
}
```

将下面的内容放到 `src/tasks.json`，使用 `Ctrl+S` 或 `Cmd+S` 保存已经加入清单的事项。

```json
{ "view": "list", "title": "我的待办", "field": "todos", "placeholder": "添加要做的事" }
```

| `view` | 入口可配置的内容 | `field` 对应的存储值 |
| --- | --- | --- |
| `note` | 可选 `placeholder`，见 [note.json](src/note.json) | 字符串 |
| `list` | 可选 `placeholder` | 最多 200 条 `{ text: string, done: boolean }` 组成的数组 |
| `form` | `fields` 形如 `[{"id":"name","label":"称呼","type":"text"}]`，类型可用 `text`、`textarea`、`switch` | 按 ID 保存字符串或布尔值的对象 |
| `dashboard` | `fields` 形如 `[{"id":"count","label":"待办总数"}]`，不写 `type` | 按 ID 展示字符串、数值、布尔值或空值的对象，只读 |

入口必须为包内的 JSON 文件，最多 32 KiB。标题 `title` 和存储键 `field` 必填。表单和仪表盘配置 1 到 32 个字段，字段 ID 不能重复。存储键和字段 ID 使用 1 至 64 位小写字母、数字或单连字符，命名规则参见上方插件 ID，不能使用 `constructor` 或 `prototype`。配置不支持脚本、表达式或自定义动作。类型定义见 `src/sdk.ts` 的 `DeclarativeView`。

声明式实例只能读写 `field` 指定的键，仪表盘仅能读。要预填仪表盘，可由同插件的表单或其他已授权入口写入对应对象。更改数据类型时可改用新键。已有内容与界面不匹配时，Work 保留原值并提示检查。工作日志继续使用沙箱面板。

## 选择 iframe 或宿主 React

新建插件时可在「菜单渲染方式」中选择。默认的 iframe 在沙箱中运行，仍可用 React 编写界面。宿主 React 直接在 Work 窗口中渲染，使用独立的界面信任设置。两个入口可以采用不同模式。

要将随手记切换为右侧 iframe、左侧 React，可将下面的字段合并到 `src/work-plugin.json`。公共包已含编译好的 `notebook.react.mjs`。

```json
{
  "execution": "trusted-ui",
  "contributes": {
    "panels": [{ "id": "notes", "title": "随手记", "frame": "iframe", "entry": "panel.html" }]
  },
  "leftSidebar": [{ "panel": "notes", "title": "随手记", "frame": "react", "entry": "notebook.react.mjs" }]
}
```

- 右侧面板的 `frame` 默认是 `iframe`。菜单省略的 `frame` 和 `entry` 分别沿用面板的值。两处都使用 React 时，在面板上指定 `"frame": "react"` 和 JS 入口，菜单只需保留 `panel` 与 `title`。用 `work.surface` 区分实例。
- `frame: "react"` 接收包内的 `.js` 或 `.mjs` 模块。与清单路径同名的 `ui/<名称>.tsx` 由 `pnpm build` 编译，样式和组件依赖随模块交付。`ui/<名称>.react.tsx` 也会自动生成 `src/<名称>.react.mjs`，方便随包提供离线选项。不要让两种入口覆盖同一 JS 文件。
- 默认导出组件，使用传入的 `work`，不要调用 `createRoot`、`getPanelAPI()` 或依赖 `window.work`。构建会复用宿主的 `react`、`react-dom` 与 `react/jsx-runtime`。可使用完整 React、hooks、事件和上下文。宿主用 Shadow DOM 隔离样式，插件仍具有主窗口权限。

```tsx
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ReactPanelProps } from '../src/sdk.ts';
import './theme.css';

export default function Counter({ work, visible }: ReactPanelProps) {
  const [count, setCount] = useState(0);
  return (
    <main className="flex items-center gap-3 p-4">
      <span>{work.surface === 'page' ? '整页' : '侧栏'}</span>
      <Button disabled={!visible} onClick={() => setCount((n) => n + 1)}>
        已点击 {count} 次
      </Button>
    </main>
  );
}
```

**宿主 React 在主窗口中执行，Worker 以本机用户身份运行。** SDK 权限约束宿主接口调用，无法隔离主窗口代码和 Node.js 对系统的直接访问。React 信任绑定当前内容哈希，覆盖该版本的全部 React 入口；用户撤销后，相关实例和在途请求失效。带 Worker 的插件使用 `trusted-worker`；仅做工作日志面板需使用 `sandboxed-ui`。

### 菜单切换与数据同步

三种模式都保留当前工作区最近使用的 4 个已连接菜单页。关闭整页、回到工作台或前进后退都会复用尚在缓存中的页面。打开第 5 个页面时释放最久未使用的一页。右侧面板关闭后即释放。

鼠标悬停或键盘聚焦时，Work 先准备宿主渲染组件。停留 80 毫秒后可预读普通 iframe 或声明式菜单的入口。单窗口只临时保留一个预读结果，最多 10 秒。预读不执行插件脚本、不启动 Worker、不建立实例、不读写插件存储。React 入口仍要在实际打开并获准后才读取。预读失败时，正常打开会再试一次。

菜单页提供可选的 `work.pageState`。菜单页可把未保存的编辑作为 JSON 暂存在内存中，页面被淘汰后用它恢复。声明式页面和随手记示例已经支持。宿主另行记录页面外层的纵向滚动位置。其他 iframe 和 React 插件应明确选择要保留的字段，内部滚动容器也可自行记录位置。

```ts
const draft = work.pageState?.get();
const initial = typeof draft === 'string' ? draft : savedText;
// 编辑时暂存，保存成功后传 null 清除。不要把令牌或密钥放入草稿。
work.pageState?.set(nextText === savedText ? null : nextText);
```

每个工作区最多暂存 16 个菜单页的状态，每页 JSON 序列化后最多 131,072 个 UTF-16 代码单元，超限会抛错。切换项目、关闭对应功能、停用或替换插件、撤销对应信任、退出应用后，相关状态都会清除。需长期保存的数据请显式写入 `work.storage`。插件私有存储会在项目间共享。

隐藏时暂停轮询和动画，停止调用宿主。React 组件可用 `visible` 控制副作用。iframe 和 React 都可监听 `visibility.changed`，或调用随包的 `whilePanelVisible(work, start)`。回调须返回清理函数，卸载时调用返回对象的 `dispose()`。宿主限制隐藏页面发起接口调用，插件需自行管理计时器。返回时转交暂存的通知，同一键的多次变更会合并，最多暂存 64 条。参考[共享存储逻辑](ui/use-note.ts)处理 `storage.onDidChange`，避免覆盖未保存的编辑。

## 共享文件预览

可见的 iframe 和宿主 React 面板、整页通过相同的接口预览文件。Work 自动选取内置或已启用的扩展预览器，调用方无需内置解析库或维护后缀白名单。以下调用放在选中文件的事件中。`path` 是当前工作区的相对路径，要求声明并已获授权 `workspace:read`。不支持链接、绝对路径或网址。

```ts
import type { PanelAPI } from '../src/sdk.ts';

async function showFile(work: PanelAPI, path: string, signal: AbortSignal) {
  if (!work.host.has('preview.file') || !work.host.has('preview.open')) return;
  const { fileRef } = await work.host.call('preview.file', { path }, { signal });
  const { sessionId } = await work.host.call('preview.open', { fileRef, target: 'inline' }, { signal });
  return () => work.host.call('preview.close', { sessionId });
}
```

- `preview.create({ name, content })` 可为插件已有的 UTF-8 文本创建 `{ fileRef }`，无需工作区权限。`name` 只能是文件名，`content` 不能含空字符且最多 128 KiB。方法和上例一样通过 `work.host.call` 调用。
- `preview.resolve({ fileRef })` 可选，返回 `{ status }`：`available`、`installable`、`disabled` 或 `unsupported`。状态不保证解析成功，打开时会再次核验权限。引用仅属于当前面板实例，不能持久化或转交给另一个插件。换项目、撤权、文件被替换或引用被淘汰后请重新取得引用。
- `preview.open` 默认在同一插件页面内分栏显示，并替换上一次内嵌预览或弹窗。`target: 'dialog'` 打开弹窗，`target: 'tab'` 打开独立只读标签页，这两项需用户点击触发。只有项目文件能独立打开；关闭面板后，用户仍可继续阅读该标签页。`preview.close` 返回 `{ closed }`，只能操作本实例的会话。
- 宿主 React 也可直接在有可用高度的布局中渲染 `<ui.FilePreview fileRef={fileRef} />`，无需再调用 `preview.open`。组件卸载时释放渲染器。切换文件时用 `AbortController` 取消旧请求。

### 为 Work 注册预览器

将以下片段合入 `src/work-plugin.json`，提供对应 HTML 入口。可在同一个插件中增加多个入口，按格式独立加载和开关。

```json
{
  "execution": "sandboxed-ui",
  "contributes": {
    "previewProviders": [
      { "id": "drawing", "title": "图纸预览", "extensions": [".draw"], "entry": "drawing.html" }
    ]
  }
}
```

在预览入口中用 `getPreviewProviderAPI()` 获取 `window.work.preview`。这里只能访问当前文件的名称、大小和只读分段数据，没有普通面板、工作区或保存接口。单次读取长度介于 1 与 `maxChunkSize` 字节之间，最多同时发起 4 次。首屏可见时调用 `ready()`，失败时调用 `fail(message)`。例如，先读文件头并交给本插件的渲染函数：

```ts
import { getPreviewProviderAPI } from '../src/sdk.ts';

const preview = getPreviewProviderAPI();
try {
  const header = await preview.read(0, Math.min(4096, preview.maxChunkSize));
  await renderDrawing(preview.name, header, preview.size);
  preview.ready();
} catch {
  preview.fail('图纸格式无效或文件已变更');
}
```

## 配置独立开关

Work 在已安装插件的「插件功能」中提供 Switch。清单负责声明初始值，用户在宿主中决定后续开关状态。

| 清单项                 | 功能与入口                                           | 界面识别                   |
| ---------------------- | ---------------------------------------------------- | -------------------------- |
| `contributes.panels[]` | 侧栏面板，点「打开面板」进入工作台右侧               | `work.surface === 'panel'` |
| `leftSidebar[]`        | 菜单面板，点左侧菜单或「打开页面」进入完整页面       | `work.surface === 'page'`  |
| 顶层 `commands[]`      | 聊天任务，点「打开草稿」、输入斜杠命令或选择消息操作 | 同一任务的入口共用一个开关 |

`defaultEnabled` 可设为 `true` 或 `false`，一般省略时默认开启；`mcpServers[]` 省略时默认关闭。`automationActions[]`、声明式命令和其他独立功能也支持该字段。快捷键跟随对应命令，设置使用自己的值，二者均不支持 `defaultEnabled`。

首次安装和新增功能会读取初始值。重启、停用再启用、版本更新、回滚及开发目录重载都保留仍存在的同类同 ID 功能的选择。保持 ID 稳定，避免更名时重置用户选择。侧栏与菜单使用同一面板 ID 时也有各自的开关。

## 分别开发右侧面板和左侧菜单页

在 `src/work-plugin.json` 的 `contributes.panels` 中保留面板声明。

```json
[{ "id": "notes", "title": "随手记", "entry": "panel.html", "frame": "iframe", "defaultEnabled": true }]
```

将以下 `leftSidebar` 合并到同一清单顶层。同一面板只能绑定一个左侧菜单。路径以 `src/` 为根目录。

```json
{
  "leftSidebar": [{ "panel": "notes", "title": "随手记", "entry": "page.html", "defaultEnabled": true }]
}
```

- **两套界面**。右侧使用 `ui/panel.tsx`，整页使用 `ui/page.tsx`。每个 `src/<名称>.html` 有同名 `ui/<名称>.tsx` 时，构建会分别输出 `src/<名称>.js` 和 `src/<名称>.css`。可以改成其他名字或子目录，保持 HTML、TSX 与资源引用相符。每个入口都要引入主题文件。iframe 只加载已声明的包内 HTML。
- **共用同一文件**。省略 `leftSidebar[].entry`，两处都会打开 `panel.html`。需要局部差异时用 `getPanelAPI().surface` 判断 `'page'` 或 `'panel'`。无需按窗口宽度猜测入口。
- **只用右侧面板**。移除 `leftSidebar` 即可。若不需要整页示例，可以一起移除 `ui/page.tsx` 和 `src/page.html`、`src/page.js`、`src/page.css`。
- **默认只显示菜单**。保留面板声明，将 `contributes.panels[]` 中对应项的 `defaultEnabled` 设为 `false`。菜单仍可使用同一个 ID，用户可单独开启侧栏。
- **共享数据**。两个界面拥有独立的 React 状态，共用一个插件标识、权限、设置和存储。示例通过 `ui/use-note.ts` 读写同一个 `note`。切换入口前保存修改，需要实时刷新时订阅 `storage.onDidChange`，卸载组件时释放订阅。
- **从右侧进入整页**。在可见面板的按钮点击事件里检查 `host.has('work.openPage')` 后调用 `await host.call('work.openPage')`。宿主只会打开该面板自己声明的菜单页。不传路径或目标插件 ID。调用前保存草稿，失败时在原面板提示用户。

### 让已打开的界面跟随开关更新

菜单关闭时，侧栏不再提供 `work.openPage`。关闭最后一个可从面板发起的斜杠任务后，`work.openTask` 和 `task.openDraft` 也会不可用。宿主会在可用方法改变时通知已打开的界面，保留其他界面的编辑状态。多个任务并存时，宿主仍会单独检查请求中的任务 ID。调用失败时应保留输入并提示用户。

```tsx
useEffect(() => {
  const api = getPanelAPI();
  const refresh = () => setCanOpenPage(api.host.has('work.openPage'));
  refresh();
  const subscription = api.on('host.methodsChanged', refresh);
  return () => subscription.dispose();
}, []);
```

Worker 的 `panels.handle` 回调可用 `context.panel.view` 判断 `panel`、`page` 或 `editor`。`context.panel.surface` 返回贡献类型 `panels` 或 `customEditors`。

## 本地联调

在插件根目录首次执行 `pnpm install --frozen-lockfile`，再运行 `pnpm dev`，保持终端打开。在 Work 的「插件 → 插件设置 → 开发文件夹」添加 `src/`。修改任一入口或共享组件都会编译两个界面。也可用 `pnpm styles` 做单次编译。宿主接口由 Work 注入，直接打开 HTML 无法联调。

编辑开发目录后，宿主约每 3 秒检查一次。清单校验失败时保留上个可用版本，错误见插件详情的日志。成功重载后，宿主保留用户已撤销的权限和信任，只恢复符合启用和信任条件的 Worker。切换到同 ID 的另一个来源前，请先备份数据并卸载旧来源。

## 生成插件

在解压后的 `work-plugin` 目录运行。未改动的示例可直接使用以下两条命令，不需要安装开发依赖。

```sh
# 生成到公共包内的 dist/<id>/。重新构建会替换此目录。
node build.mjs

# 生成到已有项目的 plugins/<id>/。请替换为实际项目路径。
node build.mjs --project "/path/to/project"
```

生成到项目时，`plugins/<id>/` 包含源码、Skill、测试、开发脚本和离线面板。相同内容会跳过，已有不同内容的目录会保留。市场的「加载插件」会选择 `plugins/<id>/src/`。手动调试也应选择 `src/`，避免开发文件或依赖变化触发不必要的重载。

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

面板和 Worker 都有 `work.api`、`work.host`。首版 `work.api` 是 `{ protocol: 0, major: 0, minor: 1, patch: 0 }`。判断协议用 `work.api.protocol === 0`，不要用真假值判断。

| 要做的事 | 调用方式 | 返回或失败时的行为 |
| --- | --- | --- |
| 判断当前入口是否提供方法 | `work.host.has(method)` 或 `work.host.describe(method)` | 前者返回布尔值；后者返回 `{ method, available, reason }`，不可用时 `reason` 为 `UNAVAILABLE`，可用时为 `null`。执行时仍会复核授权 |
| 调用宿主并自行捕获异常 | `work.host.call(method, params, { signal })` | 成功返回方法结果，失败时拒绝 Promise |
| 按请求 ID 处理成功和失败 | `work.host.request({ id, method, params }, { signal })` | 检查 `ok` 后读取 `result` 或 `error.code`、`error.message` |
| 在面板调用本插件 Worker | `work.plugin.request(name, input, { signal })` | Worker 用同名 `work.panels.handle` 注册；成功返回处理函数的输出，失败时拒绝 Promise |

```ts
import { getPanelAPI } from '../src/sdk.ts';

const { host } = getPanelAPI(); // iframe；宿主 React 改用组件参数 work.host
async function loadNote(id: string, signal: AbortSignal) {
  const reply = await host.request({ id, method: 'storage.get', params: { key: 'note' } }, { signal });
  if (reply.ok) return reply.result; // { value: ... }；直接用 work.storage.get('note') 只返回值
  if (reply.error.code === 'CANCELLED') return;
  throw new Error(reply.error.message);
}
```

请求的 `id` 和 `method` 均为 1 至 128 个字符的字符串。`id` 由调用方分配，同一 `host` 在途请求不能重名，最多并发 32 个 `host.request`。重复 ID 返回 `DUPLICATE`，超限返回 `BUSY`；其他错误码包括 `INVALID_REQUEST`、`UNAVAILABLE`、`CANCELLED`、`TIMEOUT` 和 `FAILED`。请求完成后可复用 ID，它不能防止重复写入。每次查询创建 `new AbortController()`，传入其 `signal`。卸载组件或替换查询时调用 `controller.abort()`；超时或取消后，先查实际结果再决定是否重试写入。

默认「随手记」使用沙箱 iframe，运行时只加载包内资源。让面板调用后台逻辑时，在清单设置 `execution: "trusted-worker"` 和 `main: "worker.mjs"`。例如声明 `storage:own` 后，在 `src/worker.mjs` 注册：

```js
export function activate(work) {
  const handler = work.panels.handle('note.read', async (_, { signal }) => {
    signal.throwIfAborted();
    const note = await work.storage.get('note');
    signal.throwIfAborted();
    return note;
  });
  return () => handler.dispose();
}
```

面板检查 `work.host.has('plugin.request')`，再调用 `await work.plugin.request('note.read', null, { signal })`。宿主绑定发起请求的面板、窗口、项目和当前插件版本。实例释放、项目切换或相关授权失效后，旧请求不能继续通过该连接操作宿主，迟到的结果也会丢弃。处理函数应监听 `signal` 并在返回前完成所需的宿主调用。需要常驻的工作放在应用服务中，不能借用已结束的请求。

- `storage:own` 允许读写插件私有数据。单值最多 256 KiB，合计最多 5 MiB、1,024 个键。
- `{{input}}` 代表本次参数或用户选中的内容，`{{setting.instruction}}` 读取插件设置。消息操作需要 `chat:read`，发送草稿需要 `agent:launch`。使用 `{{workspace}}` 或 `{{branch}}` 要声明 `workspace:read` 并获得统一授权。

### 从面板打开任务草稿

在当前本机项目的面板按钮点击事件中，先检查 `host.has('work.openTask')`。可用时调用 `host.call('work.openTask', { command, input, destination })`。传入本插件已声明斜杠命令的 ID、最多 64 KiB 的非空文字，以及目标 `workbench`、`orchestration` 或 `automation`。前两项需声明 `agent:launch`，自动化需声明 `automation:write`。

宿主套用该命令的模板并显示可编辑的草稿。用户可新建聊天草稿、进入编排编辑器或配置自动化。返回的 `opened` 只表示已请求打开草稿窗口。面板无法读取后续编辑结果。

### 打开宿主任务草稿

面板需要让用户在立即执行和保存为自动化之间选择时，先检查 `host.has('task.openDraft')`，再从可见面板的点击事件调用 `host.call('task.openDraft', { taskId, input })`。taskId 是本插件已声明的斜杠命令 ID，input 是不超过 64 KiB 的非空文本。声明 `agent:launch` 和 `automation:write` 以启用对应操作。宿主校验当前插件和本机工作区，用户可修改草稿、切换目标，点击运行或保存后直接执行，无二次确认。返回值只表示已请求打开，取消不会执行任务。

### 通用插件自动化

受信任的原生插件可在「自动化 → 插件动作」独立运行，也可以在普通任务的「任务成功后执行」中选择。按动作 ID 注册，无需为每个插件修改 Work。宿主将文本和布尔参数显示为输入框和复选框。下面的示例检查插件自己的收件箱。

```json
{
  "manifestVersion": 0,
  "pluginApi": 0,
  "id": "inbox",
  "name": "收件箱",
  "version": "0.1.0",
  "engines": { "work": ">=0.1.0" },
  "execution": "trusted-worker",
  "main": "worker.mjs",
  "capabilities": ["automation:run", "storage:own"],
  "automationActions": [{ "id": "count", "title": "统计记录", "handler": "worker.run" }]
}
```

```js
export function activate(work) {
  if (work.automations) {
    work.automations.handle('count', async (req, { signal }) => {
      signal.throwIfAborted();
      if (req.kind === 'preview') {
        const label = String(req.input.标签 || '收件箱');
        return { plan: { title: '统计记录', impact: '读取插件私有列表的长度', write: false, params: { 标签: label } } };
      }
      const rows = await work.storage.get('inbox');
      return { ok: true, message: req.plan.params.标签 + '共 ' + (Array.isArray(rows) ? rows.length : 0) + ' 条' };
    });
    return;
  }
  // 在此注册普通面板和命令。
}
```

面板也可以在按钮点击事件中调用 `work.host.call('work.openAutomation', { actionId: 'count', draft: { 标签: '今日记录' } })`。请先检查 `work.host.has('work.openAutomation')`。该调用仅打开当前插件动作的原生编辑器，不保存或运行任务。

- 每个插件最多 32 个动作。首次预览输入为面板草稿或空对象。返回的 `params` 最多 48 个文本或布尔字段，计划最多 64 KiB。名称、影响和参数会明文保存，请勿放入密钥、原始日志或文档正文。
- `preview` 必须无副作用。运行前宿主再用保存的 `params` 预览一次，结果须与授权快照一致。将需要固定的目标或配置标识显示在预览中，执行端也应复核。编辑器自动校验参数并领取 5 分钟内单次有效的保存凭据，过期时自动重新校验，变更插件版本后需要重新选择动作。
- `run` 收到 `{kind:'run', runId, plan}`，只返回 `{ok, message}` 或 `{error}`。使用简短单行结果，最多 2048 字节。后台进程不接收原任务提示词和答案。独立任务无需模型，成功后动作另记结果。本机 Work 需保持运行。
- 有写入或外部操作时必须声明 `write: true`。权限默认开启，保存时无需额外勾选确认。用 `runId` 处理重复投递。声明 `storage:own` 后可用 `storage.get`，写入执行阶段还可用 `storage.compareAndSet(key, expected, value)`。取消不撤回已有外部操作。Worker 以当前系统用户身份运行，读写声明不能隔离 Node.js 对文件或网络的访问。
- 仅有沙箱面板的插件可用 `storage.receive` 接收成功结果，或用 `automation:write` 打开智能体任务草稿。自定义后台执行需要可信 Worker。已有 `worklog.summarize` 和 `build.pipeline` 保留各自的授权和执行规则。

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

权限由宿主管理，安装时默认开启。每个插件的日志独立保存在本机应用数据目录。授权从安装时开始，覆盖现有和以后新增的本机项目，不扫描历史。停用、撤权和卸载后停止采集。工作日志在更新和卸载后保留，重新授权可以继续使用。用户选择成功动作后，宿主按原任务完成时的本机日期，使用该次实际选定的智能体和模型独立总结一次。失败信息单独显示在运行详情。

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
| `models()`、`generate(date, agent, model)` | 从可用模型中选择，点击生成后 Work 校验日期、模型和记录数并直接执行，无二次确认。仅发送任务标题、状态、用户需求和最终结果的必要摘录。提交期间记录变化时需要重试 |
| `openSource(date, id)` | 点击后由宿主打开记录来源。面板只获得是否打开的结果，不获得文件路径或跳转参数 |
| `exportMarkdown(date)` | 点击后弹出原生保存对话框，导出已保存内容与工作记录，不含未采用的预览 |
| `onDidChange(listener)` | 工作记录或日志变更时通知面板重新读取。提醒刷新时应保留尚未提交的编辑 |

## 统一选择 Work 模型

要读取模型目录并使用宿主选择器，声明 `trusted-worker`、`main` 和 `agent:launch`，确保 Worker 正在运行。iframe 与宿主 React 的可见面板都可以调用 `model.list` 和 `model.pick`。前者返回 `{ agent, model, label, default }` 数组；后者打开宿主的智能体、模型和推理强度选择器。选模不会调用模型或修改工作台默认设置。

- **iframe**：使用 [WorkModelPicker](ui/components/ui/work-model-picker.tsx)，传入 `label`、`models`（每项含 `agent`、`model`、`value`、`label`）、`value`、`effort` 和 `change(value, effort)`。工作日志面板从 `worklog.models` 获取候选项。
- **宿主 React**：从组件参数取得 `work`，直接在按钮的点击回调里调用 `model.pick`。不要在打开前等待另一个异步请求。选择器会自行加载目录。宿主 React 不开放 `model.begin` 或 `model.generate`；不要把选模成功当成生成权限。

```ts
import type { PanelAPI } from '../src/sdk.ts';

async function chooseModel(work: PanelAPI, button: HTMLButtonElement) {
  if (!work.host.has('model.pick')) throw new Error('请检查智能体权限和插件后台状态');
  const { x, y, width, height } = button.getBoundingClientRect();
  return work.host.call('model.pick', { anchor: { x, y, width, height } });
}
```

按钮回调可传入 `event.currentTarget`。仅在返回 `{ agent, model, effort? }` 时保存选择；返回 `null` 时保留原值。失败时显示原因，允许重新打开。Midscene 测试模型由独立的测试配置管理。

## 复用 Work 完整对话区

将面板设为 `frame: "declarative"`，入口指向 JSON：

```json
{ "view": "chat", "extends": "work.workspace.chat@0", "title": "业务问答", "provider": "business" }
```

清单需要 `execution: "trusted-worker"`、`main`，并声明 `storage:own` 和 `agent:launch`。Worker 用 `work.panels.handle('work.chat.business', handler)` 注册固定 provider。普通工作区和插件使用同一个 `ChatPane`、`Transcript`、`Composer`；插件无需加载或复制宿主源码。

handler 接收 `ChatProviderInput`，返回 `ChatProviderReply`：`state` 提供控件和已保存的模型选择；`submit` 检索并返回已核验结果及可选 `generation.prompt`；宿主生成中调用 `update`，结束后调用 `complete`；`release` 释放请求。`document` 可返回 `preview: { title, content }` 显示纯文本，或 `preview: { title, path }` 在用户查看原文时预览已授权项目内的相对路径（需 `workspace:read`）。`evidence` 返回待用户审阅的任务草稿。`configure` 保存业务模型来源。类型见 `src/sdk.ts`。

宿主固定注入 `context.panel.instance`，provider 按实例和 `requestId` 隔离中间状态。异步检索可发布 `work.chat.delta`，载荷为 `ChatProviderEvent`：`instance`、`requestId`、从 1 递增的 `sequence` 及已核验 `reply`。停止后、跨页面或乱序事件不会写入消息。监听 `context.signal`，并让 `release` 可重复调用。模型中间 JSON 由 provider 核验后转换成正文，不能直接作为消息发布。

`tools` 可引用同一清单注册的 iframe 面板，用于资料目录和设置；关闭该入口后，聊天也不再提供管理按钮。声明式聊天只能调用绑定的 provider 和宿主模型；笔记、清单、表单和仪表盘只能访问各自声明的 `field`。

## 应用服务与独立执行

默认 Worker 绑定其所在窗口和项目。若要跨窗口提供同一项服务，给 `trusted-worker` 插件加入以下清单字段；服务只接受 `scope` 和 `protocol`：

```json
{
  "execution": "trusted-worker",
  "main": "worker.mjs",
  "service": { "scope": "application", "protocol": 0 }
}
```

启用且受信任的应用服务由宿主启动并握手。`work.service` 提供私有目录 `dataDirectory`、启动时的 `draining`、`onDrain(reason => …)` 和 `status(() => ({ active }))`。收到停止、升级等排空通知后停止接收新工作，保留对已有任务的查询、答复和停止操作，在 `finally` 里更新活动计数。若重启时已在排空，先核对已接收任务，不要重复启动定时工作。

| 方法 | 用途与要求 |
| --- | --- |
| `service.paths`、`service.badge`、`service.presentation`、`service.subscribe` | 需要 `storage:own`。查询私有目录、更新角标、登记任务面板与分配偏好、订阅 `execution.changed` 后重新查询 |
| `execution.catalog`、`execution.prepare`、`execution.start`、`execution.tasks`、`execution.history` 等 | 需要 `agent:launch`。宿主注入插件身份，按来源限制执行、任务、历史和快照访问。`execution.catalog` 缺少 `workspace:read` 统一授权时，项目列表为空 |
| `plugins.queries`、`plugins.query` | 调用方需要 `agent:launch`。被查询插件通过 `queries: [{ id, title, panel, methods }]` 列出只读方法，宿主核对目标版本、信任和功能开关 |
| `execution.sessions` | 需要 `chat:read` 和有效的本机面板请求，见[历史会话](#读取并打开当前项目的历史会话) |

React 面板用 `work.host.call('work.navigate', { route })` 改变本插件菜单页的路由。`work.panes` 提交任务视图，`work.paneState` 上报草稿和交付窗口状态，`work.openTaskPane` 接收 `{ task }` 打开本插件任务。应用服务可用 `service.presentation` 登记 `panel` 和 `allocate`，让宿主在菜单卸载后仍能刷新任务。

## 公共聊天动作、引用与调用上下文

`ReactPanelProps` 提供 `ui.Chat` 与可选的 `route`。受控 `ui.Chat` 必须提供 `id`、`title`、`messages`、`draft`、`onDraft` 与 `onSend`。`onStop`、`onRetry(messageId)` 和 `reply` 是可选能力：没有处理回调就不显示对应入口。提供重试后，宿主先按消息状态禁用，再调用可选的 `canRetry(messageId)` 判断业务条件。

引用通过 `reply: { target, onChange }` 受控，`target` 为 `WorkChatReplyTarget | null`，结构为 `{ messageId, author: 'user' | 'agent', excerpt, agentLabel? }`。点击公共回复入口只更新目标，发送通过 `onSend(value, context?)` 的 `context.replyTo` 传入结构化引用，正文保持用户输入。插件负责把公共 ID 映射为业务身份、取消引用、切换会话时清理目标，并在成功后清除、失败时保留引用。宿主不自动推断业务序号或任务身份。

`renderMessage(message)` 在用户消息和助手消息下方各调用一次，用于业务引用、卡片等附加内容。声明式聊天使用文本 provider 协议，由共享格式化函数把引用转为最多 1600 字符的 Markdown 引用，再附上问题；两种入口共用聊天适配器和展示组件。

声明式聊天的范围变更、模型配置与刷新共用一个配置队列。写入串行，未发送的控件变更合并为最新目标，刷新保留待写模型。只有当前页面最新代次可以提交配置或错误；配置未完成或失败时禁止发送。隐藏使旧结果失效，恢复后重新读取；已发出的配置写入先完成，再读取确认结果。卸载、项目或插件身份变化会释放旧队列，旧修订不能清空新会话历史。

声明式 provider 通过与普通面板相同的连接分发路径调用，固定 provider 白名单、页面实例和取消上下文继续校验。应用级 Worker 获得当前已验证连接的 `context.panel.windowId` 与窗口作用域；关闭一个页面只取消该页面请求，关闭启动窗口不停止应用服务。普通 Worker 继续受原窗口作用域限制。

应用服务在无前台连接时也可按当前 Worker 身份及 `workspace:read` 统一授权读取目录，不依赖启动窗口。`project.roots` 返回全部有效项目，`project.linked` 返回选择的子集；独立后台自动化动作仍仅支持 `project.roots`。撤销权限、项目移除、替换插件继续使相关进程及旧请求失效。排空期间仍可读取、答复、审批和停止已有任务。

### 打开工作区聊天

在有可信 Worker 的宿主 React 面板中，声明 `agent:launch` 后调用 `work.host.call('work.openChat', input)`，把返回的 `{ groupId, tabId }` 交给 `ui.WorkspaceChat`。`WorkWorkspaceChatInput` 包含本插件的 `id`、`title`、`path`，可选 `branch`、`agent`、`model`、`effort` 和最多 24 条参考消息。同一插件、工作区和 ID 复用已有会话；首次打开只带入参考上下文，不自动发送。`ui.WorkspaceChat` 只渲染当前面板通过该调用取得的会话。

`work.host.call('work.context')` 返回当前工作区的 `path` 和 `branch`；`work.host.call('work.chooseProject')` 由用户选择已登记项目，返回 `{ path }` 或 `null`。这两个方法要求 `workspace:read` 统一授权。

### 读取并打开当前项目的历史会话

需要可信应用级 Worker、`chat:read` 统一授权和有效的本机面板连接。面板先请求本插件 Worker，Worker 再读取 `execution.sessions`。后台定时器不能独立读取历史。要打开完整会话，必须由发起查询的宿主 React 实例调用 `work.openSession`。

```js
// src/worker.mjs
export function activate(work) {
  const history = work.panels.handle('history.list', (_, { signal }) => work.host.call('execution.sessions', {}, { signal }));
  return () => history.dispose();
}
```

```ts
// 宿主 React 组件中，work 来自 ReactPanelProps。
const rows = await work.plugin.request('history.list', null, { signal });
// 验证 rows 的结构并展示摘要；在用户点击某一项时，传入该项原样返回的 sessionRef。
const openHistory = (sessionRef: string) => work.host.call('work.openSession', { sessionRef });
```

每项包含 `id`、`sessionRef`、`title`、`agent`、`projectPath` 和最多 4 条消息摘录，没有日志文件路径。`id` 用于显示或业务标识，不能替代 `sessionRef`。引用只用于本实例、当前项目和当前安装，保留最近一次列表中的会话，列表刷新后有效期为 15 分钟。不要保存引用到插件存储、跨实例传递，或自行拼装文件路径。引用过期、内容变化或会话消失时，提示用户刷新列表后重新选择。打开成功返回 `{ opened: true }`，完整记录由宿主展示。

## 独立文档目录与对话 MCP

默认随手记使用 `sandboxed-ui`。需要让编程对话查询插件资料时，可独立安装[可信 MCP 示例](examples/mcp/README.md)。

文档目录属于插件，不进入 Work 项目列表。可信 Worker 需要 `storage:own`，通过 `work.host.call('directory.list')` 查询 `{ id, name, path, available }` 数组。iframe 面板在用户点击时调用 `directory.select` 打开原生多选目录窗口，`directory.remove` 接收 `{ id }` 移除目录；面板监听 `directory.linksChanged` 刷新。最多 32 个目录，目录身份变化后不可用。更新或撤销 Worker 信任时需重新选择目录。文档目录无需 `workspace:read`，项目源码仍需统一授权。

在清单顶层声明 `mcpServers: [{ id, title, panel, defaultEnabled: false, tools: [{ name, description, inputSchema }] }]`。需要 `trusted-worker`、`main`、`service: { scope: 'application', protocol: 0 }`，`panel` 引用已注册的面板。每个插件最多 16 个服务，每个服务最多 16 个工具。省略 `defaultEnabled` 也默认关闭，用户在插件详情「功能」中启用。

Worker 固定注册 `work.mcp.<服务ID>.<工具名>`。TypeScript 可使用 `MCPServerContribution`、`MCPToolContribution`、`MCPHandler` 以及 `registerMCPTools(work, server, handlers)`，返回 `Disposable`。清单声明和注册必须匹配；处理函数自行校验参数，只读、响应取消、返回有界 JSON。宿主将工具标注为只读，最多返回 256 KiB，调用最多 45 秒；这不是通用命令执行入口。

启用后，下一轮应用内 Codex、Claude、Pi、ACP 编程对话获得带插件前缀的工具。模型按问题决定是否调用。关闭功能、替换版本或撤销信任会拒绝调用并丢弃在途结果。每轮使用临时本机连接，不改全局 MCP 配置。插件仅实现业务检索和数据权限，不自行启动 MCP 进程、自动发送提示或重复实现宿主开关。

## 原生 GPU 页面

要在左侧菜单和已安装插件的列表、详情中显示自带图标，在面板声明中设置 `"icon": "icon.png"`，并把 16 至 512 像素的正方形 PNG 放在 `src/icon.png`（最大 128 KiB）。宿主只读取当前安装包中已校验的图片，无需运行插件。也可以选择内置图标名。

macOS Apple 芯片专用。使用 [native/sdk.ts](native/sdk.ts) 的 `NativePlugin` 和 `NativeManifest` 声明两个文件。程序由插件自己编译、签名，放入 `src/runtime/darwin-arm64/`，资源放入 `src/resources/`。在插件的构建脚本中从 `work-plugin/native/build.mjs` 导入 `buildNative`，传入项目绝对路径，生成平铺的 `dist/`。原生入口不用 React、Node Worker 或网页开发模板。安装不会启动程序；首次打开左侧菜单时授权，包内容变化后重新授权。原生进程有本机用户的权限，不是沙箱。

宿主以 `--work-native-v0 <服务名>` 启动进程。标准输入输出专用于 [二进制控制协议](native/Wire.swift)，日志写标准错误。尺寸、鼠标和光标使用左上原点的逻辑点，按比例换成实际像素。使用 [transport.h](native/include/transport.h) 与 [transport.c](native/transport.c) 打开服务，GPU 完成写入后发送 BGRA IOSurface 和尺寸代次；等待相应的 `release` 再复用帧。隐藏时停止提交，恢复时重绘。收到 `close` 或管道 EOF 要清理子进程并退出；正常结束前返回 `ended`。只在收到 `requestAccessibility` 时返回可见文本。宿主对 `notification` 单独检查通知权限。
