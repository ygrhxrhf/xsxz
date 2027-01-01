# 计划：经典模式对齐成熟产品（差距分析后的完整实现）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。
> 依据：本仓库 2026-12-01 对经典模式与成熟产品（微信读书 / 起点读书 / 掌阅 / 静读天下 / Kindle / Legado）的差距分析，证据均核对过当前代码。

## 目标

经典阅读模式（连续滚动 / 屏幕翻页）补齐与成熟产品的核心手感差距：进度更准、搜索能用、翻页不切行、排版更自由、标注能导出、有阅读节奏辅助、听书有角色感——全部在「正文纯文本、无 native 模块」红线内完成。

## 背景与证据（差距清单，均已核对代码）

| # | 差距 | 证据 | 成熟产品基准 |
|---|------|------|------------|
| G1 | 全书进度按章节等权估算，失真 | `Reader.vue` `bookPercent` 注释「按章节估算」；`readerHelpers.approximateBookRatio` | 微信读书/掌阅按字数加权 |
| G2 | 无「本章剩余阅读时间」 | Reader 无相关计算 | 起点读书章节剩余时间 |
| G3 | 全书搜索只有章级命中+首个摘录，无章内命中导航、无全文高亮 | `src/main/search.ts` 每章 `count + excerpt`；点击只跳首命中段 | 浏览器 Ctrl+F / 微信读书逐命中翻查 |
| G4 | ~~翻屏切行~~ **已由现有书页模式覆盖（2026-12-01 复核撤销）** | P3 开工复核：经典「屏幕翻页」实际渲染书页 stage（`pagedView` = classic+screen → `RealBookStage` variant sheet，`realBookPager` 真分页不切行）；滚动容器翻屏分支只对遗留持久化 `bookView='sheet'` 可达。原分析把 Browse 覆层的量化翻屏误记成本地阅读器 | （无需实现） |
| G5 | 无页边距档位、无文字间距、无自定义背景、字体只有内置四族不可导入 | `ReaderPrefs`（`types.ts`）无这些字段；网页覆层反而有 `pageMargin` | 静读天下/Legado 任意 ttf、自定义背景 |
| G6 | 标注不能导出、无金句卡片 | Reader.vue 无导出/分享路径（网页侧 M3.2b 已有导出先例可复用） | Kindle clippings、微信读书笔记导出 |
| G7 | 无定时自动夜间、无久坐/护眼提醒 | 全项目搜「定时」只命中 TTS 定时停止 | 成熟产品标配 |
| G8 | 听书整段平读：无对白分角色、无媒体键/离开阅读页的控制 | TTS 面板只有音色/语速/定时/续听 | 起点读书/微信读书 AI 朗读分角色 |

## 可行性复核（2026-12-01 开工前，逐条对过代码）

复核发现计划与现状有三处不符，已修正对应阶段：

1. **P1 的字数加权已经实现了**：`weightedBookProgress`（Reader.vue:2764）就是字数加权比例（已读章之和 + 当前章已读比例 × 当前章字数），统计缺失时回落 `approximateBookRatio`——分析时看到"（按章节估算）"文案是**过期标签**，不是过期算法。P1 收窄为：修正过期文案（进度面板 Reader.vue:4973、真实书籍 aria-label 4979）+ 新增剩余阅读时间。
2. **P2 的章内命中高亮也已经存在**：搜索时正文经 `decorateTextWithNotes(text, q, …)`（Reader.vue:1323）逐段高亮命中。P2 收窄为：命中计数「第 n / N 处」、上一处/下一处导航、跨章命中串联（章级命中列表点击后章内可续翻）。
3. **P5 零新 IPC**：`dialog.openDirectory` 已在白名单且有先例（Browse.vue:1222 网页标注导出），Markdown 导出与金句卡片保存都走目录选择，不需要保存对话框新频道。

补充确认：剩余阅读时间的"个人速度"数据源是 `window.api.library.getReadingStats`（preload:203 → `reading-stats.json` 按天 seconds+chars），近 N 天 Σchars/Σseconds 即个人每分钟字数，无数据回退默认值——不需要新埋点。`collectParagraphSpans`（Reader.vue:2331）、`READER_THEMES` 白名单（settings.ts:53）等其余假设全部核实成立。

## 总体顺序与依赖

P1 → P2 → P3 → P4 → P4.5 → P5 → P6 → P7。P1/P2/P3 互不依赖、纯渲染层；P4/P4.5/P6 需要共享类型补丁（协调者职责）；P5 可能要新 IPC；P7 最重，放最后且标「可选」；P4.5（微信读书风格外观包）依赖 P4 的页边距/字体导入先落地。每个 P 独立成 PR、独立合并，合并后下一阶段开工前先 rebase。

## 阶段

### P1 进度量级收尾：过期文案修正 + 剩余阅读时间（G2；G1 已实现，见可行性复核）

- [x] 1. 设计：剩余时间 = 当前章剩余字数（`currentChapterChars × (1 − positionRatio)`）÷ 个人速度；速度 = `getReadingStats` 近 30 天 Σchars/Σseconds（每分钟，只统计有效天），无有效数据回退 500 字/分钟；结果 <1 分钟显示「剩不到 1 分钟」，读完显示「本章已读完」。显示位置：进度面板一行 + `bookProgressDetail` 尾部（定稿见 P1 开发记录）
      - 验：公式与文案写入本文件 P1 开发记录
- [x] 2. 实现：`readerHelpers.ts` 新增 `charsPerMinuteFromStats` / `remainingChapterMinutes` / `remainingChapterLabel` 纯函数（无 window.api，符合 helpers 契约）；`Reader.vue` 进度面板接入（getReadingStats 打开书后懒取一次，换书迟到结果不覆盖），过期「按章节估算」文案全部改为「（按字数加权）」
      - 验：`npm run typecheck` → 0 错误
- [x] 3. 测试：helper 单测 8 条（有效折算、脏数据跳过、样本不足 null、夹紧、回退、边界文案）；`Reader.progress.contract.test.ts` 新增断言（`data-reader-remaining`、`chapterRemainingLabel`、禁止「按章节估算」回潮）；`Reader.pagination.contract.test.ts` 白名单登记 `window.api.library.getReadingStats`
      - 验：`npx vitest run`（三文件）→ 109 条全过；全量 2585 条仅 1 条 main 侧统计测试并发偶发、单独跑通过（与本次无关）；`npm run build` → 0
- [x] 4. 提交 + PR：`feat(reader): 个人速度的剩余阅读时间与进度文案修正` → capy/p1 → master，auto-merge squash 已挂（合并后勾此项）
      - 验：capy#35 必需检查全绿且自动合并落地

