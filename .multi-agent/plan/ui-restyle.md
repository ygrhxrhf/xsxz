# 计划：UI 设计体系统一 + 书库页重构

> 计划分层：历史归档

## 目标

全应用一套设计语言（书斋风：纸面 + 墨色 + 橄榄绿 + 金线细节），页面头部/区块/按钮/卡片统一，书库页按新语言整体重构；typecheck、单测、build 全绿。

## 步骤

- [x] 1. 设计体系落盘：styles.css 补齐缺失 token（--font-serif、--radius-pill）、共享骨架类（.page-head-kicker/.page-metrics/.page-metric/.seal/.panel/.hairline）
      - 验：`npx vitest run src/renderer/pages/Library.ui.contract.test.ts` → 全绿；`grep -- --font-serif src/renderer/styles.css` → 有定义
- [x] 2. 书库页重构：Library.vue 头部（kicker + 衬线标题 + 双细线 + 统计条）、工具栏、最近在读、书卡（来源印章 + 橄榄绿进度线）、网页书架、空态全部按新语言重写样式，契约测试钉住的字符串/结构原样保留
      - 验：`npx vitest run src/renderer/pages/Library.ui.contract.test.ts src/renderer/pages/Library.recentWeb.ui.test.ts` → 18 全绿
- [x] 3. 其余页面统一：Settings.vue 页头、Browse.vue 侧栏区块头消费新语言
      - 验：`npx vitest run src/renderer/pages/Settings.ui.contract.test.ts src/renderer/pages/Browse.ui.contract.test.ts` → 8 全绿
- [x] 4. 全量验证：`npm run typecheck` → 0 错；`npm run test` → 全绿；`npm run build` → 成功
      - 验：`npm run typecheck` → 0 错；`npm test` → 2495 全绿（backup.test.ts 为 electron 二进制未装，装后单独复跑 17 全绿）；`npm run build` → 成功
- [x] 5. 提交 + PR + 合并（必需检查全绿后 squash）
      - 验：`git log --oneline -1` → PR 合并提交 f4fba27c（capy#31，Greptile 修复 a9fc9915 已并入）

## 不做（显式出范围）

- 不动 Reader.vue（阅读器有自己的沉浸舞台，本轮只统一其页面骨架之外的壳层）
- 不动 src/main/、src/preload/、src/shared/、tests/e2e
- 不改任何 IPC、types、业务逻辑；Library.vue 只动模板骨架与样式，script 仅新增 readingCount 一个 computed

## 断点记录

- 状态：完成——PR #31 已 squash 合并（f4fba27c），工作区待切回 master 后清理
- 下一步第一条命令：git checkout master && git pull
