# 计划：网页阅读模式 M4（工程瘦身）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 方案：docs/网页阅读模式设计方案.md（M4 节）：拆阅读覆层组件 + useWebReading 组合式。

## 目标

把 4600 行的 Browse.vue 里网页阅读覆层拆成独立组件与组合式，状态单一真源；
拆分期间 `Browse.readingMode.ui.test.ts` 全绿（契约测试改为同时读组件源码），
纯文本渲染契约（禁 v-html）不破。

## 步骤

- [x] 1. M4.1 排版面板独立成组件：`src/renderer/pages/browse/WebReadingPanel.vue`
  （排版面板整块搬出，props: readerPrefs / webReading / readingPaged / readingColumns / ttsSleepMinutes；
  emits: setReaderPref / setPageLayout / setWebReading / setTtsSleepMinutes；CSS 一并搬）
  - 验：`npm run typecheck` 0；`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` 21 passed（2026-12-01）
- [x] 2. M4.2 标注抽屉独立成组件：`browse/WebReadingMarksDrawer.vue`
  （抽屉模板 + 未定位徽标 / 重新定位 / 导出按钮，props + emits）
  - 验：`npm run typecheck` 0；`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` 21 passed（2026-12-01）
- [x] 3. M4.3 目录面板独立成组件：`browse/WebReadingCatalog.vue`
  - 验：`npm run typecheck` 0；`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` 21 passed（2026-12-01；catalogIsCurrent 内联进组件，契约断言同步改）
- [x] 4. M4.4 AI 指南面板 + 选区工具条 + 书内搜索条独立成组件
  （browse/WebReadingAiGuide.vue / WebReadingSelectionPopup.vue / WebReadingFindBar.vue）
  - 验：typecheck 0；契约测试全绿
- [x] 5. M4.5 useWebReading 组合式：`src/renderer/pages/browse/useWebReading.ts`
  （阅读状态、连读、排版计算单一真源；Browse.vue 引用同一真源）
  - 验：`npm run typecheck` 0；`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` 21 passed；全量 2512 passed；build 通过（2026-12-01）
- [x] 6. 全量验证：typecheck 0；npm test 全绿；build 通过
  - 验：命令输出
- [x] 7. PR 并按仓库长期授权合并
  - 验：capy#28 已合并（2026-12-01，评审修复 f7669261）

## 不做（显式出范围）

- 不改纯文本渲染契约：正文只渲染纯文本，禁 v-html。
- 不动 Browse.vue 里非阅读覆层的部分（浏览页、下载、镜像、书架）。
- 不把共享类型/契约文件带进这次重构（types.ts / ipc-contract.md 不改）。

## 已知边界

- 契约测试 `browseSource()` 改为拼接 `pages/browse/` 组件源码，断言文本保持不变。
- 组件间通信走 props / emits，不引 provide/inject 全局单例（组合式只做状态真源）。
- 听书、自动滚动、连读的 DOM 交互（viewport 滚动、段落定位）留在 Browse.vue 主组件，
  组件只拿状态与回调，避免模板 ref 跨组件。

## 断点记录（每次停下前更新）

- 状态：M4 全部完成——capy#28 已合并（含评审修复：搜索条输入法组合期、AI 指南按钮样式）
- 下一步第一条命令：`git log --oneline -3` 复核合并结果
- 未验证项：无（真站点手测留待日常使用）