### P2 章内搜索命中导航（G3 收窄：高亮已存在，见可行性复核）

原料已在：`src/shared/paragraphSearch.ts`（`segmentParagraphText`/`paragraphRanges`）；正文搜索高亮已由 `decorateTextWithNotes(text, q, …)`（Reader.vue:1323）覆盖。缺的只有导航。

- [x] 1. 设计：渲染端用 `chapterMatches` 在当前章正文里枚举全部命中（段 + 段内偏移）；命中状态机 `{ hitIndex, matchIndex }` 挂在 `searchHits`（章级命中列表）上，上一处/下一处在章内递进、到章边界自动换章（下一处落章首段之后，上一处落章尾）；全书到头提示。搜索完成自动落到第一处（浏览器 Ctrl+F 同款）；浮层显示「第 n / N 处（本章第 m 处）」；快捷键 Enter/Shift+Enter（焦点不在输入框时）；跳转复用 `waitForParagraph` 分批挂载窗口等待；改查询词或关抽屉失效；真实书籍模式不启用（走锚点，无浮层）。设计结论见 P2 开发记录
      - 验：设计结论写入本文件 P2 开发记录
- [x] 2. 实现：新文件 `readerSearchHits.ts`（枚举/序号/步进纯函数，零 IPC）；`Reader.vue` 接线浮层、快捷键、跨章串联；`reader.css` 浮层样式（对齐 `.reader-float-back` 语言）
      - 验：`npm run typecheck` → 0 错误
- [x] 3. 测试：`readerSearchHits.test.ts` 7 条（重复词、跨段、大小写、序号越界、视口起点）；新增 `Reader.searchHits.ui.test.ts` 3 条（真挂载：自动落第一处、章内步进、跨章换章、反向步进）
      - 验：`npx vitest run src/renderer/pages/readerSearchHits.test.ts src/renderer/pages/Reader.searchHits.ui.test.ts` → 10 条过；全量 2596 条过；`npm run build` → 0
- [x] 4. 提交 + PR：`feat(reader): 章内搜索命中计数与逐处导航` → capy/p2 → master，auto-merge squash 已挂（合并后勾此项）
      - 验：capy#36 必需检查全绿且自动合并落地

### P3 翻屏对齐行/段边界（G4 第一步；多栏真分页单列评估）

> 2026-12-08 撤销：复核证明「翻屏切行」（G4）在实现后的翻屏路径不成立（`capy#37` 已关闭、代码已 revert），以下五项不再执行，勾选状态改为 `[-]` 表示已撤销。

现状：翻屏按视口整数倍吸附，行被切两半。目标：每次翻页落到不切行的边界；行永远完整可见。

- [-] 1. 设计：候选方案——(A) 翻页时测量当前视口底边所在行/段边界（用已有 `collectParagraphSpans` / 段落 offset 数据，吸附到「最后一行完整可见」的 scrollTop），向上翻对称；(B) CSS 多栏真分页。**选 A**：不动坐标体系、不动选区/标注/TTS/进度恢复，风险与改动范围都小一个量级；B 被否的原因：`Reader.pagination.contract.test.ts` 明确禁 `column-count`，且选区/标注/预读/进度全要重写，收益（排版级页码）在经典滚动为主的形态下不成正比。方案 A 只在翻屏（`readingMode === 'screen'`）路径生效，连续滚动零改动
      - 验：设计结论与 A/B 取舍写入本文件 P3 开发记录
- [-] 2. 实现：`readerPager.ts` 新增边界吸附纯函数（入参：段落/行 offset 表 + 当前 scrollTop + clientHeight），`Reader.vue` 翻屏接线；窗口 resize 后重新对齐当前页
      - 验：`npm run typecheck`
- [-] 3. 测试：吸附函数单测（段首对齐、末行截断回收、末页）；`Reader.pageTurn.test.ts` 扩展「翻页后首行完整」断言；既有 `Reader.pagination.contract.test.ts` 不动且通过
      - 验：`npx vitest run src/renderer/pages/readerPager.test.ts src/renderer/pages/Reader.pageTurn.test.ts src/renderer/pages/Reader.pagination.contract.test.ts`
- [-] 4. 性能复核：大章翻屏耗时对比吸附前后（复用 `docs/reader-perf-2026-09-30.md` 口径），超过既定门槛回退实现策略
      - 验：数据落 `.multi-agent/evidence/` 或 P3 开发记录
- [-] 5. 提交 + PR：`feat(reader): 翻屏对齐行边界，翻页不切行` → auto-merge squash
      - 验：PR 必需检查全绿
- [-] （可选，独立评估）6. 多栏真分页：仅当 P3.5 合并后实测仍有明确不足时立项，立项时必须先解除 `column-count` 契约（协调者补丁）并覆盖窗口缩放/选区/标注/搜索/TTS/进度全链路；未立项则此项保持不勾
      - 验：评估结论写入本文件 P3 开发记录

### P4 排版扩展：页边距、文字间距、自定义背景、自定义字体导入（G5）

共享类型变更 → 需协调者补丁（本 jam 中由主 Agent 以协调者身份执行并记录）。

- [x] 1. 设计与契约补丁：`ReaderPrefs` 新增可选字段——`pageMargin?: 'narrow' | 'normal' | 'wide'`（档位口径与 `WebReadingPrefs.pageMargin` 对齐）、`letterSpacing?: number`（px，0–6，缺省 0）、`customBackground?: { kind: 'color' | 'image'; color?: string; image?: string }`（image 为书库内资源路径）、`customFontPath?: string`；`normalizeReaderPrefs` 归一化与旧文件兼容；`docs/disk-schema.md` / `docs/ipc-contract.md` 同步；对外文案进排版面板
      - 验：`npm run typecheck`；契约文档与 `types.ts` 同步 diff 已过目
- [x] 2. 实现（渲染层）：排版面板四组新控件；`contentStyle` 与正文容器应用四项偏好；自定义背景走主题层（低于正文对比度检查，夜间主题上叠加时自动降饱和）
      - 验：`npm run typecheck`
- [x] 3. 实现（自定义字体导入）：主进程新增只读 IPC（读用户选的 ttf/otf 路径返回 buffer 或 file URL），渲染端 `FontFace` 注册并应用到正文；字体文件复制进书库目录（原路径失效仍可用）；不引入 native 模块
      - 验：`npm run typecheck`；IPC 白名单经契约测试放行
- [x] 4. 测试：`normalizeReaderPrefs` 新字段单测；`Reader.visual.contract.test.ts` / `Settings.ui.test.ts` 扩展；IPC 白名单契约测试更新
      - 验：`npx vitest run src/main/settings.test.ts src/renderer/pages/Reader.visual.contract.test.ts src/renderer/pages/Settings.ui.test.ts`
