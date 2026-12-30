# 接口测试 · Work 插件

![接口测试](src/test-api.svg)

在 Work 当前项目中编写 HTTP 请求、导入接口文档、调试一行数据、运行回归套件并核对脱敏报告。还可以从网页操作采集调用顺序，补齐测试数据后在浏览器外重跑。插件 ID 为 `test-api`，本地安装标识为 `local.test-api`，版本为 `0.1.1`。

## 安装与试用

| 使用场景 | 打开或选择的文件 | 可以做什么 |
| --- | --- | --- |
| 在 Apple 芯片的 Mac 上运行 | 解压 `dist/test-api-mac-arm64.zip`，或直接打开 `dist/work-1.7/Work API Lab.app`，安装同目录的 `test-api` 文件夹 | 项目库、调试、执行、采集、复测与报告 |
| 在已有 Work 中编辑 | 安装 `dist/test-api`，要求插件接口至少为 1.6.0 | 本页临时编辑、导入本地内容和复制 JSON，关闭前请导出 |
| 只看界面 | 打开 `dist/preview/page-light.html` 或 `page-dark.html`，侧栏对应 `panel-light.html` 和 `panel-dark.html` | 离线预览，无宿主授权和运行服务 |

1. 在 Work API Lab 中打开要使用的项目。在「插件市场 → 添加插件 → 从文件夹」中选择 **含有 work-plugin.json 的 test-api 文件夹**。不要选择整个应用或上层目录。
2. 运行版可在安装时一并授权，或在整页顶部及「接口测试 → 权限」中允许全部 Work 项目。从左侧菜单打开整页。右侧面板可查看执行进度、停止批次或返回整页。变更项目、插件来源或版本后，请核对授权。
3. 接入版要求插件接口 `>=1.7.0` 和宿主提供的 `testing:api` 服务。仅提高版本号无法启用运行。两个安装目录共用一个插件 ID，同一宿主中选择一种即可。请保留本地安装的来源文件夹，切换来源前导出资产。

Work API Lab 是独立的本地开发版，应用标识为 `local.work.api-lab`，使用独立配置和测试凭据命名空间。它采用本地临时签名，未公证，未接入正式更新。构建不会替换已安装的 Work。普通 HTTP 执行由随包的 Go 程序处理，无需另装 Node.js、浏览器、模型或其他插件。

## 用本地订单验证

在插件源码目录运行以下命令，保持终端打开。示例服务使用 Node.js 24，仅监听本机。示例数据随进程退出而清空。

```sh
pnpm demo
```

也可直接运行 `node examples/orders.mjs`。默认地址为 `http://127.0.0.1:41327/`。端口被占用时，请先确认本机示例服务已成功启动，再批准对该地址的请求。输入 `quit` 并回车可退出。

### 独立接口

1. 在「独立接口」中点击「填入订单示例」。保留「用例原址」和调试数据行 1。点击「调试」，在 Work 中核对目标后点击「仅确认本次」。旧版 Work 需先点「交给 Work 确认」。终端应出现一次查询，订单 1001 的状态为 `paid`。调试不会生成正式报告。
2. 点击「保存并运行」。先确认保存，核对两个目标，再确认批次。示例会发出两次查询，1001 通过，1002 已退款，预设的 `data.state` 等值断言会失败。这个失败用于演示排查。
3. 在「运行报告」中查看失败行、检查时间轴、导出 JSON 或起草分析。上述查看操作不会重发请求。复测会再次要求确认。
4. 如需试用文档导入，可打开「导入接口文档」，选择 [orders.openapi.json](examples/orders.openapi.json)，或指定 `http://127.0.0.1:41327/openapi.json`。远程读取需要单独确认。重复项默认跳过，更新前请核对必填项和契约差异。

### 创建订单后查询

1. 在「调用动线 → 采集组件」中按需准备测试工具及无头浏览器。开发版内含工具归档，首次准备会校验并解压。缺少对应浏览器时需要单独确认下载。使用脚本示例无需配置模型。
2. 选择「导入来源」，粘贴 [orders-source.json](examples/orders-source.json) 的完整内容，选择「载入为新草稿」。核对网址、脚本和数据后，点击「保存并预览采集」并在 Work 中确认。脚本以本机用户权限执行，请只运行审阅过的内容。
3. 在「采集记录」选择第一行并「配置动线」。为 `POST /orders` 填入 JSON 正文 `{"item":"alpha"}`，添加提取路径 `data.id`，变量名设为 `orderId`。在下一调用的路径参数中填入完整的 `{{flow.orderId}}`，添加字段 `data.state` 等于 JSON 字符串 `"paid"` 的断言。第二行可用 `{"item":"beta"}` 配置相同流程。
4. 在示例服务终端输入 `missing` 并回车。运行第一行动线并核对写入提示。创建时将省略订单号，提取失败，后续查询显示跳过。若同时运行两行，第二行应仍能独立创建并查询。
5. 输入 `ok` 并回车恢复服务。在失败报告点「重跑整条动线」，确认再次创建订单的风险。终端应依次出现一次创建和一次查询，两条记录使用同一个新订单号。HTTP 动线无需重新打开网页。

## 数据与权限

