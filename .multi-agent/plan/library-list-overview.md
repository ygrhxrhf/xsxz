# 计划：书库列表的概览装饰与开机探测（1047 本实测）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

书库页每次拉列表都别再为「全书概览」付全库读盘的钱；开机也别为每本书串行探一次登记标记。

## 基线（2026-11-28，书库 1047 本）

- `BookOverviewService.decorate`：`Promise.all` 同时对 1047 本 `readFile(ai/bookOverview.json)`，
  实测（同一份书库、同一块盘）**3578ms**。
- `adoptInterrupted`：开机对 1047 本**串行** `access(overview-request.json)`。
- 改善后：`decorate` 首轮 1285ms，同一进程第二次列表 **127ms**（mtime 命中）。

## 步骤

- [x] 1. 抽出共用的有界并发工具 `src/main/concurrency.ts`，`library.ts` 与 `bookOverview.ts` 共用
      - 验：`npx tsc --noEmit -p tsconfig.node.json` → exit 0
- [x] 2. `decorate` 限成 16 路并发，并给概览文件加 mtime 缓存（返回副本，避免生成流程改到缓存对象）
      - 验：`npx vitest run src/main/bookOverview.test.ts` → 12 用例全绿
      - 验：`npx vitest run src/main/zz-bench6.test.ts` → 首轮 1285ms / 复测 127ms（基线 3578ms）
- [x] 3. `adoptInterrupted` 的登记标记探测改并发
      - 验：`npx vitest run src/main/bookOverview.test.ts` → 12 用例全绿
- [x] 4. 全量验证
      - 验：`npm run typecheck` → exit 0
      - 验：`npx vitest run` → 全绿
      - 验：`npm run plan:status` → exit 0

## 不做（显式出范围）

- 不改章节字数统计的读盘方式（已挪出开章关键路径，2000 章约 4s 后台完成）。
- 不做 naive-ui 的按组件引入（要把每个 SFC 的 `n-*` 都改成显式 import，无法在真机窗口里验证，风险大于收益）。

## 追加：章节字数统计落盘缓存（2026-11-28）

- 改前：每次开书都要读全部章节文件算字数（6928 章 13.5s、2000 章约 4s），只为加权进度与书脊厚度。
- 改后：`ai/read-stats.json` 记每章 `{chars, mtimeMs}`，正文没变的章只 stat；
  实测 6928 章：首算 1551ms（OS 页缓存已热）、复算 166ms 且结果一致；`docs/disk-schema.md` 已补文档。
- 验：`npx vitest run src/main/library.test.ts` → 70 用例全绿（新增 2 个：缓存命中与缺章按 0）