- [x] 5. 视觉验证：Electron 真机截图（页边距三档 / 字距 / 自定义背景浅深 / 自定义字体生效），浅色+深色各一张
      - 验：`node scripts/classic-visual-verify.mjs --only=<变体>`（10 个变体：滚动 8 + 书页浅/夜 2）→ `.multi-agent/evidence/classic-*.png` + `classic-visual.md`（滚动：padding-left 8/32/64px、letter-spacing 3px、自定义背景纸面 rgb(244,236,216) / 夜间 rgb(58,47,38)、字体族出现 `spbf-custom` 且 `document.fonts.check('16px spbf-custom')` 为真；书页：`.real-book-host` 渲染出正文页，纸面 rgb(247,243,232) / rgb(27,29,32)）
      - 验：截图文件存在并经检查，路径记入 P4 开发记录
- [x] 6. 提交 + PR：`feat(reader): 页边距、字距、自定义背景与字体导入` → auto-merge squash
      - 验：PR 必需检查全绿

### P4.5 微信读书风格外观包（新增：外观对齐微信读书）

可行性结论：外观层面（纸面配色、排版、顶/底栏结构、选区工具条样式）都是纯渲染层改动，可以做到高度接近；**受两处限制**——微信读书的版面感来自排版级分页与翻页动画（经典模式靠 P3 的边界对齐逼近，翻页动画单列小项；书页/真实书籍模式已具备翻页观感），以及它的专有资产不能拷贝（图标重绘、思源系开源字体替代）。

- [x] 1. 设计与契约补丁：`ReaderTheme` 新增 `weread-light` / `weread-night` 两个值（types 补丁，协调者执行）；`readerTheme.ts` 色表补冷灰白纸面（对比现暖黄系）与夜间深灰配色；chrome 样式由主题驱动（不加独立 chromeStyle 字段，主题即外观包）
      - 验：`npm run typecheck`
- [x] 2. 实现（chrome）：`Reader.vue` / `reader.css` 微信读书式结构——顶部极简栏（返回 + 书名 + 章节名，右侧搜索/更多）、底部图标栏（目录/进度/夜间/听书图标化、文字标签弱化）、底部细进度线、选区工具条改为深色圆角浮层浮于选区上方
      - 验：`npm run typecheck`
- [x] 3. 实现（观感）：正文排版默认值按微信读书口径（居中版心、宽页边距、字号/行距/段距默认档），图标按现有 SVG 风格重绘，不加依赖
      - 验：`npm run typecheck`
- [x] 4. 测试 + 视觉验证：主题色表单测；`Reader.visual.contract.test.ts` / `Browse` 侧主题联动（两界面同一主题渲同一纸色）回归；Electron 截图浅/夜两态与微信读书对照
      - 验：`node scripts/classic-visual-verify.mjs --only=weread-light,weread-night` → 纸面 rgb(236,238,240) / rgb(15,17,18)，padding-left 56px，与纸/夜主题可区分
      - 验：`npx vitest run src/renderer/pages/Reader.visual.contract.test.ts`；截图路径记入 P4.5 开发记录
- [x] 5. 提交 + PR：`feat(reader): 微信读书风格外观包（主题 + chrome）` → auto-merge squash
      - 验：PR 必需检查全绿

### P5 标注导出与金句卡片（G6）

先例已在：网页标注导出 Markdown（M3.2b，`dialog.openDirectory` 路径）。

- [x] 1. 设计：复用网页侧导出模式——(a) 书级标注导出 Markdown（划线+备注，按章节分组，含书名/章节/时间），走已有目录选择 IPC；(b) 金句卡片：选区工具条新增「生成卡片」，Canvas 离屏渲染高亮句 + 书名/作者 + 主题底色（跟随当前阅读主题），输出 PNG 保存对话框。零新依赖
      - 验：设计结论写入本文件 P5 开发记录
- [x] 2. 实现：导出 Markdown 生成纯函数（带单测）+ Reader 标记抽屉入口；卡片渲染函数（`renderer` 内 canvas，带单测逻辑部分）+ 选区工具条入口 + 保存
      - 验：`npm run typecheck`
- [x] 3. 测试：导出格式单测（空备注、无章节标题、特殊字符转义）；新增 `Reader.marksExport.ui.test.ts`
      - 验：`npx vitest run src/renderer/pages/Reader.marksExport.ui.test.ts src/renderer/readerMarks.test.ts`
- [x] 4. 视觉验证：导出的 Markdown 内容 + 金句卡片样图各一份，浅色+深色
      - 验：`node scripts/marks-export-verify.mjs`（六项全过，`.multi-agent/evidence/marks-export.md`）；`node scripts/quote-card-verify.mjs`（`quote-card-light.png` / `quote-card-night.png`）
      - 验：样图与导出文件路径记入 P5 开发记录
- [x] 5. 提交 + PR：`feat(reader): 标注导出 Markdown 与金句卡片` → auto-merge squash
      - 验：PR 必需检查全绿

### P6 健康节律：定时夜间 + 久坐提醒（G7）

- [x] 1. 设计与契约补丁：`ReaderPrefs` 新增 `nightSchedule?: { enabled: boolean; start: string; end: string }`（"HH:mm"，支持跨零点）与 `restReminderMinutes?: number`（0=关，缺省 0）；`normalizeReaderPrefs` 兼容；文档同步。渲染端每分钟对时：进入窗口自动切夜间、出窗自动还原手动主题；提醒用现有 message/toast 通道，不打断阅读、可一键关闭本轮
      - 验：`npm run typecheck`
- [x] 2. 实现：背景面板两组控件；定时器生命周期跟随 Reader 挂载（不常驻主进程）
      - 验：`npm run typecheck`
- [x] 3. 测试：跨零点窗口判断纯函数单测；`Reader.visual.contract.test.ts` 扩展
      - 验：`npx vitest run`（相关文件）
- [x] 4. 提交 + PR：`feat(reader): 定时夜间与久坐提醒` → auto-merge squash
      - 验：PR 必需检查全绿

### P7 听书升级：对白分角色 + 离开阅读页的控制（G8，规模最大，标「可选」）

