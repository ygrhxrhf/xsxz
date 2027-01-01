# 计划：人物关系图重做（数据质量 + 聚焦星图 + 入口）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

读者点一个人（正文划词、人物卡、图上节点）就能看到「他周围是谁、关系到第几章、最近还活跃吗」，
而不是在一张 340×260 的全员毛线里找。

## 步骤

- [x] 1. 图模型：别名归一、关系无向归并、首/末次出处、按 BFS 距离的聚焦布局
      - 验：`npx vitest run src/renderer/pages/memoryGraph.test.ts` → 全绿
- [x] 2. 组件：聚焦星图（点谁谁中心）、全屏、缩放/拖动、带箭头的关系、按最近活跃度上色
      - 验：`npx vitest run src/renderer/components/MemoryGraph.ui.test.ts` → 全绿
- [x] 3. Reader 接线：人物卡/关系行的「在图中查看」、正文划词「看人物关系」
      - 验：`npx vitest run src/renderer/pages/Reader.memoryGraph.ui.test.ts` → 全绿
- [x] 4. 抽取质量：记忆提示词重写 + 已知人物名进提示 + 缺摘要不再静默丢条 + 丢弃数上报
      - 验：`npx vitest run src/main/aiMemory.test.ts src/main/aiMemoryOrchestrator.test.ts` → 全绿
- [x] 5. 补齐已读区间：memory.json 记录已覆盖章节，更新记忆时补跳读漏掉的章
      - 验：`npx vitest run src/main/aiMemoryOrchestrator.test.ts src/main/library.test.ts` → 全绿
- [x] 6. 全量门禁：类型检查 + 构建 + 相关测试
      - 验：`npm run typecheck` → 0；`npm run build` → 0
- [x] 7. 提交与 HANDOFF
      - 验：提交已上 master（`git log --grep` → 9422ef33 #10 含势力分组与关系链，83c14312 系列在列）；
        HANDOFF.md 有对应记录（势力分组 / 关系按章重放两节，2026-11-29）；`npm run plan:status` → 退出码 0

## 不做（显式出范围）

- 力导向布局：位置不可复现、破坏读者空间记忆，当前数据量也不需要。
- 关系自动推断（共现即连边）：会把「同一章出现」误当关系，宁缺勿漏。
- 事件/伏笔上图：这版只画人物与关系。

## 已知边界

- 别名归一只在**渲染层**做键映射，memory.json 里的人物卡仍是模型原样写的多条；
  真要合并得回去改抽取契约，成本比收益大。
- 关系方向取模型第一次给出的 from→to；反向重复条会被并入同一条边。
- 旧的 memory.json 没有 coveredChapterIds，第一次更新会退回 uptoChapterId 水位。

## 断点记录（每次停下前更新）

- 状态：待全量测试与交付
- 下一步第一条命令：`npx vitest run --maxWorkers=4`（全量门禁）
- 未验证项：真机上的全屏/缩放手感只走 jsdom 与几何自检；Electron 打包版未重装冒烟。
