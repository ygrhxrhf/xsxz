# 第六批独立对抗审查（基线 343717a..HEAD）

结论：**不可直接合并**——有 1 条本批引入的契约测试红（P1）；另有 roving 停靠点未真正收口、Shift+方向键被吞、形状损坏漏报等 P2。TTS 段下标、导出计数口径、闸门死锁、proxy 死分支经攻击未发现问题（查过什么见文末）。

分级：P1×1，P2×3，P3×6。

## P1

### P1-1 新增 agent 能力未同步设计文档 §4，契约测试红
- 证据：`src/shared/agentCapabilities.ts:1614` 新增 `app.corruptNotices` 能力条目，但 `docs/agent-integration-design.md` §4 表格无此行（本批 diff 未动该文件；`grep corruptNotices docs/agent-integration-design.md` 无命中）。
- 复现（实跑）：`TMPDIR=~/workspace/.tmp-batch6 ./node_modules/.bin/vitest run src/main/agentCapabilities.contract.test.ts` → 1 failed：`文档 §4 行数与清单条数不一致: expected 190 to be 191`（`src/main/agentCapabilities.contract.test.ts:167`）。其余 5 条契约（handler 覆盖、工具名、分级、参数）通过。
- 影响：CI `test` 必需检查必红。修法二选一：给 §4 表格补一行（频道/工具名 `app_corrupt_notices`/读/确认 —/disk…按现有行格式），或若不打算暴露给 agent 则删能力条目并把频道加入隐藏清单——但 handler 覆盖契约要求每个 handler 有条目，删条目需同步隐藏名单，补文档行更小。

## P2

### P2-1 roving 只收了锚点，批注卡片仍逐个 Tab 停靠，「整舞台一个停靠点」不成立
- 证据：锚点模板已全改 `tabindex="-1"`（`RealBookStage.vue:1472/1627/1677/1746/1779`），但同页批注卡片 `<aside class="real-book-note" tabindex="0">` 三处未动：`RealBookStage.vue:1482`（sheet）、`:1637`（左页）、`:1687`（右页）。`showNotes` 默认 `true`（`:171`），即默认模式下每条可见批注有卡片停靠点 + 锚点 roving 停靠点，Tab 仍要逐卡穿越，且同一条批注可达两次。
- 测试盲区：新增测试只数 `.real-book-note-anchor` 的停靠点（`RealBookStage.ui.test.ts` roving 用例 `stops()`），挂载时 `showNotes` 默认 true、卡片就在 DOM 里，断言仍绿——测试标题「整舞台一个 Tab 停靠点」名不副实。
- 建议：卡片纳入同一 roving 序列（或卡片改 -1 只留锚点入口，但卡片 aria-label 带批注文本、对读屏更有信息量，合并序列更合理）；测试改为数舞台内全部 `[tabindex="0"]`（排除工具栏按钮）。

### P2-2 锚点方向键吞掉 Shift+←/→ 换章
- 证据：`RealBookStage.vue:1267-1285` `onNoteAnchorKeydown` 只排除 ctrl/meta/alt，未排除 `shiftKey`，命中方向键即 `preventDefault + stopPropagation`。而分页模式下 Shift+←/→ 是换章的唯一键盘入口（`src/renderer/pages/readerHelpers.ts:553-554`：「Shift+方向键仍换章……换章不能没有键盘入口」），Reader 的 window keydown 在冒泡链末端，被锚点 stopPropagation 截断。
- 复现推理：焦点在任一锚点（Tab 进入后）按 Shift+→ → 焦点移到下一锚点，不换章；到末锚点后 Shift+→ 仍被吞（`anchors[at+dir]` 为 undefined 直接 return，但已 preventDefault/stopPropagation），键盘用户在锚点上无换章路径，只能先 Tab 走开。Shift+Home/End 同理被吞（原为 scroll-top/bottom，`readerHelpers.ts:562-563`）。
- 建议：`if (e.shiftKey) return` 与 ctrl/meta/alt 并列；补一条 Shift+→ 不移焦的断言。

### P2-3 JSON 能解析但形状损坏时，除批注外四类仍静默按空且无提示、下次保存覆盖原文件
- 证据：提示只在 `quarantineCorruptFile` 实际隔离时登记（`src/main/corruptJson.ts:114-135` 三个出口）。形状损坏路径：设置 `loadRaw` 把非对象读成 `{}`（`src/main/settings.ts:562-564` + `readRecord` `:92-96`）；站点规则 `parseFile` 容错返回空表（`src/main/siteRules.ts:163-166`）；网页标注 items 过滤后按空（`src/main/webAnnotations.ts:134-152`）；同步账号形状不对抛 `bad` 被 catch 按空（`src/main/ruleMarketIpc.ts:321-324`）。四者都不隔离、不提示，后续保存整份写回即覆盖原内容（含 settings 密文 Key / 账号 tokenEnc）。只有批注做了形状隔离（`src/main/annotations.ts:61-65`，本批已带标签）。
- 场景：`settings.json` 被写成 `[]` 或 `"x"`（半截同步/手工误改）→ 启动无任何提示、设置全空，用户改任一设置即把原文件覆盖，密文 Key 不可恢复。这与本批「损坏有用户可见提示、原内容已保留」的承诺相悖。
- 说明：隔离机制本身是旧的，但本批把「提示」作为交付项，形状损坏是同一用户可见面的漏报；至少 settings/account 两类含凭据的应补形状隔离+标签，或在计划里显式声明不覆盖形状损坏。

