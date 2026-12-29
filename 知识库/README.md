# 知识库 0.6.0

在 Work 里按业务问题查找 CPS、DMP、FMS 的文档，点击引用回看原文。**选用 Work 宿主模型后，无需安装本地向量、精排或问答模型。** 也可以只使用本机全文搜索。

## 文档巡检与安装

本地版本要求 Work 插件接口 1.9.0。选择「插件 → 添加插件 → 从文件夹」安装 `dist/knowledge-base/`，核对并信任当前版本。目录安装与市场版本的插件标识可能不同。

打开「自动化 → 插件动作」，选择「知识库 · 巡检知识库文档」。系统可填「全部」、CPS、DMP 或 FMS，可选包含全量扫描。修改后重新核对并授权保存。也可从普通任务的「任务成功后执行」中选择。巡检统计符合收录规则的本机文档，只返回数量，不更新索引或调用模型。文档目录变化需重新核对。无可用文档时报告失败。

## 在 Work Dev 中使用

进入「知识库 → 管理 → 检索模型」，选择「Work 宿主模型」。选定模型并应用。配套 Work Dev 会沿用已保存的模型，提问、追问、重试与智能检索都可直接调用。旧宿主缺少 model.begin 时仍按原有方式确认。

## 连续问答

选「智能问答」，按 Enter 发送，Shift + Enter 换行。整页和侧栏都保留当前会话的最近 20 轮。向上滚动可暂停跟随，点下箭头回到最新回答。生成中可停止并保留已显示的部分。点击「重新回答」会替换最后一轮，不会重复添加问题或清掉输入框里的草稿。

点回答中的编号可定位原文。已有引用时，完整证据列表默认折叠，点「N 条原文」展开文件名，点击文件名打开预览。需要创建任务时再点「选择原文」。智能检索和全文搜索仍直接列出原文。

| 模型来源 | 什么时候能看到回答 |
| --- | --- |
| 本地问答模型 | 每收到带完整引用的句子，就在本机核对并逐步显示 |
| Work 流式接口 | 每收到一段正文就核对并显示匹配的原文。整行完成后附引用。模型一次返回全文时直接显示结果 |
| Work 旧版检索接口 | 收到已选择的行号后核对原文并逐步显示。只返回最终结果的宿主需要等模型完成 |

流式接口直接使用模型增量，不额外延迟显示。插件只展示已核对的原文，隐藏检索用 JSON、推理过程和未匹配的文字。模型未按要求输出字段顺序时，仍可使用最终的有效行号。没有直接依据时可查看候选文档。系统开启「减少动态效果」后，本地和旧接口收到的完整段落会直接显示。

## 流程问答与项目源码

- 在智能问答中询问完整流程，资料充分时按出处展示准备清单、编号步骤、可复制的示例、注意事项和状态流转。条件选项和开关来自原文，核对进度仅保留在本次对话，不会修改业务数据。流式生成时每完成一条记录就核对并显示。
- 文档根目录下以「操作指南.md」结尾、一级标题明确以 CPS、DMP 或 FMS 标识系统的指南可随文档同步。新增指南后先同步索引。具备完整章节时，本机也可直接按原文整理。
- 点「关联项目」多选 Work 已添加的本机项目，保存后整页和侧栏共用。再次打开可取消部分或全部关联。切换关联会清空当前检索上下文。「当前知识」同时检索业务文档和源码，「仅项目源码」单独查代码。系统按项目名识别，未识别的项目请在全部系统下查找。
- 源码按需在本机查找。Git 项目使用跟踪文件及未被忽略的未跟踪文件。跳过隐藏目录、常见依赖和构建目录、链接及超过 1 MiB 的文件。敏感行过滤无法保证识别所有机密。使用 Work 模型时，相关代码片段也会提交给所选模型。只需本机查找时请选择全文搜索。

## 设置检索模型

