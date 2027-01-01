# 计划：经典阅读合并平面分页

> 计划分层：历史归档

## 目标
阅读界面只有经典阅读、真实书籍；经典阅读可选滚动/实际分页及单/双栏，兼容旧 sheet 偏好并保留位置。

## 步骤
- [x] 1. 接通经典分页、两种界面入口、旧偏好迁移与位置恢复。
  - 验：`npm run typecheck` → 退出码 0。
- [x] 2. 更新并运行阅读界面/真实书籍/进度/翻页定向回归。
  - 验：`npx vitest run ...` → 相关用例通过；记录失败边界。
- [x] 3. 构建、检查差异并更新交接记录。
  - 验：`npm run build`、`git diff --check`、`npm run plan:status` → 记录实际结果。

## 实现范围
Reader.vue、RealBookStage.vue、Reader.bookView.ui.test.ts、Reader.realBook.ui.test.ts、Reader.pagination.contract.test.ts，以及本任务计划/交接记录。必要时更新直接受影响的阅读器契约断言。
经典分页复用 RealBookStage 的 sheet 渲染器；存储 bookView 统一 classic/realbook，readingMode 表达 scroll/screen；不删除旧存储类型。

## 已知边界
开工已有大量未提交改动（含上述文件），不能整体提交或覆盖其他工作。Git 注入环境缺 GIT_CONFIG_KEY_0，命令内补 credential.helper 才可运行。未提供持久 goal 工具，本文件作为持久目标。

## 验证证据
- `npm.cmd run typecheck` → 0；`npm.cmd run build` → 0。
- `npx.cmd vitest run src/renderer/pages/Reader.bookView.ui.test.ts src/renderer/pages/Reader.realBook.ui.test.ts src/renderer/pages/Reader.progressFlow.test.ts src/renderer/pages/Reader.pageTurn.test.ts src/renderer/pages/Reader.accessibility.contract.test.ts src/renderer/pages/Reader.visual.contract.test.ts src/renderer/components/RealBookToolbar.ui.test.ts --maxWorkers=1` → 7 文件 89 用例通过。
- `npx.cmd vitest run src/renderer/pages/Reader.pagination.contract.test.ts -t 'wires readerPager' --maxWorkers=1` → 1 通过；该文件另一条 AI 白名单断言原有失败（ai.listModels），未扩大范围更新。
- `git diff --check` → 0，仅其他文件及部分共享文件 CRLF 提示。
- ego-browser 临时隔离夹具（未使用用户真实书库/API）：760×700 单栏、1280×800 双栏、纸面与工具轨不相交，切滚动再切分页成功；迁移保存 classic/screen/double。脚本 `.multi-agent/tmp/reader-mode-qa/round10.mjs`。修复原有 sheet 与 CSS book 同时渲染把纸面挤出屏幕的问题，并加断言。
- ego screenshot 多次 Page.captureScreenshot 超时，未拿到最终截图；浏览器结论基于真实点击、DOM 与几何坐标，不宣称视觉截图验收。

## 断点记录
功能与定向验证已落地；未全仓收口：开工已有大量混合未提交变更，不能提交别人的修改。未跑全量测试、未打安装包。下一条：`npm.cmd run plan:status`（命令内补 `$env:GIT_CONFIG_KEY_0='credential.helper'`）；完整后续人工体验可在阅读器字体面板选“分页阅读”。
