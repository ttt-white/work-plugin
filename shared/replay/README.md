# Work 测试回放

[类型和样例](../contracts/replay.ts) 按 `work.testing/replay/1` 传递纯数据。[时间轴](index.ts) 只处理结构化步骤，可独立在 Node 中测试。[播放器](player.tsx) 使用插件自身的 React、shadcn/ui、Tailwind 和 Work 主题。源码由 [AI 测试助手](../../test-trial/ui/shared/) 维护。

在同一源码树开发时可直接导入上述入口。独立打包时将 `test-trial/ui/shared/contracts/{replay,samples}.ts`、`test-trial/ui/shared/replay/{timeline.ts,player.tsx}` 一同放入目标插件的 `ui/shared/`，确保 Tailwind 能扫描这些组件，别名 `@/` 指向本插件的 `ui/`。运行时不需要安装其他插件。

```tsx
import { ReplayPlayer } from './shared/replay/player.tsx';
import { desktop } from './shared/contracts/samples.ts';

export function Example() {
  return <ReplayPlayer data={desktop} sample textOnly />;
}
```

- `readReplay(client, {runId, rowId}, visible)` 只请求这一行的游标分页。按 `seq` 排序去重，拒绝跨行数据，后页损坏时保留已读结果。
- `fromIndex` 接收原始用例索引、Midscene 结构化帧和备用步骤。优先匹配同一行的执行记录，同一任务只保留最后一份修订。无有效帧时使用原始步骤。
- `ReplayPlayer` 通过 `visible` 暂停不可见页面的播放。`textOnly` 禁用图片和视频读取，适用于本机操作及接口事件。`showUsage` 可为缺少用量信息的 AI 行显式启用未知提示。
- 图片回调只返回经宿主限制的 PNG、JPEG 或 WebP 数据。录屏由用户点击后传入 `runId`、`rowId`、`seq` 和 `offsetMs`，由宿主打开。不要把媒体 URL、报告 HTML、文件路径或令牌送入 iframe。
- 对照两次执行时各挂载一个播放器，独立保留游标。客户端仅提供读取方法，不绑定启动或脚本执行。可在 `test-trial/` 运行 `pnpm test:contracts` 交叉检查四个插件的协议样例。
