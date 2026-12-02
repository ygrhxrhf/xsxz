# 开发报告：经典模式差距 P4 后续——四项排版偏好接入书页翻页视图

日期：2026-12-02　分支：`capy/p4b` → PR capy#39（master）　状态：已提交待评审

## 背景与决策

capy#38（P4 主体）已合并，页边距 / 文字间距 / 自定义背景 / 自定义字体只接入了滚动视图与设置面板；书页翻页视图（经典模式「屏幕翻页」实际渲染的 `RealBookStage` variant sheet 分支）没有接这四项偏好。Greptile 对此出过 finding，用户决策：保持 Greptile 5/5 门槛，先把偏好接入书页视图再让 P4 后续通过评审。真实书籍（WebGL 参考引擎）刻意不接：`isRealBook` 分支传中性值（letterSpacing 0，其余 undefined），不动 `referenceBook/` 量测引擎。

## 改动明细

### `src/renderer/pages/Reader.vue`

- RealBookStage 新增传参：`:letter-spacing="isRealBook ? 0 : letterSpacing"`、`:page-margin="isRealBook ? undefined : pageMargin"`、`:custom-font-name="isRealBook ? undefined : customFontName"`。
- `:font-family` 书页分支改传新 computed `sheetFontFamilyStack`：自定义字体启用时把 `'spbf-custom', ` 前插到既有字体栈，真实书籍分支维持 `realBookFontFamilyStack` 不变。

### `src/renderer/pages/RealBookStage.vue`

- 新 props：`letterSpacing?: number`（默认 0）、`pageMargin?: 'narrow' | 'normal' | 'wide'`、`customFontName?: string`。
- 字距（量测/渲染像素一致性红线：两处必须同距，否则断行错位、整章漂页）：
  - `measureStyle` 加 `letterSpacing`（离屏量测容器）；
  - `stageStyle` 加 CSS 变量 `--rb-letter-spacing`；
  - `.real-book-para` 加 `letter-spacing: var(--rb-letter-spacing, 0px)`（渲染侧）。
- 页边距：sheet 分支 `paddingX` 在既有比例留白（`sheetWidth * 0.06`，原钳 28–76）上按档位偏移——窄 −12、宽 +18，钳位放宽到 16–104。
- 自定义字体：
  - `ensureBookFont` 在 `props.customFontName` 存在时追加 `fonts.load('18px "spbf-custom"', sample)`（与既有 1.5s 超时竞速、同一 try/catch）；漏等会让首屏页表按回退字体量、字体就位后整体跳页。
  - 换字体重排 watcher 从 `[props.fontFamily, layoutFontSize.value]` 扩为 `[props.fontFamily, props.customFontName, layoutFontSize.value]`。
- 自定义背景：`.rb-sheet` 在 `background: var(--reader-paper, #fff)` 简写之后补 `background-image: var(--reader-bg-image, none); background-size: cover; background-position: center;`——写在简写之前会被清掉。纯色背景经既有 `--reader-paper` 变量、图片背景经 `--reader-bg-image` 变量自然流到书页，Reader 侧无需新变量。

## 验证

- `npm run typecheck`：退出 0。
- 全量 `npx vitest run`：243 文件 / 2605 条全绿（与合并 capy#38 后的基线一致）。
- `npm run build`：退出 0。

## 记录与断点

- 计划文件 `.multi-agent/plan/classic-mode-gaps.md`：追加「P4 开发记录」两条（capy#38 主体 + 本轮）；勾 P4.1/P4.6，顺带补勾 P1.4/P2.4（各自 PR 此前已合并）。
- `HANDOFF.md` 顶部新增本轮小节；断点记录同步更新。
- 本报告：`.multi-agent/dev-report-cmg-P4.md`。

## 评审修复（同日第二轮推送 f683d6f1，重审 5/5）

Greptile 首审 3/5，两条 P1 finding 成立并修复：

1. **书页偏好改了不重排**：`letterSpacing` / `pageMargin` 未进调用 `updateLayout()` + `rebuildPages()` 的排版 watcher 依赖表——改字距不重测断行（文字可能被推出裁切线）、改边距 padding 不变。已把两个 prop 加入依赖表。
2. **自定义字体竞态**：Reader 侧先 `await face.load()` 再 `document.fonts.add(face)`，stage 侧 `ensureBookFont` 对尚未注册的字面发起的 `document.fonts.load('18px "spbf-custom"')` 立即空解析——首屏按回退字体量页表，且字体后到不触发 `loadingdone`，页边界停留错误。改为 Reader 在注册完成 / 撤下 / 加载失败三个出口自增 `customFontReady` 序号（`ref(0)`），作为新 prop 传入 stage；stage 字体重排 watcher 依赖加入 `props.customFontReady`，信号到达后重新等分片再重排。stage 侧的 `fonts.load` 调用保留（注册后它真正等到字面加载）。

验证：typecheck 0；全量 243 文件 / 2605 条全绿；build 0。两条评审线程已回复处置并 resolve；Greptile 重审 5/5，capy#39 auto-merge squash 合并（8321e586）。

## 未验证项 / 风险

- Electron 真机手测未做（累积：P1 剩余时间行、P2 命中导航、P4 四项排版扩展在滚动 + 书页两视图、浅/深主题）。
- WebGL 真实书籍分支刻意中性化是否被 Greptile 接受未验证，以复审结果为准。
- 字距档在大字号的断行一致性只有单测与既有契约兜底，未真机目验。
