# 计划：经典竖排阅读打磨第 2 轮（2026-12-10）

> 计划分层：历史归档

## 目标

竖排（经典连续滚动）里正文以外的界面块不再被竖流拉成歪斜的竖条：章末「上一章/下一章」导航、续读提示卡、错误重试按钮组整块回横排，并按内容收宽，不随列高撑满。

## 步骤

- [x] 1. 定位：真实 Electron + CDP 探针（`.tmp-agent/scripts/vertical-polish-audit.mjs`，夹具书按 `<lib>/<bookId>/<file>` 平铺布局）量竖排各界面块。
      - 验：探针输出 章末导航 `writing=vertical-rl`、块 336×590（下一章卡 336×557 拉满列高）
- [x] 2. 修复：`reader.css` 竖排段新增规则——`.classic-chapter-footer` / `.ai-budget-status` / `.n-space` 强制 `horizontal-tb` + `width: max-content`；footer 内的卡恢复 `inline-size: auto`。
      - 验：重跑探针 → footer `horizontal-tb`、199×81，按钮行轴左右向
- [x] 3. 契约测试：`Reader.vertical.contract.test.ts` 增加「界面块回横排并按内容收宽」一条锁定 CSS 规则。
      - 验：`npx vitest run src/renderer/pages/Reader.vertical.contract.test.ts` 6 条通过
- [x] 4. 回归：类型检查、Reader 目录全量、全仓用例、格式门。
      - 验：`npm run typecheck` 0；`npx vitest run src/renderer/pages/Reader` 全通过；`npm test` 全通过（chapterBodySessions 的 Windows symlink EPERM 属既有环境问题）；`npm run format:changed` 通过
- [x] 5. 提交与交付：分支、提交、PR、自动合并。
      - 验：`git log --oneline -1`、PR 检查全绿后 squash 合并

## 顺手实锤的环境坑（不属于本 PR）

- 章节正文文件的真实磁盘布局是 `<lib>/<bookId>/<file>` 平铺（`chapterPath` = `join(bookDir, file)`），而 `docs/disk-schema.md` 写的是 `chapters\0001.json`，`scripts/reader-features-e2e.mjs` 等夹具也按 `chapters/` 子目录写——这就是 SWO-1 里「干净基线同样挂红」的一部分：夹具造出来的书根本没有正文，直接挂「这一章没有正文」。docs 与夹具谁跟着谁修，待与契约官对齐后另立 PR。

## 不做（显式出范围）

- 不改真实书籍（WebGL / 平面）竖排。
- 不动共享契约、preload、主进程。
- 选区工具条量过：bar 被钳在视口内、保持横排（writing horizontal-tb），无需改动。

## 断点记录

- 状态：完成
- 未验证项：Windows 150% 缩放下题签竖线观感（延续上一轮遗留，本轮未做视觉复验）；`.ai-budget-status` 要有续读卡数据才会出现，只靠契约测试锁规则。
