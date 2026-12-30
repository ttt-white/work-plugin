# Work 宿主集成

适用基线为 Work `49aaa835a813070bab975e0634695ce42a23dadf`，应用 0.2.2。基础补丁将插件接口从 1.6.0 扩展到 1.7.0。已经合入本机功能的工作区只需核对文件和版本，避免重复应用补丁。普通使用者可直接按 [README](../README.md) 安装。

## 选择补丁

| 目的 | 文件与顺序 |
| --- | --- |
| 仅给旧版 Work 加入品牌图标 | [work-desktop-icon.patch](../host/work-desktop-icon.patch)。只增加内置 SVG 和名称映射，不引入原生能力。配合编排版使用 |
| 支持本机测试 | [work-desktop.patch](../host/work-desktop.patch)。已经包含品牌图标，不要叠加图标补丁 |
| 构建独立测试版 | 应用基础补丁，再应用 [work-preview-profile.patch](../host/work-preview-profile.patch)。独立标识 `com.ttjl.work.desktoptest`，去掉正式更新配置 |
| 同时使用网页测试调度 | 基础补丁 → 网页测试项目的 `.artifacts/integration/work-web.patch` → 本项目验证生成的 `.artifacts/integration/work-desktop-slot.patch`。仅此组合依赖网页运行程序 |

其他插件也会登记 `src/chat/plugins/brand-icon.tsx`。若基线不同，合并时保留现有条目，只增补 `test-desktop` 的 import 与映射。不要将安装包中的 URL 或标记直接放入 Work 页面。插件 `src/test-desktop.svg` 也是 Work `src/chat/icons/test-desktop.svg` 的原稿。修改时同步两份，再运行 `pnpm build`、`pnpm build:icons` 和 `pnpm test:icon`。

## 从源码构建测试版

在安装好 Go、Node.js、pnpm 和 Xcode 命令行工具的 Mac 上操作。以下命令假定起点为插件源码目录，`WORK` 指向上述提交的独立干净工作树。不要在含有其他未提交功能的日常工作树中批量覆盖文件。

```sh
PLUGIN="$PWD"
WORK=/path/to/clean-work
pnpm install --frozen-lockfile
pnpm build
cd "$WORK"
git apply --check "$PLUGIN/host/work-desktop.patch"
git apply "$PLUGIN/host/work-desktop.patch"
git apply --check "$PLUGIN/host/work-preview-profile.patch"
git apply "$PLUGIN/host/work-preview-profile.patch"
pnpm install --frozen-lockfile
pnpm generate
pnpm typecheck
WORK_MACOS_SIGN=0 pnpm exec mygo build -platform darwin/arm64 -sign - -skip-dmg -o build/test-desktop
codesign --verify --strict --deep build/test-desktop/darwin-arm64/Work.app
```

构建输出的目录名为 `Work.app`，包内显示名为「Work 本机测试版」。交付时仅更改外层文件名。`src/mygo.ts` 使用 MyGo 生成。发布时应按宿主正式签名、公证和更新流程重新构建，临时签名不代表发行验收。

## 方法和边界

插件使用 `sandboxed-ui`、`iframe`、清单 v2。见 [TypeScript 契约及样例](../ui/shared/contracts/host.ts)、[客户端](../ui/client.ts) 和 [清单](../src/work-plugin.json)。宿主业务方法使用 `kind=desktop`，普通请求限 128 KiB。项目与安装身份由 Work 给出，插件不得自行指定。侧栏在测试方法中仅有查询与停止。

