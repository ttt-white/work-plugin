# 插件统一打包

本约定适用于当前的钉钉助手和 TAPD，以根目录 [AGENTS.md](../AGENTS.md) 为准。当前为测试阶段，每个插件只交付自身根目录的 `dist/`，安装时直接选择这个目录。

```text
插件目录/
  src/                    构建所需的运行资源
  ui/                     界面源码
  build.mjs
  package.json
  dist/                   唯一的完整插件
    work-plugin.json
    page.html / panel.html / React 入口
    worker.mjs            仅需要 Worker 的插件
    assets/、bin/、themes/ 按清单需要保留的资源目录
```

`dist/` 下不再增加插件名、版本号、编辑版或运行版包装层。清单中的所有入口使用包内相对路径；整个目录可直接加载、复制和交付。依赖、源码导出、ZIP、截图、预览和检查日志不混入安装目录。

## 构建

在任一插件目录运行：

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
```

已有资源与源码一致时，也可执行 `node build.mjs` 离线生成安装目录。构建先验证全部资源，在同一插件目录内暂存新文件，成功后替换整份 `dist/`，从而清除旧文件及过去的多层输出。验证失败会保留此前的成品。

在仓库根目录统一构建或检查：

```sh
node scripts/build.mjs
node scripts/build.mjs --check
node --test scripts/build.test.mjs scripts/catalog.test.mjs
```

检查涵盖清单版本、入口存在、全部文件与 `src/` 一致、缺失或额外资源、重复插件标识及开发文件混入。

## 安装位置

| 插件 | 唯一安装目录 |
| --- | --- |
| 钉钉助手 | [钉钉助手/dist](../钉钉助手/dist/) |
| TAPD | [研发协作/dist](../研发协作/dist/) |

`work-plugin/` 是本地参考包，不参与插件构建。同步或构建前从该目录校验 `work-ui.json` 中的基础文件。插件清单须显式声明 `manifestVersion: 0`、`pluginApi: 0` 和 `engines.work: ">=0.1.0"`。

只交付 macOS arm64 与 Windows x64 的单架构安装包。钉钉助手在对应系统上构建，只包含该系统的 Go 服务。TAPD 使用随包的 JavaScript Worker。运行代码仍保留 macOS、Linux 和 Windows 的平台适配。

## 开发资料与市场目录

截图、离线演示、检查日志、图标导出以及隔离的宿主联调资料输出到各插件的 `.artifacts/`，该目录已忽略。共享测试服务是宿主使用的独立开发组件，其准备工具也使用 `.artifacts/`，不复制进插件安装目录。

`node build.mjs --project <已有项目目录>` 导出可编辑的开发源码至 `plugins/<id>/`，其中没有预先生成的安装目录。导出项目运行同一构建命令后，也只生成一份 `dist/`。

市场目录仍固定到已提交的源码、内容哈希及历史路径。本次本地打包调整不改写历史提交；发布当前源码时按根 README 的发布流程提交版本和资源，再生成市场清单。
