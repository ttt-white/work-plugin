# Work 网页测试服务

从 Work 的「添加插件 → 从文件夹」选择 [dist/](../dist/)。本地插件标识是 `local.test-web`，使用协议 `0` 和 Work 接口 `>=0.1.0`。当前 Work 已提供网页测试接口，安装插件无需给宿主打补丁，也无需单独安装 AI 测试助手。

## 运行方式

Work 在沙箱中分别加载 `page.html` 和 `panel.html`。整页通过 `testing:web` 读取用例、录制、提交运行计划、查看回放和复测。右侧栏只查看任务和报告、停止运行或返回整页。普通请求由 Work 直接处理。插件在右侧面板中显示运行计划，只有点击「确认执行」才会启动，取消预览不会提交任务。登录和模型凭据由 Work 表单接收。

Work 管理网页测试服务包和本机依赖。插件不携带执行程序，也不向 Work 提供下载地址或可执行路径。打开「测试设置 → 检查运行组件」可以查看当前环境。服务包须匹配本机系统和架构，由宿主按清单校验文件大小和 SHA-256 后解包。缓存缺失且宿主提供下载地址时，点击「准备」即可请求下载。

服务优先复用本机兼容的 Node.js、npm 全局包、Midscene Workbench 运行组件及浏览器缓存，再检查 Work 的组件目录和服务包内的组件。最低版本由 Test 的 `runtime/manifest.json` 定义，见[组件表](../README.md#安装与运行环境)。安装操作只补充缺失或过低的组件。复用依赖不涉及其他应用的项目、模型或凭据。使用专门的测试账号，保管好本机的测试数据和报告。

## 开发验证

在插件目录安装锁定依赖并构建后，设置已准备好的 Work、Test 源码目录。日常安装插件无需这两个源码目录。

```sh
export WORK_ROOT=/path/to/work
export WORK_TEST_ROOT=/path/to/test
pnpm test:work
pnpm test:icon
pnpm test:window
pnpm test:runtime
pnpm test:runner
pnpm test:e2e
pnpm test:recovery
```

- `test:work` 用 Go overlay 验证文件夹安装、整页与侧栏权限、入口开关、升级、回滚和重装。
- `test:icon` 检查 Work 的主题及图标。`test:window` 需要已有的 Work 前端构建、对应平台的服务包和 Playwright 的 Chromium、WebKit。可通过 `WORK_PREVIEW_DIST` 指定 Work 前端目录，通过 `WORK_PLUGIN_WEB_ARCHIVE` 指定与宿主清单一致的本地服务包。测试使用临时项目、本机订单示例和 Work 窗口中的运行预览，测试通道替代桌面窗口传输。测试截图写入 `.artifacts/checks/`。
- `test:runtime` 和 `test:runner` 通过 Test 工程验证服务和依赖探测。`test:e2e` 与 `test:recovery` 覆盖订单回归、按行复测、录屏及服务恢复。

插件只交付 `dist/`。`host/` 和 `runner/` 中的服务开发工具、联调资料、截图及测试依赖均不属于安装包。