- [x] 1. 设计：对白分角色只在**在线 TTS** 路径启用——AI 管道（复用 `src/main/ai.ts` 现有频道模式）按已读边界内当前章正文标注说话人（引号对白 → 旁白/角色名），渲染端把段拆成角色片段、按角色映射到用户配置的多组在线音色；用户未配置多音色时整体回退现状。媒体键与离开阅读页：Electron `globalShortcut` 注册播放/暂停/上一段/下一段（Windows 可行、无 native 模块），TTS 播放时最小化到其他页面保留浮动控制条
      - 验：设计结论（含否掉的系统级 MediaSession 方案原因：Electron webContents 支持度不稳）写入本文件 P7 开发记录
- [x] 2. 契约补丁：新增 AI 角色标注频道 + 设置页多音色配置字段（`types.ts` / `docs/` 同步，协调者执行）
      - 验：`npm run typecheck`；契约测试通过
- [x] 3. 实现：AI 频道 + TTS 管道分段 + 浮动控制条 + 媒体键注册（生命周期绑定 TTS 启停）
      - 验：`npm run typecheck`（P7a 频道与分段随 capy#49；P7b 媒体键与浮层随 capy#50）
- [x] 4. 测试：角色标注解析单测（mock AI 响应，`mock-ai-server.mjs` 模式）；`Reader.ttsFlow.test.ts` / `Reader.ttsStart.contract.test.ts` 扩展分段路径
      - 验：`npx vitest run src/renderer/pages/useTts.playback.test.ts src/renderer/pages/Reader.ttsFlow.test.ts`
- [x] 5. 提交 + PR：`feat(tts): 对白分角色朗读与全局媒体键` → auto-merge squash
      - 验：PR 必需检查全绿（P7a capy#49 已合并 b6ea664f；P7b capy#50）

## 不做（显式出范围）

- 账号 / 云同步、正版书城内容、漫画/图片章节（正文钉死纯文本）、MOBI/PDF 导入——项目定位边界，不是欠账
- CSS 多栏真分页不在 P3 默认交付（见 P3.6 的立项条件）
- 竖排排版：与「连续滚动为主」的形态冲突，且是横排排版系统的重写，单独立项
- P1~P6、P4.5 不动 TTS 与 AI 管道；P7 之外不给听书加新入口

## 已知边界

- 所有类型新增走 `ReaderPrefs` 可选字段 + `normalizeReaderPrefs`，旧设置文件缺字段必须有缺省值；`types.ts` / `src/preload/index.ts` / `docs/*` 的改动按 AGENTS.md 由协调者补丁通道执行并记录
- 正文只渲染纯文本，禁止 `v-html`；命中高亮、划线、卡片全部走 class/Canvas，不走 HTML 注入
- 每个 P 合并后，下一 P 开工前 `git fetch origin master && git rebase origin/master`（或合并 origin/master），避免长线漂移
- 大章（>2000 段）是 P2/P3/P4 的回归红线：搜索、翻屏、排版变更都要在大章下验证

## 开发记录约定（每个阶段都按这个执行）

1. 开工：读本文件对应阶段 + `HANDOFF.md` 最新一条；开工先在阶段下勾第一项前写清当日计划
2. 一步一提交：一个可验证单元一个 commit（conventional 风格，如 `feat(reader): ...`）
3. 每次开发结束：在本文件对应阶段的「开发记录」小节追加一条（日期、做了、验证命令与结果、PR、遗留）；同时写 `.multi-agent/dev-report-cmg-P<N>.md` 详细报告；更新 `HANDOFF.md`
4. 收工自检：`npm run plan:status` 退出码 0；PR 合并后再勾「提交 + PR」项
5. 全部完成后：本文件状态改「完成」，`HANDOFF.md` 写收尾总结

## 参考项目（GitHub 高分同类，按阶段映射；借鉴选型不照搬实现）

