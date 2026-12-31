# 终端 · 0.1.0

![终端](src/icon.png)

在 Work 左侧菜单中打开「终端」。每个分屏都有自己的 Shell、PTY 和回滚记录，可以同时运行本地命令、SSH、tmux、Vim 和 Neovim。当前提供 Apple 芯片 Mac（macOS arm64）版本，运行时随插件交付。需要 Work 0.5.0 或更新版本，Windows 和 Linux 暂无终端运行程序。

## 市场安装与下载

在 Work 的「插件市场」中刷新 `ttt-white/work-plugin` 来源，选择「终端」0.1.0，核对市场标识 `ttt-white.terminal` 和权限后安装。安装后打开即可使用，无需额外的宿主运行授权。

也可从 GitHub Releases 的 `terminal-v0.1.0` 下载 `terminal-0.1.0-darwin-arm64.zip`。解压后，直接选择包含 `work-plugin.json` 的目录作为本地插件安装。安装包根目录包含完整的程序、资源和许可证。

## 本地安装

1. 打开带原生视图模块的 Work，进入「插件 → 添加插件 → 本地文件夹」。
2. 选择本项目的 [dist](dist/) 文件夹，确认名称为「终端」、标识为 `local.terminal`。请不要选项目根目录或 `src`。
3. 点击侧栏的青绿色命令提示符即可运行。默认从当前本机项目启动，没有项目时从用户主目录启动。项目目录提供可在插件权限中关闭。原生程序具有当前系统账户的权限。

切换 Work 页面会保留当前会话，隐藏时暂停画面。主动关闭页面或退出 Work 时，确认后终止会话。程序异常退出后，点「重新启动」创建新会话，不会重跑上次命令。停用和卸载会终止实例。更新安装包会清理旧实例并校验新包，重新打开页面即可使用。

## 常用操作

| 快捷键 | 操作 |
| --- | --- |
| ⌘T、⌘1…9 | 新建标签、切换标签 |
| ⌘D、⌘⇧D | 向右、向下分屏；拖动分隔线调整大小 |
| ⌘W | 关闭当前分屏或标签 |
| ⌘F、Esc | 搜索回滚内容、退出搜索 |
| ⌘C、⌘V | 复制选择、粘贴；多行粘贴需确认 |
| ⌘,、⌘⇧, | 打开配置、重新加载配置 |
| ⌘Q | 由 Work 统一处理退出 |

终端聚焦时优先使用本机配置中的快捷键。新建窗口映射为新标签。拖入文件会插入经过 Shell 引号处理的路径。全局下拉终端、AppleScript 和独立应用更新不属于此插件。

## 配置与上游归属

底层采用 Ghostty 1.4.0 的 Zig 核心和 Metal 渲染器，直接调用其配置加载接口。查找 `~/.config/ghostty/`（或 `$XDG_CONFIG_HOME/ghostty/`）与 `~/Library/Application Support/com.mitchellh.ghostty/` 中的 `config.ghostty` 或 `config`；优先级、引用文件和默认值由上游处理。与独立版共用文件，卸载不删除用户配置。上游环境变量、终端类型、主题与 Shell 集成目录使用其原始名称。

Work 只承载通用原生页面。插件在独立的 `WorkTerminal` 进程中绘制和合成画面，经 Mach Port 提交 IOSurface，等待宿主释放后再复用。输入、输入法、焦点和尺寸走单独的二进制控制通道。源码版本和构建摘要见 [依赖锁](upstream/ghostty.lock)，改动见 [Metal 补丁](upstream/patches/metal-present.patch)，交付许可见 [licenses](dist/licenses/)。

## 构建与验证

在 Apple 芯片 Mac 上使用 Xcode 和支持 `import.meta.dirname`、`fs.globSync` 的 Node.js。保留相邻的 [原生 SDK](../work-plugin/native/)。从本目录运行以下命令。

~~~sh
node scripts/prepare.mjs
node scripts/build.mjs
node scripts/check.mjs
node scripts/build.mjs --workspace-test
node scripts/build.mjs --probe
node scripts/probe.mjs
~~~

准备脚本核验固定源码和 Zig 0.17.0，应用补丁并编译静态库。默认使用本机临时签名，可用 `WORK_TERMINAL_SIGN_IDENTITY` 指定签名身份。只安装 `dist/`；测试程序、开发工具和编译缓存位于 `.cache/`。图标源为 [terminal.svg](artwork/terminal.svg)，使用 `npm run icon` 重新导出 256×256 PNG（需 rsvg-convert）。

工作区测试使用临时配置和真实 PTY，覆盖 Metal 纹理、键鼠、分屏、标签、搜索、剪贴板、配置重载、图形协议、后台暂停和回收。输出完整性测试使用 300 MB 回滚上限，分别核对单路和四路各 10 MiB。设置 `WORK_TERMINAL_TOOLS=1` 并在 PATH 中提供 tmux、Neovim 时还会测试交互工具和本机 SSH。真实输入法候选窗、多显示器和 VoiceOver 体验仍需分别验收。

发布时一并提交 `src/runtime/`、`src/resources/` 与 `src/licenses/`，保留 `resources/ghostty/shell-integration/zsh/.zshenv`。市场安装固定到 `终端/src/` 的 Git 提交并校验完整目录哈希。GitHub 安装包直接压缩同次构建的 `dist/` 内容。
