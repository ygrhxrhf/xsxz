# 计划：2026-12-28 产品体检剩余项

> 承接 PR #77（书库可靠性、导入与同步基础）。本计划只收口 2026-12-28 体检里尚未完成的部分。
> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

把 2026-12-28 产品体检剩余项做成可验收的产品行为：书库默认不因悬停泄露全书剧情；AI 自动任务有全库总额度、图片张数上限和一键暂停；同步拉取先预览差异再应用；追更收件箱能定位待读新章与异常；CI 覆盖多页下载、同名追更、备份验证。

## 步骤

- [x] 1. 书库悬停概览防剧透：网格卡片悬停只显示无剧透简介；全书概览改为明确点击后打开，去掉 220ms 悬停直接展示 `overview.text`。补 `Library.ui.contract.test.ts` / `Library.recentWeb.ui.test.ts`。
      - 验：`npx vitest run src/renderer/pages/Library.ui.contract.test.ts src/renderer/pages/Library.recentWeb.ui.test.ts` → 全过，且源码不再有 `showHoverOverview(...overview?.text...)`。
- [x] 2. AI 自动任务硬上限与一键暂停：新增设置项（全库每月自动任务 token 上限、每月图片张数上限、自动任务暂停开关），主进程在自动概览 / 自动整理 / 自动语义索引 / 自动封面生成前统一门禁，设置页提供开关与输入，超限或暂停时给出明确提示。补 `src/main/aiMonthlyBudget.test.ts`、`src/main/coverImage.test.ts`、`src/main/settings.test.ts`。
      - 验：`npx vitest run src/main/aiMonthlyBudget.test.ts src/main/coverImage.test.ts src/main/settings.test.ts src/main/ipc/aiIpc.test.ts src/main/bookOverview.test.ts src/main/aiReadingFollow.test.ts` → 全过。
- [x] 3. 同步拉取先预览差异再应用：`sync.run` 不再直接写回，分出预览（差异项、冲突/失败原因）与确认应用两步；SyncPanel 展示差异并逐项报告结果，失败保留重试入口。补 `src/main/syncCloud.test.ts`、`src/main/syncReading.test.ts`、`src/renderer/components/SyncPanel.ui.test.ts`。
      - 验：`npx vitest run src/main/syncCloud.test.ts src/main/syncReading.test.ts src/main/ruleMarket.test.ts src/renderer/components/SyncPanel.ui.test.ts` → 全过。
- [x] 4. 追更收件箱：书库展示按书的新增/待读/异常汇总，点击跳到首章未读新章；支持单书暂停追更与忽略指定番外。补 `src/main/library.test.ts` 与 `src/renderer/pages/Library*.test.ts`。
      - 验：`npx vitest run src/main/library.test.ts src/renderer/pages/Library.ui.contract.test.ts src/renderer/pages/Library.recentWeb.ui.test.ts` → 全过。
- [x] 5. CI 回归：把两页八章、同名追更、备份验证三条真实流程纳入 `e2e:ci` 或独立必跑脚本，并在 `.github/workflows/ci.yml` 中执行。
      - 验：`node scripts/product-review-e2e.mjs` → 全过；CI 配置包含该命令。
- [x] 6. 全量收尾：`npm run typecheck`、`npm test -- --maxWorkers=2`、`npm run lint`、`npm run build`、`npm run format:changed`、`npm run plan:status` 全过；开 PR 并挂自动合并。
      - 验：`npm run plan:status` 退出码 0；PR CI 必需检查 `test` / `hold-labels` 通过。

## 不做（显式出范围）

- 不补 Windows 真机 GPU / 字体性能测量；无 Windows 机器。
- 不引入新 native 模块、向量库或外部服务。
- 不改仓库分支保护规则。

## 已知边界

- 图片生成无法从响应精确取得实际费用，张数上限按已发出的图片请求计数；聊天 token 继续按服务商回报计数。
- 追更收件箱只处理已入库下载书，导入 TXT/EPUB 不参与追更。
- 同步不做删除墓碑（沿用 PR #77 已知边界）。

## 断点记录

- 状态：全部 6 项完成。第 1 项：`Library.ui.contract.test.ts` + `Library.recentWeb.ui.test.ts` 19 项通过。第 2 项：`autoTaskBudget.test.ts` 3 项、`settings.test.ts` / `aiMonthlyBudget.test.ts` / `autoTaskBudget.test.ts` 81 项、`coverImage.test.ts` 14 项、`bookOverview.test.ts` + `aiReadingFollow.test.ts` 27 项、`semanticSearch.test.ts` 7 项通过。第 3 项：`ruleMarket.test.ts` 45 项、`SyncPanel.ui.test.ts` 12 项、三份 IPC 契约测试 12 项、`syncCloud.test.ts` + `syncReading.test.ts` 通过。第 4 项：`library.test.ts` + `download.test.ts` + `autoUpdateCheck.test.ts` + 契约与 Library UI 共 7 文件 186 项通过。第 5 项：`npm run e2e:product-review` 11 项真实 Electron 回归全过；`package.json` 的 `e2e:ci` 已串联该脚本。第 6 项：`npm run typecheck` 通过；`npm test -- --maxWorkers=2` 296 文件 / 2978 项全过；`npm run lint` 无 error（仅存量 warning）；`npm run build` 通过；`npm run format:changed` 通过；`DISPLAY=:101 npm run e2e:ci` 启动烟囱 11/11 + 产品体检回归 11/11。
- 下一步第一条命令：`npx vitest run src/renderer/pages/Library.ui.contract.test.ts src/renderer/pages/Library.recentWeb.ui.test.ts`
- 未验证项：Windows 真机；真实模型账单；真实小说站。
