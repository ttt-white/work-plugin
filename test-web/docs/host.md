# 宿主与运行包接入

日常体验直接按[使用说明](../README.md)安装。下面的步骤供维护 Work 和 Test 源码的开发者使用。

## 包与权限

| 文件或目录 | 用途 |
| --- | --- |
| `dist/test-web` | 当前 0.1.2 编辑版，接口 1.12 起。`workspace:read` 统一授权后确认当前本机项目，`storage:own` 分项目保存用例库 |
| `dist/integration/test-web` | 当前 0.1.2 运行插件目录，接口 1.12 起；另需接入 `testing:web` 服务。按插件统一授权，读写资产、预览和执行、录制、回放及定时回归 |
| `dist/lab/Work Web Lab.app` | 仅供本地验收的 macOS 应用。标识 `local.work.web-lab`，使用单独配置目录，关闭正式更新配置 |
| `dist/release/work-web.patch` | Work 清单、能力授权、宿主审阅、通信、运行包安装及定时调度接入，固定所配运行包的文件名与摘要 |
| `host/work-web-icon.patch` | 面向未收录此图标的 Work 源码。已有 `test-web` 注册的项目跳过 |
| `dist/integration/work-desktop-slot.patch` | 可选，多个本机测试插件共享并发名额。先生成网页测试补丁，再生成并应用此补丁 |
| `dist/release/runtime.json` | 运行包的名称、平台、组件版本、清单摘要、压缩包 SHA-256 及字节数 |
| `dist/base` | 无 Node 的基础运行程序供纯 HTTP 联调，无法执行网页脚本 |

两个插件均为 v2 `sandboxed-ui`，使用独立 iframe。可选权限 `chat:read` 用于选中内容，`agent:launch` 用于打开聊天任务。右侧栏的测试权限仅包含 `reports.list`、`runs.get` 和 `runs.stop`。整页可执行的操作仍由 Work 核对项目、安装来源、版本、窗口、权限与可见性。

当前源码的统一授权适配与插件目录已更新；`dist/lab/` 应用和 `dist/release/` 完整套件仍是历史产物，未重新构建验收，不能与新插件目录混用。历史文档中的接口 1.7 表示旧集成基线，新版还需接口 1.12 及当前宿主的源码适配。

## 图标

插件内的整页与侧栏从同一份 [test-web.svg](../src/test-web.svg) 构建。Work 菜单和插件市场使用程序内置表中的本地资源。只接受图标名，不能让沙箱提交外部图像地址或任意 SVG 标记。未注册的宿主会回退到拼图图标。

若 Work 还未包含此图标，请核对 `src/chat/icons/test-web.svg` 和 `src/chat/plugins/brand-icon.tsx`。补丁以 Work 提交 `49aaa83` 的图标表为基础。若项目已有其他新图标，请保留这些注册，复制 SVG 后分别在导入区和 `brandIcons` 表中合并下面两行。

```tsx
import testWeb from '../icons/test-web.svg';
// brandIcons
  'test-web': brandIcon('test-web', testWeb),
```

独立测试版只在临时副本里补齐缺失的图标注册。其应用图标使用同一原稿的 1024 像素版本。编辑 SVG 后请同步 Work 内置文件，执行 `pnpm build`、`pnpm build:icons` 和 `pnpm test:icon`。已经安装的正式版 Work 需要更新宿主才能显示新菜单图标。

## 从源码构建

需要 Node.js 24.2+、pnpm、Go、Python 3 以及 Git。Work 和 Test 须按各自锁文件准备好依赖。Work 基线需包含 `testing:desktop`、桌面测试审阅和插件接口 1.7，Test 需包含 `backend/work_service.go` 及 `workrunner` 入口。单独的插件 UI 可离线构建，无需这两个工程。示例环境变量请按本机修改。

```sh
export WORK_ROOT=/path/to/work
export WORK_TEST_ROOT=/path/to/test
pnpm install --frozen-lockfile
pnpm build
pnpm build:icons
pnpm test:icon
pnpm package:runtime
pnpm package:base
pnpm build:connected
pnpm test:work
pnpm test:host
pnpm build:lab
pnpm release
pnpm test:kit
```

