# 构建中心

在 Work 里通过 masterlink-ops 选择产品或项目流水线，配置构建、查看最近一次结果和日志，或保存为常用配置。左侧菜单和右侧面板共用执行记录。离线对照仍支持 GitHub Actions 和 GitLab。

![选择 CPS 主线的分支、镜像标签和组件，示例数据](src/assets/overview.png)

面板标题内置 [Jenkins 项目](https://jenkins.io/)的[官方图标](src/JENKINS-LICENSE.md)。如果侧栏或插件市场仍显示拼图或通用图标，请更新到已内置 Jenkins 图标的 Work。

## 安装与连接

1. 在 Work 的「插件市场」搜索「构建中心」，核对标识 `ttt-white.build-center` 和所需权限。可在「更多操作」中检查更新。详见[目录来源说明](../README.md)。
2. 联机使用需要 Node.js 24+。在插件详情审查并信任当前版本，启动原生 Worker。更新版本或重载开发文件夹后需要重新信任。仅使用「离线对照」可跳过此步。
3. Worker 读取用户级已启用的 `masterlink-ops`，按顺序查找 Codex 的 `~/.codex/config.toml` 和 Pi 的 `~/.pi/agent/mcp.json`。支持绝对路径的 `CODEX_HOME` 和 `PI_CODING_AGENT_DIR`。先匹配的连接配置有误时会显示错误，修复后点击「重新连接」。
4. 连接使用 Streamable HTTP，远程地址要求 HTTPS，本机回环服务也可用 HTTP。认证来自用户配置的 Authorization 请求头或 Codex 的 `bearer_token_env_var`。不会读取项目内 MCP 配置，不支持命令行启动的 MCP 服务。请勿将令牌写入面板、草稿或本仓库。

**从文件夹安装**　在 Work 的「插件 → 添加插件 → 从文件夹」选择 [dist/build-center/](dist/build-center/)。需要 Work 插件接口 1.4.0 或以上。开发调试选择 [src/](src/)。

原生 Worker 以当前系统用户身份运行。插件申请的 `storage:own` 用于保存常用配置和执行摘要，`agent:launch` 用于打开可编辑的 Work 排障草稿。面板不会自动提交 Work 任务。

## 发起构建

在侧栏点击[「切换流水线」](src/assets/picker.png)，分类和搜索框会留在顶部，只有列表滚动。点击「返回详情」或按 Esc 可撤销本次临时筛选，回到原来的参数位置。再次打开列表时会定位到当前流水线。选中其他流水线后，新参数从顶部显示。整页模式下，目录和参数区可分别滚动。

- **产品**会通过 `list_dev_jobs` 查询目录和参数。搜索名称或用途，选中流水线后核对实时默认值。产品只开放 `dt_*` 和 `phoenix_test_*`。CPS 主线需要至少选择一个组件，只构建并推送镜像。DMP 可单独选 DLL 或全量包。其他任务可能自带部署行为，请留意确认窗口。
- **项目**可用简称或全称搜索。插件通过 `list_projects` 和 `get_project` 读取项目，按仓库配置列出组件。1.x 后端使用 `cps_blade`，其他版本使用 `cps_api`。分支或标签留空时使用流水线默认值。项目必须选择组件，默认显式提交 `deploy=false`。开启部署后会更新该项目的测试环境。
- **常用**可保存、修改、另存或移除配置，最多 40 条。切换流水线时保留当前页面的未保存修改，关闭页面后丢弃。保存配置不会触发构建。
- **预览构建**会核对作业、参数、组件、目标镜像及部署影响。确认有效期为 5 分钟，只能使用一次。涉及或可能涉及自动部署时，需要额外勾选确认。确认后 Worker 再检查连接、流水线定义及最新构建号，随后调用 `trigger_dev_build` 或 `trigger_build`。作业正在排队或构建时会阻止新提交。

本插件不执行 SSH、主机命令、项目初始化或生产发布。部署仅由已确认的流水线自行执行。

## 查看执行结果

![模拟构建的执行记录与失败日志](src/assets/history.png)

- 「执行记录」保存本插件最近 50 条提交摘要。确认构建后自动跟踪本次任务，使用 `get_build_status` 的 50 秒长轮询。当前页面一次跟踪一个任务，暂停、关闭页面或超过 45 分钟后可从执行记录继续。暂停查询不会取消 Jenkins 构建。
- 该平台的状态和日志仅指向最新一次构建。插件保留已确认的 Jenkins 队列编号，按提交前的构建号推断下一次编号。跳号或被其他任务取代时会停止跟踪。回执异常会标成「待核对」，请先在 Jenkins 核实，插件不会自动重试提交。
- 失败时查看 `get_build_log` 返回的最后 200 行，最多展示末尾 30,000 个字符。仅在作业和编号均匹配时显示。常见敏感行会被遮蔽，分享前仍需人工核对。日志不写入私有存储，也不会自动附加到排障草稿。
- 已部署成功的 Kubernetes 项目可以查看 `list_workloads` 返回的当前镜像和副本。它反映查询当时的环境，后续部署可能已覆盖该次构建。
- 点击「复用参数」回到编辑器，核对最新定义后再预览。卸载插件会移除私有存储。

## 离线对照

打开「离线对照」，选择离线示例、本地 UTF-8 JSON 文件或粘贴记录。每次最多 2 MiB、2000 条。以下两种模拟输入可分别粘贴。

```json
{"workflow_runs":[{"id":31,"repository":{"full_name":"demo/web"},"name":"Web","head_branch":"main","head_sha":"def1234","status":"completed","conclusion":"failure","created_at":"2026-12-24T00:10:00Z"}]}
```

```json
[
  {"id":21,"project_id":8,"ref":"main","name":"Web","sha":"def1234","status":"failed","created_at":"2026-12-24T00:10:00Z","duration":235},
  {"id":20,"project_id":8,"ref":"main","name":"Web","sha":"abc1234","status":"success","created_at":"2026-12-23T00:10:00Z","duration":180}
]
```

按项目、分支、编号、提交或状态筛选。对照取同项目、同名、同分支的上一次成功或失败记录。同项目内编号需唯一。GitLab 缺少名称时统一归为「流水线」，不同流水线请按来源拆分。仅使用明确的 duration 秒数。离线数据只在当前页面使用，示例不能发起任务。手改草稿后切换记录需确认重新生成。

## 开发与验证

在当前目录使用 Node.js 24+。以下命令的测试仅使用本地模拟服务和合成数据。

```sh
pnpm install --frozen-lockfile
pnpm preview
pnpm previews
pnpm verify
WORK_SOURCE=/path/to/work pnpm test:work
```

- `pnpm preview` 启动仅回环可用的模拟界面，可加 `?surface=panel&theme=dark` 或 `?offline`。模拟数据在内存中保存，结束预览后清空。
- `pnpm previews` 生成示例截图和安装目录。`pnpm verify` 包含界面规范、类型、构建、单元、MCP 传输及 Chromium 和 WebKit 测试。
- `pnpm test:work` 使用 Work 源码中的加载器、沙箱和原生 Worker 启动脚本，结合临时目录及本机模拟 MCP 联调。不会修改 Work 的安装记录。
- 未修改预构建资源时，可直接运行 `node build.mjs` 离线生成安装目录。
