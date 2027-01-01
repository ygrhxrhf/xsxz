# 计划：目录跳章回到章节第一页

> 计划分层：历史归档

> 规则：勾选必须有命令证据；一步一个提交。工作区已有其他任务改动，本任务不触碰、不纳入提交。

## 目标

在目录中选择章节后，阅读器从该章第一页开始，而不是沿用上一章的页码或段落位置。

## 步骤

- [x] 1. 定位：确认 Reader.openChapter 的分页锚点回退和舞台 applyRestore 的零进度行为。
      - 验：阅读 `Reader.vue` 与 `RealBookStage.vue` 对应实现。
- [x] 2. 回归测试：覆盖显式清除旧锚点后回到第一页，并锁定换章不继承旧章节快照。
      - 验：`npx vitest run src/renderer/pages/RealBookStage.ui.test.ts src/renderer/pages/Reader.progress.contract.test.ts`
- [x] 3. 修复：只改 `src/renderer/pages/Reader.vue`、`src/renderer/pages/RealBookStage.vue` 与对应测试。
      - 验：`npm run typecheck`
- [x] 4. 回归：运行相关 UI / 合同测试及 renderer 测试。
      - 验：`npx vitest run src/renderer` → 104 文件 / 950 用例全绿
- [x] 5. 提交：`fix(reader): 目录跳章回到章节第一页`
      - 验：`git log --oneline -1` 且只包含本任务白名单文件。
- [x] 6. 收尾：更新 HANDOFF，运行计划状态。
      - 验：`npm run plan:status`。

## 不做

- 不碰 Browse.vue、Library.vue、styles.css 的既有工作区改动。
- 不改 IPC、共享类型或章节数据模型。

## 已知边界

- 真机 Electron 走查可能受当前环境影响；先以组件级回归和类型检查验收。

## 断点记录

- 状态：完成
- 下一步第一条命令：
- 未验证项：真实 Electron 手测（已在记录中，作为产品后续任务）。
