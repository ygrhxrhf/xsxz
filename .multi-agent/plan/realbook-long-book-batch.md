# 计划：真实书籍超长章分批窗口（竖排，第一批切片）

> 计划分层：历史归档

> 承接 `plan/realbook-long-book.md` 未完成的「实现分批加载／分页及跨批导航、定位恢复」。
> 本轮只做**竖排真实书籍单章内段落窗口**：把整章页表拆成 320 段的批，跨批用段落锚点无缝续读，
> 不动分块读取 IPC / 有限页缓存接线（后续批次见原计划）。Windows 真机验收不在本环境强求。
> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

超长章在竖排真实书籍里不再把整章段落一次性交给 `RealBookStage` 同步分页：
只喂当前批（约 320 段），翻到批尾自动前移、翻回批首自动后移，位置靠锚点保持；
小章与所有非竖排路径行为完全不变。

## 步骤

- [x] 1. 纯函数 `realBookBatchWindow.ts` + 单测：窗口边界、跟随前移、回翻后移、跳转、防振荡
      - 验：`npx vitest run src/renderer/pages/realBookBatchWindow.test.ts` → 11 项通过
- [x] 2. Reader 接线：超长竖排章判定、切片 props、批注按批过滤、恢复/跳转落位、锚点跟随、批首回翻、换章重置
      - 验：`npm run typecheck` 通过；`npx vitest run src/renderer/pages/` → 126 文件 / 1077 条全过；
        舞台闸门用例在 `RealBookStage.ui.test.ts`，Reader 接线契约在 `Reader.longBookBatch.contract.test.ts`
- [x] 3. 自动化回归：新增/扩展单测锁定分批窗口与 Reader 接线契约
      - 验：`npx vitest run src/renderer/pages/realBookBatchWindow.test.ts src/renderer/pages/RealBookStage.ui.test.ts src/renderer/pages/Reader.longBookBatch.contract.test.ts` → 3 文件 / 57 条全过
- [x] 4. 本地 Electron 实测（Linux Xvfb，软渲染即可）：长章可打开、批尾自动换批、锚点不丢、批注不炸
      - 验：`npm run build` 通过；`DISPLAY=:101 npm run e2e:realbook-long-book` → 通过 17 项，失败 0 项
        （只喂 320 段、页数 43 不随章长涨、批尾换批 `first 0→578`、批首换批 `578→330`、
        搜索跳章末 `first=580..899`、批尾即章末换章到第二章、无渲染进程异常）
- [x] 5. 更新 HANDOFF 与计划状态，提交 PR
      - 验：commit `130235e`（feat）、`78dce36`（test）；PR #75 `gh pr merge 75 --auto --squash`

## 不做（本轮范围外）

- 分块读取 IPC（`openChapterBody`）替换 `readChapter`：Reader 仍整章持有 `chapterBody`（AI/搜索/TTS 共用）
- 纯正文纸页流 + `VerticalPageCache` 接入 Stage（异步取页、未知总页数、章题/图片/批注支持）
- 横排书页模式的分批（水平 CSS 已有惰性分页器）
- Windows 真机字形/GPU 验收（本机不可验）

## 实现要点（踩过的坑）

- 换批靠「段落锚点回位」：Reader 改 `realBookBatchStart` 并抬 `realBookRestoreToken`，舞台重排后 `applyRestore` 落位。
- **父子更新顺序不定**：token 先到时舞台手里还是上一批段落，`applyRestore` 找不到锚点就会清 `pendingRestore`，
  下一次重排沿用旧页锚点（第 0 段）→ Reader 把窗口滑回第一批。舞台侧改为「锚点不在页表时最多等 3 次重排」，
  并且 `pendingRestore` 期间 `syncAnchor` 不上报。
- Reader 侧 `onRealBookAnchorUpdate` 的锚点跟随**只往前**（`followRealBookBatch(p, false)`），
  往回迁窗只由用户动作触发（批首回翻、跳转、批注落位），彻底断掉反馈环。
- 分批时页码范围只报当前页：头部 `realBookPageLabel` 与工具栏 `pageLabel` 一致。
- e2e 竖排正文层是 `.rb-vertical-source-run[data-source-paragraph]`（不是横排的 `.real-book-text-para`）。
- 软渲染下换批后纸面纹理约 10 秒才出字（DOM 正文层与页码即时正确），不是功能 bug。

## 断点记录

- 状态：全部步骤完成，e2e 17/17；PR #75 已 squash 合并（master `621b6ed`）
- 下一步第一条命令：`npm run plan:status`（其余未勾项属其他历史计划，非本任务范围）
- 未验证项：Windows 真机 GPU 下的纹理上传时序与拖页延迟；分批换批后开页奇偶观感