- `pnpm package:runtime` 通过 Go overlay 编译 Test 的独立进程。补充导入、共享引用审核、私有运行路径、视频引用、安装判断，以及网页资产版本与运行历史的区分。Test 的桌面入口和源码不变。按白名单复制浏览器执行文件、私有 Node、许可、Playwright 和锁定依赖，执行组件自检，逐文件记录摘要。默认使用本机 npm 缓存。缓存为空时可用 `node runner/package.mjs --online` 后接 `node runner/archive.mjs`。如 Node 安装没有附带许可，可设置 `WORK_NODE_LICENSE` 指向本机相同版本的许可文件。
- `pnpm build:connected` 更新运行版目录和 `work-web.patch`，执行 `git apply --check`。补丁按目标源码生成，接口锚点变化会停止构建。`pnpm test:host` 通过临时前端副本和 Go overlay 做验证，不在开发者仓库应用补丁。生成前后类型检查日志分别位于 `dist/checks/work-baseline.log` 和 `work-integrated.log`。
- 需要共享桌面测试名额时，准备相邻的 `test-desktop` 插件或指定 `WORK_DESKTOP_DIR`。在 `pnpm build:connected` 后运行 `pnpm test:scheduler`，用 `pnpm build:lab --desktop-slot` 代替普通独立构建。网页测试可以独立运行。这个选项只加入调度适配，不安装桌面测试插件或授予系统控制权限。
- `pnpm build:lab` 在临时副本中应用接入补丁，使用 pnpm 离线缓存安装锁定依赖，重新生成绑定、检查类型、构建前端，再用 Chromium 和 WebKit 验证 Work 整页、真实审阅窗口及本地订单。最后由 MyGo 构建并校验临时签名。构建成功后才替换独立测试版。执行 `pnpm test:window` 可只做窗口测试。
- `pnpm release` 生成 ZIP 和 `SHA256SUMS`，验证插件与图标、源码重建及独立版签名。`pnpm test:kit` 会在临时用户目录里解压体验套件，使用其中的启动器和私有执行组件，复跑指定本地订单。测试需要本机已有配套 Chromium 无头浏览器且 4178 端口空闲。仅需两种插件时执行 `pnpm release:plugins`。输出校验可在 `dist/release` 中执行 `shasum -a 256 -c SHA256SUMS`。

## 合入 Work 的方法

1. 使用准备好的 Work 开发分支，分别审阅图标文件和 `work-web.patch`。先执行 `git apply --check /absolute/path/to/work-web.patch`，确认后在相同目录用 `git apply /absolute/path/to/work-web.patch` 应用。需要时按相同方法追加共享名额补丁。已接入的工作树不要二次应用。
2. 将 `runtime.json` 中标明的网页运行包原样放在平台资源 `work-testing/` 中，或放入 Work 配置目录下的 `plugins/testing-web/incoming/`。macOS 的配置目录通常为 `~/Library/Application Support/com.ttjl.work/`。没有新目录且已有旧配置时沿用 `com.ttjl.chat/`。独立版使用 `~/Library/Application Support/local.work.web-lab/`，已内置该 ZIP。
3. 如需在线提供**运行包**，在生成宿主补丁前设置 `WORK_WEB_RELEASE_URL` 为以准确 ZIP 文件名结尾的固定 HTTPS 地址。不能包含用户名、密码、查询参数和片段，不跟随重定向。本次未配置外部发行地址。浏览器由单独的 Playwright 组件安装流程准备。
4. 在 Work 项目中运行 `pnpm generate`、`pnpm typecheck` 和应用构建。核对接口至少 1.12，安装运行版插件并统一授予全部 Work 项目对应能力。不要把网页运行程序、浏览器或 Work 应用塞进 50 MiB 的插件安装目录。

## 通信、存储和恢复

- Work 校验运行清单、平台和逐文件摘要，再通过私有标准输入输出管道启动 `work.testing/1`。可信宿主决定项目、操作、序号和审阅结果。运行程序只接收约定的业务请求。审批票据、凭据与本机视频地址不通过插件消息端口。
- 网页用例库按本机项目身份、插件和来源隔离。运行程序数据位于 `plugins/testing-web/state/`，已校验的执行组件位于 `plugins/testing-web/runtime/`。插件目录移动或换来源前请先导出。菜单被回收后，支持 `pageState` 的宿主可暂存未保存的编辑内容和比较基准。超过菜单容量会提示用户保存。临时草稿不能替代持久备份。
- 资产版本绑定本次工作区和实际写入。单纯新增历史不造成编辑冲突。预览绑定当前帧与版本。开始超时只按原请求编号核对。中断后保留已完成行，不会自动重发业务请求。录像无法匹配到所选步骤时从头播放。
- 安装前先检查摘要，随后在独立临时目录解压并验证。失败时保留原有完整版本。程序仅接受宿主中已固定的组件版本。已在运行兼容旧版时，结束任务并重新打开 Work 后再更新。卸载或清理测试数据前，应先备份需要保留的用例和报告。