## P3

### P3-1 同文件每进程只提示一次：第二次损坏（含隔离失败升级）被静默
- 证据：`src/main/corruptJson.ts:32,47-48` `notifiedCorruptPaths` 按路径永久去重，注释明说含「隔离后新文件又坏」。场景：启动时 settings 损坏已提示 → 用户重填 Key → 同进程内文件再坏且这次隔离双失败（`quarantinedTo: null`，后续保存被拒）→ 无新提示，用户只看到保存报错、不知原内容未保留。建议：至少 `quarantinedTo: null` 的失败级提示不受成功级去重抑制（按 路径+级别 去重）。

### P3-2 `peekCorruptNotices` 不清空 + 桥接去重集随挂载重置 → 渲染层重载重复弹全部历史提示
- 证据：`src/main/corruptJson.ts:40-42` peek 不清空（为 agent 只读快照设计）；`CorruptNoticeBridge.vue:11,24` `shown` 是组件内 Set，挂载即 drain 全部排队提示。渲染进程重载/崩溃恢复/窗口重建（`src/main/index.ts:897-899` activate 重建）后，桥接重新挂载 → 本进程所有历史隔离提示再弹一遍（每条 12 秒）。建议：桥接 drain 后回报主进程已展示（或主进程记录已投递），agent 快照与 UI 投递分开计数。

### P3-3 多本书批注同时损坏时逐条弹 toast，标签不含书名
- 证据：批注按书分文件（`src/main/annotations.ts:53,58` 标签统一「批注」），同步收集会逐本 `listAnnotations`（`src/main/syncReading.ts:47-51`）。N 本书 annotations.json 损坏 → N 条 12 秒 warning 依次弹出，文案只有隔离副本绝对路径能区分是哪本书。建议：同标签批量合并一条（「N 本书的批注数据文件已损坏…」）或标签带书名。

### P3-4 焦点恢复可能抢焦；新页无锚点时仍丢回 body
- 证据：`RealBookStage.vue:1288-1296` 更新前焦点在锚点、更新后 `activeElement === body` 即把焦点塞回停靠锚点。场景：锚点聚焦时按 PageDown 翻页，随即鼠标点纸面（焦点落 body）→ 翻页更新落定后焦点被拽回锚点，此时按空格是打开批注而非翻页。反之翻到无批注页 `target` 为 null，焦点仍丢 body（计划「翻页/换章焦点不丢回 body」在此情形未达；可退到舞台容器）。另：Vue 复用锚点元素给另一条批注时不触发 focus 事件，`rovingNoteAnchorId` 仍是旧 id，聚焦元素会被 sync 设为 -1（停靠点与焦点分离，方向键仍可用、Shift+Tab 回程落点错位）。

### P3-5 `onUpdated` 每帧全舞台扫描锚点
- 证据：`RealBookStage.vue:1293-1297` 每次组件更新都 `querySelectorAll('.real-book-note-anchor')` + 逐个 `closest` 过滤飞页副本；翻页动画逐帧更新 `flips`（`:534-551` rAF 循环），且飞页每条竖带都复制整页锚点，扫描量 = 锚点数×(2+竖带数×2)/帧。当前量级大概可接受，但这是翻页热路径（同文件注释多处为帧率做过优化），建议只在锚点集合可能变化时 sync（页/批注/变体变化），或至少跳过 flipping 期间。

### P3-6 导出文案口径小瑕疵 + 闸门嵌套边角
- `empty` 状态章（源站空章、书可判「完整」`src/main/library.ts:742`）计入 `skippedChapters` 并报「跳过 N 章未就绪」（`useLibraryDownloads.ts:294`），措辞与「未就绪」不完全对齐，用户可能去重下永远空的章。建议文案改「跳过 N 章未下载/为空」或分开计数。
- `purgeExpiredTrash` 若将来被某删除类操作内部调用：外层已持下载预留，内层 `withBookMutation` 再 `tryAcquire` 必失败抛「下载任务进行中」（`src/main/library.ts:238-258` 闸门不在嵌套上下文豁免内；`libraryMaintenance.ts:66` 的嵌套识别只豁免占位计数）。当前唯一生产调用是启动时序调用（`src/main/index.ts:808`，.catch 兜底），无实际触发路径，仅记边角。

