# Work 插件目录

在 [Work](https://github.com/ttt-white/work) 桌面端打开「插件市场」，搜索下表中的插件。选择「安装」后核对来源、版本和权限。插件需要 Work 插件接口 1.4.0 或更高版本。

| 插件 | 市场标识 | 用途 |
| --- | --- | --- |
| [钉钉助手](dingtalk/README.md) | `ttt-white.chat-dingtalk` | 从群聊、单聊和近期表格中整理待办 |
| [TAPD](tapd/README.md) | `ttt-white.tapd` | 浏览迭代、需求和 Bug，处理评论及修复草稿 |
| [工作日历](工作日历/README.md) | `ttt-white.work-calendar` | 记录工作、补充日志、生成总结和导出 Markdown |
| [构建中心](构建中心/README.md) | `ttt-white.build-center` | 预览流水线参数、确认构建、查看执行结果和日志 |

## 添加目录与检查更新

如果市场中没有这些插件，打开「插件设置 → 目录来源」，添加以下仓库，分支填 `main`，然后点「刷新目录」。一个仓库提供四个独立插件，仓库根目录用于分发[目录清单](work-catalog.json)。

```text
https://github.com/ttt-white/work-plugin.git
```

- Work 默认每天检查一次。可在已安装插件的「更多操作 → 检查更新」中立即查询。更新需要用户确认，移除目录后将停止从它检查更新。
- 更新取决于同一来源的更高版本和新的内容哈希。下载时，Work 会校验固定提交、身份、版本、执行类型和整个安装目录的哈希。更新后需重新核对授权和 Worker 信任。
- 钉钉助手、TAPD 和构建中心的原生 Worker 需要 Node.js 24+，以当前用户身份运行。请先阅读对应说明，核对代码及本机连接配置。工作日历在沙箱中运行，需单独授予日志访问权限。

## 本地安装与开发

也可以在「添加插件 → 从文件夹」中选择 [dingtalk/src](dingtalk/src/)、[tapd/src](tapd/src/)、[工作日历/src](工作日历/src/) 或 [构建中心/src](构建中心/src/)。文件夹安装的标识以 `local.` 开头，检查更新时读取原文件夹。市场安装以 `ttt-white.` 开头，两种安装的授权、私有存储和日志相互独立。切换来源前请备份数据。

未修改源码时，在对应插件目录运行 `node build.mjs` 可离线导出 `dist/<id>/`。修改源码后，在该目录执行以下命令，提交 `src/` 内的构建产物和 `ui-build.json`。不要提交本机连接配置。

```sh
pnpm install --frozen-lockfile
pnpm check:ui
pnpm typecheck
pnpm build
pnpm test
pnpm test:ui
```

## 发布新版本

1. 同步提高插件 `package.json` 和 `src/work-plugin.json` 中的版本，完成构建、测试并先提交插件代码。保持目录中的 ID、仓库地址、分支和安装路径稳定。
2. 在 [scripts/catalog.mjs](scripts/catalog.mjs) 中补充对应版本的更新说明。新增插件时也要登记目录。使用完整 Git 历史，在仓库根目录生成和检查清单。

   ```sh
   node scripts/catalog.mjs
   node scripts/catalog.mjs --check
   node --test scripts/catalog.test.mjs
   ```

3. 如有 Work 源码，可用宿主加载器核对所有安装包。将 `/path/to/work` 换成宿主源码目录。

   ```sh
   WORK_PLUGIN_FIXTURES="$PWD" go -C /path/to/work test -count=1 -run '^TestWorkCatalogSnapshot$' ./internal/plugins
   ```

4. 将 `work-catalog.json` 和更新说明另行提交，再把两次提交一起推送到 `main`。生成器按插件读取最后修改 `src/` 的 Git 提交和原始文件，计算包与预览图的 SHA-256。只改了说明的提交不会改变插件版本。
