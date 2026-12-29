# 知识库 0.3.0

在 Work 里按业务问题查找 CPS、DMP、FMS 的文档，点击引用回看原文。**选用 Work 宿主模型后，无需安装本地向量、精排或问答模型。** 也可以只使用本机全文搜索。

## 设置检索模型

1. 在 Work 打开本机项目，进入「插件市场 → 添加插件 → 从文件夹」，选择 `dist/knowledge-base/`。核对版本、来源与权限，启用并信任该版本的原生 Worker。需要 Node.js 24 或更高版本。
2. 打开「知识库」，点击「管理 → 检索模型 → 模型来源」，也可以点击输入框左下角的模型名称。
3. 选择「Work 宿主模型」，在「Work 模型」中选定智能体和模型，点「应用设置」。列表来自 Work，账号、密钥和服务地址由 Work 及其智能体管理。登录或更改配置后可点列表旁的刷新按钮。
4. 选择业务系统和资料范围，切到「智能检索」，输入场景并提交。Work 会显示本次使用的模型、问题和候选原文。核对后点「确认检索」。点结果标题或行号可以打开原文。

默认使用「本地模型」。模型选择保存在当前插件的 Work 私有存储中，整页与侧栏共用，重启后保留。切换模型来源会中止进行中的智能请求。更换模型后，新的问答不会带入其他模型的提问。切回本地只需重新选择「本地模型」并应用。

| 入口 | 适用场景 | 选用 Work 时的处理方式 |
| --- | --- | --- |
| 智能检索 | 想找相关文档、规则或操作条件 | 在本机先找候选，Work 模型按相关性排序。只展示原文，不附带历史提问，不生成回答 |
| 智能问答 | 想直接看有出处的结论，也可以追问 | 让 Work 模型挑选相关段落和行，本机核对后摘录最多三条原文并附可点击的引用 |
| 全文搜索 | 已知接口路径、表名或关键词 | 全程在本机完成，不调用 Work 模型，也不需要本地模型 |

勾选原文后，可点「任务草稿」带到 Work 工作台。草稿只含所选条目和出处，仍需手动发送。

## 数据范围与兼容性

- 文档目录、索引与原文核对都在本机。默认读取 `~/Desktop/文档` 下的 `CPS/`、`DMP/`、`FMS/`。当前知识包含主文档和 DMP、FMS 的扫描明细。CPS 的扫描版本可在「全量扫描」中单独查询。
- 选择 Work 后，索引同步跳过本地向量生成与模型预热。提交给模型的资料限于确认窗口中的问题、候选标题与原文片段。追问可能附上同一模型和资料范围内上一问的前 100 个字符。默认最多 8 条候选，每条正文最多 352 个字符。不会自动上传整库、索引文件或聊天记录。原文自身可能含敏感信息，请先核对，云端调用可能消耗额度。
- 如没有直接匹配，模型可建议最多 5 个关键词，在原范围内再次本机检索，无需第二次调用。精确标识符不自动扩展。遇到取消、模型失效或返回格式异常，会保留可用的本机结果。索引或候选原文在确认期间发生变化时，请重新检索。停止操作无法撤回已经发给模型的数据。
- 本地模式兼容插件接口 ≥ 1.5.0。宿主模式还需 Work 提供 `knowledge.models` 和 `knowledge.retrieve`。若提示「当前 Work 未开放知识库模型接口」，请使用配套 Work 或切回本地。若列表为空，先在 Work 确认智能体可用，待其他任务空闲后刷新。失效的模型需要自行重选。
- 本地体验包中的「Work 知识库体验版.app」适用于 Apple 芯片、macOS 13 及以上。使用临时签名，未经正式签名和公证，使用独立的 Work 应用标识与配置，不接收正式版更新。需要单独从文件夹添加插件。**已有的本机知识库目录、索引和智能体登录环境仍沿用本机配置**。如果系统阻止打开，可使用可信的签名版本或按下方说明从源码构建。