## 查过且未发现问题的面

- **TTS 段下标/坐标**：`readerTts.ts:116` 只 map 文本不改段数；`spokenPara`、`onParagraphStart→saveTtsParagraph`、`voiceForParagraph(index)`、跟读滚动 `data-p` 全部仍是原段下标（`useTts.ts:161-193`、`readerTts.ts:86-96,296-307`）。`bodyHash` 算的是原文 `chapterBody`，续播位置校验不受影响。图片段语音文本恒非空（「图片」兜底），不会产生空 chunk 卡死队列。非法标记（路径穿越/坏尺寸/不支持扩展名）原样朗读，与渲染层 `parseChapterImage` 同一判定、页面上同样显示原文，一致不误判；图注含 `|` 由 `parts.slice(3).join('|')` 保留、控制字符已剥。经典/真实书籍共用 `readerTts` 一条接线；浏览页 TTS（`useBrowseTts`）不经正文标记，无需改。分角色音色可能给图片段配角色声（角色标注按原文段下标），仅音色观感，不错位。
- **roving 其余面**：飞页正反面副本 tabindex -1 且被 `noteAnchorElements` 排除，不进停靠序列、Tab 不可达；方向键 stopPropagation 后舞台 window 翻页监听与 Reader 监听都不会双触发（无修饰键时）；到首/末锚点方向键停住不回绕、不翻页（与 roving 惯例一致，PageDown 仍可翻）；Enter/Space 激活、鼠标点击未改；挂载 nextTick + 每次更新 sync，正常翻页/换章（同组件实例、无 key 重挂）后停靠点唯一。
- **损坏提示其余面**：启动时序正确——`getSettings/listSiteRules` 在 `registerIpc` 前触发的隔离先排队（`src/main/index.ts:788-817,843`），窗口建成后桥接先订阅再 drain、两路按 label+路径+文案去重，建成前/建成后/加载中三段都不漏不重（单次挂载内）；重复读同一坏文件不刷屏；隔离改名/复制/双失败三出口都登记，失败文案含可执行下一步；五类标签接线齐全（设置/批注含形状/站点规则/网页标注含 legacy/同步账号），无遗漏的 `readJsonWithQuarantine` 调用点（全仓 grep 核对）；IPC 契约文档、preload 白名单、能力清单三处形状一致（除 P1 的设计文档 §4）；推送频道不进能力清单正确；`app.corruptNotices` 只读、无参数、无副作用，暴露的绝对路径与其它 read 能力口径一致。监听器抛错（窗口已毁竞态）会被各调用方 catch 兜底按空运行，不扩散。
- **导出计数**：成功时 `exportedChapters = chunks.length`、`skippedChapters = 总章数 - ready 数`（`exportBook.ts:143,196,266`），且 ready 章正文空/缺失走整单失败点名（`:149-165`），故成功结果恒有 exported+skipped=总章数、exported=ready 数，无静默缺章；txt/epub 两路都带计数；UI 唯一调用点已接文案，agent 能力描述/结果形状已同步；全部就绪时 skipped=0 走原成功文案。
- **闸门**：`purgeExpiredTrash` 改走 `withBookMutation` 后与删除/还原/清空互斥、恢复/路径切换期间被拒；启动清理在窗口/IPC/下载之前序调用，闸门可正常取得、被拒也有 `.catch(()=>0)` 跳过本次不挡启动；清理本体只 readdir/rm，不嵌套调用删除类操作、无自等（`withLibraryWrite` 只是计数）；占位/预留都在 finally 释放，rm 失败逐条 catch 不漏放。新增测试实跑通过。
- **proxy 死分支确为死**：`applyRemoteSettings` 唯一调用方传 `remote.settings`（`ruleMarketIpc.ts:234`），其来源 `parseSyncBundle→pickSyncSettings` 白名单不含 proxy（`syncCloud.ts:37-45,75-92,432`），旧包残留也被剥；删 `if (remoteSettings.proxy) await applySavedProxy()` 无行为变化，且避免未来误把云端 proxy 应用到本机。`syncCloud.test.ts` 实跑通过。

## 实跑证据（TMPDIR=~/workspace/.tmp-batch6）

- `vitest run chapterImages/corruptJson/exportBook/RealBookStage.ui` 定向用例：12 passed。
- `vitest run library.test -t purgeExpiredTrash`：1 passed。
- `vitest run syncCloud + agentCapabilities.contract + preload/ipcContract`：41 passed，**1 failed（P1-1）**；单跑 contract 复现一致。
- `vitest run useTts/useTts.playback/Reader.ttsFlow/ipcRequiredSets.contract`：10 passed。
- `npm run typecheck`：通过。
- 未跑：全量 test、build、Electron e2e、真读屏/Windows 真机（与计划已知边界一致）。
