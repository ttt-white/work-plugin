# 主图和截图

界面截图必须来自最新的安装包，保留原 Work 样式，不手绘或拼造产品界面。截图采用隔离 fixture，不读取用户数据库、实际会话或模型。

1. 在本插件执行 `pnpm build`，生成最新离线 UI。
2. 在配套 Work 宿主执行：

   ```sh
   pnpm build:web
   WORK_MESSAGES_PACKAGE=/Users/tu/Desktop/插件/消息/dist/work-messages WORK_PREVIEW_BROWSER=chromium node --test tests/browser/messages-plugin-media.mjs
   ```

   默认输出到 `/tmp/work-messages-media/`，可用 `WORK_MESSAGES_MEDIA` 覆盖。

3. 在插件目录执行：

   ```sh
   pnpm media --screenshots /tmp/work-messages-media --tools /Users/tu/Desktop/应用/chat
   pnpm build
   ```

`--tools` 指向已安装 Playwright 的开发目录，仅重新截图和渲染主图需要；独立构建、安装及运行插件不依赖此目录。`cover.html` 只负责主图排版，内嵌界面来自本轮真实截图。生成器读取 6 张 PNG、渲染 1600 × 1000 主图，再使用 cwebp 无损编码为 WebP 并更新清单图片的 SHA-256。重新制作媒体需要安装 cwebp，普通构建与安装无需图像工具。生成后检查浅深主题、分类栏顶部、文字、焦点和审批入口。
