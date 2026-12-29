# 插件桌面界面调整

本轮覆盖钉钉助手、TAPD、接口测试、网页自动化测试、AI 测试助手、本机应用测试、知识库、工作日历和构建中心。桌面鼠标和触控板使用紧凑尺寸；触摸设备保留原有密度和交互。

| 标准控件 | 桌面尺寸 |
| --- | --- |
| 输入框、下拉框 | 32px 高 |
| 常规按钮 | 28px 高 |
| 表单字段间距 | 12px |
| 输入字号 | 13px |

标题输入、代码单元格、已有的小号控件沿用各自用途的字号和尺寸。Work 模型选择按钮属于表单选择框，保持 32px 高。

## 浮层边界

轻量操作使用贴近触发按钮的 `ActionPopover`，如分组命名、用例属性、移动或另存方案、选择迭代、连接信息和复制草稿。点击外部或按 Esc 关闭，未保存草稿直接丢弃；再次打开读取原值。Esc 关闭后恢复触发按钮焦点，点击外部时保留外部焦点。嵌套下拉框可以独立选择和关闭。提交期间保留已有的忙碌锁定行为。

删除、执行确认、放弃现有编辑、复杂设置和多字段编辑继续使用 Dialog 或 Sheet。触摸设备的轻量操作沿用 Dialog。

共用源码位于各独立插件的 `ui/components/ui/action-popover.tsx`。`action-popover-anchor.ts` 通过本地 Button 记录发起操作的按钮，兼容 Safari 点击按钮时不自动聚焦的行为。组件由插件自身打包，无运行时跨目录依赖。

## Work 共用模型与工作区菜单

知识库与工作日历调用 Work 的 `model.pick`，复用智能体、模型搜索和推理强度浮层。公共开发组件位于 [WorkModelPicker](../work-plugin/ui/components/ui/work-model-picker.tsx)。旧宿主没有该接口时保留下拉选择。Midscene 测试模型仍使用其独立配置。

网页自动化测试左侧工作区按钮向宿主传递按钮坐标。宿主按稳定的插件页面标识保留锚点，并在离开页面时关闭菜单，返回缓存页不重开旧菜单。宿主配套变更见 [增量补丁](../shared/work-plugin-model-picker.patch)。

## 本地交付

修改源码后由各插件的 `pnpm build` 生成安装目录。以下目录已构建，可用于核对和本地安装；尚未发布市场版本。

| 插件 | 安装目录 |
| --- | --- |
| 钉钉助手 | [dist/chat-dingtalk](../dingtalk/dist/chat-dingtalk/) |
| TAPD | [dist/tapd](../tapd/dist/tapd/) |
| 接口测试 | [dist/test-api](../test-api/dist/test-api/) |
| 网页自动化测试 | [dist/test-web](../test-web/dist/test-web/) |
| AI 测试助手 | [dist/test-trial](../test-trial/dist/test-trial/) |
| 本机应用测试 | [dist/test-desktop](../test-desktop/dist/test-desktop/) |
| 知识库 | [dist/knowledge-base](../知识库/dist/knowledge-base/) |
| 工作日历 | [dist/work-calendar](../工作日历/dist/work-calendar/) |
| 构建中心 | [dist/build-center](../构建中心/dist/build-center/) |

本机原来安装的知识库 0.4.1 与网页自动化测试 0.1.1 仍为安装时的内容快照。当前源码和构建产物不会自动替换它们。截图中的知识库下拉框来自旧安装包；网页测试旧包未传工作区按钮坐标，会回退到宿主右上角入口。应用新交互需要更新插件并使用配套 Work。

安装目录按内容哈希管理，请通过 Work 的正常安装或更新流程加载，不直接覆盖已安装快照。文件夹来源与市场来源的身份、授权和私有数据相互独立，切换来源前按插件说明处理现有数据。

## 后续登记

| 范围 | 待处理事项 | 本轮处理 |
| --- | --- | --- |
| 移动端 | 单独确认触控热区、软键盘遮挡、窄屏浮层和横竖屏表现 | 保留既有触控尺寸及 Dialog，未应用桌面密度 |
| 插件 SDK | 将桌面密度、ActionPopover 和 Safari 锚点处理合并为公共模板规范，并验证新生成插件 | 只登记密度改造；此前的共用 WorkModelPicker 已接入 |
| 发布与安装 | 更新版本、重新生成目录哈希、核对权限及原有数据后发布 | 已生成本地安装目录，未发布、未覆盖已安装包 |

## 验证结果

九个插件均通过 `pnpm check:ui`、`pnpm typecheck`、`pnpm build` 和 `pnpm test`。各安装目录的全部文件已与 `src/` 产物逐字节核对，`ui-build.json` 构建指纹有效。

| 插件 | 浏览器用例通过数 |
| --- | --- |
| 钉钉助手 | 34 |
| TAPD | 28 |
| 接口测试 | 18 |
| 网页自动化测试 | 12 |
| AI 测试助手 | 24 |
| 本机应用测试 | 34 |
| 知识库 | 14 |
| 工作日历 | 10 |
| 构建中心 | 17 |
| 合计 | 191 |

新增 Chromium 和 WebKit 回归覆盖属性浮层的 32px 输入、28px 按钮、13px 字号、12px 间距、按钮锚点、Esc／外部关闭后的草稿丢弃、焦点恢复和嵌套下拉框。知识库回归验证 Work 模型按钮的密度与推理强度传递。

并行回归中，AI 测试助手的既有移动视口键盘用例出现一次焦点时序断言失败；独立重跑完整套件后 24 项通过。

配套 Work 的 `pnpm build:web` 通过；共用选模浅深色回归 2 项、工作区项目选择器回归 5 项通过，包含 iframe 锚点和离开后返回缓存页面的菜单清理。增量补丁已在 Work HEAD 对应源码上通过 `git apply --check`。

提交前另在独立 Work 工作目录通过后端模型／工作日志测试、SDK 类型检查、11 项 SDK JavaScript 测试及 SDK Go 离线归档测试，并补齐 WorkModelPicker 的归档白名单。