| 项目 | 定位 | 对应阶段 | 借什么 |
|------|------|---------|--------|
| [gedoor/legado](https://github.com/gedoor/legado)（阅读 3.0） | 同类标杆：自定义来源网络文学阅读器（Android） | P4、P7 | 排版偏好粒度（字距/边距/加粗/正文字体独立设置）与 TTS 分段朗读策略；其来源规则引擎不在本项目范围 |
| [johnfactotum/foliate-js](https://github.com/johnfactotum/foliate-js) | 浏览器内渲染电子书的纯 JS 库 | P3、P7 | 其 paginator 明确采用 CSS 多栏并自述局限（慢、样式破坏多）——佐证 P3 选方案 A（边界吸附）而非多栏；`tts.js` 的句子级分段是 P7 的实现参考 |
| [readest/readest](https://github.com/readest/readest) | 基于 foliate-js 的现代跨端阅读器 | P4 | Readium 风格的阅读偏好模型（字体/间距/边距/主题互相关联的完整体系），repo 文档已引 Readium，P4 契约设计对齐此口径 |
| [koodo-reader/koodo-reader](https://github.com/koodo-reader/koodo-reader)（约 18k★） | **同为 Electron** 的阅读器，技术栈同构 | P5、P1 | 划线/笔记数据模型与导出实现、Canvas 卡片先例、TXT 排版与字数统计口径——代码可直接读、范式可移植 |
| [futurepress/epub.js](https://github.com/futurepress/epub.js) | 最常用的 EPUB 分页库 | P3 | 只作反面参考：多栏分页的已知坑（选区、样式、性能），评估 P3.6 时逐条核对 |
| [readium/css](https://readium.org/css/) | EPUB 阅读系统参考样式表 | P4 | 分页/滚动双视图的样式基准与可访问性口径 |

使用纪律：每个阶段开工前只读对应行标注的项目的相关模块/文档，结论写进该阶段开发记录；**禁止引入其依赖或代码**（无 native 模块、无新运行时依赖的红线不变）。

## 断点记录（每次停下前更新）

- 状态：P7a（分角色朗读）已实现并验证，capy/p7 待开 PR；P7b（媒体键 + 浮动控制条）未开工
- 下一步第一条命令：开 PR（capy/p7 → master，auto-merge squash）；随后按 P7b 做媒体键
- 未验证项：Electron 真机手测（P1 剩余时间行、P2 命中导航、P4 四项排版扩展两视图、P4.5 外观包浅/夜截图）

## P2 开发记录

**2026-12-01（P2 实现，PR capy#36）**

- 设计定稿：坐标复用正文渲染的段落系（`paras[i]` 内字符偏移，与高亮 `decorateTextWithNotes` 同口径）；状态机 `{ hitIndex, matchIndex }`；`chapterMatchList` 就地枚举（进导航/换章时刷新）；跳章方向感知（下一处→章首段起找，上一处→章尾）。搜索完成自动落第一处；输入框内 Enter = 搜索/下一处（`onSearchEnter`），页面焦点 Enter/Shift+Enter = 步进；改查询词/关抽屉/切真实书籍均退出导航态。
- 边界处理：`globalMatchOrdinal` 对越界/零命中返回 null（浮层隐藏）；步进到全书尽头给 message 提示不回绕；大章命中段经 `waitForParagraph` 拉进渲染窗口（`searchHighlightCenter` 同步，复用既有 ±80 段装饰窗口）。
- 文件：`src/renderer/pages/readerSearchHits.ts`（新）、`readerSearchHits.test.ts`（新，7 条）、`Reader.searchHits.ui.test.ts`（新，真挂载 3 条）、`Reader.vue`、`reader.css`。
- 验证：typecheck 0；定向 10 条过；全量 2596 条过；build 0。
- PR：capy#36（capy/p2 → master），auto-merge squash 已挂。
- 风险/边界：真实书籍模式的命中导航未做（跳转走锚点，后续按需）；替换式查找未做。

## P1 开发记录

**2026-12-01（P1 完成，PR capy#35）**

- 设计定稿：`chapterRemainingChars = round(currentChapterChars × (1 − clampRatio(positionRatio)))`；速度 = 近 30 天有效天（seconds>0 且 chars>0）的 Σchars/Σseconds×60，样本 <300 秒为 null；速度夹紧 80–2000；`remainingChapterMinutes` 对 null 回退 `DEFAULT_CHARS_PER_MINUTE = 500`。文案：读完「本章已读完」、<1 分钟「剩不到 1 分钟」、否则「剩约 N 分钟」（Math.round，至少 1）。`bookProgressDetail` 尾部追加该文案，进度面板 `data-reader-remaining` 行单独显示。
- 数据面：不新增埋点——速度直接复用 `reading-stats.json`（按天 seconds+chars）；`loadReadingSpeed` 开书取一次，带 bookId 迟到结果核对（与 `loadChapterCharStats` 同模式）。
- 文件：`src/renderer/pages/readerHelpers.ts`、`src/renderer/pages/Reader.vue`、两个契约测试、`readerHelpers.test.ts`。
- 验证：typecheck 0；三文件 vitest 109 条过；全量 2585 条 1 个 main 侧失败（`library.test.ts` 「首次按章正文算字数…」，并发偶发，单独跑通过，与本次无关）；build 0。
- PR：capy#35（capy/p1 → master），auto-merge squash 已挂。
- 风险/边界：`getReadingStats` 失败静默回退默认速度；剩余时间只算当前章，全书剩余时间未做（超出 P1 范围）。

**2026-12-01（P2 评审修复，Greptile 4 条 P1 全修）**

1. 翻页视图没有 `contentRef`（书页/真实书籍/翻屏都走 RealBookStage）→ 命中跳转在翻页视图改走 `pendingRealBookAnchor` 锚点路径（与划线跳转同路，落到本章首命中段），浮层与快捷键仅在滚动视图启用（`searchNavEnabled = !pagedView`）。
2. 长段内多处命中共用整段居中落点 → `revealSearchMatch` 在段落高于视口时按「段内第几处」精确定位到对应 `.search-hit` 元素。
3. 浮层被右侧抽屉盖住、且关抽屉即失效 → 抽屉关闭后导航与高亮保留（`searchingNow = q && (showSearch || hitNav)`），浮层接管计数与步进；Esc 第一层关抽屉、第二层收浮层（`onOverlayEscapeCapture` 无弹层分支处理）。
4. 迟到的搜索结果把读者拽去命中章 → `searchRunSeq` 序号守卫：查询词已变只更新列表；关抽屉且无导航态时也不自动跳。
- 验证：typecheck 0；ui 测试 4 条（新增「关抽屉导航仍在、Esc 两层」）；全量 vitest 过；build 0。4 条线程全部 resolved。

**2026-12-01（P2 评审修复第二轮）**

5. 换章后导航态不重建（关抽屉保留导航引入的回归）→ `currentChapter.id` watcher：当前章在命中列表则同步 hitIndex/matchIndex（对齐视口中心），不在则收掉导航。
6. Esc 收导航抢在 marks/目录/工具面板之前 → hitNav 分支移到 closeTopReaderOverlay 弹层链末位，无弹层时的 Esc 收浮层走 onOverlayEscapeCapture。
- 验证：typecheck 0；定向 14 条过；2 条线程 resolved。

## P7 开发记录

**2026-12-08（P7a 分角色朗读，capy/p7 → master）**

- 范围拆分：P7 原计划一次包含「分角色 + 媒体键 + 浮动控制条」。本轮先落**分角色朗读**（P7a），媒体键与浮层单列 P7b；浮层另需把播放状态提到 App 层，工作量与风险都和分角色不同量级。
- 契约补丁（协调者通道）：`TtsPrefs` 新增 `roleVoices?: Record<string, string>`（角色名 → 在线音色，键 ≤12 字、值 ≤120 字符、最多 40 条）；`tts.synthesize` 请求加可选 `voice`（音色进缓存键，换角色不复用旁白音频）；新增频道 `ai.ttsRoles({ bookId, chapterId })`。preload、`docs/ipc-contract.md`、`agentCapabilities`、`docs/agent-integration-design.md` §4、`docs/disk-schema.md` 五处同步。
- 纯逻辑：`src/shared/ttsRoles.ts`——`parseTtsRoleAssignments`（收 `{roles:[...]}` 与裸数组，越界/空名/超长名整条丢弃，去引号书名号）、`voiceForSpeaker`（旁白与未配置角色回落 `onlineVoice`）、`parseRoleVoicesText` / `formatRoleVoicesText`（设置页多行「角色=音色」往返）。
- 主进程：`src/main/aiTtsRoles.ts` 用 `runAiTaskCompletion`（新 task `ttsRoles`，fast + 4k 输出）把本章编号段落交给模型，只回收说话人；解析失败不报错，按旁白朗读。频道读章节正文后调用并累计用量。
- 渲染端：只在「在线语音 + 配了角色音色」时才在开播前标注（`needsTtsRoles()`），系统语音保持同步启动、不加微任务延迟；标注失败静默回退；换章继续听书时重新标注。`useTts` 增加 `voiceForParagraph`，按段把音色透传给 `synthesize`。
- 设置页：在线听书卡片新增「角色音色」多行输入，保存时解析成映射，回填时格式化。
- 测试：`src/shared/ttsRoles.test.ts` 8 条；`src/main/settings.test.ts` +1 条（`normalizeRoleVoices` 去坏行、限长、限 40 条）；`Reader.ttsStart.contract.test.ts` +1 条（仅在线+配了音色才标注、失败不阻断、按段音色接线）。
- 验证：typecheck 0；全量 249 文件 / 2651 条全绿（`aiEvidenceIndex` 八百章用例在满并发下超时一次，单跑 6.4 秒通过，属已知机器超订）；build 0。
- 评审：Greptile 首审 3 条 finding + 重审 1 条（4/5）全修——voiceForSpeaker 只认自有字符串键（constructor/toString 不再抛错）；四条起播路径统一走 withTtsRoles() 且不需要标角色时同步起播；voiceForParagraph 只认当前章的映射；起播令牌让迟到的标注请求既不开播也不误停。
- 合并：capy#49 已合并 b6ea664f。
- 遗留：Electron 真机未验证分角色实际音色切换。

**2026-12-08（P7b 媒体键 + 浮动控制条，capy/p7b → master，PR capy#50）**

- 新推送事件 tts.mediaKey（主→渲染，playPause / next / previous）；推送事件不进 agent 能力清单，只同步 docs/ipc-contract.md 与 preload 白名单，src/shared/ttsMediaKey.ts 放类型与校验。
- 主进程 src/main/mediaKeys.ts：globalShortcut 注册三条媒体键，按下推给主窗口，before-quit 收回；平台占不到键静默跳过。
- 渲染端 src/renderer/pages/ttsBridge.ts：阅读页发布「在播 / 暂停 / 书名 / 章节 / 错误」，浮层与媒体键只转四条命令给同一份播放器（阅读页被 KeepAlive 保留，离开页面仍在播）；后挂的命令不会被前一个页面的卸载摘掉。
- src/renderer/components/TtsFloatBar.vue：App 层底部浮层，只在「离开阅读页 + 听书进行中」渲染，标题点回阅读页；不再另建一份播放状态。
- Reader.vue：挂载注册命令并订阅媒体键、卸载退订并收掉桥状态；没有书在播时媒体键直接忽略。
- 踩坑：订阅写成 window.api.tts.onMediaKey?.() 会让没有 tts 桩的测试在挂载时抛错，一次带崩 122 条用例；必须 window.api.tts?.onMediaKey?.()。
- 测试：mediaKeys.test.ts 3 条、ttsBridge.test.ts 3 条、TtsFloatBar.ui.test.ts 2 条、Reader.ttsStart.contract.test.ts 扩展、Reader.pagination.contract.test.ts 白名单。
- 验证：typecheck 0；全量 252 文件 / 2660 条全绿；build 0。
- 评审：Greptile 三条（媒体键空闲占用、出错后「继续」死键、原生视图盖住浮层）全修——媒体键改按会话占/还（新频道 `tts.setMediaKeys`）、`toggle` 在错误态走 `ttsRetry()`、Browse 听书时让出底部 76px。
- 合并：capy#50 已合并 b83e96c9。
- 遗留：真机媒体键（本机无带媒体键的键盘）与浮层视觉未验证。
## P6 开发记录

**2026-12-02 实现 / 2026-12-08 合并（PR capy#46，capy/p6 → master，已合并 13013ca2）**

- 契约补丁（协调者通道）：`ReaderPrefs` 新增 `nightSchedule?: { enabled; start; end }`（`"HH:mm"`，跨零点可用、起止同值视为空窗口）与 `restReminderMinutes?: number`（0 = 关，其余夹 5–120）；`DEFAULT_READER_PREFS` 给缺省 `{ enabled: false, start: '22:00', end: '07:00' }` 与 `0`；`normalizeReaderPrefs` 逐项修复（非法时间回退缺省、单项非法不牵连另一项、提醒间隔夹紧取整）；`docs/disk-schema.md` 同步。
- 纯逻辑：`src/shared/readerSchedule.ts`（`parseClockMinutes` / `normalizeClockText` / `isWithinNightWindow` / `isNightNow`）——左闭右开、跨零点按「晚于开始或早于结束」、起止同值 = 空窗口。
- 接线（`Reader.vue`）：分钟级心跳只在阅读器挂载期间跑，`onMounted` 启动、`onUnmounted` 清理。定时夜间进窗切夜间（记住 `manualTheme`），出窗还原；已在深色主题时不覆盖；窗口内用户手动改回浅色则 `nightAutoSuppressed` 生效，本窗口不再抢；设置改动立即对表。久坐提醒只在 `visibilityState !== 'hidden'` 时累计分钟，到点 `message.info` 轻提示并清零，不打断阅读。
- 面板：背景面板新增「定时夜间」（开关 + 开始/结束 `HH:mm` 输入，非法输入即时回退）与「久坐提醒」（0–120 分钟滑块，5 分钟步进）。
- 测试：`src/shared/readerSchedule.test.ts` 9 条（解析边界、普通窗口、跨零点、空窗口、NaN/非法、未启用）；`src/main/settings.test.ts` +2 条（时间字段缺省与逐项修复、提醒间隔夹紧）；`Reader.visual.contract.test.ts` +1 条（纯函数导入、启动/清理、手动主题优先、可见性判断、面板与持久化接线）。
- 验证：typecheck 0；全量 vitest 全绿；build 0。

**2026-12-08（P6 评审修复，Greptile 三轮共 8 条全修）**

- 第一轮（5 条 P1/P2）：(a) KeepAlive 下切到书库/设置页仍在累计久坐分钟 → 改为 `readerActive` 门控；(b) 时间输入逐字符规范化会把输入打回 → 改草稿态 + 失焦/回车提交；(c) `ReaderNightSchedule` 类型没真正 import（.vue 不在 tsc 范围，替换被 CRLF 吃掉而静默失败）→ 补上；(d) 时段字段在 ref 内部改，保存 watcher 收不到 → 改字段级 getter；(e) 用户手动选的夜间被当成自动切换、出窗丢弃 → 显式 `applyingNightAuto` 标记 + `flush: 'sync'`。
- 第二轮（2 条）：(f) 关掉定时开关时停在夜间 → 关闭分支立即还原手动主题；(g) 重启后把手动主题猜成浅色 → 见第三轮。
- 第三轮（1 条）：(h) 根因是持久化的是「显示中的主题」，自动夜间一接管就把用户选择写没了 → `currentReaderPrefs()` 存 `nightAutoApplied ? manualTheme : theme`，落盘一律手动主题；同时删掉加载时「深色即自动」的猜测。
- 验证（终版）：typecheck 0；renderer + shared 966 条全绿；build 0；8 条线程全部回复处置并 resolve；CI 里 `browseState.test.ts` 一次超时（本地单跑 7 条 2 秒全过）重跑后通过。
- 环境备注：本机 git 走 `~/.gitconfig` 的 `127.0.0.1:65533` 代理；仓库本地曾把该代理覆盖成空导致误走直连，已删除覆盖。
- 遗留：Electron 真机手测（跨零点自动切换、提醒弹一次）未做；定时夜间只在阅读器挂载期间判定，跨过窗口边界后需下一次心跳（≤1 分钟）才切换。
## P5 开发记录

**2026-12-02（P5 实现，PR capy#43，capy/p5 → master，已合并 95ec72e7）**

- 设计定稿（与计划差异已记录）：计划预估「P5 零新 IPC」，实现时确认两处必须加频道——(a) 书级标注导出需要主进程读 book.json 与标注再落盘，新增 `annotations.exportMarkdown({ bookId, destDir })`（目录仍由 `dialog.openDirectory` 选，与网页导出同一路径）；(b) 金句卡片要弹**保存对话框**写 PNG，`openDirectory` 只能选目录，新增 `dialog.saveImage({ dataUrl, defaultName })`，只收 `data:image/png;base64,`，用户取消返回 `{ ok:false, canceled:true }`。两个频道都是协调者补丁（本 jam 主 Agent 执行）并同步 `docs/ipc-contract.md`（频道行 + `preload 白名单形状`代码块）。
- Markdown 导出：纯函数 `src/shared/marksExport.ts` 的 `formatBookMarksMarkdown({ bookTitle, author, chapters, annotations, exportedAt })`——按目录顺序分组（不在目录里的章节排最后）、组内按创建时间再按起始坐标排序、书签与划线分标、备注与 `#tag` 各自成行、摘录 200 字截断、Markdown 语法字符转义、换行压成一行。主进程 handler 读 `getBook` + `listAnnotations`，无标注返回中文错误不写空文件，文件名 `<书名>-标注-<时间戳>.md`（书名清掉 Windows 非法字符）。
- 金句卡片：`src/renderer/pages/quoteCard.ts` 拆「排版」与「绘制」——`wrapQuoteLines` / `layoutQuoteCard` 是纯函数（CJK 全宽、西文半宽估算宽度，正文最多 12 行、超出末行加省略号，书名/作者/章节行超宽同样截断），`drawQuoteCard(ctx, layout)` 只吃排版结果，`renderQuoteCardPng` 在渲染端 canvas 上出 data URL、拿不到 2d 上下文返回 null。配色跟随当前阅读主题（`READER_THEME_COLORS[theme]`），所以夜间主题导出的是深色卡片。
- 入口：划词动作新增 `card`「生成金句卡片」（`readerSelection.ts` 的动作表与图标，`runSelectionAction` 分发到 `exportQuoteCard`，保存成功自动收起浮层）；标记抽屉新增「导出标注（Markdown）」按钮（无标记时禁用）。
- 能力清单同步（新增频道必须登记，`src/main/agentCapabilities.contract.test.ts` 会拦住漏登记）：`src/shared/agentCapabilities.ts` 加 `dialog.saveImage`（exposed:false，归入「原生对话框不暴露」）与 `annotations.exportMarkdown`（tier read、deps disk）；`docs/agent-integration-design.md` §4 表与不暴露清单同步，隐藏频道数 8 → 9。
- 测试：`src/shared/marksExport.test.ts` 7 条（分组顺序、未知章节兜底、空备注/标签不写空行、换行压平、转义、头部统计与排序、超长截断）；`src/renderer/pages/quoteCard.test.ts` 7 条（折行、强制换行、截断省略号、空值兜底、书名截断、绘制顺序与正文/页脚落笔）；`Reader.marksExport.ui.test.ts` 3 条（真挂载：导出按钮 → 目录标题 → `exportMarkdown(bookId, dest)`，空标记禁用，卡片分发与 saveImage 接线）。
- 验证：`npm run typecheck` 0；`src/preload/ipcContract.test.ts` 5 条过（频道与 preload 形状、文档三处一致）；全量 vitest 全绿；`npm run build` 0。
- 评审修复（Greptile 3 条 P1 全修）：(a) `excerptLine` 先按 Unicode 字符截原文再转义，转义补的反斜杠不再吃额度、也不会切断代理对；(b) `layoutQuoteCard` 先算页脚位置再反推正文可排行数，长句不再压住书名/章节；(c) `annotations.exportMarkdown` 由 read/none 改为 write/dry-run，与 `webAnnotations.exportAll` 一致，设计文档 §4 表同步。另有一条时区断言在首轮 CI 就已修（CI 跑 UTC）。
- 验证（终版）：typecheck 0；全量 247 文件 / 2627 条全绿；build 0；3 条评审线程处置并 resolve；auto-merge squash 合并（95ec72e7）。
- 遗留：卡片未做长文分页（最多 12 行）。真机视觉验证已于 2026-12-08 补齐：`scripts/marks-export-verify.mjs`（导出 Markdown 六项断言）与 `scripts/quote-card-verify.mjs`（浅/深两张卡片样图）。

## P4 开发记录

**2026-12-01（P4 实现，PR capy#38，已合并 d16cdf6c）**

- 契约补丁（协调者通道）：`ReaderPrefs` 新增 `pageMargin` / `letterSpacing` / `customBackground` / `customFontName`，`normalizeReaderPrefs` 兼容旧设置；`docs/disk-schema.md` / `docs/ipc-contract.md` 同步。
- 渲染层：排版面板四组控件；`contentStyle` 应用四项偏好；自定义背景走主题层。
- 字体/背景导入：`importReaderAsset` 把字体/背景复制进书库（内容哈希文件名 + `withLibraryWrite`）；`fonts/` `backgrounds/` 登记 `ASSET_DIRECTORIES`，排除出 `rebuildIndex` 与 `validateStagedLibrary`；主进程 `fontProtocol`（spbf-font host u）/ `imageProtocol`（spbf-image host b）供渲染端引用；渲染端 `FontFace` 注册带序号守卫防并发换字体。
- 评审：Greptile 5 条 finding 全部处置（资源目录登记、导入写门禁、加载序号守卫）；第 5 条「四项新偏好未接入书页翻页视图」经用户决策单独立项——见下一条。
- 验证：typecheck 0；全量 vitest 过；build 0；capy#38 auto-merge squash 已合并。
- 遗留：Electron 真机截图/手测未做（P4.5）。

**2026-12-02（P4 后续：四项偏好接入书页翻页视图，PR capy#39，capy/p4b → master，已合并 8321e586）**

用户决策：保持 Greptile 5/5 门槛，先把偏好接入书页视图再过评审。范围：书页 sheet 分支（经典模式「屏幕翻页」实际渲染的书页 stage）；真实书籍（WebGL 参考引擎）刻意不接——`isRealBook` 分支传中性值（letterSpacing 0 / 其余 undefined），不动参考引擎。

- `Reader.vue`：RealBookStage 新增 `:letter-spacing` / `:page-margin` / `:custom-font-name` 三个 prop（真实书籍分支传 0/undefined）；书页分支 `:font-family` 改传 `sheetFontFamilyStack`（自定义字体时前插 `'spbf-custom', `）。
- `RealBookStage.vue`：
  - 新 props `letterSpacing`（默认 0）/ `pageMargin` / `customFontName`；
  - `measureStyle` 加 `letterSpacing`——量测容器与渲染必须同距，否则断行错位整章漂页；`stageStyle` 加 `--rb-letter-spacing`，`.real-book-para` 用 `letter-spacing: var(--rb-letter-spacing, 0px)`；
  - sheet 分支 `paddingX` 按档位偏移：窄 −12 / 宽 +18，钳 16–104（原 28–76）；
  - `ensureBookFont` 在 `customFontName` 存在时追加 `fonts.load('18px "spbf-custom"')`（1.5s 超时、try/catch），漏等会让首屏页表按回退字体量；换字体重排 watcher 加入 `props.customFontName`；
  - `.rb-sheet` 在 `background` 简写之后补 `background-image: var(--reader-bg-image, none)` + `cover`/`center`，让自定义背景（纯色经 `--reader-paper`、图片经 `--reader-bg-image`）流到书页。
- 验证：`npm run typecheck` 0；全量 `npx vitest run` 243 文件 / 2605 条全绿；`npm run build` 0。
- 遗留：Electron 真机手测（页边距三档、字距、自定义字体、自定义背景，滚动 + 书页两视图）累积未做，随 P4.5 一并验。

## P4.5 开发记录

**2026-12-02（P4.5 实现，PR capy#41，capy/p45 → master，已合并 3e32ce0b）**

- 现状修正：经典模式的 chrome 已带微信读书式要素——深色圆角选区工具条（`.reader-wrap.is-classic .sel-bar`）、底部细进度条（`reader-progress-track` 全书/章双行、可拖动跳章）、微信读书蓝 accent。本阶段不做重复建设，只做主题驱动的差异化外观。
- 契约补丁（协调者通道）：`ReaderTheme` 扩为 6 值（`weread-light` / `weread-night`）；`settings.ts` 白名单与 `docs/disk-schema.md` 同步；`READER_THEME_COLORS` 补两行——浅色 `#FAFBFC/#3D4348/#ECEEF0`（冷灰白，红分量 ≤ 蓝分量，与暖黄系区分），夜间 `#16181A/#A9AEB4/#0F1112`（深灰底 + 弱化正文灰，均过 WCAG 4.5:1）。
- 主题接线：`isWeread` / `isDarkReadingTheme` computed；`reader-wrap` 挂 `is-weread`；weread-night 并入 `is-night` 复用整套夜间 chrome（顶栏文字、底栏面板、选区工具条深色胶囊）；系统深色联动把 weread-light 带到 weread-night；日/夜切换按钮认 isDarkReadingTheme，weread-light ↔ weread-night 成对切换（lastLightTheme 语义不变）。
- chrome 差异（reader.css `is-weread` 段，DOM 不变）：主题即外观包——weread 自有 chrome 色板（rail 白底/深灰底、accent 蓝）；顶栏收窄 48px 去边线与毛玻璃；底栏文字标签 `display:none` 弱化成纯图标；正文去卡片化（无边框无圆角、宽边距 `clamp(48px,8vw,120px)`）。两处主题色板（经典抽屉 + 真实书籍抽屉）加「微信白 / 微信夜」档位与色块。
- 范围声明：字号/行距/段距保持用户既有偏好，不强改存储值（改存储会覆盖用户选择）；「微信读书口径」落在版心观感（去卡片化 + 宽边距 + 居中，版心本就 `margin: 0 auto`）。
- 测试：新增 `readerTheme.test.ts` 3 条（色表完整性、全主题正文对比度 ≥4.5、外观包冷灰白/夜间色性断言）；`Reader.visual.contract.test.ts` 新增外观包契约 1 条（is-weread 绑定、is-night 并轨、色板档位、chrome 差异规则、不为进度线另加元素）；`settings.test.ts` 新增 weread 主题归一化 1 条（含非法值回退 paper）。
- 验证：typecheck 0；全量 vitest 244 文件 / 2610 条全绿；build 0。
- 遗留：Electron 真机截图（浅/夜两态与微信读书对照）未做，随 P4 累积手测一并验；weread 主题下的双栏（is-classic-double）共用宽边距观感未单独调优。

**2026-12-02（P4.5 评审修复，Greptile 4 条全修，重审通过自动合并）**

1. weread 夜间色板选择器 `is-weread.is-weread-night` 永不匹配（wrap 实际挂 is-weread + is-night）→ 对齐为 `.reader-wrap.is-weread.is-night`。
2. 直接选「微信夜」后日/夜切换经 lastLightTheme 落回纸白 → weread-night 直接回 weread-light，外观包家族内成对切换。
3. 外观包宽边距写在 CSS，被 `contentStyle` 内联 `paddingInline` 盖掉 → margin 表按 isWeread 加宽（32/56/88），水平边距只在 contentStyle 一处解析。
4. `REALBOOK_PALETTE` 缺两个新键，weread 夜在真实书籍会回退浅色纸盘 → 补 weread-light（冷灰白冷调书盘）/ weread-night（沿用标准夜间书盘），`webglInk`/`webglMuted`/`--rb-ui-*` 深色判断并轨为 `darkPaper`（night 或 weread-night）。发现：仓库 typecheck 只跑 tsc、不覆盖 .vue 脚本，此洞此前测不出。
- 验证：typecheck 0；全量 vitest 全绿；build 0；4 条线程处置并 resolve；auto-merge squash 合并（3e32ce0b）。

**2026-12-02（P4 后续评审修复，Greptile 2 条 P1 全修，重审 5/5）**

1. 字距/边距改了不重排 → `letterSpacing` / `pageMargin` 加入调用 `updateLayout()` + `rebuildPages()` 的排版 watcher 依赖表。
2. 自定义字体竞态：stage 侧 `fonts.load` 等不到父级尚未注册的 FontFace，首屏按回退字体量页表且不会重排 → Reader 在注册完成/撤下/加载失败时自增 `customFontReady` 序号（新 prop 传入 stage），stage 字体重排 watcher 纳入该信号，注册后重新等分片再重排。
- 验证：typecheck 0；全量 243 文件 / 2605 条全绿；build 0；两条评审线程回复处置并 resolve；Greptile 重审 5/5，auto-merge squash 已合并（8321e586）。
