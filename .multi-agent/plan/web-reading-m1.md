# 计划：网页阅读模式 M1（进出与连读修补）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 方案：`docs/网页阅读模式设计方案.md`（§6 已拍板）。

## 目标

读者在目录页点阅读模式能直达第一章；连读往上翻回得到上一章；窄窗口双栏自动回退单栏。

## 步骤

- [x] 1. M1.1 目录页直达第一章
      - 验：`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` → 13 条通过（12 旧 + 1 新）；
        `npm run typecheck` 0；`npm run build` 通过
- [x] 2. M1.2 连读向前续排
      - 验：`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` → 14 条通过（含 prepend 契约）；
        `npm run typecheck` 0；`npm run build` 通过
- [x] 3. M1.3 窄窗双栏回退
      - 验：`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` → 15 条通过（含回退契约）；
        `npm run typecheck` 0；`npm run build` 通过
- [x] 4. 全量验证：typecheck + test
      - 验：`npm test` → 238 文件 2497 条全绿；`npm run typecheck` 0
- [x] 5. PR 并按仓库长期授权合并
      - 验：#22 已合并（`gh pr view 22 --json state,mergeCommit` → MERGED + 63b5f1a3），Greptile 两轮评审的
        10 条 finding 全部修复或给出不修理由并 resolve，`gh pr checks 22` 全绿

## 不做（显式出范围）

- 不做正文落盘、不做网页侧跨章 AI。
- 不动本地阅读器；不重构 Browse.vue。

## 已知边界

- 双栏连读向前续排会把章界排到页中，靠锚定补位。
- 回退阈值 300px 是按 6vw 留白与常用窗口宽度估的可读下限。

## 断点记录（每次停下前更新）

- 状态：已完成——[#22](https://github.com/ygrhxrhf/xsxz/pull/22) 已合并，squash commit `63b5f1a3`；
  Greptile 两轮评审 10 条 finding 全部修复或给出不修理由并 resolve，必需检查全绿
- 下一步：M2 排版升级（方案 docs/网页阅读模式设计方案.md），真站点手测留给合并后走查
- 未验证项：真站点手测（目录页入口 / 连读回翻 / 窄窗回退）
