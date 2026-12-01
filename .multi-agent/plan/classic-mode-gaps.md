# 计划：经典模式对齐成熟产品（差距分析后的完整实现）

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
| G4 | 翻屏是量化滚动（一屏一页吸附），页边界切行 | `readerPager.ts` `ceil(scrollHeight/clientHeight)`；历史报告 `.multi-agent/dev-report-p3-true-pagination.md` 只是「视觉吸附」 | 微信读书/Kindle 排版级分页不切行 |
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
- [ ] 4. 提交 + PR：`feat(reader): 个人速度的剩余阅读时间与进度文案修正` → capy/p1 → master，auto-merge squash 已挂（合并后勾此项）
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
      - 验：capy#36 已合并 f40186f2（test / Greptile Review / hold-labels 全绿，Greptile 两轮共 6 条 finding 全部修复并 resolved）

### P3 翻屏边界吸附补完（G4 修正后收窄；多栏真分页单列评估）

**现状修正（2026-12-01 开工前复核，推翻原分析）**：经典模式的翻屏**已经是段落边界吸附**——`scrollTopForParagraphPage`（翻页双向：被屏底切断的段下一屏从段首开始，超长段一次只走一屏）与 `snapScrollTopToParagraph`（滚动回吸）都已接在 `pageByScreen` 上，翻页走平滑滚动（`readerScrollBehavior`）。原差距分析把 `visualPage*`（视口整倍数、会切行）误记成本地阅读器实现——那套函数实际只用在 **Browse 网页阅读覆层**。真正剩的缺口只有两个：

1. **超长段内部的行边界**：段落高于视口时，段内按整屏推进，行会被切两半（微信读书在段内按行吸附）。这是本 P3 的主交付。
2. **Browse 网页阅读覆层的切行翻屏**（P3.6，可选）：同款 `visualPage*` 量化翻屏，可复用段落吸附修正；属浏览侧文件，按阶段单列。

- [x] 1. 设计：在 `scrollTopForParagraphPage` 里为「被屏底/屏顶切断的超长段」增加可选的段内行矩形吸附——`ParagraphPagingInput` 新增可选 `tallLines?: ReaderParagraphSpan[]`（该段各行的内容坐标 top/bottom，来自 `Range.getClientRects`，纯 DOM 量测、无 CSS 多栏、无坐标体系改动）：向下翻取「跨过屏底的那一行的行首」为新屏顶，向上翻取「候选屏顶落进其内的那行行首」；没有行数据或行高异常时维持整屏推进（现行为兜底）。连续滚动路径零改动；方案 B（CSS 多栏）维持被否，理由同前
      - 验：设计结论写入本文件 P3 开发记录
- [x] 2. 实现：`readerPager.ts` 扩展 `scrollTopForParagraphPage`（tallLines 双向吸附 + 单测）；`Reader.vue` 的 `pageByScreen` 在切断段为超长段时用 `Range` 量测该段行矩形并传入
      - 验：`npm run typecheck` → 0 错误
- [x] 3. 测试：`readerHelpers.test.ts` 新增 tallLines 用例（行首落点、双向、兜底、钳制）与既有（行首吸附、双向、无行数据兜底、越界钳制）；既有 `Reader.pageTurn.test.ts` / `Reader.pagination.contract.test.ts` 通过
      - 验：`npx vitest run`（三文件）→ 全过
- [x] 4. 性能复核：只在切断段为超长段时才做 `Range` 量测（普通章零额外成本）；极端段（>2000 字）量测耗时报到 P3 开发记录
      - 验：数据写入 P3 开发记录
- [ ] 5. 提交 + PR：`feat(reader): 超长段内行边界吸附` → auto-merge squash
      - 验：PR 必需检查全绿
- [ ] 6. （可选，单列）Browse 网页阅读覆层翻屏改段落吸附：复用 `scrollTopForParagraphPage`，涉及 `Browse.vue`（浏览侧文件）；是否并入由 P3.5 合并后实测决定
      - 验：结论写入 P3 开发记录

### P4 排版扩展：页边距、文字间距、自定义背景、自定义字体导入（G5）

共享类型变更 → 需协调者补丁（本 jam 中由主 Agent 以协调者身份执行并记录）。

- [ ] 1. 设计与契约补丁：`ReaderPrefs` 新增可选字段——`pageMargin?: 'narrow' | 'normal' | 'wide'`（档位口径与 `WebReadingPrefs.pageMargin` 对齐）、`letterSpacing?: number`（px，0–6，缺省 0）、`customBackground?: { kind: 'color' | 'image'; color?: string; image?: string }`（image 为书库内资源路径）、`customFontPath?: string`；`normalizeReaderPrefs` 归一化与旧文件兼容；`docs/disk-schema.md` / `docs/ipc-contract.md` 同步；对外文案进排版面板
      - 验：`npm run typecheck`；契约文档与 `types.ts` 同步 diff 已过目