## 文档与本地模型

使用默认文档目录时，首次打开会自动同步。更换目录或调整候选上限时，在本插件源码目录执行下列命令，然后重启 Worker。目标目录应直接包含至少一个受支持的系统子目录。

```sh
node tools/setup.mjs --text-only --documents="/绝对路径/文档" --candidates=8
node tools/setup.mjs --text-only --check
```

`--text-only` 跳过下载和向量生成。候选上限可选 4、6、8、10、12 或 16。若需要本机混合检索和本地问答，可另行运行 `node tools/setup.mjs` 安装运行时和模型，下载量较大。文档路径与本地运行配置默认保存在 `~/Library/Application Support/work-knowledge-base/config.json`。模型来源和 Work 模型标识另存于 Work 插件私有键 `kb.model.v1`。

## 给 Work 维护者

宿主补丁只需选择一份。均复用已声明的 `agent:launch` 和 `storage:own`，不需要工作日志权限。仅对已信任且运行中的原生 Worker 的 iframe 面板和整页开放检索。每次调用由 Work 确认一次，确认凭据只在宿主中使用。模型在独立临时目录中运行，应用不把当前项目路径或会话附加到请求中。

| Work 源码 | 使用的补丁 |
| --- | --- |
| 已含本机测试、菜单页缓存和知识库图标的接口 1.7 开发工作树 | [work-knowledge-model.patch](host/work-knowledge-model.patch) |
| 干净提交 `49aaa835a813070bab975e0634695ce42a23dadf`，插件接口 1.6 | [work-knowledge-model-1.6.patch](host/work-knowledge-model-1.6.patch)，包含知识库图标 |

在知识库源码目录开始操作。将 `WORK_SOURCE` 指向相应的 Work 源码副本。下面以干净提交为例。如应用检查报冲突，先核对源码基线，保留已有插件功能。

```sh
export WORK_SOURCE=/path/to/work
PATCH="$PWD/host/work-knowledge-model-1.6.patch"
git -C "$WORK_SOURCE" apply --check "$PATCH" && git -C "$WORK_SOURCE" apply "$PATCH"
(
  cd "$WORK_SOURCE" || exit 1
  pnpm install --frozen-lockfile && pnpm generate && pnpm build:web
  go test -count=1 -run 'Test(Plugin|Desktop|Knowledge|Worklog)' ./internal/backend
)
```

如果需构建独立的 macOS 体验版，在该副本上额外应用[体验版配置](host/work-preview-profile.patch)，再进行桌面构建。日常 Work 可沿用其原有打包流程。

```sh
PROFILE="$PWD/host/work-preview-profile.patch"
git -C "$WORK_SOURCE" apply --check "$PROFILE" && git -C "$WORK_SOURCE" apply "$PROFILE"
(
  cd "$WORK_SOURCE" || exit 1
  WORK_NATIVE_BUILD=1 WORK_MACOS_SIGN=0 pnpm exec mygo build -platform darwin/arm64 -sign - -skip-dmg -o build/knowledge
  codesign --verify --deep --strict build/knowledge/darwin-arm64/Work.app
)
```

## 插件构建和验证

```sh
pnpm install --frozen-lockfile
pnpm check:ui && pnpm typecheck && pnpm build && pnpm test
pnpm test:ui
pnpm test:work-model
```

未改动界面时可直接运行 `node build.mjs` 离线导出。浏览器测试需 Work 源码、Go 和 Playwright 的 Chromium 与 WebKit。宿主模型联调还需按上文构建 Work 前端，使用临时文档、真实 Worker、Work 审阅及本机模拟的模型进程，替代桌面消息传输，无需付费模型。macOS 可另运行 `pnpm test:native` 检查原生窗口、双入口和撤销信任。已有本地 0.6B 向量与精排模型时，可运行 `pnpm test:models` 验证来源切换和本地索引恢复。
