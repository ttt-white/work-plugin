# 共享本地运行环境接入

插件安装目录只有 `dist/test-web/`，提供编辑、录制、执行、回放和复测。`dist/integration/test-web/` 仅保留为旧构建脚本的相同内容别名，不再是另一个版本。插件界面不携带本机可执行程序。

共享运行层由 Work 统一托管：网页测试和 AI 测试助手使用同一个运行进程、依赖目录、浏览器缓存、安装状态和安装锁。项目资产、报告、账号和权限继续隔离。沙箱不接收可执行路径或下载地址。

## 版本与复用规则

最低版本来自 Test 的 `runtime/manifest.json`。Node ≥ 24.0.0、Playwright ≥ 1.66.1、Midscene core/shared/web ≥ 1.21.2；js-yaml ≥ 4.3.3、dotenv ≥ 17.4.2。实际加载还需通过组件自检。

先查本机 Node 和各 Node 安装目录中的 npm 全局包，再复用系统用户配置目录下 `Midscene Workbench/runtime` 的有效组件指针，然后查 Work 的共享组件，最后使用独立服务包中的兼容组件。桌面启动不依赖 shell 初始化脚本；这里只读取依赖目录，不读取 Workbench 的项目、模型或凭据。本机达到最低版本直接使用；更高版本不自动降级。安装仅补充缺失或过低组件，不执行全局 npm install。浏览器复用本机 Chrome / Edge 和标准 Playwright 缓存。

运行包的 SHA-256 固定的是可信程序与传输内容，用于完整性校验，不限制用户本机依赖必须等于某个版本。

## 构建和验证

需要已准备依赖的 Work 与 Test 源码。当前 Work 应包含网页测试和 AI 测试助手共用的桥接层；旧 Work 先合入本次宿主改动。

```sh
export WORK_ROOT=/path/to/work
export WORK_TEST_ROOT=/path/to/test
pnpm build
pnpm test:runtime
pnpm test:runner
# 使用可独立分发的 Node 二进制及其对应许可，避免 Homebrew 动态库依赖。
export WORK_NODE_BINARY=/path/to/portable-node/bin/node
export WORK_NODE_LICENSE=/path/to/portable-node/LICENSE
pnpm package:runtime
node host/prepare.mjs --install --race
```

`package:runtime` 用 Go overlay 编译共享解析器，不修改 Test 源码。包内组件作为本机缺失时的回退。`host/prepare.mjs --install` 更新 Work 的运行包清单，并将经过摘要校验的运行包放入 `resources/<平台>/work-testing/`。此缓存独立存放，主应用打包时继续排除 `work-testing`。已缓存且摘要匹配的服务自动解包并读取本机环境；服务缺失时，用户确认后由 Work 从描述清单中的固定 HTTPS 地址下载，校验大小和 SHA-256 后原子安装。发布时通过 `WORK_WEB_RELEASE_URL` 指定已发布的对应文件地址；本地构建不生成未发布的下载地址。省略 `--install` 只生成可审阅补丁并通过 overlay 测试。

本机已经具备全部依赖时，可执行 `pnpm package:local-runtime` 生成仅含服务与执行脚本的轻量包，不重复打包 Node、npm 包或浏览器；仍由同一摘要校验和最低版本探测保护。缺少依赖的机器应使用完整运行包。

`pnpm test:host` 检查冷安装、网页插件与 AI 测试助手复用、重复准备、权限隔离和管道并发。`pnpm test:runtime` 检查最低版本、高版本复用、跨项目共享状态与安装锁。

宿主生成补丁位于 `dist/integration/work-web.patch`；运行环境完整接入补丁位于 `host/work-shared-runtime.patch`。不要重复应用已合入的补丁。Work 侧继续执行 `pnpm typecheck`、`pnpm build:web` 和应用构建。已安装的原生应用需要更新后才会使用新的共享层。

本次未重建历史 Work Web Lab 应用、图标套件与完整体验 ZIP。独立插件可用 `pnpm release:plugins` 输出单一安装包。