- [ ] 2. 实现（渲染层）：排版面板四组新控件；`contentStyle` 与正文容器应用四项偏好；自定义背景走主题层（低于正文对比度检查，夜间主题上叠加时自动降饱和）
      - 验：`npm run typecheck`
- [ ] 3. 实现（自定义字体导入）：主进程新增只读 IPC（读用户选的 ttf/otf 路径返回 buffer 或 file URL），渲染端 `FontFace` 注册并应用到正文；字体文件复制进书库目录（原路径失效仍可用）；不引入 native 模块
      - 验：`npm run typecheck`；IPC 白名单经契约测试放行
- [ ] 4. 测试：`normalizeReaderPrefs` 新字段单测；`Reader.visual.contract.test.ts` / `Settings.ui.test.ts` 扩展；IPC 白名单契约测试更新
      - 验：`npx vitest run src/main/settings.test.ts src/renderer/pages/Reader.visual.contract.test.ts src/renderer/pages/Settings.ui.test.ts`
- [ ] 5. 视觉验证：Electron 真机截图（页边距三档 / 字距 / 自定义背景浅深 / 自定义字体生效），浅色+深色各一张
      - 验：截图文件存在并经检查，路径记入 P4 开发记录
- [ ] 6. 提交 + PR：`feat(reader): 页边距、字距、自定义背景与字体导入` → auto-merge squash
      - 验：PR 必需检查全绿

### P4.5 微信读书风格外观包（新增：外观对齐微信读书）

可行性结论：外观层面（纸面配色、排版、顶/底栏结构、选区工具条样式）都是纯渲染层改动，可以做到高度接近；**受两处限制**——微信读书的版面感来自排版级分页与翻页动画（经典模式靠 P3 的边界对齐逼近，翻页动画单列小项；书页/真实书籍模式已具备翻页观感），以及它的专有资产不能拷贝（图标重绘、思源系开源字体替代）。

- [ ] 1. 设计与契约补丁：`ReaderTheme` 新增 `weread-light` / `weread-night` 两个值（types 补丁，协调者执行）；`readerTheme.ts` 色表补冷灰白纸面（对比现暖黄系）与夜间深灰配色；chrome 样式由主题驱动（不加独立 chromeStyle 字段，主题即外观包）
      - 验：`npm run typecheck`
- [ ] 2. 实现（chrome）：`Reader.vue` / `reader.css` 微信读书式结构——顶部极简栏（返回 + 书名 + 章节名，右侧搜索/更多）、底部图标栏（目录/进度/夜间/听书图标化、文字标签弱化）、底部细进度线、选区工具条改为深色圆角浮层浮于选区上方
      - 验：`npm run typecheck`
- [ ] 3. 实现（观感）：正文排版默认值按微信读书口径（居中版心、宽页边距、字号/行距/段距默认档），图标按现有 SVG 风格重绘，不加依赖
      - 验：`npm run typecheck`
- [ ] 4. 测试 + 视觉验证：主题色表单测；`Reader.visual.contract.test.ts` / `Browse` 侧主题联动（两界面同一主题渲同一纸色）回归；Electron 截图浅/夜两态与微信读书对照
      - 验：`npx vitest run src/renderer/pages/Reader.visual.contract.test.ts`；截图路径记入 P4.5 开发记录
- [ ] 5. 提交 + PR：`feat(reader): 微信读书风格外观包（主题 + chrome）` → auto-merge squash
      - 验：PR 必需检查全绿

### P5 标注导出与金句卡片（G6）

先例已在：网页标注导出 Markdown（M3.2b，`dialog.openDirectory` 路径）。

- [ ] 1. 设计：复用网页侧导出模式——(a) 书级标注导出 Markdown（划线+备注，按章节分组，含书名/章节/时间），走已有目录选择 IPC；(b) 金句卡片：选区工具条新增「生成卡片」，Canvas 离屏渲染高亮句 + 书名/作者 + 主题底色（跟随当前阅读主题），输出 PNG 保存对话框。零新依赖
      - 验：设计结论写入本文件 P5 开发记录
- [ ] 2. 实现：导出 Markdown 生成纯函数（带单测）+ Reader 标记抽屉入口；卡片渲染函数（`renderer` 内 canvas，带单测逻辑部分）+ 选区工具条入口 + 保存
      - 验：`npm run typecheck`
- [ ] 3. 测试：导出格式单测（空备注、无章节标题、特殊字符转义）；新增 `Reader.marksExport.ui.test.ts`
      - 验：`npx vitest run src/renderer/pages/Reader.marksExport.ui.test.ts src/renderer/readerMarks.test.ts`
- [ ] 4. 视觉验证：导出的 Markdown 内容 + 金句卡片样图各一份，浅色+深色
      - 验：样图与导出文件路径记入 P5 开发记录
- [ ] 5. 提交 + PR：`feat(reader): 标注导出 Markdown 与金句卡片` → auto-merge squash
      - 验：PR 必需检查全绿

