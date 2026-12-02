# 开发报告：经典模式差距 P5——标注导出 Markdown 与金句卡片

日期：2026-12-02　分支：`capy/p5` → PR capy#43（master，已合并 95ec72e7）　状态：已完成

## 设计定稿（与计划的差异）

计划预估「P5 零新 IPC」。实现时确认有两处绕不开，都按契约补丁处理（本 jam 主 Agent 兼任协调者，字段级变更记录在案）：

1. 书级标注导出要在主进程读 `book.json`（章节标题与顺序）与标注数据再落盘，新增 `annotations.exportMarkdown({ bookId, destDir })`。目录仍由既有 `dialog.openDirectory` 选择，与网页标注导出同一路径。
2. 金句卡片要弹**保存对话框**写 PNG，而 `openDirectory` 只能选目录，新增 `dialog.saveImage({ dataUrl, defaultName })`：只接受 `data:image/png;base64,`，其它格式返回中文错误；用户取消返回 `{ ok: false, canceled: true }`。

## 实现

### Markdown 导出

- `src/shared/marksExport.ts`（纯函数，零 IO）：`formatBookMarksMarkdown({ bookTitle, author, chapters, annotations, exportedAt })`
  - 分组：按目录顺序（`chapters`）；不在目录里的章节排最后并按 id 兜底排序。
  - 组内：先按 `createdAt`，同一时间按起始坐标。
  - 头部：书名、作者、导出时间、`共 N 条（划线 X / 书签 Y，其中 Z 条带批注），覆盖 K 章`。
  - 每条：划线写 `「摘录」（时间）`，书签写 `书签（时间）`；备注与 `#tag` 各自缩进成行，空备注/空标签不写空行。
  - 清洗：摘录压成一行、超 200 字截断补省略号；`\ * _ \` [ ] < >` 全部反斜杠转义，读者原文不会破坏文档结构。
- 主进程 `src/main/ipc/annotationsIpc.ts`：`getBook` + `listAnnotations`，无标注直接返回中文错误（不写空文件）；文件名 `<书名>-标注-<时间戳>.md`，书名清掉 Windows 非法字符并截断 40 字；`mkdir -p` + `atomicWriteText`。

### 金句卡片

- `src/renderer/pages/quoteCard.ts`：
  - `wrapQuoteLines(text, fontSize, maxWidth)`：CJK 全宽 / 西文半宽估算宽度（排版与出图共用同一套估算，行数永远一致），保留原文换行为强制断行。
  - `layoutQuoteCard(input)`：竖版 1080×1440（可传尺寸），页边距 9%，正文 12 行上限、超出末行加省略号；页脚书名行 `《书名》 · 作者` 与章节行，超宽同样按估算截断。
  - `drawQuoteCard(ctx, layout)`：纸色铺底 → 左上低透明度大引号 → 正文 → 半透明页脚。
  - `renderQuoteCardPng(input)`：`document.createElement('canvas')` 出 PNG data URL；无 2d 上下文或 jsdom 返回 `null`。
- 配色跟随 `READER_THEME_COLORS[theme]`，夜间主题导出的就是深色卡片。

### 入口

- `readerSelection.ts`：动作表新增 `card`「生成金句卡片」与图标；`Reader.vue` 的 `runSelectionAction` 分发到 `exportQuoteCard()`（保存成功自动收起划词浮层）。
- 标记抽屉新增「导出标注（Markdown）」按钮，无标记时禁用。

## 契约与清单同步

- `src/preload/index.ts`：`dialog.saveImage`、`annotations.exportMarkdown`。
- `docs/ipc-contract.md`：两个频道行 + 说明段 + `preload 白名单形状`代码块。
- `src/shared/agentCapabilities.ts`：`dialog.saveImage`（`exposed: false`，归入原生对话框）、`annotations.exportMarkdown`（read / disk）；`docs/agent-integration-design.md` §4 表与不暴露清单同步，隐藏频道数 8 → 9。
- `src/renderer/pages/Reader.pagination.contract.test.ts`：白名单登记 `window.api.dialog.openDirectory` / `dialog.saveImage` / `annotations.exportMarkdown`。

## 测试

- `src/shared/marksExport.test.ts` 7 条：目录顺序与未知章节兜底、空备注/标签不写行、换行压平、标题缺失回退、Markdown 转义、头部统计与时间排序、超长摘录截断。
- `src/renderer/pages/quoteCard.test.ts` 7 条：折行宽度、强制换行、12 行截断省略号、空值兜底、书名超宽截断、绘制顺序（先铺底再写字）与正文/页脚落笔。
- `src/renderer/pages/Reader.marksExport.ui.test.ts` 3 条：真挂载点击「导出标注」→ 目录标题 → `exportMarkdown(bookId, dest)` 且出成功文案；空标记时按钮禁用；划词 `card` 分发与 `saveImage` 接线（源码断言）。

## 验证

- `npm run typecheck` 0
- `src/preload/ipcContract.test.ts`、`src/main/agentCapabilities.contract.test.ts` 全过（频道三处一致）
- 全量 `npx vitest run` 全绿
- `npm run build` 0

## 评审修复（f2d85033 + 8f4c0c4，重审通过后合并 95ec72e7）

1. **CI test 失败（自身断言）**：截断用例把导出时间写死成北京时间，CI 跑 UTC 不匹配 → 改为只校验 `…」（YYYY-MM-DD HH:mm）` 形状。
2. **截断额度被转义吞掉**：`excerptLine` 先转义再按字符截，150 个 `*` 变成 300 字符会被误裁，`slice` 还可能切断代理对 → 改为先 `[...flat]` 按 Unicode 截原文，再整体转义。
3. **卡片正文压页脚**：正文写死 12 行，长句最后一行与书名/章节重叠 → 改为先算 `footerTop`，反推可排行数（上限仍 12）。
4. **导出频道漏写确认**：`annotations.exportMarkdown` 登记为 read/none，但它写盘 → 改为 write/dry-run，与 `webAnnotations.exportAll` 一致。

验证（终版）：typecheck 0；全量 247 文件 / 2627 条全绿；build 0；3 条线程处置并 resolve。

## 未验证项 / 风险

- Electron 真机视觉验证（导出的 Markdown 实际内容、卡片浅/深色样图）未做，随 P1/P2/P4/P4.5 累积手测一并补。
- 卡片正文最多 12 行，长段不翻页成多张。
- 卡片字体依赖系统 Songti / 苹方回退，未打包字体（与阅读正文同口径）。
