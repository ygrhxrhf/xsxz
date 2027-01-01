# 计划：导图改造成「前情回顾」

> 计划分层：历史归档

> 按用户 2026-12-11 决定执行方案 A：章级 AI 导图改为后台顺手生成，新增跨章「前情回顾」聚合视图。
> 背景约束：`mindmap-plot-outline.md` 已把章级 AI 导图升级为剧情梳理（逐字锚点核对）；本任务只做跨章聚合，不改提示词、不动 IPC 契约。

## 目标

读者打开抽屉「导图」能切到「前情回顾」：最近若干章的已缓存 AI 导图聚成一棵跨章回顾树，点任意剧情节点跳回原文（跨章自动换章）；读完一章后（如用户开启开关）顺手在后台为该章生成导图，攒出回顾素材。

## 步骤

- [x] 1. 调查：现有章级导图/前情/追剧链路已摸清——章级导图数据走 `ai.getMindmap/generateMindmap`（无新 IPC 需求）；跨章跳转沿用 `jumpToAnnotation`/`jumpToHit` 的 pendingScrollPara + pendingRealBookAnchor 模式；章末判定点在 Reader.vue `finishedReported` watch。
      - 验：本文件「方案要点」与上文引用 → 结论落到文件。
- [x] 2. readerMindmap.ts 扩展：MindmapNode/MindmapAnchor 增加可选 `chapterId`；导出 `prepareMindmapTree`（默认展开层级 + 节点预算，供回顾树复用）。
      - 验：`npx vitest run src/renderer/pages/readerMindmap.test.ts`
- [x] 3. 新建 readerMindmapRecap.ts：`RECAP_CHAPTER_LIMIT`、`buildRecapTree(entries)`（缓存章的 AI 分支按章挂载、缺失章占位、纯函数无 Vue/IPC）；`createAutoMindmapQueue`（单飞 + 已试集合，供章末钩子用）。
      - 验：`npx vitest run src/renderer/pages/readerMindmapRecap.test.ts`
- [x] 4. ReaderMindmap.vue：`recap` prop——回顾提示文案、未生成占位节点样式、`select` 事件允许 null anchor（占位章点击用于现场生成）。
      - 验：`npx vitest run src/renderer/components/ReaderMindmap.ui.test.ts`
- [x] 5. Reader.vue 接线：导图页签内「本章 / 前情回顾」切换、回顾数据按需加载（最近 ≤10 章）、跨章跳转、占位点击生成、章末自动生成开关（localStorage，默认关，开时章末后台补当前章缓存）。
      - 验：`npx vitest run src/renderer/pages/Reader.mindmap.ui.test.ts`
- [x] 6. 文档：docs/renderer-local-state.md 登记新键；storageKeys.ts 加 `spbf.mindmap.autoGenerate`。
      - 验：`npx vitest run src/renderer/components/ReaderMindmap.ui.test.ts src/renderer/pages/Reader.mindmap.ui.test.ts`
- [x] 7. 全量回归：typecheck + 全部单测 + build。
      - 验：`npm run typecheck && npm test && npm run build`
- [x] 8. 交付：每步一提交，PR 开向 master 并挂 auto-merge squash；HANDOFF 记录。
      - 验：`git log --oneline -5` + PR 链接。

## 不做（显式出范围）

- 不改 shared/types、preload、IPC 契约（聚合全部在渲染进程用现有 IPC 完成）。
- 不动 AI 提示词与章级缓存格式；不迁移旧缓存。
- 不做批量一键补齐全本；只做占位单章现场生成（避免一次烧掉用户额度）。
- 不动 `aiReadingFollow`（自动追剧）与 storySoFar；「前情文字」与「导图回顾」是两套并存呈现。

## 已知边界

- 前情回顾只含「读完的章」之前的部分（不再剧透当前章）；导图本身覆盖整章，若第 N 章未读完仍不生成。
- 自动生成默认关：花的是用户自己的 API Key，开关与成本提示放在导图抽屉里。
- 回顾树每次进入按需重算（≤10 次 getMindmap 读盘），不落新缓存文件。
- plan:status 全绿还受仓库里其他历史计划中未勾项影响，不在本任务范围内清账。

## 断点记录（每次停下前更新）

- 状态：已交付（xsxz#70 squash 合入 master）
- 下一步第一条命令：`git checkout -b capy/mindmap-recap`
- 未验证项：真机手测（章末自动生成触发、真实书籍跨章落页）
