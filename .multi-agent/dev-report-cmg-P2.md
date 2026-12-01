# 开发报告：经典模式差距 P2（章内搜索命中计数与逐处导航）

日期：2026-12-01 · 分支：`capy/p2` · PR：capy#36（→ master，auto-merge squash 已挂） · 计划：`.multi-agent/plan/classic-mode-gaps.md` P2

## 结果

succeeded。

## 做了

1. 新模块 `readerSearchHits.ts`（纯函数、零 IPC）：`chapterMatches`（段+段内偏移枚举，大小写不敏感，与 searchInBook/正文高亮同口径）、`totalMatchCount`、`globalMatchOrdinal`（第 n / N 处）、`nextMatchFrom`（视口起点）、`stepInChapter`。
2. `Reader.vue`：命中状态机 `{ hitIndex, matchIndex }` + `chapterMatchList`；搜索完成自动落第一处；浮层「第 n / N 处（本章第 m 处）」+ 上一处/下一处按钮；Enter/Shift+Enter（页面焦点）；输入框 Enter = 搜索→下一处（`onSearchEnter`）；跨章步进（下一处落章首段起，上一处落章尾）；全书尽头提示；大章经 `waitForParagraph` 拉窗口。
3. 失效路径：改查询词、关抽屉、真实书籍模式。快捷键面板补一行说明。
4. `reader.css`：`.search-nav-bar` 浮层（对齐 `.reader-float-back` 的纸面语言）。

## 文件

`src/renderer/pages/readerSearchHits.ts`、`readerSearchHits.test.ts`、`Reader.searchHits.ui.test.ts`（均新增）；`Reader.vue`、`reader.css`（修改）

## 怎么验

- `npm run typecheck` → 0
- `npx vitest run src/renderer/pages/readerSearchHits.test.ts src/renderer/pages/Reader.searchHits.ui.test.ts` → 10 条过
- 全量 vitest → 2596 条过；`npm run build` → 0
- 真机：Ctrl+F 搜一个在多章出现的词 → 右上浮层出计数 → Enter 逐处走、跨章自动换章

## 风险

- 真实书籍模式命中导航未做（跳转走锚点，未启用浮层）；替换式查找未做。
- 手动跳章后导航态保留（章内列表按当前章就地重算），跨章手跳与导航步进混用时的落点以最后一次操作为准。