配套新版运行程序不再访问系统钥匙串。认证与登录数据保存在本机用户目录，按项目和测试入口隔离，Unix 文件权限为 `0600`。旧版登录和接口认证需要重新保存，测试资产与报告保留。请勿分享整个运行程序数据目录。

- Work 管理当前项目、文件选择、凭据和执行确认。每次调试和每批执行均单独确认。页面隐藏时会停止轮询并取消待审内容。已经提交的批次可在侧栏查看和停止。停止或超时无法撤销服务端已完成的写入。
- 认证通过「认证」配置。请勿将密钥直接写进 URL、请求体、脚本或数据集。上传授权与站点和文件绑定，目标或文件变化后需要重新选择。
- 调试正文和响应头仅在当前调试详情显示。正式 HTTP 报告保留执行状态、检查结论、耗时和脱敏路径。测试参数与脚本会随资产保存或导出。分享任何导出内容、截图或聊天草稿前请自行核对。
- 在「项目资源」可导入 Test 资产副本。所选用例和依赖使用新标识，缺少依赖时停止导入。账号、认证、授权、历史、定时任务和动线输入不会迁入。原 Test 项目保留原状。导入网页来源后需要重新采集。
- 网页来源只采集授权范围内的调用结构，按来源、行与批次关联。已截断或过期的来源需要重新采集。网页证据可能包含屏幕内容。仅在需要时使用 AI 模式并核对模型服务和费用。录屏清理先列出 30 天前通过行的候选项，确认后才清理，保留执行结论。
- `/test-api` 用于将选中内容整理为待审请求或断言草稿。聊天相关能力为 `chat:read` 和 `agent:launch`。HTTP 动作由测试服务独立确认，查看报告不会执行测试。

单份 OpenAPI / Swagger JSON 文档最多 8 MiB、5,000 个操作，仅解析内部引用。HTTP 正文上限 2 MiB，响应上限 4 MiB，上传文件合计上限 10 MiB。默认超时 30 秒，最长 60 秒。请求不自动重试或跟随重定向。每条网页采集记录最多保留 200 次调用。

## 图标和界面

[SVG 原稿](src/test-api.svg) 使用蓝色花括号和青色对勾，背景透明。[512 像素 PNG](src/assets/icon.png) 随包提供。整页和侧栏离线内嵌矢量图。Work 的菜单、面板入口和插件市场通过宿主的可信图标表解析 `test-api`。旧版宿主没有注册此名称时，外部入口可能显示通用图标。

编辑矢量后运行 `pnpm icon`，生成 16、20、24、32、36、48、64、80、128、256、512、1024 像素的透明 PNG。同步 Work 内的 `src/chat/icons/test-api.svg` 及 `src/chat/plugins/brand-icon.tsx` 注册项，然后运行 `pnpm build` 和 `pnpm test:icon`。明暗主题的实际 Work 组件预览位于 `dist/icons/work-webkit.png` 和 `dist/icons/work-chromium.png`。用 `pnpm gallery` 重新生成示例封面、报告和侧栏图，再构建插件。

## 开发和验证

使用 Node.js 24 或更高版本与 pnpm。未更改的源码包可直接执行 `node build.mjs` 离线导出通用安装目录。修改界面时遵循 [Work 插件界面规范](.agents/skills/work-plugin-ui/SKILL.md)，修改 `ui/` 源码并重建，保留生成的 JS、CSS 和 `ui-build.json`。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
pnpm test:ui
pnpm preview:export
```

浏览器测试使用 Playwright 的 Chromium 和 WebKit。接入测试还需要含 `workrunner` 的 Test 源码、带 1.7 插件接口和桌面测试权限的 Work 源码、各自的锁定依赖和 Go 工具链。默认查找相对插件目录的 `../../应用/test` 和 `../../应用/chat`。其他位置可设置 `WORK_TEST_ROOT` 与 `WORK_ROOT`。

```sh
pnpm test:icon
pnpm test:work
pnpm test:go
pnpm test:runner
pnpm test:runner:ui
pnpm test:capture
pnpm test:host
pnpm build:lab
pnpm package:lab
```

- `pnpm package:lab` 将验证过的开发版、插件、快速上手说明和订单示例打包到 `dist/test-api-mac-arm64.zip`，再次解压并核对文件内容和签名。
- `pnpm build:connected` 仅生成接入版安装目录。`pnpm build:lab` 在临时 Work 副本中接入 [host](host/)，将 [runner](runner/) 通过 Go overlay 编入服务，打包后再次核对签名和随包程序。只支持 Apple 芯片上的 macOS 本机构建，默认离线使用已缓存的工具依赖。仅需 HTTP 的构建可在 `pnpm build` 后运行 `node host/lab.mjs --http-only`，配套应用与插件输出到 `dist/http-only/`。
- [共享接口与样例](ui/shared/contracts/assets.ts) 供资产与历史联调。工作区的 `shared/contracts/assets.ts` 转导出该文件。样例数据不会写入用户项目。
- 测试用临时项目和本地 HTTP 服务。工作台联调运行实际 Work 前端、沙箱、Go 审阅和运行程序，通过测试管道模拟系统 WebView 的消息传输，保存对话框使用临时路径。市场发布编辑版；未对真实密钥链、原生对话框点击、付费模型或四个测试插件同时运行作验收。
