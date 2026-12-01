# 开发报告：经典模式差距 P1（剩余阅读时间与进度文案修正）

日期：2026-12-01 · 分支：`capy/p1` · PR：capy#35（→ master，auto-merge squash 已挂） · 计划：`.multi-agent/plan/classic-mode-gaps.md` P1

## 结果

succeeded。

## 做了

1. `readerHelpers.ts` 新增三个纯函数：`charsPerMinuteFromStats`（近 30 天有效天折算个人速度，样本 <300 秒返回 null，夹紧 80–2000）、`remainingChapterMinutes`（null 回退 500 字/分钟）、`remainingChapterLabel`（读完 / <1 分钟 / 剩约 N 分钟三态文案）。
2. `Reader.vue`：`readingCpm` ref + `chapterRemainingChars` / `chapterRemainingLabel` computed；`loadReadingSpeed` 开书后取一次 `library.getReadingStats(30)`，带换书迟到结果核对；进度面板加 `data-reader-remaining` 行，`bookProgressDetail` 尾部追加同一文案。
3. 过期文案修正：全书进度算法早已是字数加权（`weightedBookRatio`），删除「（按章节估算）」「按章节估算」aria 文案，统一改「（按字数加权）」。
4. 契约：`Reader.progress.contract.test.ts` 新增断言锁文案与剩余行；`Reader.pagination.contract.test.ts` 的 `EXISTING_API_CHANNELS` 登记 `window.api.library.getReadingStats`。

## 文件

`src/renderer/pages/readerHelpers.ts`、`src/renderer/pages/readerHelpers.test.ts`、`src/renderer/pages/Reader.vue`、`src/renderer/pages/Reader.progress.contract.test.ts`、`src/renderer/pages/Reader.pagination.contract.test.ts`

## 怎么验

- `npm run typecheck` → 0
- `npx vitest run src/renderer/pages/readerHelpers.test.ts src/renderer/pages/Reader.progress.contract.test.ts src/renderer/pages/Reader.pagination.contract.test.ts` → 109 条过
- `npm run build` → 0
- 真机：打开已读过的书 → 进度面板出现「剩约 N 分钟」，读书过程中数字随进度缩短

## 风险

- 全量 vitest 中 `src/main/library.test.ts` 的「首次按章正文算字数…」在并发下偶发失败，单独跑通过；与本次改动无关（本次未触碰 src/main），留观。
- Electron 真机手测未做（等 PR 合并后走查），unit/契约已覆盖文案与公式。