1. 在 Work 打开本机项目，从插件市场安装「知识库」，启用并信任该版本的原生 Worker。需要 Node.js 24 或更高版本。开发调试也可从文件夹安装 `dist/knowledge-base/`，其数据和更新来源与市场版分开。
2. 打开「知识库」，点击「管理 → 检索模型 → 模型来源」，也可以点击输入框左下角的模型名称。
3. 选择「Work 宿主模型」，在「Work 模型」中选定智能体和模型，点「应用设置」。列表来自 Work，账号、密钥和服务地址由 Work 及其智能体管理。登录或更改配置后可点列表旁的刷新按钮。
4. 选择业务系统和资料范围，输入问题或检索场景并提交。点回答引用或文件名可打开原文。

默认使用「本地模型」。模型选择保存在当前插件的 Work 私有存储中，整页与侧栏共用，重启后保留。切换模型来源会中止进行中的智能请求。更换模型后，新的问答不会带入其他模型的提问。切回本地只需重新选择「本地模型」并应用。

| 入口 | 适用场景 | 选用 Work 时的处理方式 |
| --- | --- | --- |
| 智能检索 | 想找相关文档、规则或操作条件 | 在本机先找候选，Work 模型按相关性排序。只展示原文，不附带历史提问，不生成回答 |
| 智能问答 | 想直接看有出处的结论，也可以追问 | 让 Work 模型挑选相关段落和行，本机核对后显示引用。普通问题最多摘录三条，流程问题可按章节展开 |
| 全文搜索 | 已知接口路径、表名或关键词 | 全程在本机完成，不调用 Work 模型，也不需要本地模型 |

勾选原文后，可点「任务草稿」带到 Work 工作台。草稿只含所选条目和出处，仍需手动发送。

## 数据范围与兼容性

- 文档目录、索引与原文核对都在本机。默认读取 `~/Desktop/文档` 下的 `CPS/`、`DMP/`、`FMS/`。当前知识包含主文档和 DMP、FMS 的扫描明细。CPS 的扫描版本可在「全量扫描」中单独查询。
- 选择 Work 后，索引同步跳过本地向量生成与模型预热。提交给模型的资料限于问题、候选标题与原文片段。追问可能附上同一模型和资料范围内上一问的前 100 个字符。普通请求默认最多 8 条候选。流程候选序列化合计上限约 51 KB。不会自动上传整库、索引文件或聊天记录。原文自身可能含敏感信息，请先核对，云端调用可能消耗额度。
- 如没有直接匹配，模型可建议最多 5 个关键词，在原范围内再次本机检索，无需第二次调用。精确标识符不自动扩展。遇到取消、模型失效或返回格式异常，会保留可用的本机结果。索引或候选原文在调用期间发生变化时，请重新检索。停止操作无法撤回已经发给模型的数据。
- 本版本需要插件接口 ≥ 1.9.0。实时流式问答需 Work 开放 `model.list` 和 `model.generate`，插件也兼容旧的 `knowledge.models` 和 `knowledge.retrieve`。如果显示「当前 Work 未开放模型接口」，先确认已信任并启动此版本 Worker，然后检查当前运行的 Work 是否提供接口。仅更新插件无法新增宿主能力。列表为空时，请在 Work 检查智能体登录状态并刷新模型列表。模型失效后需重新选择。

## 文档与本地模型

使用默认文档目录时，首次打开会自动同步。更换目录或调整候选上限时，在本插件源码目录执行下列命令，然后重启 Worker。目标目录应直接包含至少一个受支持的系统子目录。

```sh
node tools/setup.mjs --text-only --documents="/绝对路径/文档" --candidates=8
node tools/setup.mjs --text-only --check
```

`--text-only` 跳过下载和向量生成。候选上限可选 4、6、8、10、12 或 16。若需要本机混合检索和本地问答，可另行运行 `node tools/setup.mjs` 安装运行时和模型，下载量较大。文档路径与本地运行配置默认保存在 `~/Library/Application Support/work-knowledge-base/config.json`。模型来源和 Work 模型标识另存于 Work 插件私有键 `kb.model.v1`。

## 给 Work 维护者

Work 提供通用文本生成接口。知识库的检索、提示词、证据核对、对话界面和历史记录全部在插件中。宿主已有以下能力时，直接升级插件即可。市场安装不会自动修改 Work 或应用补丁。

