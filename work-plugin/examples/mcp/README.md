# 插件 MCP 示例

本例使用插件开发包 `0.1.0` 和 Node.js 24。用 Work 的「从文件夹」安装本目录即可测试，不需要编译界面。首次安装默认信任并启动应用级 Worker；对话里的查询工具需要另行开启。

1. 从文件夹安装本目录。若 Worker 启动失败，可在插件详情中查看运行日志。
2. 打开「资料」，输入几行文字，例如「项目代号：海棠」，点「保存笔记」。示例只搜索当前插件 `notes` 键中的内容，按行返回最多 10 条匹配结果。
3. 在插件详情「功能」中开启「资料查询 MCP」。初次安装默认关闭。
4. 新开一轮应用内编程对话，输入「请用资料查询工具查找‘海棠’，返回匹配的行号和原文」。模型自行决定是否调用。宿主会给工具名加插件前缀；检查调用结果中的 `matches`，应包含刚保存的文字。
5. 关闭 MCP 后，新调用会拒绝，正在返回的结果作废。停止本轮对话会关闭临时连接。

复制到自己的插件时，参考 [work-plugin.json](work-plugin.json) 和 [worker.mjs](worker.mjs)：

- 显式填写 `manifestVersion: 0`、`pluginApi: 0`、`engines.work: ">=0.1.0"`。本例插件版本为 `0.1.0`。
- 设置 `execution: "trusted-worker"`、`main: "worker.mjs"` 和 `service: { scope: "application", protocol: 0 }`。本例通过 `storage:own` 共享声明式笔记与 Worker 数据。
- 顶层 `mcpServers` 引用已注册的 `panel`。本例服务 `notes` 的工具 `search` 对应 `work.panels.handle('work.mcp.notes.search', handler)`。TypeScript Worker 也可用 `registerMCPTools(work, 'notes', { search: handler })`，在停用时调用返回值的 `dispose()`。

处理函数必须只读，检查输入并响应 `signal`。本例只接受一个非空字符串 `query`，长度不超过 200；清单里的 `inputSchema` 不能替代实际检查。服务排空时拒绝新查询，用 `work.service.status` 报告正在处理的数量。宿主限制每次调用最多 45 秒，结果最多 256 KiB。

如需查询本地文件，请另加 iframe 管理面板，由用户点击 `directory.select` 选择目录，Worker 每次通过 `directory.list` 核实可用范围，移除用 `directory.remove`。不要把模型传入的任意路径当成读取授权。

本例不启动外部 MCP 命令、不修改全局配置、不自动发起对话。宿主负责每轮连接和功能开关；插件负责索引、业务语义、输入检查和来源核对。