| 接口 | 职责 |
| --- | --- |
| `testing.desktop.status` | 返回平台、系统版本、宿主支持、项目权限和辅助功能状态。打开页面时不列出进程 |
| `testing.desktop.select / read / close` | Work 在受信任界面选择应用，给整页短期会话。首次读取绑定窗口，摘要分页返回。关闭只释放所属会话 |
| `testing.runs.preview / start` | 宿主校验步骤和方案版本，保留本次输入，返回有效期两分钟的预览。开始时由 Work 生成独立确认，应用名、窗口、动作、长度和风险来自实际待执行计划 |
| `testing.runs.get / stop` | 按 `runId`、原 `requestId` 或当前批次查询。开始回执丢失后不重发。停止阻止下一步，无法撤回已经送达的操作 |
| `testing.runs.changed` | 只提示重新查询，不广播窗口内容或填写值 |
| `testing.assets.list / save / delete` | 项目隔离、名称校验、版本比较。只持久化动作和目标名称，填充值不进入方案 |
| `testing.reports.list / testing.replay.list` | 脱敏批次与步骤回放。按 ID、顺序和状态读取，不触发窗口操作 |
| `testing.desktop.retryRecord` | 重试保存记录，不重试动作 |
| `testing.drafts.importSelection` | 当前助手回复显式选区。按窗口、项目、插件、版本和授权隔离。两分钟内一次，最多 120 KiB |

Work 校验项目路径及身份、来源、插件版本、窗口、页面实例和可见性。原生引用仅留在宿主。应用选择有效期 90 秒，选中或读取后会话闲置五分钟失效。单次读取设六秒超时，最多遍历 720 个节点和 240 个控件。核对进程启动时间、固定窗口、控件归属、类型与名称之后才派发单次写操作。等待控件时以约 200 毫秒的间隔短暂重读。页面隐藏、撤权、切换工程或停用会使旧预览失效。重启后中断的应用操作不会自动续跑。

记录位于 Work 配置目录的 `testing-desktop` 子目录，插件和项目作用域分别使用摘要目录与文件名。方案和批次按单项目 16 MiB 上限写入，最近 500 批，临时文件完成写入后原子替换。卸载会清理该插件的专属目录。编排版使用按工作区标识区分的 `storage:own`，方案列表上限 256 KiB。

## 回归命令

在上述 Work 源码目录中执行。保留 `PLUGIN` 环境中的绝对路径，并先构建两个插件安装目录。

```sh
export WORK_DESKTOP_PLUGIN="$PLUGIN/dist"
go vet ./internal/desktoptest
go test -race -count=2 ./internal/desktoptest
go test -race -count=1 -v -run '^TestDesktop(SandboxGrant|InstalledBundle)$' ./internal/backend
go test -count=1 ./internal/plugins ./packages/plugin-sdk
go test -count=1 -run 'Test(Plugin|Desktop|Worklog)' ./internal/backend
node --test tests/desktop-draft.test.mts
node --test packages/plugin-sdk/tests/*.test.mjs
```

以下可选联调只针对新建的专用窗口。仅在已获辅助功能授权的 macOS 测试环境运行。浏览器联调需要先生成 Work 的 `dist/`，并安装对应 Playwright 浏览器。检查输出含对应测试的 `PASS`，单独的 `SKIP` 不能作为验收。

```sh
export WORK_DESKTOP_TEST_FIXTURE=1
go test -count=1 -v -run '^TestDesktopApplicationFixture$' ./internal/desktoptest
go test -tags plugin_native -count=1 -v -run '^TestDesktopNativeBridge$' ./internal/backend
for engine in webkit chromium; do
  WORK_PREVIEW_BROWSER="$engine" WORK_DESKTOP_BROWSER_TEST=1 WORK_DESKTOP_SITE="$PWD/dist" \
    go test -count=1 -v -run '^TestDesktopBrowserFixture$' ./internal/backend
done
cd "$PLUGIN"
pnpm build:demo
WORK_ROOT="$WORK" pnpm test:demo
WORK_ROOT="$WORK" pnpm test:icon
```

网页测试项目准备好补丁和 `.artifacts/runtime` 后，可在本插件源码目录运行以下命令。`WORK_ROOT` 仅包含基础补丁或另加独立测试版配置。脚本在临时目录应用网页补丁，通过 Go overlay 验证共享调度并导出增量补丁，不会覆盖宿主源码。

```sh
WORK_ROOT="$WORK" WORK_WEB_DIR=/path/to/test-web pnpm test:scheduler
```
