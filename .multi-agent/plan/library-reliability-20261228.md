# 计划：小说浏览器可靠性与日常阅读

> 计划分层：历史归档

## 目标

按 2026-12-28 产品评估的顺序，保护已入库内容，修复漏章、顺序与备份，再推进书库、导入、阅读和 AI / 同步体验。基线 fcdfcc5。使用独立工作树，不覆盖主工作树正在开发的长章分批方案。

## 步骤

- [x] 1. 同名与插章。验：`npx vitest run src/main/library.test.ts src/main/download.test.ts` → 原 ID、文件、正文保留，插章顺序正确。
- [x] 2. 分页目录与完整性提示。验：`npx vitest run src/main/download.test.ts src/main/extract.pager.test.ts` → 预览、追更、补章一致，可发现续页异常。
- [x] 3. 可恢复备份。验：`npx vitest run src/main/backup.test.ts src/main/autoBackup.test.ts` → 有缺损时不报告成功、不轮换。
- [x] 4. 书库核对与修复。验：`npx vitest run src/main/quality.test.ts src/renderer/pages/Library` 及新增定向用例 → 缺文件、异常章节可定位和修复。
- [x] 5. 书库、导入与长书阅读体验。验：`npx vitest run src/main/import src/renderer/pages/Library src/renderer/pages/Reader --maxWorkers=2` 及新增定向用例 → 核对目录、分章与交互。
- [x] 6. AI 阅读与同步。验：`npx vitest run src/main/syncCloud src/main/aiMonthlyBudget src/renderer/pages/Library --maxWorkers=2` 及新增定向用例 → 确认剧透边界、使用量与同步回写。
- [x] 7. 集成验证与交接。验：`npm run typecheck && npm test -- --maxWorkers=2 && npm run lint && npm run build`、`xvfb-run -a npm run e2e:ci`、两页八章 Electron、`git diff --check`、`npm run plan:status` → 记录结果和基线差异。

## 边界与断点

不触碰用户书库、真实付费服务、分支保护和其他开发者未提交代码。先跑定向复现，再分步记录实测和待验证项。下一条命令为 `git status --short --branch`。

- 1. 原先同名追更、改址和插章三个测试均失败。修复后 library、download、extract、libraryCard 共 240 项通过。

- 2. 分页新用例先红，修复后 165 项通过。npm run build 后 xvfb-run -a node .multi-agent/tmp/two-page.mjs 两项通过，预览与入库均为 8 章，检查更新再次请求第二页。

- 3. 自动备份的缺文件和损坏 JSON 两例先红；修复后 backup、autoBackup、libraryMigration 共 27 项通过。临时包按恢复规则校验并检查 CRC，失败不轮换。

- 4. 质量、下载、IPC 契约及 Library 相关 137 项通过，导入书检查入口与质量检查定向 45 项通过。在线核对需手动点击，默认只读本机。

- 5. 批量导入 TXT / EPUB / 文件夹：新增 LibraryImport 面板（多选、文件夹递归收集、逐本预览编码 / 章数 / 前 12 章目录 / 400 字样本、TXT 指定编码与整本一章、已在书库自动排除、本次跳过 AI、可停止后续）。`importTxt` / `importEpub` 支持 previewOnly（不建书、不落图片、不调 AI）、expectedId 校验文件未变更、existing 区分重复导入；主进程 IPC 在 preview / existing / skipAi 时不再触发概览与封面。定向新增 14 项（dialog 4、import IPC 7、LibraryImport UI 3），计划指定 suites 566 项通过；typecheck、format:changed 通过，lint 仅有存量 warning。Electron 手测留到第 7 步 build 后一起做。

- 6a. 云同步先修基础（第 6 步其余未动）：去掉占位默认端点，`sync.signIn` 要求用户自己的 http(s) 端点，旧 `sync.spbf.app` 视为未配置；主进程接上 `applyRemoteSettings`（与设置页同一 `updateSettings` 路径 + 概览/阅读跟随/代理联动）；云端设置按白名单过滤，写回设置或任一规则失败时 `sync.run` 返回失败而不是成功；书库恢复期间拒绝同步。同步/规则/面板/契约定向 84 项通过，第 6 步计划 suites 71 项通过，typecheck、lint、format:changed 通过。阅读进度、书签、批注仍默认不同步，是否开启等用户确认。

- 6b. 用户选 C（进度+书签+批注全部开启）。新增 `Settings.sync = { progress, bookmarks, annotations }`（缺省三项都开，本机隐私开关不进同步包）；`SyncBundle` 增加可选 `progress` / `webProgress` / `annotations` / `webAnnotations`，云端回包逐条校验并按范围过滤；按 `updatedAt`（旧数据回退 `createdAt`）取新合并；`Annotation` / `WebAnnotation` 增加可选 `updatedAt`；主进程 `syncReading.ts` 收集本地数据并把云端拉回的写入 `book.json` 进度（保留原时间戳）、`annotations.json`、`web-annotations.json`、`browse-state.json`，只写本机已有的书与章，写盘失败并入 `sync.run` 失败提示；SyncPanel 增加三个范围开关（保存失败回滚）；更新 IPC 契约、磁盘 schema、需求说明、能力清单。已知边界：不做删除墓碑，一端删除的标注在另一端下次同步会再出现。定向新增：syncCloud 6、syncReading 6、ruleMarket 4、settings 2、SyncPanel 2；同步相关 191 项通过，第 6 步计划 suites 76 项通过，typecheck、lint、format:changed 通过。

- 7. 分支已 rebase 到 `origin/master`（`d06c636`，9 个提交无冲突）；`npm run typecheck` 通过；`npm test -- --maxWorkers=2` 290 文件 / 2928 项全过；`npm run lint` 无 error（仅存量 warning）；`npm run build` 通过；`DISPLAY=:101 node .multi-agent/tmp/two-page.mjs` 2/2 通过（预览 8 章、入库 8 章、追更再次核对第二页）；`DISPLAY=:101 npm run e2e:ci` 11/11 通过；`git diff --check` 通过。