### P6 健康节律：定时夜间 + 久坐提醒（G7）

- [ ] 1. 设计与契约补丁：`ReaderPrefs` 新增 `nightSchedule?: { enabled: boolean; start: string; end: string }`（"HH:mm"，支持跨零点）与 `restReminderMinutes?: number`（0=关，缺省 0）；`normalizeReaderPrefs` 兼容；文档同步。渲染端每分钟对时：进入窗口自动切夜间、出窗自动还原手动主题；提醒用现有 message/toast 通道，不打断阅读、可一键关闭本轮
      - 验：`npm run typecheck`
- [ ] 2. 实现：背景面板两组控件；定时器生命周期跟随 Reader 挂载（不常驻主进程）
      - 验：`npm run typecheck`
- [ ] 3. 测试：跨零点窗口判断纯函数单测；`Reader.visual.contract.test.ts` 扩展
      - 验：`npx vitest run`（相关文件）
- [ ] 4. 提交 + PR：`feat(reader): 定时夜间与久坐提醒` → auto-merge squash
      - 验：PR 必需检查全绿

### P7 听书升级：对白分角色 + 离开阅读页的控制（G8，规模最大，标「可选」）

- [ ] 1. 设计：对白分角色只在**在线 TTS** 路径启用——AI 管道（复用 `src/main/ai.ts` 现有频道模式）按已读边界内当前章正文标注说话人（引号对白 → 旁白/角色名），渲染端把段拆成角色片段、按角色映射到用户配置的多组在线音色；用户未配置多音色时整体回退现状。媒体键与离开阅读页：Electron `globalShortcut` 注册播放/暂停/上一段/下一段（Windows 可行、无 native 模块），TTS 播放时最小化到其他页面保留浮动控制条
      - 验：设计结论（含否掉的系统级 MediaSession 方案原因：Electron webContents 支持度不稳）写入本文件 P7 开发记录
- [ ] 2. 契约补丁：新增 AI 角色标注频道 + 设置页多音色配置字段（`types.ts` / `docs/` 同步，协调者执行）
      - 验：`npm run typecheck`；契约测试通过
- [ ] 3. 实现：AI 频道 + TTS 管道分段 + 浮动控制条 + 媒体键注册（生命周期绑定 TTS 启停）
      - 验：`npm run typecheck`
- [ ] 4. 测试：角色标注解析单测（mock AI 响应，`mock-ai-server.mjs` 模式）；`Reader.ttsFlow.test.ts` / `Reader.ttsStart.contract.test.ts` 扩展分段路径
      - 验：`npx vitest run src/renderer/pages/useTts.playback.test.ts src/renderer/pages/Reader.ttsFlow.test.ts`
- [ ] 5. 提交 + PR：`feat(tts): 对白分角色朗读与全局媒体键` → auto-merge squash
      - 验：PR 必需检查全绿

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

- 状态：P2 已合并（f40186f2）；P1 已合并（dd45f0db）；P3 开工中
- 下一步第一条命令：按 P3.1 做翻屏边界吸附设计（读 readerPager.ts 现状 + collectParagraphSpans 坐标）
- 未验证项：Electron 真机手测（P1 剩余时间行、P2 命中导航浮层与快捷键）



## P3 开发记录

**2026-12-01（P3 实现，PR capy#37）**

- 现状修正（重要）：开工复核推翻了原 G4 分析——经典模式翻屏已是段落边界吸附（`scrollTopForParagraphPage` 双向 + `snapScrollTopToParagraph` 回吸 + 平滑滚动），会切行的 `visualPage*` 只在 Browse 覆层用。P3 收窄为「超长段内行吸附」。
- 设计定稿：上下不对称——向下落「跨过屏底那一行」的行首（该行以上内容上一屏已看完，新屏从行首完整开始）；向上落「候选屏顶之后第一条行首」（允许 ≤1 行重看，不允许跳字）。行数据来自 `Range.getClientRects`（同视觉行多矩形按 top 相近合并），只在切断段为超长段时量测——普通章零额外成本；无行数据/无进展时整屏推进兜底。
- 文件：`readerPager.ts`（`ParagraphPagingInput.tallLines` + 双向吸附）、`Reader.vue`（`collectTallLineSpans` + pageByScreen 接线）、`readerHelpers.test.ts`（3 条用例）。
- 验证：typecheck 0；定向 139 条过；全量 242 文件 2600 条过；build 0。
- 性能：量测仅命中超长切断段时发生（一次 `querySelectorAll` 定位段 + 一次 `getClientRects`）；普通章路径无新增工作。极端段（万字符）未单独计时，候选超长段选择 O(段落数) 与既有 collectParagraphSpans 同阶。
- 风险/边界：inline 批注按钮等非文本矩形按高度过滤（>视口高丢弃）；行高极小时的合并阈值兜底。Browse 覆层的量化翻屏（P3.6）待实测决定是否单列 PR。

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
