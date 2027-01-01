# 计划：横排长章换章陈旧锚点竞态修复

> 计划分层：当前

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工。

## 目标

分批超长章批尾=章末翻页换到短章后，连排激活瞬间舞台回报的上一章陈旧锚点不得把 currentChapter 路由回去（批次打回第一批）；合法连排跨章翻页（往前/往回）仍正常路由。

## 步骤

- [x] 1. 验证假设：核对 nextChapter/openChapter 路径、连排激活条件、舞台锚点回报时序、batchStart 重置 watch
      - 验：代码引用记入 HANDOFF；服务器 3 横排长章 e2e 基线 16/18 复现（诊断日志 round-0 start:0）
- [x] 2. 回归测试先行：陈旧锚点不路由、落位后往回跨章可路由、锚点路由触发的换章不抑制下一次跨章、快速连跨两章、搜索跳转后跨章
      - 验：`npx vitest run src/renderer/pages/readerPagedStage.anchorRoute.test.ts`（修复前红、修复后绿）
- [x] 3. 实现守卫：readerPagedStage 内锚点路由守卫（外部换章后、舞台回报新章锚点落位前抑制异章路由）
      - 验：`npm run typecheck`；定向 vitest 全过
- [x] 4. 独立对抗审查：子代理攻击守卫（合法往回跨章、连续快速跨两章、搜索跳转后跨章、竖排路径）
      - 验：审查报告落 `.multi-agent/review-stale-anchor.md`，问题修复并复测
- [x] 5. 全量验证顺序跑：typecheck、lint 棘轮、format:changed（FORMAT_BASE=8c0799e）、build、全量 test、竖排长章 e2e、横排长章 e2e 连跑两次
      - 验：各命令退出码 0；横排两次均 18/18；数字记入 HANDOFF

## 不做（显式出范围）

- 不推送、不开 PR、不动 GitHub（xsxz 旁聊统一处理）。
- 不改舞台分页/翻页动画逻辑，只收锚点路由守卫。

## 已知边界

- Windows 真机未验；竖排连排跨章靠单测+竖排长章 e2e 覆盖，无竖排连排跨章 e2e。

## 断点记录（每次停下前更新）

- 状态：进行中（服务器 3，分支 fix/realbook-stale-anchor-route-20270102，基线 8c0799e）
- 下一步第一条命令：见 HANDOFF 顶部
- 未验证项：全部