- `work.host.has('model.list')` 与 `work.host.has('model.generate')` 同时为真时使用流式接口。
- `work.host.call('model.list', { refresh: false })` 返回 `{agent, model, label, default}` 列表。用户主动点击刷新时可传 `refresh: true`。凭据与服务配置留在宿主和智能体侧。
- model.begin 在用户提交时校验已保存的模型，返回本次调用的选择凭据。model.generate 接收 agent、model、prompt 及可选的 selection，缺少凭据时沿用逐次审阅。通过 onDelta 回传新增的正文字符串，最终返回 `{ text }`。拒绝时返回 `{ cancelled: true }`。用 `AbortSignal` 可停止生成。每次审阅和生成各有两分钟上限。提示最多 64 KiB，输出最多 48 KiB，知识库另限制结构化回复为 8192 个 UTF-16 代码单元。
- project.select 打开 Work 的项目选择窗口。已信任的原生 Worker 通过 project.linked 读取选中的项目，面板收到 project.linksChanged 后刷新。无需授予当前工作区读取权限。
- 模型接口沿用 `agent:launch` 权限，仅对已信任、已启动原生 Worker 的 iframe 面板和整页开放。Work 在独立临时目录中启动模型，不附加当前项目或聊天记录。关闭页面、撤销信任或停止 Worker 会中断调用。

若宿主尚未提供接口，使用[通用模型服务补丁](host/work-model-api.patch)，另根据源码选择一份桥接补丁。两份都在 Work 源码副本中应用。旧的 `work-knowledge-model*` 仅供 0.3.0 体验版维护，不参与本次接入。

| Work 源码 | 桥接补丁 |
| --- | --- |
| 包含本机测试、网页试跑和页面缓存的接口 1.7 开发工作树 | [work-model-bridge-1.7.patch](host/work-model-bridge-1.7.patch) |
| 提交 `49aaa835a813070bab975e0634695ce42a23dadf`，插件接口 1.6 | [work-model-bridge-1.6.patch](host/work-model-bridge-1.6.patch) |

从知识库源码目录执行，示例采用接口 1.6 的干净提交。开发工作树按上表将 `BRIDGE` 换成 1.7 对应文件。检查冲突时请先确认基线及已有接口。

```sh
export WORK_SOURCE=/path/to/work
API="$PWD/host/work-model-api.patch"
BRIDGE="$PWD/host/work-model-bridge-1.6.patch"
(
  set -e
  cd "$WORK_SOURCE"
  cat "$API" "$BRIDGE" | git apply --check -
  cat "$API" "$BRIDGE" | git apply -
  pnpm install --frozen-lockfile
  pnpm generate
  pnpm build:web
  go test -count=1 -run 'Test(Plugin|Desktop|Worklog)' ./internal/backend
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

未改动界面时可直接运行 `node build.mjs` 离线导出。浏览器测试需 Work 源码、Go 和 Playwright 的 Chromium 与 WebKit。宿主模型联调还需按上文构建 Work 前端，使用临时文档、真实 Worker、Work 审阅及本机模拟的模型进程。模拟进程在首段后等待页面断言通过才发送尾段，不需要付费模型。可用 `KB_WORK_DIST` 指定单独构建的 Work 前端目录。macOS 可另运行 `pnpm test:native` 检查原生窗口、双入口和撤销信任。已有本地 0.6B 向量与精排模型时，可运行 `pnpm test:models` 验证来源切换和本地索引恢复。


## 统一选择 Work 模型

选择 Work 聊天模型时使用公共组件 `WorkModelPicker`（`ui/components/ui/work-model-picker.tsx`）。组件调用宿主 `model.pick`，直接复用 Work 的智能体图标栏、跨智能体搜索、模型列表和推理强度浮层；浮层由宿主定位，不受 iframe 或窄侧栏裁切。选中模型后点击外部或按 Esc 关闭并返回结果，按 Enter 也可确认；只浏览后关闭返回 `null`。选择器本身不调用模型，也不修改聊天默认设置。

传入 `models`（每项含 `agent`、`model`、`value` 和 `label`）、`value`、`effort` 与 `change(value, effort)`，业务按原有方式保存并应用。旧版 Work 未提供 `model.pick` 时保留已有下拉框。此入口用于 Work 聊天模型；Midscene 测试模型继续由独立测试配置管理。
