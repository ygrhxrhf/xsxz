# HANDOFF

## 横排长章换章陈旧锚点竞态修复（2027-01-02，分支 fix/realbook-stale-anchor-route-20270102，基线 8c0799e，服务器 3，未推送）

- 根因确认：分批超长章批尾=章末翻页 nextChapter→openChapter(短章,0)，短章不分批使连排激活；舞台重排落位前回报上一章旧页锚点，onRealBookAnchorUpdate 把 currentChapter 路由回第一章，watch 重置 realBookBatchStart=0，批次打回第一批（诊断 round-0 start:0/anchor:35 与代码链一致）。另发现落位本身靠比例不可靠：连排窗口未装配时 applyRestore 落合并书首。
- 修复三件：①readerPagedStage 锚点路由守卫——外部换章后、舞台回报新章锚点落位前抑制异章路由（同步 watch 设防；锚点路由自身换章不抑制，快速连跨不受影响；30 秒超时放行防空章/用户已翻走时永久冻结；失同步 fail-safe）。②openChapter 比例 0 显式给带 chapterId 的章首锚点，舞台等页表含该段再落位。③realBookStagePagination 连排比例 0/1 按当前章首/末段锚点落位，不落合并书首/末页。
- 回归测试 14 项（守卫 10 + 落位 4，修复前 11 项红）：陈旧锚点不路由、落位后往前/往回跨章、快速连跨两章、搜索跳转、超时放行、令牌失效、失同步抑制、NaN。
- 独立对抗审查 P1×3/P2×5/P3×3，报告 `.multi-agent/review-stale-anchor.md`；已修永久抑制/令牌残留/fail-open/NaN，未修项有理由（ABA 同步 emit 无在途队列、竖排迁窗既有防滑回、连排窗口整章装配）。审查修复首版 5 秒超时被 e2e 证伪（落位窗口内放行陈旧锚点，横排复现 16/18），改 30 秒 + 显式章首锚点后落位正确（第二章 anchor:0 page:154）。
- 验证（服务器 3 顺序跑）：typecheck 0（13.0s）、lint 棘轮 0 error/144 warning 持平、FORMAT_BASE=8c0799e format:changed 通过（5 文件）、build 0（12.3s）、全量 test 313 文件/3203 项全过（78.2s）、竖排长章 e2e 12/12（3.9s）、横排长章 e2e 连跑两次均 18/18（153.7s/151.9s）。修复前横排稳定 16/18。
- 边界：Windows 真机未验；竖排连排跨章无 e2e（单测+竖排长章 e2e 覆盖）；守卫接线时序靠 e2e 覆盖、纯函数单测不测 sync watch；落位锚点永不来时跨章路由最长延迟 30 秒。下一步：xsxz 旁聊推送开 PR（必需检查 test+hold-labels+e2e），本分支未推送、未动 GitHub。

## 第六批体验与透明度打磨（2027-01-02，分支 polish/batch6-experience-20270102，基线 343717a，未推送）

- 五项完成：图片段 TTS 读图注、RealBookStage 批注锚点+卡片 roving tabindex、损坏 JSON 隔离中文提示（五类+形状损坏）、导出跳过章数透明化、删 proxy 死分支+purgeExpiredTrash 维护闸门。独立审查 P1×1/P2×3 已修复（9999a77），报告 `.multi-agent/review-batch6.md`；P3 部分未修（见计划断点记录）。
- 验证：typecheck/build 0、lint 棘轮 144 持平、format:changed 通过、全量 test 3188/3189（1 项负载超时单独复跑全绿）、竖排 e2e 12/12；横排长章 e2e 主会话复跑 18/18 全过。下一步：主会话推送开 PR（必需检查 test+hold-labels+e2e）。

## 体检第五批（2027-01-01，分支 fix/health-batch5-polish-20270101，基线 7a57796）

- 计划 1-6 步完成：独立审查无 P1、7 项 P2 已修复；主会话 build、竖排 e2e 12/12、横排 18/18、全量 test 311 文件 3184 项（1 项契约断言随经典图片改形更新后定向全绿）。下一步推送开 PR。

- 第 1 步（本地提交，未推送，未动 .github）：plan:status 分层。每份计划标题下标分层标记（当前/历史归档，只能一处，漏标/标错/重复判失败）；第五批标当前、其余 77 份标历史归档，未删任何历史未勾项（仍 19 项/11 份，只汇总展示，--all 看明细）。退出码只由当前计划未勾、分层问题、脏工作区决定。新增 scripts/plan-status.test.mjs 10 项钉住分层行为；TEMPLATE/AGENTS 同步约定。
- 第 2 步（本地提交，未推送，未动 .github）：IPC 契约测试行为化切片。`src/preload/ipcContract.test.ts` 不再正则读 preload 源码：mock electron 后真导入 `src/preload/index.ts`，取 contextBridge 实际暴露的 api（断言只以 `api` 名暴露一次），逐个真调用 23 组全部方法（万能 Proxy 入参），从 invoke/on 的实际参数枚举 190 条 invoke + 19 条 on* 频道。新增行为断言：每方法恰好触发一条频道且频道不重复、invoke 方法返回 Promise、每个 on* 转发 payload 且退订移除同一 listener、agent 能力清单频道与 preload 实际 invoke 逐一一致。
- 覆盖对照（不降）：改前 ipcContract 5 项 + ipcChannels 2 项 = 7 项；改后 ipcContract 9 项。原 5 项语义全保留（文档形状逐组、invoke⊆handler、handler⊆invoke、on*⊆发送方、文档频道双向）；ipcChannels 独有的「主进程推送⊆preload 监听」并入为第 7 项，其 handler>50 / senders>5 防假绿守卫保留并收紧（handler>150、invoke>150、on*>10），故删除 `src/main/ipcChannels.contract.test.ts` 不丢覆盖。变异验证：临时把 `shelf.list` 改名，4 项变红，还原后全绿。
- 改不动的部分：主进程 handler/推送频道仍扫源码文本。注册入口 `registerIpc()` 在 `src/main/index.ts`，与 app 生命周期/窗口/session 绑死，导入即启动应用；21 个 register*Ipc 模块都要注入真实 deps 且拉起整张主进程依赖图，为枚举频道名全量实例化收益低、易带副作用。文档侧（ipc-contract.md 形状与频道表）本就是文档，解析它不算源码文本断言。agentCapabilities 契约的 handler 侧同理保留文本收集，但清单已新增与 preload 行为枚举的交叉断言。
- 第 3 步（本地提交，未推送，未动 .github）：无障碍。WebGL 横排去掉命中层整层 aria-hidden（曾内含可聚焦批注按钮、正文对读屏不可见），透明文本层即正文替代：左右页 role=group+「左/右页正文」（竖排「正文」）、段落文本/批注按钮 aria-label/图片 alt 可感知，页眉页码划线等装饰件各自 aria-hidden 不变；批注按钮 :focus-visible 时 opacity 1+描边（平时 opacity 0 交纹理绘制，键盘焦点不再盲聚焦）。经典模式段落朗读按钮改 roving tabindex：整章一个 Tab 停靠点（曾逐段停靠、长章可达 2000），↑/↓ 逐段移焦、Home/End 首/末段、Enter/Space 原生激活、鼠标照旧，窗口化时停靠点回退窗口首段、换章复位章首，快捷键面板已补说明；批注锚点与段角标退出 Tab 序（tabindex -1，鼠标照旧），段下批注卡片保留唯一停靠点。
- 第 3 步证据：定向 vitest RealBookWebGLStage 17 + Reader.accessibility 28（含新增 3 项：aria-hidden 内无可聚焦不变量、roving 单停靠+方向键/Home/End、批注三件套只留卡片）+ marks/ttsFlow/realBook 47 全过；typecheck（含 vue-tsc）通过；lint 棘轮 0 error / 144 warning 基线持平；FORMAT_BASE=7a57796 format:changed 通过。边界：真读屏（NVDA/JAWS）未验，文本层按行分 span、读屏逐行念的体验未调；CSS 3D 回退舞台（RealBookStage）批注锚点仍逐个 Tab（数量=批注数，非段落数），不在本步范围。
- 第 4 步（本地提交，未推送，未动 .github）：①连排预载字节预算。曾前后各预读 30 章（至多 60 章）全量并行入内存、只按 2600 段裁窗，段少但每段极长的章能把几十 MB 正文常驻。现 `realBookWindow` 加 `maxBodyBytes`（4 MiB，普通章约 9 KB、60 章约 0.5 MB，正常书无感）与纯函数预载调度 `preloadWithinByteBudget`：前向近→远、再后向近→远小批（6 章）并发读，批间复核预算，超预算远章不发 readChapter、已缓存远章点名淘汰立即释放，读失败/塞不下封住该方向（不跳章保连续）、另一方向仍可用剩余预算，当前章永远保留（自己超预算也进，锚点不丢）；窗口裁剪同预算同序，翻页/锚点只看装配后窗口、落位不变。②ResizeObserver 合并到帧：新增 `src/renderer/resizeCoalesce.ts`（一帧连发只跑一次、回调读当下尺寸故最终值不丢、cancel 卸载清理、无 rAF 同步退回），接 RealBookStage 重排、WebGL 舞台投影/命中/文本层、WebGL scene setSize、竖排扁平缩放、思维导图 applyAutoView、AtlasMap resize、Browse bounds 上报（含 window resize 同路，抽屉/TTS watcher 仍同步）。未动：Reader 可见性 RO（廉价布尔、重入重置时机敏感）、ReadingLineAid（本就 rAF 合并）。
- 第 4 步证据：定向 vitest 8 文件 180 项 + 6 文件 54 项全过（realBookWindow 22 含新增 10：UTF-8 计量与 TextEncoder 对照、字节封顶/当前章超预算/前向大章后向小章/段落估算、预载分组断章与半径、超预算少读远章不发 load、缓存淘汰、失败封方向与过期停批、当前章超预算不预载；resizeCoalesce 4：一帧连发只跑一次且最终值不丢、跨帧逐帧、cancel 后可重排、回调内再排不重入；RealBookStage/WebGLStage/realBook/accessibility/Browse 契约/导图/scene/长章批/分页契约/bookView/pageTurn 回归）；typecheck（含 vue-tsc）通过；lint 棘轮 0 error / 144 warning 基线持平；FORMAT_BASE=7a57796 format:changed 通过（19 文件）。
- 第 4 步边界：预算按整章正文 UTF-8 字节计（段落数组/纹理等派生内存不在内）；同批并发最多多读一批（6 章）才停，瞬时内存有界但非零；真机拖窗口边框的帧率未测（合并逻辑已单测）；窗口因预算变短时翻到窗外走既有换章/重装配路径，未做 e2e。
- 第 5 步（本地提交，未推送，未动 .github）：经典模式图片标记渲染。曾经典滚动把独立成段的 `[图]文件|宽|高|图注` 当字面文本摆给读者（真实书籍/书页早已渲染真图）。现 renderedParas 给图片段带 image 视图模型（复用 parseChapterImage + spbf-image 协议），模板在同一 `<p data-p>` 内渲染 ClassicChapterImage：img 带 alt（图注/「章节配图」兜底）+ figcaption 纯文本插值、宽高比预留防跳版、lazy 加载；加载失败或地址未过白名单换占位框（role=img + aria 说明），换 src 清失败态。段落下标/segs/批注角标与段下批注/TTS 按钮/roving 停靠都不变；图注与占位文案排除在选区坐标与段内偏移换算外（跨图片段选区坐标不变，端点落图注作废），图片段为已读边界时按整段几何计进度、锚点落图片段按段元素边对齐不退比例；超长章图片段不走 content-visibility 估高，竖排图片块回横排。共享层收紧：parseChapterImage 文件名严格白名单（与协议扩展名一致，拒点开头/连续点/穿越/svg/exe 双扩展）、宽高只认封顶十进制整数、图注剥控制字符；新增 chapterImageSrc 书 id+文件名双白名单才拼协议地址。非法标记按普通纯文本段原样显示。
- 第 5 步证据：定向 vitest 4 文件 35 项全过（chapterImages 白名单/src、ClassicChapterImage 5：真图 alt/图注/宽高比、无图注兜底、失败占位+换图恢复、空 src 占位、图注 HTML 记号纯文本；selectionOffsets 跨图片段坐标；Reader.bookView 真挂载经典模式真图+非法标记仍文本+data-p 下标不变）；回归 marks/accessibility/progressFlow/pagination/RealBookStage/exportBook/main chapterImages/vertical/realBook 9 文件 143 项（首跑 2 项因注释含禁用字面失败、改措辞后相关 3 文件 38 项复跑全绿，其余 141 项首跑即过）；含图片标记的 importEpub/竖排分页/WebGL 等 5 文件 40 项全过；typecheck（含 vue-tsc）通过；lint 棘轮 0 error / 144 warning 基线持平；FORMAT_BASE=7a57796 format:changed 通过（28 文件）。
- 第 5 步边界：真 Electron 里 spbf-image 实际出图未跑 e2e（协议与真实书籍同路、组件 src 已钉）；图片段 TTS 仍读标记原文（既有行为，未在本步改）；图片段内批注锚点小圆点不渲染，角标与段下批注卡片照旧；选区端点落在图注不能划线（图注不在正文坐标上）。
- 独立审查 P2 修复（本地提交，未推送，未动 .github）：①连排预算结算严格按 flat 顺序——扫描只登记本轮条目，已缓存章不抢先 retain，未缓存凑批并发读后按序结算（探针：未缓存大章排已缓存小章前时近章先占预算；近章塞不下封方向时其后已缓存一并淘汰）；预算开轮前已满不发新读、剩余已缓存点名淘汰。②换书跨书串图：chapterBody 所属书 id 快照 chapterBookId，经典图片 src 按快照拼（换书时 book 先切、正文后到，旧章图片不再串新书同名文件）。③图片失败占位去 min-height，与 img 同宽同宽高比同盒不跳版。④WebGL 翻页焦点恢复：换页前焦点在舞台内时，落位后恢复到新页首个可见批注按钮，无批注回舞台容器（tabindex -1），不丢回 body。⑤plan:status 零当前计划判失败；递归扫描子目录、扩展名大小写不敏感（TEMPLATE 任意层级除外）。⑥preload 契约记录 invoke payload，抽查 dialog.openDirectory title、library.setUpdatePaused chapterTitle 改名、generateCover/generateMindmap force、updateChapterBody restoreRaw、ai.createThread title、chapterNote 双确认键。⑦handler 扫描加词边界（unregister/fooRegister 不误报）并剔除整行注释（行尾注释仍会被扫到，为可行范围取舍）。
- 下一步：第 6 步全量验证（typecheck、lint 棘轮、format、build、全量 test、Electron e2e）。

## 巨型 SFC 拆分（2027-01-01，分支 refactor/giant-sfc-split-20270101，基线 1c166e1）

- 计划 1-5 步完成：独立审查无运行时 P1/P2，契约假绿 P1 与覆盖 P2 已修复；主会话 build、竖排 e2e 12/12、横排 e2e 18/18、全量 test 3136 项（1 项白名单补齐后定向全绿）。下一步推送开 PR。
- 计划 1-4 步完成（本地提交，未推送，未动 .github）：行为不变的脚本职责拆分，模板/CSS 逐字未动，deps 注入、模板同名变量不变，契约测试改走 testSupport/*Surface.ts 拼接源码面、强度不降。
- Reader.vue 8146→4895（-39.9%）：拆出 readerRenderWindow/readerTts/readerSelectionPanel/readerPagedStage/readerScrollProgress/readerSearch/readerMindmapPanel/readerMemoryPanel/readerAiSettings/readerSchedule 共 10 模块。定向 Reader.* 35 文件 233 测试 + main 契约等 116 测试全过。
- Browse.vue 4363→2955（-32.3%）：browse/ 下 8 个 useBrowse* composable（起始页/下载/阅读视口/网页标注/AI/自动滚动/TTS/目录偏好）。定向 4 文件 36 测试全过；全量 test 309 文件 3136 测试全过（1 个无关 unhandled error）。
- RealBookStage.vue 4187→2940（-29.8%）：realBookStagePalette/Layout/Gestures/Pagination/PageView 5 模块，wheel 仍只父层处理一次。RealBook 定向 34 文件 320 测试全过。
- Library.vue 3649→2680（-26.6%）：libraryPage/ 下 8 个 useLibrary* composable（网页书架/筛选网格/下载/质量/回收站统计/编辑封面/前情提要/卡片菜单；目录避开 .gitignore 未锚定 library/ 规则）。定向 4 文件 48 测试全过。
- 每文件均过 typecheck（含 vue-tsc）、lint 棘轮（144，Reader 拆分顺带降 145→144 并锁新基线）、FORMAT_BASE=1c166e1 format:changed。
- 审查修复（P1+P2）：accessibility 契约 openChapter 切片改读 Reader.vue 本体切到滚动锚点接线注释并守卫两端下标（临时删 openChapter 内 showRawThisChapter 重置实测该测试变红、还原后绿）；七份手写拼接契约统一 readerSurface()（readerAssistant/readerSelection 补进源码面）；四个 Surface 头注释改述 indexOf 切片须两端同文件；Reader 接线 getter 惰性调用注释、pendingScrollPara 声明提前。定向 9 文件 51 测试全过，typecheck/lint 棘轮 144/format 通过。
- 未做：计划第 5 步全量验证（build/全量 test/Electron e2e 统一跑）、第 6 步推送开 PR。readerScrollProgress deps 较宽（62 项），后续再拆先收拢共享状态。

## 体检第四批：隔离与代理收尾（2027-01-01，分支 fix/health-batch4-isolation-proxy-20270101，基线第三批 HEAD bc08d4a）

- 主会话全量验证：typecheck（含 vue-tsc）/lint 棘轮 145/format/build 通过；全量 test 309 文件 / 3136 项全过（首跑 1 项抖动失败，复跑全绿）；竖排长章 e2e 12/12。独立审查无 P1，6 项 P2 已修复。下一步推送开 PR（.github 分离）。

- 已做第 1 步（本地提交，未推送）：腾讯地图远程脚本隔离。新增独立本地页 `src/renderer/map-frame.html`（自带 CSP：default-src 'none'，script-src 只放行腾讯域 map.qq.com/*.qq.com/*.gtimg.com），装进 `sandbox="allow-scripts"` iframe（opaque origin、无 preload、无 window.api、摸不到父 DOM/存储）；父子只走 postMessage 白名单（入 init/markers/center/fit，出 boot/ready/error/jump/markers-unsupported），入站三重校验 source/origin 'null'/形状，jump 只带 placeId、锚点按本地地名查。删 `tencentMapLoader.ts`（主渲染进程注入远程脚本的旧路径）；生产 CSP script-src 仍 'self' 不放宽，新增 frame-src 'self'；构建多入口产出 map-frame.html 且不叠主 CSP；主窗口加 will-frame-navigate 子框架守卫（只许本地 map-frame.html）。标记/信息窗/居中/全局/区域/手工标注/候选居中都改走帧命令，帧未就绪排队、ready 重发。
- 第 1 步证据：定向 vitest 3 文件 35 项全过（tencentMapFrame 协议+隔离契约 8、BookMapPage.ui 16、remoteViewGuards 11）；typecheck（含 vue-tsc）通过；lint 棘轮 0 error / 146 warning 基线持平；FORMAT_BASE=bc08d4a format:changed 通过；build 通过且 out/renderer/map-frame.html 产出、index CSP script-src 'self' 未放宽；真 Electron 探针（假 Key）：帧 origin 'null'、父 DOM/storage blocked、帧内 window.api undefined、主帧 window.qq undefined、boot/error 消息正常回传、腾讯脚本元素只进帧内。
- 第 1 步边界：无真实腾讯 Key，联网底图/瓦片/标记真机未验（假 Key 脚本被腾讯拒绝；VM 代理证书亦干扰）。sandbox 无 allow-same-origin 下腾讯脚本若强依赖 storage 可能异常，需真 Key 验证；不行再评估 WebContentsView 独立 session。帧内 CSP 出站已收紧到腾讯域（审查修复，见下）。
- 已做第 2 步（本地提交，未推送）：外部请求统一走 session 代理。新增 `src/main/sessionFetch.ts` 统一出口（Electron 内 net.fetch 认 defaultSession 代理、单测退回全局 fetch、流式 body 原样透传；aiFetch 改转发兼容）。盘点并迁移全部主进程裸 fetch：同步（ruleMarketIpc）、Craft 推送/拉取、ima、MCP craftSession、地图地理编码（mapPlaces/mapIpc）、内核下载（proxyKernel）、AI 模型列表、atlas 识别/本地视觉、tierSense、广告规则拉取；原直连 net.fetch 的订阅拉取/自动更新/规则清单/内核安装也收进统一出口。页面内注入脚本（chapterApi/download/ocrText，走浏览会话含登录态与代理）与 coverProtocol 的 file:// 本地读不属主进程出口，契约测试钉住除此之外无裸 fetch。明文 HTTP 携带凭据（Authorization/Cookie/token 类头、查询串 token/key、URL 内嵌密码）console.warn 一次/origin，只报 origin 不回显凭据；回环不警告。代理 bypass 默认补 localhost/127.0.0.1/::1，防本机网关被送进代理。
- 第 2 步证据：定向 vitest 16 文件 180 项全过（sessionFetch 警告/去重/流式/契约、aiFetch、proxy、aiModels、mapPlaces、ruleMarketIpc、proxyAutoUpdate、craftIpc/craftPull、craftSession、tierSense、atlasRecognition、adRequestFilter、proxyKernel、ai.transport/ai.stream）；typecheck 通过；lint 棘轮 0 error / 145 warning（基线已更新 146→145）；FORMAT_BASE=bc08d4a format:changed 通过（29 文件）。
- 第 2 步边界：请求警告走日志通道，设置页保存明文端点另有 UI 提示（审查修复，见下）；net.fetch 对 MCP SSE/流式与各端点的真实代理链路未联网验证（单测 mock 兼容已钉）；订阅模式下 defaultSession 代理由内核托管，sessionFetch 与浏览共用同一出口。
- 已做第 3 步（本地提交，未推送）：sing-box 内核完整性。固定版本 1.14.4 + SHA256 哈希表（win/darwin/linux 压缩包哈希与 GitHub Release API asset digest 核对一致、二进制哈希取自已验压缩包内解出文件，升级路径写在 proxyKernel 哈希表注释）；installKernel 验压缩包+二进制双哈希、表外版本拒绝安装且不下载、已就位二进制哈希不符重新下载覆盖；startKernel 运行前复核二进制哈希，不符拒绝运行。节点凭据临时 config：stop/启动失败/spawn 失败都删、写入 mode 0o600、应用启动 cleanupKernelConfig 清崩溃残留 config 与 .download。订阅 insecure=1：ParsedNode.insecure 标记，概览/节点下拉标注、运行状态 warning + console.warn 双通道提示。本地代理无认证收口：pickFreePort 在 21000–43999 宽区间密码学随机偏移起扫（审查修复，见下），入口仍只绑 127.0.0.1（既有测试钉住）。
- 第 3 步证据：定向 vitest 3 文件 68 项全过（proxyKernel 25、subscription 30、proxyRuntime 13），含哈希不符拒绝安装/运行、表外版本不下载、崩溃残留清理、启动失败/stop 不留 config、随机偏移、insecure 标记与 warning；typecheck 通过；lint 棘轮 0 error / 145 warning 基线持平；FORMAT_BASE=bc08d4a format:changed 通过（37 文件）。三平台官方资产实下载验哈希与表一致。
- 第 3 步边界：本地代理仍无认证（同机其它进程猜中随机端口仍可用），未做 inbound users 认证（需 Chromium 代理认证接线，风险另评）；手动放的其它版本内核会被拒绝运行，需重新下载固定版本；Windows 上 config 0o600 只是尽力而为；libcronet 伴随库仍未随装（naive 协议既有缺口，不在本批）；真机 Windows 下载/启动未验。
- 已做第 4 步（本地提交，未推送）：WebGL wheel 双处理修复。删 RealBookWebGLStage 的 @wheel/onWheel 与无监听者的 update:zoom emit，滚轮只由父层 RealBookStage viewport 处理一次（子舞台事件冒泡到父层，WebGL 与 CSS 回退同一路径）；此前 macOS 无修饰滚轮子舞台翻一页、冒泡父层再翻一页。新增 realBookWheel.contract.test 钉住子舞台无 @wheel、父层唯一 @wheel、mac 无修饰 pan/带修饰与非 mac zoom 意图。
- 第 4 步证据：定向 vitest 3 文件 60 项全过（realBookWheel.contract 2、RealBookWebGLStage、RealBookStage.ui）；typecheck 通过；lint 棘轮 0/145 持平；FORMAT_BASE=bc08d4a format:changed 通过（40 文件）。
- 第 4 步边界：macOS 真机滚轮未验（意图判定与单处理契约已钉）；Reader 经典模式 onContentWheel 是另一视图，不在双处理范围。
- 已做第 5 步（本地提交，未推送）：spbf-* 协议 CORS 收紧 + 站点规则同源加强。新增 protocolCors：只对应用自身 origin（生产 file://、开发回环 127.0.0.1/localhost/[::1] 任意端口）回显 ACAO+Vary，远程/opaque 'null'/无 Origin 不发 ACAO；atlas/font/image/map 四协议去 ACAO:* 统一走它（cover 本就无 ACAO）。Electron 实测：file 页图片匿名加载与 FontFace 带 Origin: file:// 且回显后可用、画布不污染；远程 http origin 匿名图片无 ACAO 被拒。chapterApi sameOrigin 从只比主机名加强为协议+主机+端口全比（URL.origin 归一默认端口），同主机降级 http/异端口/子域的规则模板（含 POST）拒绝；页面注入脚本再核 location.origin，跨源带凭据请求不发出。
- 第 5 步证据：定向 vitest 2 文件 25 项全过（protocolCors 3、chapterApi 22），含四协议无 ACAO:* 契约、异协议/异端口/子域 POST 模板拒绝、默认端口同源放行、vm 执行页面脚本跨源 POST 不发出；typecheck 通过；lint 棘轮 0/145 持平；FORMAT_BASE=bc08d4a format:changed 通过（48 文件）；真 Electron 探针验证 Origin 行为（见上）。
- 第 5 步边界：Electron 自定义协议 fetch 不带 Origin、ACAO 对其不生效，访问控制靠 handler 路径白名单+协议只注册默认 session（浏览分区 persist:novel 无 spbf-*）；主窗口内 sandbox 地图帧靠其 CSP connect-src 挡 spbf-*。extract 的 sameDomain（链接跟随，非带凭据请求）维持协议+防降级口径，未加端口比。Windows 真机未验。
- 独立审查 6 项 P2 修复（2027-01-01，本地提交 `2348d7e`/`05e6ae9`/`a18ab3a` 及 chapterApi 提交，未推送）：①地图帧 CSP connect/img/frame/child/font 全收紧到 *.qq.com/*.gtimg.com（瓦片域同此口径，无真 Key 未实测，若腾讯另用 CDN 需补域）；②子框架守卫要求与 index.html 同目录同 host 的 map-frame.html（拒 UNC/异目录同名），去 about:srcdoc 放行，boot 只首次 init 前响应、Key 不重发（重试换新帧）；③sing-box 端口抢占：spawn 前占用复核、监听后 250ms 观察窗复核子进程存活（抢占致 bind 失败退出判 portOccupied 换端口重试 3 次）、意外 exit 清凭据 config 并通知上层、端口区间扩到 21000–43999（随机防猜口径修正：无认证入口同机进程仍可逐个试，宽区间只抬成本）；④停内核/启动失败/意外退出复位 novel+defaultSession 到保存偏好（订阅模式未运行=直连，index 注入 resetter）；⑤HTTP 凭据警告扩 api-key 变体/auth/路径与查询长 token，设置页保存 AI/向量/封面/地图识别/订阅明文端点 message.warning 提示（共享 plainHttpEndpoint 判定）；⑥chapterApi 规则 POST 路径章节关键词白名单，页面脚本 redirect:'error' + res.url origin 校验。
- 审查修复证据：定向 vitest 9 文件 119 项全过（remoteViewGuards/tencentMapFrame/BookMapPage.ui/proxyKernel/proxyRuntime/sessionFetch/plainHttpEndpoint/Settings 契约/chapterApi），含 UNC/异目录/srcdoc 拦、boot 重发不重发 Key、抢占换端口、意外退出清 config+复位、停/失败复位直连、长 token 警告、POST 写端点拒绝与跨源重定向拦截；typecheck（含 vue-tsc）通过；lint 棘轮 0/145 基线持平；FORMAT_BASE=bc08d4a format:changed 通过（51 文件）。
- 下一步：计划第 6 步全量验证（build/全量 test/Electron e2e）后推送开 PR。

## 体检第三批：门禁与体验（2027-01-01，分支 fix/health-batch3-gates-experience-20270101，基线第二批 HEAD ec9a196）

- 已做 1-6 步（本地提交，未推送）：①vue-tsc 进 typecheck（typescript 降 ^5.9、target ES2022、43 个存量错误全修）；②Windows pack 冒烟 CI job + lint 警告棘轮（基线 146）；③Dependabot、未声明传递依赖显式声明、许可文件进包；④经典滚动 capture 节流：`readerProgressWriter.schedule` 只登记脏标记，capture 延迟到滚动停稳 250ms 防抖（连续滚动/自动滚屏不再同步跑 querySelectorAll+Range 二分+整章哈希），bodyHash 单条缓存（`createTtsBodyHashCache`），`visibleReadEnd` 段顶二分（`lastIndexStartingBefore`）；切章（含同章重载）/关书/失活/visibilitychange/换渲染层/换方向前 writeNow flush，上下文键（书|章|renderGeneration|渲染层|方向）让漏 flush 的旧脏标记丢弃不串章，容器隐藏时 capture 返回 null 保留脏标记回页补抓。⑤经典竖排超长章窗口化（完整版，非保守切片）：`isLargeChapter` 不再排除竖排，复用横排 240 段窗口/30 段余量；占位沿阅读轴撑尺寸（竖排撑宽）、视口中心段二分、迁窗补偿与比例落点走 readerAxis（竖排负 scrollLeft）、搜索精确定位竖排量段宽；锚点恢复/进度/批注/搜索跳转共用 waitForParagraph 迁窗路径，坐标不变。新增 `scripts/classic-vertical-long-chapter-e2e.mjs`（`npm run e2e:classic-vertical-long`）。⑥远程视图守卫统一（`remoteViewGuards.ts`）：隐藏下载/镜像预取/阅读/探针视图弹窗拒绝、主框架只许 http(s)/about:blank、禁 webview 附着；主窗口弹窗拒绝（http 外链转系统浏览器）、主框架导航只许同文件/同源；persist:novel 会话下载拦截。站点规则正则防护（`regexSafety.ts`）：长度上限外拒绝嵌套量词/重叠分支量词/反向引用等灾难性回溯形状，siteRules 落盘与 extract 清理双处把关。
- 独立审查修复（2027-01-01，本地提交 `496f946`/`0177832`/`30a2752`/`69536fb`，未推送）：P1①正则防护改递归下降 AST 分析（`regexSafety.ts`）：嵌套量词含多层括号/{1,}/{20} 外层、相邻重叠量词（a*a*、.*.*）、量化分组分支首集重叠（标记穿透括号传播）、量化可空子树、反向引用/断言一律拒绝；(收藏|推荐|月票) 类正常规则不误杀；extract 用户正则只测 ≤2000 字短段落纵深防御；保存规则被拒行经 upsert warning 在设置页提示，不再静默删行。P1②进度 writer 加 maxWait 2s：连续滚动/自动滚屏至少每 2s capture 落盘一次，切书架关窗最多丢一小段。P2 进度：切渲染层/阅读模式改值前 flush（setBookView/setReadingMode，watch 里再抓已换上下文键会丢旧脏标记）；迁窗先 refresh avg 再量测/补偿，avg 用首尾跨度含段间距；视口中心在已渲染区间段间空隙（批注卡）不比例迁窗；章节 loading 时 capture 返回 null。P2 守卫：浏览 View will-navigate/will-redirect 只放行 http/https/about:blank；下载拦截按 webContents 来源区分，浏览附件放行系统保存框、隐藏视图取消；隐藏视图补 will-redirect 与 loadURL 入口白名单，sameDomain 比协议且 https 不降级；主窗口 file: 只放行当前 index.html；守卫对缺方法测试桩容错（修 download.hydrate/download 共 8 项既有失败）。P2 许可：builder 后置正向模式捞回 LICENSE/NOTICE/COPYING（含 .md/.txt），third_party 随包；许可表改从 package-lock license 字段生成并含 bundle 依赖 vue/naive-ui 闭包（397 组件），`--check` 挂 CI lint job，生成文件进 prettier 忽略。P3：Dependabot ignore typescript >=6（等 vue-tsc）；pack 校验主 exe 名「小说浏览器.exe」与 app.asar 存在。
- 审查修复验证：typecheck（含 vue-tsc）通过；lint 棘轮 0 error / 146 warning 基线持平；`FORMAT_BASE=ec9a196 npm run format:changed` 通过（47 文件）；定向 vitest 9 文件 231 项全过（remoteViewGuards/siteRules/extract/download.hydrate/download/progressWriter/readerPager/progress 契约/progressFlow），含审查绕过样本、maxWait、下载来源区分；许可表 `--check` 通过。
- 已验证证据（第 4、5 步）：typecheck（含 vue-tsc）通过；lint 棘轮 0 error / 146 warning（基线持平）；`FORMAT_BASE=ec9a196 npm run format:changed` 通过；定向 vitest 11 文件 83 项全过（progressWriter/ttsPosition/readerPager/readerAxis/vertical/progress 契约/progressFlow/searchHits/marks/longBookBatch/pagination）；Linux Xvfb + ELECTRON_DISABLE_SANDBOX=1 真 Electron 竖排长章 e2e 12/12（2600 段 DOM 封顶 240、锚点 1500 迁窗 1380..1619、占位撑宽 111780px、章末 2360..2599+下一章卡、回章首、逐屏滚动迁窗中心有正文、停稳进度落盘 paragraphIndex=177）。第 4 步提交 `9100cf2`。
- 已知边界：占位尺寸是平均段长估算，首次实测前滚动总长会漂移一次（e2e 中 scrollWidth 208792→170508），迁窗补偿钉住视口中心段、锚点恢复走精确 Range，不靠估算落点；竖排窗口内段落关 content-visibility（横排估宽口径不适用，窗口已封顶 DOM）；视口中心落在批注块/占位间隙时迁窗走比例估算（横排既有口径）；连续滚动/自动滚屏期间进度只在停稳 250ms 后 capture（与旧版 1 秒防抖落盘同理，崩溃丢最后一段滚动距离，flush 点已覆盖切章/关书/失活/转后台）；Windows 真机未验。
- 第 6 步证据：remoteViewGuards.test 5 项 + siteRules/extract 78 项全过；typecheck/lint 棘轮/format 通过。
- 主会话全量验证：typecheck（含 vue-tsc）/lint 棘轮/format（47 文件）/build 通过；全量 test 305 文件 / 3096 项全过；Electron 竖排长章 12/12、横排长章 18/18。
- 未做：计划第 8 步推送开 PR。地图隔离、代理统一 net.fetch、巨型 SFC 拆分、契约测试大迁移不在本批；e2e 抬必需检查需所有者改分支保护。
- 计划见 `.multi-agent/plan/health-batch3-20270101.md`（1-7 步及审查已勾，第 8 步推送开 PR 待完成）。历史遗留未勾计划仍会让全局 `npm run plan:status` 非 0。
- 下一步第一条命令：推送分支并开 PR，必需检查通过后 squash 合并

## 体检第二批：数据可靠性（2027-01-01，分支 fix/health-batch2-data-reliability-20270101，基线第一批 HEAD 2e1001d）

- 做了（计划 1-7 步全勾）：①坏书隔离：备份逐本校验，坏书/孤儿目录排除并在 `skipped` 点名（zip 内 index 同步剔除），好书照常备份/恢复；只有坏书时拒绝并点名；自动备份跳过坏书时记 lastError。搬迁坏书/孤儿原样复制不阻断、`skipped` 点名，索引本身损坏仍停下。EPUB 章图改建书成功后落盘，导入失败不留孤儿图片目录。②`updateSettings` 串行队列防并发覆盖；改 libraryPath 时下载/导入/AI 在途拒绝（中文原因，agent settings_set 走同一 IPC 同样受闸），目标先验可写再持久化。③损坏 JSON 隔离：新增 `corruptJson.ts`，settings/annotations/site-rules/web-annotations/sync-account 解析失败（annotations 形状不对也算）改名 `.corrupt-<时间>-<随机>` 保留原内容，按空运行，后续保存不覆盖隔离副本。④限额（`importLimits.ts`）：导入 txt/epub 单文件 512MB 先 stat 后读；EPUB 条目 2 万/单文件 256MB/解压总量 1GB 预检，章图单张 8MB、2000 张、总量 256MB；下载章图标记路径补每章 20 张/64MB 封顶；备份恢复 zip 2GB、条目 50 万、单文件 512MB、解压总量 8GB，声明大小预检 + 实际解压字节复核。⑤导出原子化（临时文件+改名，失败清临时不毁旧导出）；已就绪章节缺失/损坏明确报错点名且不写文件（未就绪章仍只导 ready 子集，属既有口径）。⑥同步 apply 前本地指纹比对（预览后本地变了拒绝并要求重新预览，sync.apply 与 sync.run 带 token 两条路都查）；传输 30 秒超时、响应 16MB 流式封顶。⑦自动备份启动查一次后每 6 小时周期复查（`scheduleAutoBackupChecks`，重叠跳过，退出停表），启动忙不再整周跳过。
- 独立审查修复（2027-01-01，本地提交 `4dacd09`/`0adf21f`/`1e1820f`/`b1a398c`/`882ceff`，未推送）：P1①改 libraryPath 同步占位（`withLibraryPathSwitch` 计数在 await 前登记、并发改路径串行排队、占位覆盖排队期），下载/镜像/导入/AI（aiStart/aiExclusive）/备份恢复搬迁（beginLibraryRestore）/删除类入口查占位拒绝；空路径先解析默认再判定，路径 resolve 规范化比较（Windows 大小写不敏感），同路径不查忙不切运行时。P1②网页标注 save 入队捕获 {path,snapshot}，reset 先排空 pending、同路径不重置、恢复/搬迁 force 重置，load 单飞+generation 防旧数据进缓存。P1③备份创建按恢复限额预检条目/单文件/总量并点名，staged zip 超恢复上限发布前失败，限额可注入。P1④同步超时定时器保留到 body 读完解析完，body abort 归类超时，超限/非 2xx cancel body。P2：skipped 非空自动备份不轮换；损坏隔离 rename 前哈希/inode 校验、变了不隔离且重读判定、rename 失败 copy 保留；settings loadRaw 单飞+generation，整份写回走同一写串行链、迁移旧快照过期跳过；同步部分写回失败更新指纹为写回后状态保留令牌，同令牌并发 apply 同步认领互斥；自动备份 tick 先判启用/到期再抢锁，disabled/notDue 清「暂未完成」假报；EPUB/章图超限丢图按 URL/路径去重计数，导入结果与下载进度/侧栏文案可见。
- 审查修复剩余边界：后台 AI（概览/追剧/语义索引）直接入队不经 aiStart/aiExclusive，路径切换期间入队的任务未做队列级闸门，靠其自身读库失败/既有守卫；损坏隔离 rename 与 copy 都失败时登记拦截、保存拒绝（见 PR #81 修复），用户需腾空间/解除占用后重启；EPUB 预览不内联图片故不计丢图，正式导入才报；章图丢图只计超限（张数/单张/总量），抓取失败与尺寸不合格不计；其余审查 P2/P3 未硬做，待主会话决定。
- 已验证证据：`npm run typecheck` 通过；`npm run lint` 0 error / 146 存量 warning（与基线持平）；`FORMAT_BASE=2e1001d npm run format:changed` 通过（31 文件）；定向 vitest 18 文件 304 项全过（backup/libraryMigration/settings/settingsIpc/corruptJson/annotations/siteRules/webAnnotations/importLimits/importEpub/importTxt/chapterImages/exportBook/ruleMarketIpc/syncCloud/agentBridge/agentCapabilities.contract/library）。新增回归含坏书+孤儿备份恢复、只有坏书拒绝、搬迁点名、EPUB 失败无孤儿、并发设置不覆盖、改路径忙/不可写拒绝、损坏 JSON 隔离后保存不覆盖、超限导入/zip/恢复拒绝、章图封顶、缺章导出报错、原子导出失败无临时文件、同步预览后本地改动拒绝、超时/超大响应拒绝、自动备份周期复查与不重叠。
- PR #81 CI/评审修复（2027-01-01，本地提交 `e3102cb`/`5388454`，未推送）：CI test 在 windows-latest 失败、本地 Linux 全过，最可能原因是 corruptJson.test 用 `split('/')` 取隔离文件名——Windows 路径是反斜杠，pop 拿到整条路径与 readdir 不等；已改 `basename()`。同批新增测试另扫过 /tmp 字面量（均为 mock 初值、beforeEach 已换真实 tmp 路径）、尾斜杠、固定 tmp 目录，未发现同级确定性失败。Codex 评审三项：①ZIP 限额改流式强制——`importLimits` 新增 ZipByteBudget/readZipEntryBounded/extractZipEntryBounded，实际字节逐块累计、超限 destroy 中止（JSZip nodeStream 为旧版流，事件驱动+背压）；EPUB 全部条目读取（container/OPF/导航/正文/章图/封面）与备份恢复落盘、备份自检都走流式，声明大小只作预检。②Settings 部分手动备份（skipped 非空）不再清 autoBackup.lastError，完整备份才清，契约测试钉住。③损坏隔离 rename+copy 双失败登记拦截表，atomicWriteText 写前拒绝覆盖原文件并中文报错，文件修好重读合法或隔离成功后解除。
- 主会话全量验证：typecheck/lint（0 error/146 存量）/format:changed（44 文件）/build 通过；全量 test 304 文件 / 3072 项全过；横排长章 Electron e2e 18/18。
- 未验证项：Windows 真机（safeStorage、路径探针、改名语义）；真实同步服务；超大真实书库备份（限额为声明+实际字节双核，未拿 GiB 级真包压测）。
- 已知边界：不改第一批凭据面；恢复仍整库严格校验（坏书隔离只用于备份产出与搬迁，恢复不接受坏包）；导出未就绪章节仍静默只导 ready 子集；损坏 JSON 隔离只记 console.warn 与文件名，未做 UI 提示；同步指纹含阅读数据，预览期间正常阅读进度变化也会要求重新预览（宁可重预览不覆盖）；体检第三批未做。
- 计划见 `.multi-agent/plan/health-batch2-20270101.md`（1-8 步及审查已勾，第 9 步推送开 PR 待完成）。历史遗留未勾计划仍会让全局 `npm run plan:status` 非 0。
- 下一步第一条命令：推送分支并开 PR，必需检查通过后 squash 合并

## 体检第一批：凭据与数据安全（2027-01-01，分支 fix/health-batch1-credentials-data-20270101）

- 独立审查修复（2027-01-01，本地提交 `7655688`/`7d2a847`/`f1a83af`/`f090817`，未推送）：①settings_set 两步绕过：新增 `src/main/sensitiveSettings.ts` 单一敏感清单（baseUrl、proxy 整体、ai.trustedCustomOrigins、ai.tierSense.baseUrl、tts.onlineEndpoint、embedding/coverGen/atlasVision.baseUrl），agent 桥递归拒绝（dryRun 不签令牌）、云同步剥离共用同一清单；proxy 整体拒绝的取舍是 agent 不能切代理节点/模式（用户在设置页做，读状态仍可经 settings_get）；凭据字段同样递归拒绝。②删除/还原/清空绕过维护锁：withBookMutation 内层包 withLibraryWrite，锁顺序占位→下载闸门→维护写计数→书级锁，嵌套计数不等待不自等，rebuildIndex 在书级锁外；恢复中三操作被拒、删除中 beginLibraryRestore 被挡。③删除与 AI/导入 check-then-act：libraryMaintenance 原子占位（占位与忙判定同同步段），IPC 删除类先占位，导入/AI 入口（aiStart/aiExclusive）查到占位拒绝启动，导入不再复活刚删的书。④图片缓存淘汰当前窗口图：BookImageCache.setPinned 钉住当前窗口，淘汰跳过钉住图，钉住超 48 时临时放宽、窗口移走后收回。⑤订阅迁移坏密文：先试解密，解不开用明文重新加密覆盖，加密不可用保留明文；getSettings 密文解不开时兜底读明文。
- 审查修复验证：`npm run typecheck` 通过；定向 vitest 9 文件 174 项通过（agentBridge/syncCloud/libraryMaintenance/libraryImportIpc/download.gate/settings/realBookImageCache/RealBookWebGLStage/agentCapabilities.contract），library.test 回收站子集 7 项通过；含两步绕过（改 baseUrl+自授信任后 ai_test 仍拒、dryRun 不签令牌）、恢复中删除/还原/清空被拒数据保留、占位互斥、60 图钉住不淘汰、坏密文+明文重加密读回。lint 0 error / 146 存量 warning，format:changed（基线 0276434）通过。

- 做了：①凭据面：agent 桥 `ai_test` 只接受已存 baseUrl origin 或已信任 origin，未信任地址拒绝且不触达 handler（渲染端临时授权不变）；`map.getKey` 移出 agent 能力（IPC 保留）；`FORBIDDEN_SETTING_KEYS` 补 coverGenApiKey/tencentMapKey/craftMcpUrl 并与凭据字段清单契约联动；代理订阅 URL 改 safeStorage 加密存储（顶层 `proxySubscriptionUrlEnc`，旧明文读到即迁移，密钥库不可用保留明文待下次启动，UI 仍解密查看/修改）；agent 脱敏剥 `subscriptionUrl`（含 settings_set 返回）；同步移出整个 `proxy` 并双向剥 `tts.onlineEndpoint`/`ai.trustedCustomOrigins`/`ai.tierSense.baseUrl`，旧云端包残留 proxy 解析时剥掉不应用。②下载/删除闸门：preview/confirm/start/checkUpdate/checkAll/retryFailed/redownload/previewSiteRule/镜像入口同步原子占位、后来者中文拒绝、finally 释放；`loadPageHtml` 按视图串行+导航落点校验（重定向放行、停旧页拒绝落盘）；取消按 bookId 定向；delete/restore/purge 与下载共用占位、IPC 层拒 AI/导入忙时删除类操作；删除墓碑+书级锁防僵尸书。③IO 分类：ENOSPC/EDQUOT、EPERM/EACCES/EROFS、ENOTDIR/EISDIR/EIO 等本地 IO 错误立即停任务、中文原因、不写失败占位覆盖已有正文、error 终态必发。④Reader：键盘/Esc 加 readerActive 门控（并修 active 缺省 Boolean 铸造）；WebGL 图片缓存键加 bookId、LRU 48 条有界、失败/在途标记按书隔离；批注 reload bookId+序号守卫，清正文/连排跨章重定位；全书搜索赋值/跳转 bookId+seq 双核。
- 已验证证据：`npm run typecheck` 通过；`npm run lint` 0 error / 146 存量 warning（与基线持平）；`FORMAT_BASE=523cafb npm run format:changed` 通过；定向 vitest：凭据面 11 文件 273 项、下载数据面 12 文件 277 项、Reader 核心 5 文件 37 项、Reader 宽定向 38 文件 261/262 后契约断言更新重跑通过（未整集重跑）、download.gate 12 项复跑通过。含恶意 baseUrl 不达 handler、同步包/agent 返回不含订阅 URL、旧明文迁移、并发入口拒绝、下载中删书拒绝无僵尸、IO 故障注入正文保留+error 终态、失活按键、跨书同名图、迟到批注/搜索。
- PR #81 CI/评审修复（2027-01-01，本地提交 `e3102cb`/`5388454`，未推送）：CI test 在 windows-latest 失败、本地 Linux 全过，最可能原因是 corruptJson.test 用 `split('/')` 取隔离文件名——Windows 路径是反斜杠，pop 拿到整条路径与 readdir 不等；已改 `basename()`。同批新增测试另扫过 /tmp 字面量（均为 mock 初值、beforeEach 已换真实 tmp 路径）、尾斜杠、固定 tmp 目录，未发现同级确定性失败。Codex 评审三项：①ZIP 限额改流式强制——`importLimits` 新增 ZipByteBudget/readZipEntryBounded/extractZipEntryBounded，实际字节逐块累计、超限 destroy 中止（JSZip nodeStream 为旧版流，事件驱动+背压）；EPUB 全部条目读取（container/OPF/导航/正文/章图/封面）与备份恢复落盘、备份自检都走流式，声明大小只作预检。②Settings 部分手动备份（skipped 非空）不再清 autoBackup.lastError，完整备份才清，契约测试钉住。③损坏隔离 rename+copy 双失败登记拦截表，atomicWriteText 写前拒绝覆盖原文件并中文报错，文件修好重读合法或隔离成功后解除。
- 主会话全量验证：typecheck 通过；lint 0 error / 146 存量 warning；format:changed（基线 523cafb，35 文件）通过；build 通过；全量 test 299/300 文件、3028 项通过，唯一失败 suite 为 chapterBodyIpc 桩缺 setBookMutationGate 导出，补桩后定向 2/2 通过（CI 将整集复跑）；Electron：横排长章 e2e 18/18，e2e:ci 启动兜底 10/11（1 项因本机缺 xdotool 失败，非产品失败）。
- 未验证项：Windows 真机 safeStorage/GPU/字体；真实同步服务与真实模型。
- 已知边界：settings_set 端点/信任/代理字段已由独立审查修复收口（见上）；`index.ts` 中 `if (remoteSettings.proxy) applySavedProxy()` 现为死分支未删；purgeExpiredTrash 启动清理未加闸门；不走 withBookLock 的少数 AI 直写在删除后新启动时可能留空 ai/ 目录（无 book.json，非僵尸书）；连排窗口非当前章划线成为当前章时才重定位；体检第二、三批未做。
- 计划见 `.multi-agent/plan/health-batch1-20270101.md`（1-5 步已勾，第 6 步推送开 PR 待完成）。历史遗留未勾计划仍会让全局 `npm run plan:status` 非 0。
- 下一步第一条命令：推送分支并开 PR，必需检查通过后 squash 合并

## 超长章性能：横排 WebGL 分批 + 经典窗口去全章装饰（2027-01-01，分支 perf/long-chapter-horizontal-batch-20270101）

- 做了：①横排 WebGL 真实书籍超长章（可见段数 > 320）复用竖排 320 段分批窗口，舞台单次最多拿到一批；CSS 横排保持惰性整章分页，WebGL 运行时失败回退 CSS 后自动解除分批；②非首批抑制书名页、空白前置页与注入章题，首批/小章版式不变；③切渲染器/方向刚开启分批时按当前锚点迁批，横排异步分页期间不提前迁窗、旧页表重复跨批事件被闸门挡住，跨批批注 reveal 等新页表落定再定位卡片页；④翻页键收归 Reader 统一处理，WebGL 书体不再重复听键（此前一次按键翻两叶），批首回翻队列不再合书；⑤经典模式去掉整章 `plainDecoratedParas` 预装饰，只装饰渲染窗口，可见下标用二分边界切片；⑥长章 e2e 脚本参数化横排（`npm run e2e:realbook-long-book-horizontal`），等待书体队列真正落定，搜索跳转后先关抽屉再翻页。
- 已验证证据：`npm run typecheck` 通过；`npm test -- --maxWorkers=2` 297 文件 / 2989 项全过；`npm run lint` 0 error / 146 存量 warning；`npm run format:changed` 通过（12 个改动文件）；`npm run build` 通过；Linux Xvfb 软渲染真实 Electron：横排 `e2e:realbook-long-book-horizontal` 18/18（900 段只喂 320 段、56 页、批尾换批、非首批无书名页/空白前置页、批首换批、搜索跳章末、章末换章、短章不分批、无渲染异常），竖排 `e2e:realbook-long-book` 17/17。
- 未验证项：Windows 真机 GPU、字体与拖页延迟；分批页码/页脚仍按批内计数（顶栏只报当前页，不报总数），跨批后页码会回退，这是与竖排分批一致的已知口径。
- 已知边界：Reader 仍整章持有 `chapterBody` 与段落数组，本轮封顶的是舞台分页/页表/纹理源与经典装饰成本；分块读取 IPC 替换整章加载、纯正文纸页流/有限页缓存接线仍未做（源坐标映射、章题、图片、批注、跨批页奇偶问题不变）。
- 计划见 `.multi-agent/plan/long-chapter-horizontal-batch-20270101.md`（6 项全勾）。历史遗留未勾计划仍会让全局 `npm run plan:status` 非 0，本轮计划本身无未勾项。
- 下一步第一条命令：`git push -u origin perf/long-chapter-horizontal-batch-20270101`

## 产品体检剩余项收口续修（2026-12-29，分支 fix/product-review-remainder-20261229）

- 做了：①自动任务全库预算 `settle` 改为“预约时已计入 tokens，结算时替换为实际用量”，未知用量保留估算，`settle`/`release` 幂等，避免重复累加或把失败路径的估算放掉；②自动概览、自动整理、自动语义索引的失败/中断路径统一 `settle` 保守计费；③手动单本生成封面不再受“一键暂停自动 AI 任务”影响，自动补封面仍受暂停与月张数上限约束，设置文案同步；④`sync.apply` / `sync.run` 返回逐项 `items`（设置 / 每条规则 / 阅读数据），写回不完整时保留预览令牌可直接重试；⑤`SyncPanel` 展示成功与失败逐项结果，应用失败时保留预览和重试入口，失败原因单独高亮；⑥文档修正旧设置 `autoBookOverview` 默认值为 `true`，同步接口契约与 agent 能力清单补齐 `items`。
- 已验证证据：`npm run typecheck` 通过；`npm test -- --maxWorkers=2` 296 文件 / 2982 项全过；`npm run lint` 无 error（仅存量 warning）；`npm run build` 通过；`npm run format:changed` 通过；`DISPLAY=:101 npm run e2e:ci` 启动兜底 11/11 + 产品体检回归 11/11；定向 `autoTaskBudget` / `coverImage` / `ruleMarket` / `SyncPanel.ui` / `preload/ipcContract` / `aiReadingFollow` / `bookOverview` / `semanticSearch` 共 118 项通过。
- 未验证项：Windows 真机 GPU 与字体性能；真实模型账单与自建同步服务；真实小说站。
- 已知边界：全库账本按自然月重置，图片上限按发出的请求计数；同步不做删除墓碑；超长章仍只完成竖排 320 段分批，分块读取 IPC 替换整章加载、纯正文纸页流/有限页缓存与横排分批未做。
- 计划见 `.multi-agent/plan/product-review-remaining-20261229.md`（6 项全勾）。历史遗留未勾计划仍会让全局 `npm run plan:status` 非 0，本轮计划本身无未勾项。
- 下一步第一条命令：`git push -u origin fix/product-review-remainder-20261229`

## 阅读 agent P1：一次性越界授权卡与书级防剧透策略持久化（2026-12-29）

- 做了：①授权门纯逻辑 `src/main/aiSpoilerAccess.ts`（挂起/应答/90 秒超时/作业取消/未知 requestId 失效，发 `ai.spoilerRequest` / `ai.spoilerResolved`）；②书级策略 `src/main/spoilerPolicy.ts`（`<书>/ai/spoiler-policy.json` v1，默认 `progress`，脏文件/版本不符回落，原子落盘）；③`aiAgent.ts` 仅在 `progress` 且注入授权回调时注册 `request_spoiler_access` 工具与提示；④`aiIpc.ts` 新增 `ai.getSpoilerPolicy` / `ai.setSpoilerPolicy` / `ai.respondSpoilerAccess`，`ai.agentChat` 接入一次性授权门（同意后本轮围栏/目录/检索/记忆/笔记/引用范围与落盘 `uptoChapterId` 全切全书；首次被拒/超时后同一轮不再弹卡；`spoilerAccess` 仅 `true` 且 `progress` 启用）；⑤契约同步：`shared/types/ai.ts` 新类型、preload 新方法与监听、`agentCapabilities.ts`、`docs/ipc-contract.md`、`docs/agent-integration-design.md` §4.12（47 条）、`docs/disk-schema.md`、`docs/renderer-local-state.md` 与 `storageKeys.ts` 移除 `spbf.chatRecallScope`；⑥渲染端：`readerAssistant.ts` 按书加载/落盘策略（打开书加载、切换写 IPC、读不到按 progress 且不反复重试），`Reader.vue` 订阅授权事件并在侧栏问答输入区上方与划词卡片内显示一次性授权卡；⑦测试：`readerAssistant.test.ts` 改为按书持久化/换书不继承，`Reader.chatUi.test.ts` / `Reader.pagination.contract.test.ts` 补新 API 桩与白名单。
- 已验证证据：`npm run typecheck` 通过；`npm test` 290 文件 / 2917 项全过；`npm run lint` 无 error；`npm run format:changed` 通过；定向 `aiSpoilerAccess`(8) / `spoilerPolicy`(5) / `aiAgent`+`ai.prompts`(17) / 四份契约测试(16) / `readerAssistant`+`Reader.chatUi`(43) 均过；提交 `62e02f3`、`836aec6`、`8b3705a`、`1904533`、`aea6064`。
- 未验证项：Windows 真机；真实模型端到端授权流程（无 `DEEPSEEK_API_KEY`，`test:live-ai` 只能 SKIP）；授权卡与真实模型多轮交互观感。
- 已知边界：授权只对当前这一轮生效、不落盘；拒绝/超时/取消维持原围栏；`book` 模式与外部桥接（省略 `spoilerAccess`）不注册工具、不弹卡；主进程不按书级策略反向拦截显式 `recallScope='book'`。
- 计划见 `plan/reading-agent-p1.md`（7 步全勾）。下一步候选：P2 写操作提案/确认卡；或手工 `npm run test:live-ai` 观察真实模型授权流程。
- 下一步第一条命令：`npm run plan:status`

## 阅读 agent 默认防剧透策略切到 `progress`（2026-12-29）

- 做了：用户确认「默认改为 `progress`、新默认对所有人生效（不加老用户迁移标记）」后：①preload `agentChat` 默认值、`aiIpc` handler 归一化、`buildReaderAgentSystemPrompt` 默认值、`readerAssistant.readChatRecallScope` 默认/回退全部改为 `'progress'`；②划词行内 `inlineAsk.ask` 不再硬编码 `'book'`，改传 `chatRecallScope.value`；③`Reader.vue` 运行面板与设置里的开关提示注明「默认关闭 / 可能剧透」；④`agentCapabilities.ts` 与 `docs/ipc-contract.md` 同步默认值；⑤`book` 模式 `memoryDigest` 不再按已读前沿过滤（显式打开「可聊全书」后记忆与正文/检索口径一致）；⑥测试：`readerAssistant.test.ts` 默认断言改 `progress`、覆盖切 `book` 再切回、补划词跟随开关用例（并加内存版 localStorage 桩）；`aiAgent.test.ts` 断言默认提示词为防剧透口径、显式 `book` 才允许全书。
- 已验证证据：`npm run typecheck` 通过；`npm test` 288 文件 / 2900 项全过；`npm run lint` 仅有存量 warning 无 error；`npm run format:changed` 通过（14 个改动文件）；定向 `readerAssistant.test.ts` / `aiAgent.test.ts` / `ai.prompts.test.ts` / 三份契约测试 46 条全过。
- 未验证项：Windows 真机；读者首次打开旧书时 `book.progress` 为空且未滚动即发问（有 `readingContext` 时按当前章首为界，无坐标时提示先读一章）的实际观感；`book` 模式记忆全量展示未做真机/真实模型核对。
- 计划见 `plan/reading-agent-default-progress.md`（4 步全勾）。
- 下一步候选：P1 授权卡（`request_spoiler_access` + 一次性授权）+ 书级策略持久化；或先手工 `npm run test:live-ai` 观察真实模型表现。
- 下一步第一条命令：`npm run plan:status`

## 阅读 agent P0：阅读坐标、防剧透围栏与工具上下文（2026-12-28）

- 做了：①新增纯逻辑 `src/main/agentReading.ts`（`normalizeAiReadingContext` 坐标归一、`resolveReadingFence` 围栏、`buildReadingWindow` 段落窗口、`sliceChapterText` 分页）；②`progress` 模式边界改为「当前阅读坐标与已读前沿取较远者」，边界章按段落/字符裁剪，之前 ready 章全文、之后章不可读也不检索；③渲染端传来的坐标只当定位用，正文一律由主进程按书库正文重读并校验（渲染端 FNV 指纹不进 `readingContext`，避免被 SHA-256 校验判成旧坐标）；④`aiAgent.ts` 加阅读游标进系统提示、新增 `read_around`、`read_chapter` 支持 `offset/maxChars/nextOffset`、工具结果 16000 字上限、历史 12 条/12000 字预算；⑤`list_chapters` 不再逐章读正文（原实现每问都读全书章节正文算 readRatio），改由围栏给轻量已读标签；⑥`get_chapter_notes` 按围栏过滤、`search_read_text` 的 `readBody` 走围栏裁剪正文；⑦契约同步：`AiReadingContext` 进 `shared/types/ai.ts`、preload 第 6 个可选参数、`docs/ipc-contract.md`、`agentCapabilities.ts`；⑧渲染端 `readerReadingContext.ts` 组装坐标（`Reader.vue` 注入实时视口/页表坐标，paged 走 `realBookAnchor`、滚动走 `paragraphAnchor`），`startChatFrom` 与 `ask` 都带上。
- 已验证证据：`npm run typecheck` 通过；`npm test` 288 文件 / 2899 项全过；`npm run lint` 0 error；`npm run format:changed` 通过（14 个改动文件）；定向 `agentReading`(14) / `aiAgent`(10) / `ai.prompts` / 三份契约测试 / `readerReadingContext`(3) / `readerAssistant` 均过；Reader 相关 5 个 UI/契约测试 51 条过。
- 未验证项：Windows 真机；真实模型端到端工具调用表现（`read_around`/分页续读是否被模型正确使用）待手工 `npm run test:live-ai`；`progress` 边界章按坐标裁剪后的观感未真机核对。
- 本轮不做（按计划界定）：`recallScope` 默认值仍是 `'book'`（默认改 `progress` 属产品决策，**尚未向用户确认**）；无 `request_spoiler_access` 授权卡、无书级防剧透策略持久化、无写操作提案与确认卡、无向量库/新 native 模块。
- 计划见 `plan/reading-agent-p0.md`（6 步全勾）。下一步候选：默认防剧透策略确认后改默认值；或 P1（授权卡 + 书级策略持久化）。
- 下一步第一条命令：`npm run plan:status`

## 真实书籍超长章分批分页（2026-12-28，PR #75）

- 做了：①超长竖排章（可见段数 > 320）只把当前批（`REALBOOK_BATCH_SIZE=320`）喂给 `RealBookStage`，翻到批尾/翻回批首按段落锚点自动换批（`realBookBatchFollow`/`realBookBatchBack`，LEAD=24、BACK_STEP=248 防振荡）；②Reader 接线：分批判定、批切片、批注按批过滤（批外锚点会让竖排分页 throw）、恢复/跳转落位、换章重置；③Stage：`batchHead/batchTail/chapterHeading` 闸门与 `batch-forward/batch-backward`，分批时只在第一批排章题，`pendingRestore` 期间 `syncAnchor` 不上报旧页锚点，`applyRestore` 锚点不在页表时最多等 3 次重排；④断掉换批反馈环：Reader 的锚点跟随只往前迁窗，往回迁窗只由用户动作触发；⑤分批页码只报当前页，头部与工具栏一致（新增 `RealBookToolbar.pageLabel`）；⑥新增 `scripts/realbook-long-book-e2e.mjs` 与 `npm run e2e:realbook-long-book`。
- 已验证证据：`npm run typecheck` 通过；`npx vitest run src/renderer/pages/realBookBatchWindow.test.ts` 11 条、3 个相关文件 57 条、`src/renderer/pages/` 126 文件 / 1077 条全过；`npm run lint` 0 error；`npm run format:changed` 通过；`npm run build` 通过；`DISPLAY=:101 npm run e2e:realbook-long-book` 通过 17 项 / 失败 0 项（只喂 320 段、43 页不随章长涨、批尾换批 `0→578`、批首换批 `578→330`、搜索跳章末 `first=580..899`、批尾即章末换章到第二章、短章不分批、无渲染进程异常）。
- 未验证项：Windows 真机 GPU 下的纹理上传时序与拖页延迟；软渲染下换批后纸面纹理约 10 秒才出字（DOM 正文层与页码即时正确，属渲染时序）；分批换批后开页奇偶可能变化（`alignPageIndex` 竖排按偶数逻辑页对齐）。
- 计划见 `plan/realbook-long-book-batch.md`（5 步全勾，PR #75 已 squash 合并：`621b6ed`）。本轮不做：分块读取 IPC 替换整章加载、纯正文纸页流/有限页缓存接线、横排分批。
- 下一步第一条命令：`npm run plan:status`

## 真实书籍 4 套 e2e 收口（2026-12-28，PR #73）

- 做了：①4 套 `realbook-*` e2e 打开书卡选择器兼容 `.shelf-recent-card`（#69 后同类锈蚀）；②annotations 外观入口改走「更多 → 排版」（工具坞已无 `data-rb-action="font"`），新增 `openRealBookAppearance` helper；③selection-pitch 删除「工具条固定视口底部」过期断言，俯仰各角度统一检查贴合真实选区下沿（与 `readerSelection.applySelPopupPosition` 现状一致）；④webgl 套：外观入口改「更多 → 排版」、工具坞文字期望收敛 7 项（与 `RealBookToolbar.ui.test.ts` 一致）、翻页/拖页改轮询书体探针与页码落定、越阈拖页拖到书脊附近（位置判据，不依赖甩速）、Escape 派发到 `document.body`（合成事件 target 为 window 时 Browse 全局 keydown 取 `closest` 会抛异常）、Linux 无 GPU 加 `--ignore-gpu-blocklist --enable-unsafe-swiftshader`（仅 linux，Windows 真机不受影响）。
- 已验证证据：本机 Linux Xvfb（`DISPLAY=:101`，Electron 走 SwiftShader 软渲染）下 flip 7/7、annotations 19/19、selection-pitch 26/26、webgl 全 PASS/0 FAIL（含「环境具备 WebGL 且未走 CSS 3D 回退」）；`npm run lint` 0 error；PR #73 CI test/e2e/lint/hold-labels 全绿，已 squash 合并（master `063a14b`）。
- 未验证项：Windows 真机 GPU 下的 WebGL e2e 帧率/时序；软渲染下翻页动画明显慢，时序断言已改轮询（12s 余量），极慢环境仍可能贴边。
- 顺带发现（未改产品）：`Browse.vue` / `Reader.vue` 全局 keydown 对 `event.target` 为 window 的合成事件取 `closest` 会抛 TypeError；真实键击不会命中，仅脚本派发到 window 时出现。
- 计划见 plan/e2e-realbook-suites.md。下一步：`realbook-long-book` 分批分页接线（见下节）或 `ui-unified-style` 7b/7c。
- 下一步第一条命令：`npm run plan:status`

## e2e 三套挂红收口（2026-12-11，PR #69）

- 做了：①导图全屏的真 bug——抽屉 `:trap-focus="!mindmapFullscreen"` 一变就让 Naive UI 的 VFocusTrap 重建抽屉内容，ReaderMindmap 卸载重挂、组件内 `fullscreen` 复位，点全屏当场自己关；改成按页签决定（目录开、导图关）并补 jsdom 回归用例；②`reader-features-e2e` / `map-e2e` / `mindmap-fullscreen-e2e` 三个夹具的 `chapters[].file` 从裸 `0001` 改成 `chapters/0001.json`；③随 UI 改版过期的选择器（`.shelf-recent-card` 最近在读行、`.bottom-button` 底栏、「更多」面板里的书中地图、「排版」按钮）一并修。
- 已验证证据：`e2e:reader` 11/11（原 1/10）、`e2e:map` 13/13（原 2/11）、`e2e:mindmap-fullscreen` 18/18（原 3/15）；`npm run typecheck` 0；`npm test` 2831/2833（唯一失败 `chapterBodySessions` 为 Windows 非管理员 symlink 的既有环境问题）；`npm run format:changed` 通过；回归用例在撤掉修复后会红。
- 未验证项：`e2e:realbook-*` 那几套仍是夹具用裸 `0001.json` 写在书目录根下（与 `chapterPath` 拼法自洽所以能跑），没统一到 `chapters/` 布局；SWO-1 里剩下的几套要不要一起改，待定。
- 下一步第一条命令：`npm run e2e:reader && npm run e2e:map && npm run e2e:mindmap-fullscreen`

## 经典竖排阅读打磨第 2 轮（2026-12-10）

- 做了：`reader.css` 竖排段：章末「上一章/下一章」导航、续读提示卡（`.ai-budget-status`）、错误重试按钮组（`.n-space`）整块强制回 `horizontal-tb` 并按内容收宽（`width: max-content`），footer 内的卡恢复 `inline-size: auto`——竖排里这些界面件不再被竖流拉成 336×590 的竖条、按钮不再竖叠；契约测试新增一条锁定该规则。计划见 plan/vertical-polish-2-2026-12-10.md。
- 已验证证据：真机 Electron+CDP 探针修复前后对比——章末导航 `vertical-rl 336×590` → `horizontal-tb 199.5×80.8`，按钮行轴回左右向；换方向回落探针横排轴位 3752.8/4061 不回章首；划词工具条量测被钳在视口内、保持横排（无需改）；`npm run typecheck` 0；`npx vitest run src/renderer/pages/Reader` 493 条全过；`npm test` 2837/2838（唯一失败 `chapterBodySessions` 为 Windows 非管理员 symlink EPERM 环境问题，与改动无关）；`npm run format:changed` 通过。
- 未验证项：Windows 150% 缩放下题签竖线观感（上轮遗留）；`.ai-budget-status` 规则靠契约测试锁定（真机要有续读卡数据才复现）；错误章的重试块没跑真机（同一 CSS 机制，footer 已实测）。
- 环境发现（已在 #69 修掉）：章节文件真实布局是 `<lib>/<bookId>/chapters/0001.json`，`book.json` 的 `chapters[].file` 必须带 `chapters/` 前缀；`docs/disk-schema.md` 与真实书库都是对的，过时的是 `reader-features-e2e` / `map-e2e` / `mindmap-fullscreen-e2e` 三个夹具（写成裸 `0001`，主进程拼 `<书id>/0001` 找不到，书显示「这一章没有正文」）——这就是 SWO-1「干净基线同样挂红」的一部分。上一版 HANDOFF 把过错记到文档上，是错的。
- 下一步第一条命令：`npm run plan:status`

## 经典竖排阅读打磨（2026-12-10）

- 做了：①竖排章题改回竖排（题签整列 + 左缘竖线），不再在竖排流里横躺占掉一整列；②横排↔竖排切换先取原文锚点再落回，不再跳回章首；③竖排下排版面板「行距/列宽」改称「列距/列高」，双栏按钮禁用并给出说明；④竖排中切屏幕翻页给提示（竖排只在连续滚动排版）。计划见 plan/vertical-polish-2026-12-10.md。
- 已验证证据：真机 Electron + CDP 探针量到 `ch-title` 从 `horizontal-tb`（136×61）变为 `vertical-rl`（宽 44 的整列题签），滚动总宽 2527→2461；切方向探针：横排可见段 15–21 → 竖排 15–25 → 回横排 16–22；`npm run typecheck` 0；`npx vitest run src/renderer/pages/Reader` 50 文件 / 492 条通过；`npm test` 2828 通过（仅 `chapterBodySessions` 因 Windows 非管理员建 symlink EPERM 失败，属环境）；`npm run format:changed` 通过。
- 未验证项：Windows 150% 缩放下的题签竖线观感；竖排 + 双栏偏好在切回横排时的恢复（偏好仍保留，未做视觉复验）。
- 下一步第一条命令：`npm run plan:status`

## 体检遗留项收口（2026-12-10，体检第 3/4/5 条）

- 做了：①主进程日志落盘 + 崩溃兜底（#61）；②`persist:novel` 与渲染端 13 个 localStorage 键单点化（#62）；③oxlint/Prettier 基线 + 生产 CSP + 打包瘦身 + 跨平台打包脚本（#63）；④userData 状态文件定位层（#64）。计划见 plan/health-check-followups-2026-12-10.md。
- 已验证证据：`npm run lint` 0 error / 141 warning；`npm run format:changed` 通过；`npm run typecheck` 0；`npm run pack` + 打包版 CDP 实测（首屏渲染、封面 `naturalWidth>0`、console 0 错误）；`npm run pack:local` 退出码 0；四条 PR 的 test / e2e / lint / hold-labels 全绿。
- CI 新增 `lint` job（**非必需检查**，分支保护的必需清单归仓库所有者）。
- 未验证项：CSP 下 `spbf-font:` 自定义字体与 `spbf-map:` 地图页的实测（协议已放行，但没有自动化打开路径）；Windows 真机 GPU 下的 WebGL 书页在 CSP 下未单独复验。
- 已知未修（需产品决定）：版本号仍是 `0.1.0`，没有发布/签名体系——不做擅自变更。
- 下一步第一条命令：`npm run plan:status`

## 测试与 CI 的断层（2026-12-09，分支 test-ci-gap）

- 做了：②渲染端补 readerTail + realBookGutterFold 单测 13 条（51419666）；③ci.yml 新增独立 e2e job（完整依赖含 Electron、build 后跑 `npm run e2e:ci` = startup-fallback + auto-update 两条本机 0 失败的烟囱，失败上传 .multi-agent/e2e-artifacts/）。
- e2e 全量实跑结论（Electron 45.2.1 真窗口）：startup 10/0、auto-update 11/0、realbook-selection-pitch 14/4、reader-features 1/10、map 2/11、mindmap-fullscreen 3/15、realbook-annotations 0/18。**五条挂红在 master 干净基线同样挂红**——纯脚本锈蚀，非回归；逐条挂点已立 issue SWO-1，修好一条收一条进 e2e:ci。
- 已验证证据：typecheck 0；全量 254 文件 / 2673 条全绿；build 0；`npm run e2e:ci` 本机两条 0 失败。
- 未验证项：CI e2e job 的 Actions 首跑（真 runner 上 Electron 窗口行为）；e2e job 目前不是必需检查，抬必需属仓库设置变更（本人可改）。
- CI 首跑补充：startup 10/0（窗口检查改走进程表后）；auto-update 挂「CDP 超时」→ 已移出 e2e:ci。runner 上 CDP HTTP 整体不回包的证据与解锁路径（首选 --remote-debugging-pipe）记在 SWO-1。
- 下一步第一条命令：`gh pr checks <本期 PR 号>`

## 超长书分批分页（未完成）

- Reader 当前仍通过旧接口整章读取 JSON 并同步分页整个竖排窗口；新有界正文读取 IPC、异步纯正文纸页流与有限页缓存已实现，但尚未接入 Reader，不能宣称目标完成。真实 Electron 长章和长段基线均在等待期未打开舞台，见项目 `工作资料/竖排集成/smoke/longbook-report.md`。
- 已修复章节窗口的连续性和章节上限、过期请求污染、失败截断及离窗缓存清理；单次窗口仍可能读取多个完整大章。`realBookWindow.test.ts` 与 `verticalStreamingLimits.test.ts` 共 15 项、typecheck 和 diff 检查通过。
- 后续须接入新接口和有限页缓存，改造 Reader 整章加载、Stage 全量页表假设，正确处理章题、插图、批注、跨批页奇偶、进度与选区，再用真实 Electron 验收。Reader 会过滤站点尾巴，而缓存直接读原始正文，接线须先建立可靠源坐标映射；现有缓存还拒绝非空章题。当前纸页流只支持纯正文，段扫描需到段尾；打开扫描全文件并写临时副本。详见项目 `工作资料/竖排页缓存接线报告.md`、`工作资料/章节增量取消与清理交接.md`。

## 真实书籍右订竖排集成（2026-12-08，工作区）

- 入口：「真实书籍」底栏「更多」／「外观」／「排版」／「竖排」。`realBookTextOrientation` 经原设置链路保存，默认横排，与经典模式独立，无 preload 改动。
- `verticalRealBookPagination` + `verticalPaperPagination` 负责章、段、页及原文范围映射；Canvas 纹理、WebGL 透明选字层和 `RealBookVerticalFlat` 共用画在纸上的坐标。章题、图注、批注关联原始对象，不伪造正文偏移。跨章范围可复制，保存一条批注仍按单章处理。
- 书体物理右订，开卷左 1／右衬纸，翻叶自左向右，下一个双页先右 2 后左 3。方向、字号和窗口改变时按正文锚点定位；WebGL 运行中丢失保留当前页并切为平面竖排。
- 合并进 master 分支（已提交推送）。类型检查、构建、diff 检查通过；Reader／真实书籍／设置 66 文件、496 条相关回归通过，Linux Electron 最终实测 14 项通过。验收及复现见 [集成验收](plan/realbook-vertical-integration.md) 和项目 `工作资料/竖排集成/smoke/report.md`。
- 待验证：Windows 原生字形／GPU、超长书内存与翻页延迟。当前按连排窗口组版，分批检查点重放尚未实现。Windows 上从 `npm run build` 开始，再按总计划跑右订页序、实机拖页与字体回归。

## 真实书籍右订竖排（2026-12-08，M0 云端／M1-a，历史）

- 按[总计划](plan/realbook-vertical.md)与[分页技术设计](plan/realbook-vertical-pagination.md)开工。已有经典模式在手改动保留，未提交；本轮不接阅读器、书体或共享契约。
- M0 云端：横排 typecheck、build 和 28 条真实书籍定向用例通过。`工作资料/预览/右订竖排原型.html` 已查看：日／夜两种列距、原生竖排与 Canvas 对照、CSS 编号纸三帧。Windows 横排基线、实际书体编号纸、字体可读阈值、组内命中和 GPU 表现仍待验证。
- M1-a：`referenceBook/verticalTypography.ts` 提供带章与段身份的竖排源事件、按 UTF-16 保真的混排分组与注入式字组度量协议。`npx vitest run --maxWorkers=1` 定向跑 typography、realBookPager、realBookTexture、realBookBookModel 对应的四个测试文件，34 条通过；修改后 typecheck 通过。
- 下一步第一条命令：在仓库根运行 `git status --short --branch`。继续 M1-b `verticalColumns.ts`（先注入假度量），同时在 Windows 补 M0 真机闸门；未验证字体、列距与安全带参数前不做产品接线。

## 经典横排阅读辅助（2026-12-08，工作区）

- 排版面板新增当前行引导、段落色条及单行专注；支持横排连续滚动和屏幕翻页，真实书籍、竖排、网页阅读保持原路径。偏好通过原 settings IPC 保存。
- 已验：typecheck、build、新增界面用例、设置/几何/书页 109 项；Chromium 组件实测换行跟随、选区隐藏、滚动更新、色条可见。
- 同工作区并行竖排改动后，扩大回归有两项待复查：Reader 的翻页锚点恢复触及未定义的 readerContentCoordinate，旧契约断言仍查垂直像素步长字符串。见 [任务计划](plan/reader-line-guide.md)。未提交。

## 结构债第一期：index.ts / types.ts / IPC 域拆分（2026-12-09，分支 refactor/structure-debt）

- 做了：index.ts 3242 → 约 856 行。新增 `src/main/ipc/{shelfIpc,downloadIpc,settingsIpc,mcpIpc,libraryMigrateIpc,proxyKernelIpc,aiIpc}.ts`、`src/main/browseRuntime.ts`（浏览 View 状态机 + browse.* 18 频道）、`src/main/aiRuntime.ts`（aiQueue/bookOverview/aiPendingSaves/aiReadingFollow + aiStart 等助手，渲染层推送经 `initAiRuntime` 注入的 send）。types.ts 1937 行按域拆成 `src/shared/types/` 10 个分文件，types.ts 变 `export *` barrel，import 路径不变。
- 契约：所有频道名、入参、返回结构与 `docs/ipc-contract.md` 逐字未变；deps 注入只搬「接线」，不搬业务。
- 测试同步：7 个读 index.ts 源码的契约测试改为读新模块（aiFollowIpc / aiChapterNote / aiEvidenceQa / aiMemoryIpc / aiQueueIpc / aiRecapIpc / aiAssistantBudget）；ipcChannels 的推送侧改为全 src/main 目录收集；preload ipcContract 的 SEND 正则兼容裸 `send(`。
- 已验证证据：typecheck 0；全量 252 文件 / 2660 条全绿；`npm run build` 通过。
- SFC 拆分决策：本期不动 Reader.vue / Browse.vue（7206 / 4366 行）——内联函数全闭包组件 ref，需要真机 e2e 兜底；路径是随功能渐进抽 composable（下一个动听书的功能顺手抽 readerTts.ts 承接 Reader.vue 564–950 行）。
- 下一步第一条命令：`gh pr checks <结构债 PR 号>`；全绿且 Greptile 无未解决 finding 后 `gh pr merge <n> --auto --squash`（本仓库长期授权）。
- 未验证项：Electron 真机启动、浏览/下载/AI 手测（纯搬迁，单测+build 已兜底）。
- plan:status 口径：本计划（structure-debt-2026-12-09）无未勾项、工作区干净；全仓 gate 仍为红，但红项全部来自三个历史计划遗留的「后续/可选」项（classic-mode-gaps 9、ui-unified-style 2、split-giant-files 1），在分支起点 HEAD 就未勾，与本期无关，不由本期代勾。
- 呼应：`.multi-agent/plan/split-giant-files.md` 是上一期拆分（32 个频道，65d920c…0678e7a），本期接着把它剩下的 ~111 个 inline 频道清完；它唯一未勾的「Reader.vue 组合式函数抽离」与本期「SFC 拆分决策」是同一件事，路径一致。


## 经典模式差距 P7b：全局媒体键 + 浮动控制条（2026-12-08，已开 PR capy#50）
## 经典模式差距 P7b：全局媒体键 + 浮动控制条（2026-12-08，已合并 b83e96c9）

- 契约：新推送事件 `tts.mediaKey`（`playPause | next | previous`）；推送事件不进 agent 能力清单，只同步 `docs/ipc-contract.md` 与 preload 白名单。`src/shared/ttsMediaKey.ts` 放类型与校验。
- 主进程 `src/main/mediaKeys.ts`（globalShortcut 三条键，before-quit 收回）；渲染端 `src/renderer/pages/ttsBridge.ts` + `src/renderer/components/TtsFloatBar.vue`（App 层，离开阅读页且在播时显示）。
- 已验证证据：typecheck 0；全量 252 文件 / 2660 条全绿；build 0。
- 踩坑：Reader 里订阅必须 `window.api.tts?.onMediaKey?.(...)`；少一层 `?.` 会让没有 tts 桩的测试挂载时抛错，一次带崩 122 条。
- 评审修复：媒体键改按听书会话占/还（新频道 `tts.setMediaKeys`；启动不再注册）、`toggle` 在错误态走 `ttsRetry()`、Browse 听书时让出底部 `TTS_BAR_INSET`。
- 下一步：P1~P7 全部合并，剩真机手测（累积项见下）；先在设备上 `npm run dev` 手测听书浮层与媒体键，再决定是否补截图。
- 未验证项：真机媒体键（本机键盘无媒体键）、浮层视觉；P7a 真机音色切换仍未验证。

## 经典模式差距 P7a：听书分角色朗读（2026-12-08，已合并 b6ea664f）

- 契约：`TtsPrefs.roleVoices`、`tts.synthesize` 的 `voice`、新频道 `ai.ttsRoles`；五处文档与能力清单已同步。

- 纯逻辑 `src/shared/ttsRoles.ts`；主进程 `src/main/aiTtsRoles.ts`；Reader 只在「在线语音 + 配了角色音色」时开播前标注，失败静默回退旁白。

- 已验证证据：typecheck 0；全量 249 文件 / 2651 条全绿；build 0。

- 下一步第一条命令：开 PR（capy/p7 → master，auto-merge squash）；随后 P7b（媒体键 + 浮动控制条）。

- 未验证项：真机音色切换、标注无缓存会重复请求。

## 经典模式差距 P6：定时夜间与久坐提醒（2026-12-02 实现，2026-12-08 合并 13013ca2）

- 契约：`ReaderPrefs.nightSchedule`（`"HH:mm"`，跨零点、起止同值 = 空窗口）与 `restReminderMinutes`（0 关、5–120）；`DEFAULT_READER_PREFS` 与 `normalizeReaderPrefs` 逐项修复，`docs/disk-schema.md` 同步。
- 纯逻辑：`src/shared/readerSchedule.ts`（解析 / 规范化 / 窗口判断 / 是否该夜间）。
- 接线：Reader 分钟级心跳（挂载启动、卸载清理）；进窗切夜间并记住手动主题、出窗还原、窗口内手动改浅色则本窗口不再抢；久坐提醒只在可见时累计分钟，到点轻提示。
- 面板：背景面板「定时夜间」（开关 + 起止时间）与「久坐提醒」（0–120 分钟滑块）。
- 已验证证据：typecheck 0；全量 248 文件 / 2641 条全绿；build 0。
- 评审：Greptile 三轮共 8 条 finding 全修（KeepAlive 计时门控、时间输入草稿、类型导入、保存 watcher 字段级、自动/手动主题区分、关闭即还原、持久化手动主题）。
- 下一步第一条命令：P7（听书分角色 + 媒体键）在计划里标「可选」，开工前先与用户确认。
- 未验证项：Electron 真机手测（跨零点切换、提醒弹出）与 P1/P2/P4/P4.5/P5 累积手测未做。

## 经典模式差距 P5：标注导出 Markdown 与金句卡片（2026-12-02，已合并 95ec72e7）

- 新增两个 IPC（协调者补丁）：`annotations.exportMarkdown({ bookId, destDir })`（write/dry-run）与 `dialog.saveImage({ dataUrl, defaultName })`（不暴露，只收 PNG data URL）。preload、`docs/ipc-contract.md`、`agentCapabilities`、`docs/agent-integration-design.md` §4 四处已同步。
- 导出：`src/shared/marksExport.ts` 纯函数（分章节、划线/书签、备注/标签、先按 Unicode 截断再转义）；入口在标记抽屉，无标记时禁用。
- 卡片：`src/renderer/pages/quoteCard.ts`（折行/页脚反推行数/绘制/PNG data URL），像素配色跟随阅读主题；入口是划词菜单「生成金句卡片」。
- 评审修复：截断额度、卡片行数与页脚重叠、导出频道写确认；另有首轮 CI 的时区断言。
- 已验证证据：typecheck 0；全量 247 文件 / 2627 条全绿；build 0。
- 下一步第一条命令：按 P6.1（定时夜间 + 久坐提醒契约补丁）开工。
- 未验证项：Electron 真机视觉验证（导出文件内容、卡片浅/深样图）与 P1/P2/P4/P4.5 累积手测未做。

## 经典模式差距 P4.5：微信读书风格外观包（2026-12-02，已实现并验证）

- 分支 `capy/p45`（基于 master）。现状修正：经典 chrome 已带深色选区工具条、底部细进度条（reader-progress-track）与微信蓝 accent，本阶段只做主题驱动的差异化外观，不重复建设。
- 契约补丁（协调者）：`ReaderTheme` 扩 6 值（weread-light/weread-night）；settings 白名单 + disk-schema 同步；READER_THEME_COLORS 补两行（浅 #FAFBFC/#3D4348 冷灰白、夜 #16181A/#A9AEB4，全主题对比度 ≥4.5:1 有单测锁）。
- 接线：isWeread / isDarkReadingTheme；weread-night 并入 is-night 复用夜间 chrome；系统深色联动与日/夜切换按外观包成对切换。
- chrome 差异（reader.css is-weread 段，DOM 不变）：顶栏 48px 去边线、底栏文字标签弱化成图标、正文去卡片化宽边距；两处主题色板加「微信白 / 微信夜」。
- 已验证证据：typecheck 0；全量 vitest 244 文件 / 2610 条全绿（+5 新测试）；build 0。
- 下一步第一条命令：capy#41 已合并（3e32ce0b）；下一阶段 P5（标注导出 + 金句卡片），按 P5.1 开工。
- 未验证项：Electron 真机截图（外观包浅/夜）与 P1/P2/P4 累积手测未做。

## 经典模式差距 P4 后续：四项偏好接入书页翻页视图（2026-12-02，已完成并提交）

- 背景：capy#38 已合并（d16cdf6c），但页边距/字距/自定义字体/自定义背景只接了滚动视图；书页翻页视图（经典「屏幕翻页」实际渲染的 RealBookStage sheet 分支）未接。用户决策：保持 Greptile 5/5 门槛，接入后再过评审。
- 改动（PR capy#39，分支 `capy/p4b`，基于合并后 master）：  - `Reader.vue`：RealBookStage 新增 `:letter-spacing` / `:page-margin` / `:custom-font-name`（真实书籍分支传 0/undefined，WebGL 参考引擎不动）；书页分支字体栈改传 `sheetFontFamilyStack`（自定义字体前插 `'spbf-custom', `）。
  - `RealBookStage.vue`：新 props 三枚；`measureStyle` 与 `.real-book-para` 同距接字距（量测/渲染像素一致性红线）；sheet `paddingX` 按边距档 ±（窄 −12 / 宽 +18，钳 16–104）；`ensureBookFont` 追加 `fonts.load('18px "spbf-custom"')` 等待 + 换字体重排 watcher 加 `customFontName`；`.rb-sheet` 在 `background` 简写后补 `background-image: var(--reader-bg-image, none)` + cover/center。
- 已验证证据：`npm run typecheck` 0；全量 `npx vitest run` 243 文件 / 2605 条全绿；`npm run build` 0。
- 下一步第一条命令：capy#39 已合并（8321e586，Greptile 重审 5/5）；下一阶段 P4.5（微信读书风格外观包），按 P4.5.1 开工。
- 未验证项：Electron 真机手测（P1 剩余时间行、P2 命中导航、P4 四项排版扩展在滚动 + 书页两视图）累积未做。

## 拆分巨文件（2026-11-30/12-01，已完成并提交）

- 背景：`main/index.ts` 3255 行 / 128 个 handler；`Reader.vue` 9288 行。
- **main 侧**（沿用 `ipc/libraryIpc.ts` 的 `register(register, deps)` 样板，共搬走 32 个频道）：
  - `65d920c` `ipc/ttsIpc.ts`(4) + `ipc/ocrIpc.ts`(1) + `ipc/mapIpc.ts`(11)
  - `9810af6` `ipc/annotationsIpc.ts`(9) + `ipc/siteRulesIpc.ts`(4) + `ipc/agentAuditIpc.ts`(1)
  - `0678e7a` `ipc/dialogIpc.ts`(3) + `ipc/backupIpc.ts`(3) + `ipc/mirrorIpc.ts`(3)
  - 结果：`index.ts` 3255 → 2926 行。频道名、入参、返回结构逐字未变，**`docs/ipc-contract.md` 与 preload 白名单一行没改**。
  - 关键：`ipcChannels.contract.test.ts` 的 `mainHandlers()` 本就递归扫描 `src/main/`，且支持 `register('频道'` 写法，
    所以拆分不破坏契约测试。跨模块的闭包（AI 队列三件套、浏览视图、下载锁、导入计数）一律**注入**，不在新模块里复制状态。
- **Reader 侧**：`10c9f01` 样式搬到 `reader.css`，`<style scoped src="./reader.css">` 引入。
  - 结果：`Reader.vue` 9288 → 6211 行（script 4673 / template 1846 / 收尾）。
  - 验证不是「能构建就算过」：产物 `Reader-*.css` 里字面 `:deep(` `:global(` 残留均为 0、`data-v-` 标记 1846 个，
    证明 33 处 `:deep` + 3 处 `:global` 被 Vue 正确展开。
  - 5 个按文本断言样式的契约测试改为读 `Reader.vue + reader.css` 合并面（`testSupport/readerSurface.ts`），**断言内容一字未改**。
  - 坑：`readerSurface` 必须用 `process.cwd()` 拼路径；带 `@vitest-environment jsdom` 的测试里
    `import.meta.url` 不是 `file:` 协议，`new URL` 会抛「The URL must be of scheme file」。
- 验证：`npm.cmd run typecheck` 0；`npm.cmd run build` 0；全量 `npx.cmd vitest run src` → **240 文件 / 2561 用例全绿**。
- 过程中重跑全量时 `aiEvidenceIndex` 的「八百章」用例**偶发** 60s 超时一次；单跑 5.8s 通过，紧接着再跑全量全绿，
  与已知的机器超订（24 进程 / 16 核）一致，非本次改动引入。
- 未做：`Reader.vue` 的 script 段（4673 行）尚未拆成组合式函数。障碍是 17 个契约测试按文本断言该文件里出现某串字符，
  每抽一块都要同步扩 `readerSurface` 合并面或改读取位置，工作量大且易踩空，建议单独排期。
- 下一步第一条命令：`git status --short --branch`。

## 基线问题核查 + 根目录探针产物取消跟踪（2026-11-30，已完成并提交）

- **三条「已知基线问题」实测均不复现**（在未改任何代码的基线上验）：
  - `realBookSpine.test.ts` 旧签名 TS 报错 → **已修**。`tsconfig.web.json` 的 include 是 `src/renderer/**/*`，
    本身就覆盖该文件；`npm.cmd run typecheck` 退出 0，该文件 10/10 通过。
  - `Reader.pagination.contract` 的 `window.api.ai.test` 不在白名单 → **已修**，2/2 通过。
  - `aiEvidenceIndex.test.ts` 满并发超时 → **偶发，非稳定缺陷**。单跑 5.9s 通过；
    全量连跑三轮 240 文件 / 2562 用例全绿。
- 偶发失败的真实形态（记录备查）：默认并发下 vitest 会同时开 **24 个 node 进程**，而本机是 **16 逻辑核 / 15.4 GB**，
  CPU 超订。满负载时会出现随机超时（`download` / `paywallUnlock` / `readingSession` 的 jsdom 用例）
  或随机断言失败（`aiReadingFollow` 的 `sleeps` 退避断言）。**换文件、换机器负载就会换一批失败**，
  所以它不是任何单个文件的缺陷。`vitest.config.ts` 已把 `testTimeout` 放宽到 20s，注释里也写了这层原因。
  真要根治应限制 `maxWorkers`，但那会让全量变慢，需单独决策，本轮未动。
- **我一度误判**：以为 `aiReadingFollow` 的 `sleeps` 失败是 `wake()` 撞上在跑 drain 后丢待办的真实缺陷，
  还写了 `drain()` 重构 + 回归测试。验证时发现**修复前该测试也通过**，随后基线连跑三轮全绿，
  证明是负载偶发。已全部撤回（`git stash drop` + `git checkout`），两个文件回到干净基线。
  **教训：写修复前先确认「修复前能稳定失败」，否则测试锁不住任何东西。**
- 根目录清理：11 个历史上误提交进根目录的一次性产物（`*_diff.txt`、`rb_stage_test.txt`、
  `cancri-covers-*.json`、`.cancri-cover-progress.md`）用 `git rm --cached` 取消跟踪，
  `.gitignore` 按根目录锚定忽略，**文件仍留在磁盘上**（全仓零引用）。提交 `bf2e5b8`。
- 验证：`npm.cmd run typecheck` 0；`npx.cmd vitest run src` → **240 文件 / 2561 用例全绿**；
  `git status` 空。（2561 是真实基线；先前记的 2562 含我那条已撤回的测试，已更正。）
- 提醒：本地 `master` **领先 `origin/master` 16 个提交且已分叉**（远端另有 2 个提交），
  合并/推送需先处理分叉，本轮未碰。
- 下一步第一条命令：`git status --short --branch`。

## 工作区清理（2026-11-30，已完成并提交）

- 做到哪：开工时工作区有 3 个已跟踪文件未提交改动，均属 `ui-unified-style` 第 7 步。
  - `styles.css` 补 `--font-serif`（页面早已引用、此前静默回落无衬线）+ `--radius-pill`；
  - `Browse.vue` 侧栏卡片套用 `.ui-panel` 语言（sheen + 内阴影、黄铜折角、标题前渐变方块）；
  - `Library.vue` 是**半成品**：加了 `statusCounts` / `latestRecent` / `scrollToWebShelf` /
    `sourceLabel` / `chapterStoreLabel`，但模板一处未接，且**删掉了 `recentViews` 的 `is-seen` 标记**，
    提交即等于「改了数据层、什么都没显示、还丢了已读标记」→ 已 `git restore` 撤回，
    补丁留存在 `.multi-agent/tmp/wip-Library-20261130/Library.vue.patch`（不在版本控制内）。
- 提交：`78850e7` feat(ui): 浏览页侧栏套用统一面板，补齐两枚缺失的视觉 token（2 文件 +35/−3）。
- 验证：`npm.cmd run typecheck` 0；`npx.cmd vitest run src/renderer` → **104 文件 / 950 用例全绿**；
  定向契约 3 文件 26 用例全绿；`git diff --cached --check` 0。
- 磁盘清理：删除 17 项、约 296 MB —— `.probe-cf/`（260 MB）、`spbf-run/`、三个
  `codesxsxz.multi-agenttmpspbf-user*` profile，以及 `$null` / `grp.json` / `jina.txt` /
  `*_tsc.log` / `runB.log` / `arc*.log` / `.probe-cf_*.html` / `.probe-overview.log`。
  全部已进 `.gitignore`，权限分类器本次未拦截（此前记录过拦截）。
- 未动：`annotations_diff.txt` / `types_diff.txt` / `layout_diff.txt` / `pagerender_diff.txt` /
  `nm_diff.txt` 是**已被 git 跟踪的仓库文件**，不是垃圾；`cancri-covers-*` 等属于其他工具工作区；
  `.alma-snapshots/`（216 MB）虽被忽略，但属别的工具数据，未擅自删除。
- 收口：`git status --untracked-files=all` 为空。
- 下一步第一条命令：`git status --short --branch`；若要继续 UI 统一，从 `ui-unified-style` 第 7b / 7c 接着做。


## AI 侧栏暖色阅读工具风格（2026-11-30，实现与验收完成，未提交）

- 做到哪：Reader.vue 的 AI 抽屉与设置弹窗改用深棕黑、奶油白、黄铜主题；去掉灰白双层卡片和紫蓝品牌色，压缩欢迎态，统一消息/依据/记忆/笔记/输入区样式。人物关系图仅在侧栏内覆盖为低饱和黄铜、鼠尾草绿等暖色，未改共享组件。
- 功能边界：保留问答、前情、记忆、笔记、证据、会话和设置交互；不改业务逻辑、IPC、preload、共享类型。Reader.vue 开工前已有的返回键焦点修复，以及 Browse/工具栏等无关改动均保留。
- 验证：`npm run typecheck` 退出 0；相关 Vitest 4 文件 / 41 用例通过；`npm run build` 退出 0；`git diff --check` 无输出。`node .multi-agent/tmp/ai-sidebar-visual-e2e.mjs` 退出 0，真实 Electron 8/8 检查通过，consoleErrors / failures 均为空；已逐张查看欢迎、问答、记忆、前情、笔记、设置 6 张截图。
- 文件：`src/renderer/pages/Reader.vue`、`src/renderer/pages/Reader.aiDensity.contract.test.ts`、`src/renderer/pages/Reader.aiAssistant.contract.test.ts`；计划 `.multi-agent/plan/ai-sidebar-warm-reader-style.md`；报告与截图 `.multi-agent/tmp/ai-sidebar-warm-reader/`；临时探针 `.multi-agent/tmp/ai-sidebar-visual-e2e.mjs`（被忽略，不入库）。
- 收口：用户未要求提交，未创建 commit；工作区仍有其他任务的未提交改动，不声称全仓干净。`npm run plan:status` 显示本计划完成，但退出 1：其他计划共 5 项历史待办（人物图谱提交 1、工具栏 PR 1、启动性能 3）及 8 个未提交文件。真实触屏、不同系统缩放比例未单独验证；构建只保留既有 proxy 双导入和大 chunk 警告。
- 下一步第一条命令：如需提交，先逐段对账 `git diff -- src/renderer/pages/Reader.vue`，仅提取本任务改动，不能整文件覆盖或替其他任务提交。

## 阅读器左上角返回按钮无响应（2026-11-30，修复与定向验证完成，未提交）

- 根因：返回键被按下后获得焦点，`Reader.vue` 的 `onReaderFocusIn` 因此展开工具条；返回键的条件渲染随即在 `mouseup/click` 前将其卸载。真实 Electron/CDP 修复前只能收到可信 `mousedown`，并非点击被遮挡或导航事件缺失。
- 修复：焦点处理跳过 `.real-book-back` 和 `.reader-float-back`，不改变导航、翻页和工具条手势；真实书籍与经典悬浮返回键各加一条聚焦后保持可点击的回归测试。
- 验证：`Reader.realBook.ui.test.ts` 39 passed；typecheck、build、diff --check 均退出 0。修复后隔离真实 Electron/CDP 完整收到可信 `mousedown → mouseup → click`，`reader=false`、`appReader=false`、`library=true`。
- 文件：`src/renderer/pages/Reader.vue`、`src/renderer/pages/Reader.realBook.ui.test.ts`。用户未要求提交，未创建 commit；保留开工前 Browse 两文件与原生视图计划等无关改动。
- 计划：`.multi-agent/plan/reader-back-button.md`；探针：`.multi-agent/tmp/reader-back-probe.mjs`。未验证真实触屏；经典悬浮键的组件回归通过，但未单独做真实窗口点击。
- 收口：`npm.cmd run plan:status` 中本计划显示完成，但全仓仍退出 1，原因是历史计划 4 项未勾以及未提交改动；未为凑状态虚勾或提交。
- 下一步第一条命令：如需提交，先核对 `git diff -- src/renderer/pages/Reader.vue src/renderer/pages/Reader.realBook.ui.test.ts`，仅提交这两个文件。

## 阅读器被原生网页覆盖（2026-11-30，修复与验证完成，未提交）

- 根因：`App.vue` 用 `v-if + KeepAlive` 切页，Browse 失活时不会收到 `active=false`，原生 `WebContentsView` 继续盖在 Reader 上。
- 修复：`Browse.vue` 在 `onDeactivated` 立即隐藏原生视图，在 `onActivated` 按当前状态恢复；保留原有卸载隐藏逻辑。新增 KeepAlive 生命周期契约测试。
- 验证：typecheck/build/diff --check 退出 0；相关 4 文件 27 用例通过；隔离真实 Electron CDP 验证 5/5（原生页初始可见、Reader 正文出现、原生页隐藏、返回浏览恢复、原生页恢复）。已查看 `.multi-agent/tmp/native-overlay-shots/02-reader.png` 与 `03-browse-restored.png`。
- 工作区：仅 `src/renderer/pages/Browse.vue`、`src/renderer/pages/Browse.ui.contract.test.ts` 为本轮产品改动；用户未要求提交，未创建 commit。`npm run plan:status` 仍因历史未完成计划及未提交改动退出 1。
- 计划：`.multi-agent/plan/reader-native-view-overlay.md`。下一步如需提交，先对账上述两文件 diff，再仅提交这两个文件。

## 合并 origin/master（2026-11-30）

- 远端 `ae10180` 已合入 master，合并提交 `1b3e993`，未 push。
- 备份：`backup/pre-merge-20261130` → `73695c0`；全部本地混合改动已 WIP 保存为 `14b6748`，分支 `backup/local-wip-20261130`。
- 39 个冲突逐项处理，保留经典分页统一、工具栏/帧循环、情节导图、人物图谱视觉；合入 Crafty、势力/关系链/身份揭晓、AI修复、性能、透墨等远端功能。
- 补齐 KeepAlive 失活时自动滚屏/WebGL 暂停与切回恢复，两条集成回归通过；默认 Vitest 排除不完整且用 node:test 的 third_party 参考摘录。
- 验证：最终 `npm.cmd test -- --maxWorkers=4` **240文件 / 2554用例通过，退出0**；typecheck/build 退出0；git diff --cached --check 0，origin/master 祖先检查0，合并提交后工作区干净。
- 报告 `.multi-agent/merge-origin-master-report.md`；日志 `.multi-agent/tmp/merge-origin-master/`。未做本轮真实Electron视觉/E2E，未调用付费模型。
- plan:status仍有4条历史未勾选（人物图谱提交交接1、性能懒加载3），本次不虚勾旧任务。收尾文档随后单独提交，最终状态以 `git status` 为准。
- 下一步第一条命令：`git status --short --branch`。发布/推送需另有用户指令，禁止直接推 master 绕过远端保护。

## 本章剧情梳理导图（2026-11-30，保留并优化，未提交）

- 用户最终选择保留导图并优化“本章剧情梳理”；此前移除方案全部撤回，专属文件按删除前备份恢复，保留原有全屏/缩放优化。不得再执行删除计划。
- AI主分支改为本章具体事件，子分支说明人物行动、明确动机、冲突、结果和有依据线索，不强行模板、不补未来剧情。编号段落使用 shared/aiText.renderedParagraphs。模型 source.quote 在指定段落内逐字唯一匹配才产生 paragraphIndex/paragraphOffset；不采信模型直接返回的坐标。
- AI树转换保留来源，双击/Alt+Enter回原文，键盘事件不再冒泡触发“更多”。Reader.vue只定点修 jumpToTextAnchor 连排所需的chapterId和过滤后局部段号；保留工具栏会话所有接线。旧缓存继续显示，需手动“重新生成”使用新提示/来源，不自动花费。
- 验证：7文件74定向用例通过，typecheck/build/diff --check通过。隔离真实Electron中经典6/6、WebGL真实书籍6/6，确认来源段落与翻页落点并实际查看截图。未调用付费模型，概括质量仍需真实模型试用。
- 全局未全绿：`npx vitest run src` 222文件通过/9失败、2442用例通过/12失败；IPC/能力清单、AI预算/摘要/会话、分页契约和证据索引超时。`plan:status`仍因其他计划和未提交工作区失败，不提交或清空别人的改动。
- 证据：`.multi-agent/plan/mindmap-plot-outline.md`、`.multi-agent/mindmap-plot-*.log`、`.multi-agent/mindmap-plot-shots/`。用户使用路径：目录→导图→AI提炼/重新生成；本章全文提示含剧透边界。
- 下一步第一条命令：`npx vitest run src/main/aiMindmap.test.ts src/renderer/pages/readerMindmap.test.ts src/renderer/components/ReaderMindmap.ui.test.ts src/renderer/pages/Reader.mindmap.ui.test.ts`。

## 经典阅读合并平面分页（2026-11-30，功能与定向验证落地，未提交）

- 主入口仅“经典阅读 / 真实书籍”；经典的 scroll/screen 分别挂滚动正文/实际 sheet 页表，保留平面单/双栏、字号行距字体与纸色，900px 以下自动单栏而不覆盖双栏偏好。滚动下原有双栏能力保留。
- 旧 bookView=sheet 在加载时迁移为 classic+screen，复用 sheetColumns 与段落进度；切换布局统一走段落锚点恢复；未增 IPC 或类型字段。
- 真浏览器发现原有 sheet 同时渲染 CSS book，导致纸面挤到视口外；RealBookStage.vue 将 CSS book 分支限制为 variant=book。经典分页为右侧工具轨留 72px，矮窗口缩小工具按钮。
- 本轮产品/测试文件：Reader.vue、RealBookStage.vue、Reader.bookView.ui.test.ts、Reader.realBook.ui.test.ts、Reader.pagination.contract.test.ts；这些大多已有未提交修改，未覆盖或整体提交。
- 验证：typecheck 0、build 0；7 文件 89 项定向回归全绿；分页接线契约单独 1 项绿。分页白名单另一项原有失败 ai.listModels 未修；全量测试未跑。
- ego-browser 隔离夹具实测 760×700 单栏、1280×800 恢复双栏，滚动/分页切换正常、保存 classic/screen/double，纸面右缘1160 < 工具轨左缘1218；截图接口反复超时，没有最终截图，不宣称已做截图视觉验收。夹具在 `.multi-agent/tmp/reader-mode-qa/`，浏览器空间已关闭，临时服务已停止。
- 全仓收口：`npm.cmd run plan:status` 退出1，40个已跟踪文件有混合未提交改动（开工已有39个）；不擅自提交其他任务。未打安装包。
- 计划 `.multi-agent/plan/reader-mode-unification.md`；Git 命令需进程内补 `$env:GIT_CONFIG_KEY_0='credential.helper'`（宿主只注入了 VALUE/COUNT）。npm 用 npm.cmd 避免系统禁止 npm.ps1。
- 下一步第一条命令：`npx.cmd vitest run src/renderer/pages/Reader.bookView.ui.test.ts --maxWorkers=1`；若要提交，应先对账已有混合改动，不能整文件替别人提交。

## 真实书籍工具栏归类（2026-11-29，定向与真机验收通过，未提交）

- 做到哪：新增 `RealBookToolbar.vue`，上排导航/页码/进度，下排8个常显中文入口：目录、搜索、标记、听书、AI 助手、外观、视角、更多。外观分排版/纸面/批注，视角集中缩放/适配/倾斜/合书/全屏；更多按阅读方式/帮助/应用分类。收起后显示“阅读工具”，有明确收起键。
- 交互：听书/快捷键通过带模式 key 的 defer Teleport 共享原控件、统一挂到坞上方；模式切换不丢舞台；面板互斥、Esc/关闭归焦、收起后不留隐形控件；不改选区工具条与翻页算法。补了原本漏导入的 NColorPicker。
- 验证：`npm run typecheck` 0、`npm run build` 0；定向10文件97用例全过；helpers 94用例全过；真实 Electron WebGL **34通过0失败**（含5种宽/窄/矮视口），批注 **18通过0失败**。已实际查看最终截图。
- 全量实况：`npx vitest run src --maxWorkers=4` **224文件通过/7失败，2441用例通过/9失败**；失败分布为 IPC契约、能力清单、AI预算文案/摘要契约、会话逻辑、pagination白名单，未扩范围修这些业务。默认 `npm test` 还收进 third_party 摘录且缺上游资源，亦未全绿。
- 其他验收：倾斜选字 E2E **14通过/4失败**，四条是另一套选区工具条固定底部居中的断言；本轮没改该布局，保留失败证据。未重打安装包、未调用付费AI、未修改用户书库/Key。
- 并发对账：xsxz-63 一度移除导图，用户明确选择保留后已定点完整恢复（含既有全屏优化）；该会话后续独占导图模块，本轮独占 Reader/工具坞，out 先后串行使用。最终E2E结束后已交还 out 给对方，不要整体覆盖当前 Reader。
- 证据与截图：`.multi-agent/tmp/realbook-toolbar/`；完整本轮计划 `.multi-agent/plan/realbook-toolbar.md`。
- 全仓收口：`git diff --check` 0；`npm run plan:status` 仍因其他计划/已有及并发未提交改动返回1。未获提交授权，保留所有无关改动，不声称全仓干净。
- 下一步第一条命令：继续改工具坞时先 `npx vitest run src/renderer/components/RealBookToolbar.ui.test.ts src/renderer/pages/Reader.realBook.ui.test.ts src/renderer/pages/Reader.bookView.ui.test.ts src/renderer/pages/Reader.visual.contract.test.ts`。

## UI 设计体系统一 + 书库重构（2026-12-01，本轮完成）

- 状态：完成——capy#31 已 squash 合并（f4fba27c）。设计体系落 styles.css（--font-serif / --radius-pill / page-head-kicker / page-metrics / seal / panel 骨架类）；Library.vue 整页重构（衬线页头 + 双细线 + 统计条 + 书卡来源印章 + 橄榄绿进度线）；Settings.vue / Browse.vue 页头与侧栏区块头消费同一套语言。
- 验证：typecheck 0 错；vitest 2495 全绿（backup.test.ts 因 electron 二进制未装失败，装后单独复跑 17 全绿）；build 成功；书库契约 18 条、设置/浏览契约 8 条全绿。
- 评审：Greptile P2 一条真问题（Settings 页头用了 Library scoped 类名），修复 a9fc9915 后过检合并。
- 下一步第一条命令：`git log --oneline -3` 复核；后续如继续统一 Reader/其余组件样式，从 styles.css 骨架类出发。
- 未验证：真机观感（浅色/深色两套皮肤下的实际渲染）留待日常使用时校准。

## 网页阅读 M4（2026-12-01，本轮完成）

- 状态：M4 全部完成——capy#28 已合并（M4.1～M4.5：排版面板、标注抽屉、目录、AI 指南、搜索条拆成 browse/ 组件 + useWebReading 组合式单一真源；评审修复 f7669261：搜索条输入法组合期、AI 指南按钮样式）。
  typecheck 0、契约测试 21/21 绿、全量 2512 全绿、build 通过。
- 下一步第一条命令：`git log --oneline -3` 复核合并；网页阅读模式 M1～M4 已全部完成。
- 未验证：真站点手测留待日常使用。

## 势力分组与关系链（2026-11-29，本轮完成）

- 做到哪（P1 + P2，2 个提交）：
  ① `AiMemoryCharacter.faction = { name, source }`（带章节），抽取 schema/提示词同步要求；
  ② 图数据层按章重放势力（加入门派那一章没读到就不进分组），布局把同势力的人排在相邻弧上并输出
  `MemoryLayoutSector`（含弧线坐标与势力名位置）；
  ③ 组件：同势力 ≥2 人画一段弧 + 势力名，工具条加「全部势力」筛选（选了就压暗别人、保留中心）；
  ④ `relationPath()`：两个人物之间的无权最短路（只在当前进度已成立的边上走），
  工具条「关系链」面板选两端，列出「谁 — 关系 → 谁（第几章）」并把链外的人压暗。
- 关键取舍：势力只存「当前归属 + 章节」，不做完整势力实体（领头人/总部/势力间关系）——
  那需要另一轮抽取契约，收益主要在世界观页而不是关系图；最短路不带权重（带权重就得解释权重从哪来）。
- 验证：`npm run typecheck` 0；`npm run build` 0；全量 vitest 全绿（新增 9 条：势力重放/扇区/筛选、最短路、链面板）；
  预览截图 `~/.capy/work/character-graph/graph-factions.png`（三条势力弧 + 关系链面板）。
- 未验证：真机触屏；势力/关系链在 24 人上限边缘的表现（扇区可能被截断）。
- 下一步第一条命令：`npx vitest run --maxWorkers=4`。

## 关系按章重放 + 身份揭晓门（2026-11-29，本轮完成）

- 做到哪：在 `feat/character-graph-r2` 上继续 3 个提交（契约/图数据层/组件接线）。
  ① 契约：`AiMemoryRelation.stages`（每段带自己的 citation）、`AiMemoryCharacter.reveal = { alias, source }`；
  关系的身份从「人 + 词」改成「哪两个人」，同一对人物的关系演进收进 stages。
  ② 抽取：schema 与内置提示词同步要求 stages / reveal；阶段里引用无效的那段跳过，其余照收。
  ③ 图数据层：`annotateMemoryGraphChapters` 解析阶段与揭晓的章序号，`sliceMemoryGraph` 变成「按章重放」——
  关系词取当前进度最后成立的阶段，`changedNow` 标出「这一章刚变」，揭晓前节点名与边标签都换成代称。
  ④ 组件：本章变化的关系用琥珀色高亮 + 图例；卡片里列出阶段时间线、标「真名未揭晓」；
  记忆列表（Reader 侧）用同一套揭晓口径，避免同一页出现两个名字。
- 关键取舍：认不出章节的阶段/揭晓一律按「还没发生」处理（宁可少显示，也不提前抖设定）；
  不做自动合并同名（沿用渲染层别名归一 + 按人对归并）。
- 验证：`npm run typecheck` 0；`npm run build` 0；`npx vitest run --maxWorkers=4` → 全绿（2451 用例）；
  预览截图 `~/.capy/work/character-graph/graph-replay.png`（第 34 章进度：两条 stage 落在 34 章的边变色，
  「紫衣男子」仍是代称）。
- 未验证：真机 `prefers-reduced-motion`、触屏捏合；真实模型是否稳定产出 stages / reveal（需重跑一次记忆）。
- 下一步第一条命令：`npx vitest run --maxWorkers=4`（复核），然后 `git log --oneline -4`。

## 人物关系图重做（2026-11-29，本轮完成）

- 做到哪：分支 `feat/character-graph-r2`（从 master ed93055 拉出，3 个提交）。
  ① 数据层（`memoryGraph.ts`）：别名折到主名、关系按「人-人对 + 关系词」无向归并、边同时带
  `firstSource`/`lastSource` 与首末章节 index、布局从「全员圆环」改成「以一个人为中心的分层」，
  新增 `pickMemoryGraphCenter` / `annotateMemoryGraphChapters`。
  ② 组件（`MemoryGraph.vue`）：中心人物下拉 + 点节点换中心、外圈淡出、关系箭头、
  按最近一次出现上色（fresh/warm/cool/cold）、滚轮缩放与拖动、全屏（Esc 只退全屏）、
  详情块加「最早出处 / 最近一次 / 以他为中心」。
  ③ 入口：正文划词「看人物关系」、人物条目与关系行「在图中查看」，三者共用 `openMemoryGraphAt`。
  ④ 抽取质量（`aiPrompts.ts`/`aiMemory.ts`/`aiMemoryOrchestrator.ts`）：关系提示词改写成
  「有互动就记一条、relation 四字以内、summary 不许空」；已知人物名单进提示；缺 summary/aliases/role
  不再丢条（用自身字段兜底）；`rejectedItems` 从「只算不报」改成写进结果文案。
  ⑤ 补漏章：`AiMemoryFile.coveredChapterIds` 记录真正送过模型的章，增量更新按名单补空洞，
  老记忆没有名单时退回 `uptoChapterId` 水位。
- 关键取舍：不做力导向（位置不可复现、破坏读者的空间记忆）；不在抽取阶段自动合并别名（只在渲染层归一）。
- 验证：`npm run typecheck` 0；`npm run build` 0；`npx vitest run --maxWorkers=4` → **232 文件 / 2436 用例全绿**。
  预览截图（真实《仙逆》34 章数据 + 抽全后的合成数据）在 `~/.capy/work/character-graph/preview.png`，
  几何自检：节点全部在 padding 内、估计标签零重叠、中心在正中。
- 未验证：真机全屏/缩放手感只走 jsdom 与几何自检；Electron 打包版未重装冒烟；抽取提示词的效果要真跑一次
  「更新记忆」才看得到（建议先对《仙逆》点一次，34 章约 7 次调用）。
- 下一步第一条命令：`git log --oneline -3` 复核，然后在主检出 `git merge --ff-only feat/character-graph-r2`（需用户点头）。
- 注意：`npm run plan:status` 仍会因 `.multi-agent/plan/startup-catalog-perf.md` 里 3 条前人留下的
  `[ ] 待办` 而失败，与本轮无关。

## 死代码与死类型清理（2026-11-23，本轮完成）

- 做到哪：全仓没有任何引用的代码清掉，并收窄了模块导出面。合计 107 文件、+268 / −1004 行（净减 736）。
  1. `9ce5809` 删 `realBookPeel.ts`（98 行）与 `realBookFlipShadow.ts`（211 行）及各自测试：前者的悬停预掀实际由
     `RealBookWebGLStage.vue` 的 `updateHoverPeel` + `realBookBookModel` 承担，后者的软影早已换成
     `realBookPaperMaterial` 的 `shadowRig`；同步修正 `docs/真实书籍-WebGL复刻.md` 里过时的文件名与单测清单。
  2. `a89e060` 删 30 处零引用导出与类型（22 文件，−288 行），清掉删除后残留的无用 import / 局部变量。
  3. `e4e4ef9` 256 处「只在本文件用」的 `export` 收成私有（94 文件）；`9900dfa` 再清 7 处死符号
     （`annotations.ts` 的 `uid`、`i18n.ts` 的 `subscribe`、paywallUnlock 对 bodyText 的空转再导出、
     `catalog.ts` 的类型再导出改成普通 import、两个 `IpcRegistrar`、`realBookBookModel` 的 `BOOK`）。
- 关键取舍：判据不用 knip 的原始结论，而是「全仓任何文件（含 .vue / scripts / docs）都不出现该名字」。
  knip 会漏解析 `.vue` 的跨行 import 和行内 `import('...')` 类型断言，原始清单里 14 处是活代码。
- 验证：`npm run typecheck` 0；`npx vitest run --maxWorkers=4` 197 文件 / **2006 用例全绿**
  （基线 2017 − 删掉的 11）；`npm run build` 0；`npx knip` 的 `src/` 未用导出从 129 + 180 降到 7 + 7。
- 已知 flaky：`aiEvidenceIndex.test.ts`（60s）与 `browseState.test.ts`（20s）在满并发下会超时，
  单独跑 9.2s / 5.4s 通过，`--maxWorkers=4` 全绿；两个模块本轮没有逻辑改动。
- 未验证/边界：没跑 e2e（本轮只动类型与导出可见性）；`atlas/hydrology.test.ts` 未声明的
  `@maplibre/maplibre-gl-style-spec` 仍在；knip 的 4 个入口文件与 3 条依赖误报没处理。
- 下一步第一条命令：提交在分支 `slim/deadcode` 上（本 worktree 原来是 detached HEAD）。
  在主检出里 `git checkout master && git merge --ff-only slim/deadcode`，再 `git push origin master`（需用户点头）。

## AI 缺陷全修（2026-11-24，本轮完成）

- 做到哪：按 `docs` 审计清单逐项修复，分支 `fix/ai-defects-2026-11-24`（8 个实现/文档提交）。
  ① 问答把前几轮作为不可信 `conversation` 带进检索改写与回答，且删掉检索前的全书预读（只读有划线的章核对批注）。
  ② 语义索引总段数随索引落盘，状态查询不再读全书；找场景复用预览剪枝（最多 24 章），语义候选只读最终前 8 条复核。
  ③ 自动追剧只把真正送进模型的章标 `memoryApplied`，正文失效的章留在待整理；读完一屏/最后一章即刻上报，不再等换章；没 Key 时停住并记住，设置变更只捡这些书。
  ④ AI/向量/TTS/封面图改用 `aiFetch`：Electron 走 `net.fetch`，并把同一份代理应用到 `defaultSession`，浏览与模型服务共用出口。
  ⑤ 自定义 OpenAI 兼容端点也发 `response_format` / `stream_options`（400/422 仍自动降级）；502/504 计入瞬时重试。
  ⑥ 地名抽取的系统提示 + 候选 JSON 硬压 30000 字，超出从末尾裁候选；清正文按批发 `ai.stage` 进度，应用前校验正文未变；TierSense 压缩只改带正文的那条消息；连接测试成功后才写信任地址。
- 验证：`npm run typecheck` 0；`npm run build` 0；`npx vitest run --maxWorkers=2` → **208 文件 / 2069 用例全绿**。
  默认并行全量跑在本机曾出现 3 条 60s/20s 超时（布隆 800 章、追剧 5 章批次、概览批处理），单独重跑 40/40 全绿；与改动无关，是本机负载抖动。
- 新增回归：问答历史裁剪与 system 保留、追剧部分批次不盖章、502/504 重试、地名预算、TierSense 消息保留、清正文批次进度、`aiFetch` 回退。
- 未验证/边界：真实代理链路下 `net.fetch` 的 e2e 未跑（只到单测）；Electron 打包版未重装冒烟；「推荐同类书」仍明确出范围（与只答书内证据的隐私边界冲突）。
- 下一步第一条命令：`git log --oneline -8` 复核提交；需要发布时再打 `npm run dist:local`。


## 章节导图：整屏查看 + 可读缩放（2026-11-28，本轮完成）

- 做到哪：抽屉里 560px 宽的导图「适应」后只有 20%，标签溢出节点框，用户反馈根本看不清。
  现在工具栏有「全屏」：导图 Teleport 到 body 铺满窗口，Esc 只退全屏（window 捕获阶段拦下，
  不连带关抽屉），退出回到抽屉并解锁页面滚动。
- 可读性：标签按全角/半角宽度折成最多 3 行（完整文案在 `<title>` 与 aria-label 里），
  节点高度随行数变化，树布局改成按子树高度自底向上排，折行后父节点不压兄弟；
  缩放下限 2%（「适应」能把上万像素高的整棵树塞进框），复位改成以视口中心回 100%，
  视口尺寸变化在未手动调整时自动重适应，双击空白处也适应窗口。
- 与主分支的关系：本分支变基到 master `0f6aa88`。master 上那版导图改动（2 行折行、固定 64px 节点、
  无门槛重适应）被本分支的实现取代；其中 `MIN_MAP_ZOOM = 0.5` 是「适应窗口缩不下去」的直接原因。
  `readerAssistant.ts` 里章节导图的两个 IPC 包装在 master 已存在，本分支不再重复补。
- 验证：`npm run typecheck` 0；`npm run build` 0；导图三个测试文件 42 用例绿；
  `npm run e2e:mindmap-fullscreen` **16 项通过 0 失败**（161 节点长章：全屏铺满 1229×671、
  100% 下 80 个节点文字零溢出、适应后整树进框、Esc 只退全屏）；截图在 `~/.capy/work/mindmap-shots/`。
- master 既有失败（与本分支无关，均未触碰对应文件）：`Reader.pagination.contract`（`window.api.ai.test`
  不在白名单）、`aiRecapIpc.contract`（`readChapter(` 源码锁定）、`aiAssistantBudget.ipc.contract`、
  atlas 两条图幅定位、`aiEvidenceIndex` 预算用例超时，以及 `Reader.mindmap.ui.test`
  7 条因 master 的 Reader.vue 新增 `ai.onExternalSources` 而测试桩没跟上。
- 未验证：超长章（2000 段）只走了 jsdom；触屏捏合未在真机试。
- 下一步第一条命令：在主目录 `git merge --ff-only feat/mindmap-fullscreen`（需用户点头，之后再 `git push`）。
## Crafty 联动：把读书笔记推成文档（2026-11-28，本轮完成）

- 做到哪：新增 `craft.status` / `craft.configure` / `craft.push` 三频道。一本书的全书概览、人物与关系、
  伏笔、关键事件、章节笔记、划线批注拼成一篇 Markdown，走 `POST <endpoint>/api/v1/import/markdown`
  推成 Crafty（`ygrhxrhf/craft`）里的一篇文档；**书库正文不上传**。
- 幂等：每本书 `<bookDir>/ai/craft-link.json` 记 `{docId, endpoint, contentHash, pushedAt}`，
  第二次推同一本带 `documentId` 更新上次那篇；对端回 404（那篇被删）时自动退回新建一次。
  换了站点不复用旧 docId。
- 令牌：`userData/craft-push.json`，令牌走 `safeStorage`（与 `apiKeyEnc` 同规格），渲染层只拿布尔位；
  `token: ''` 等于清除。对端读令牌在本机先挡住（对端还会回 403）。
- 入口：设置页「Crafty 联动」面板（地址 / 令牌 / 状态）；书库书卡「⋯ → 推送到 Crafty」。
- 契约：`agentCapabilities.ts` 三条（status=读、configure=破+令牌确认、push=写）、
  `docs/agent-integration-design.md` §4.12.2、`docs/ipc-contract.md`「Crafty 联动」与 preload 形状段。
  频道数 163 → 166，脚本复核 `code=166 doc=181`、`sec4Rows=166 unique=166`。
- 验证：`npm run typecheck` 0；craft 相关单测 24 条全绿（craftMarkdown 7 / craftPush 12 / craftIpc 5）；
  契约测试 4 组全绿（agentCapabilities / ipcChannels / preload / libraryCard）；
  `npm test` 2384 passed / 4 failed，4 条红 `git stash` 后在 HEAD 上重现，与本轮无关。
- 下一步第一条命令：`npx vitest run src/main/craftMarkdown.test.ts src/main/craftPush.test.ts src/main/craftIpc.test.ts`
- 未验证：真机对端联调（本机到 github/craft 的代理不通，没起 Crafty 实例）；`npm run build` 未跑。

## 工作区收口 + 启动自动追更（2026-11-21，本轮完成）

- 做到哪：清掉约 930MB 未跟踪产物（`.multi-agent/tmp/` 483M、`.multi-agent/visual/` 451M 的截图与探针 exe），
  文档点名的 10 个探针脚本归档到 `.multi-agent/archive/probes/`，打包日志归档到
  `.multi-agent/archive/logs-2026-11-20/`，`.gitignore` 补 `.multi-agent/tmp|visual`、`spbf-run/`、
  `codesxsxz.multi-agenttmp*/`。atlas 截图证据保留在 `.multi-agent/visual/atlas/`。
- 新功能：启动约 60 秒后，若距上次自动检查超过间隔（默认 24 小时）且没有下载 / 书库恢复 / 批量检查在跑，
  就复用现有 `download.checkAll` 逐本检查并直接补下新章；结果写回 `settings.autoUpdateCheck`
  （`enabled` / `intervalHours` / `lastCheckedAt` / `lastSummary`），有新章时发系统通知，书库页展示一次提示。
  不新增 IPC 频道，仍走 `settings.get/set`；设置页「书库」区有开关与 12h/24h/3d/7d 间隔。
  e2e 以 `--remote-debugging-port` 启动时不触发，另支持 `--no-auto-update-check`。
- 关键取舍：空书库只写检查时间、不写摘要，避免每次启动都弹「还没有可追更的书」；忙或批量检查被拒绝时
  不写时间戳，留到下次启动重试，不做常驻定时器。
- 验证：`npm run typecheck` 0；`npm test` 199 文件 / **2014 用例全绿**；`npm run build` 0；
  `npm run e2e:auto-update` **11 项通过 0 失败**（本地站真下载 5 章 → 加第 6 章 → 等满 60 秒 →
  第 6 章 ready、设置写回摘要、书架提示可见）；`npm run dist:local` 0。
- 安装向导：用 Win32 枚举 + `BM_CLICK` 点默认按钮走完欢迎 → 自选目录（出现 `Edit#1019`）→ 安装进度 → 完成，
  共 6 次点击、安装器退出码 0；已安装目录、卸载程序、桌面/开始菜单快捷方式、HKCU 卸载项都在（0.1.0）。
  已安装版冒烟 4/4：设置页有自动检查开关、默认开启 24 小时、启动无异常。
- 未验证/边界：未在干净机器装过；未实际改到非默认安装目录再装一遍；自动检查只等启动后一次，错过就下次启动再试。
- 权限备注：`spbf-run/` 与三个 `codesxsxz.multi-agenttmp*` Electron profile 目录因删除被权限分类器拦下，
  已加入 `.gitignore`，磁盘上仍保留（约 37MB）；要删需用户明确点名授权。
- 下一步第一条命令：`git push origin master`（需用户点头）。

## Windows 安装包落地（2026-11-21，本轮完成）

- 做到哪：`npm run dist:local` 从「从没跑通过」变成可交付——产出
  `release/小说浏览器 Setup 0.1.0.exe`（NSIS，oneClick:false，可选目录 + 桌面/开始菜单快捷方式），
  175 MB，未签名（Windows 会提示未知发布者，个人自用可接受）。
- 图标：新增 `build/icon.ico`（PIL 生成 16–256 多尺寸：深蓝布面 + 摊开的书页 + 烫金书脊/书签），
  打包日志的 `default Electron icon is used` 已消失；从 exe 抽出 32×32 图标校验为纸色像素。
  `package.json` 补 `author: zmz`，`author is missed` 警告消失。
- 打包版冒烟（`release/win-unpacked/小说浏览器.exe` + 临时书库 + `--remote-debugging-port`）：
  外壳四项导航出现、书卡可点、WebGL 真实书籍打开（`label 第 1 / 3 页`、canvas 在、无回退提示）。
- 依赖：`@modelcontextprotocol/sdk` 1.30.0 → 1.32.2（high 告警，运行时）、`vite` 7.3.6 → 7.3.8
  （high 告警，构建）；`npm audit fix` 顺带清 fast-uri。审计从 9 条（2 high）降到 6 条 moderate，
  剩下全是 electron-builder 的 minimatch 链（只在本机构建时跑，审计建议的「修复」是回退两个大版本，不做）。
- 验证：`npm run typecheck` 0；`npm test` 197 文件 / **1995 用例全绿**；
  `npm run dist:local` EXIT 0 两次（带图标前后各一次）。日志：`.multi-agent/tmp/logs-2026-11-20/`。
  计划：`.multi-agent/plan/windows-packaging.md`。README 增加「打包」一节。
- 已按用户口令「装一遍」真实安装：`%LOCALAPPDATA%\Programs\spbf\小说浏览器.exe`，桌面与开始菜单
  都有快捷方式，HKCU 卸载项 `小说浏览器 0.1.0`；已安装版冒烟 `SHELL true` / `READER true`
  （WebGL 真实书籍 canvas 在、无回退）。卸载走 `Uninstall 小说浏览器.exe`（不删书库）。
  注意：Git Bash 会把 `/S` 改写成 `S:/`（MSYS 路径转换），静默安装要用
  `MSYS2_ARG_CONV_EXCL='*'` 或 PowerShell `Start-Process -ArgumentList '/S'`。
- 未验证/边界：交互式向导（双击、自选目录）未点过；未在干净机器装过；未做签名与自动更新（明确出范围）。
- 下一步第一条命令：`git push origin master`（需用户点头）。

## 拖页白纸结案：夹具假象 + 两道保险（2026-11-20 晚，本轮完成）

- 做到哪：上一轮记为「拖页时飞页正文会丢（竞态，未修）」的问题已定位为**自动化夹具假象**：
  CDP 脚本只 `Page.bringToFront`，没有 `Emulation.setFocusEmulationEnabled`，后台窗口 rAF 停掉，
  `hitLoop` 里建飞页正文的 `updateFlipText` 永远不跑。加了焦点模拟后，同样的拖页每一步都有
  184~193 段 `.real-book-flip-line`、`matrix3d` 贴面、正反面齐全；`front/back` 从头到尾都不是 null。
- 顺手加的两道保险：① 起纸那一刻把正反面页快照冻结进 `FlipRun`（`flyerPageIndexes` 取页），
  翻页途中页表重排/越界也不会让飞页变白纸；② `props.flips` 一变就同步飞页正文层，不等下一帧 rAF。
- 验证：`npm test` 197 文件 / **1995 用例全绿**；`npm run typecheck` 0；`npm run build` 0；
  `npm run e2e:realbook-webgl` **31 项通过 0 失败**（新增拖页 7 项：半程贴面、正面露字、
  正反面都建、弹回不翻页、落定翻页、往回拖贴面、往回拖落定）；flip 7/7、notes 18/18、selection 18/18。
  日志：`.multi-agent/tmp/logs-2026-11-20/`。计划：`.multi-agent/plan/realbook-drag-flyer-text.md`。
- 文档：`docs/真实书籍-WebGL复刻.md` 的「未实现 / 已知限制」已把该条改成结案说明。
- 未验证/边界：后台窗口里 DOM 飞页正文建好但 `display:none`（可见性由帧循环按纸面投影给），
  回前台第一帧才贴面；页快照冻结意味着翻页途中改划线/批注不会出现在空中那张纸上。
- 下一步第一条命令：`git push origin master`（需用户点头）。

## 真实书籍 WebGL 分支收口：合并 + 固化 e2e + 修环境（2026-11-20，本轮完成）

- 做到哪：`feat/realbook-webgl-fidelity` 5 个提交 ff-only 合进 `master`（`296f390..e2ba190`，
  175 文件 / +11485 −397）；把 WebGL 真机检查从 `.multi-agent/tmp/` 收进
  `scripts/realbook-webgl-e2e.mjs`（`npm run e2e:realbook-webgl`）；修好三条既有真实书籍 e2e；
  修好本机的低完整性环境；更新 `docs/真实书籍-WebGL复刻.md` 与本文件。
  计划见 `.multi-agent/plan/realbook-webgl-e2e.md`。
- 结果（全部用仓库里的 Electron 直接跑）：
  - `npm test` → 1991 用例全绿，EXIT 0；`npm run typecheck` → EXIT 0。
  - `npm run build` → EXIT 0，渲染层 target 已恢复成 `chrome156`（不再用 esnext 绕过）。
  - `npm run e2e:realbook-webgl` → **24 项通过 / 0 失败，连续三次**（画布、命中区、DOM 文本层、
    选字、正/反向翻页、合上/打开、外观面板、沉浸式 chrome、更多菜单、窄屏单页、无异常）。
  - `e2e:realbook-flip` 7/7、`e2e:realbook-notes` 18/18、`e2e:realbook-selection` 18/18，EXIT 0。
- 环境是怎么修的（重要）：
  - 根因不是 Defender，而是**仓库根目录本身带低完整性标签**：`C:\codes\xsxz` 原为
    `Mandatory Label\Low Mandatory Level:(OI)(CI)(NW)`，所以 `node_modules` 及其中
    `electron.exe` 全部继承 Low；Electron 以低完整性启动后写不了 userData / `%TEMP%` / 桌面，
    应用起不来，所有真机 e2e 必失败；esbuild 删临时文件也被拒，构建被打断。
  - 修法：把根目录改成 `Medium Mandatory Level:(OI)(CI)(NW)`（可继承），
    `mv node_modules node_modules.low` 后 `npm ci --prefer-offline` 重装（新文件继承 Medium），
    旧的 `node_modules.low` 已删除。重装后 Electron 能正常起窗口、写 profile。
- 三条既有 e2e 的改动（当前行为已变，不改就跑不过）：
  - 都补 `localStorage['spore:reader-realbook-renderer:v1']='css'`，并先等外壳挂载再写
    （初始文档上写 localStorage 会抛；WebGL 已是默认渲染层，这几条验的是 CSS 3D 回退几何）。
  - annotations / selection-pitch 的「平放」改为**向上拖**：真实书籍现在没有平放按钮
    （`:show-toolbar="bookView !== 'realbook'"`，顶栏那颗又在 `v-if="!isRealBook"` 里）。
- ~~**新发现的产品缺口（未修）**：拖页时飞页正文 DOM 会整段不建（纸是白纸）。~~ 已于当晚结案：夹具缺焦点模拟，见本文件顶部。
  刚打开后的第一次拖页、往回翻过一次后的拖页都必现；正向翻过后约一半概率；
  连拖 4 次总页数从 5 涨到 11/13。逐帧 DOM 证据见计划「已知边界」与
  `.multi-agent/tmp/debug-drag.mjs`。`e2e:realbook-webgl` 因此没有把「拖页贴面」列为断言。
- 未验证/边界：性能类 e2e 对机器负载敏感——后台 `rm -rf node_modules.low` 时
  flip 的「长帧 ≤10%」会超，空载重跑 7/7；未做多点触控/触控板；手机窄屏拖页同属上面的竞态。
- 下一步第一条命令：`git push origin master`（需用户点头）。
  若继续产品方向，先查 `RealBookStage.webglFlips` → `texturePageOf` 在分页重排前后的返回值。
- 未提交改动：无（本计划文件、HANDOFF、e2e 脚本、文档已提交）。

## 弧面删除后真机回归：三条 e2e 全通过（2026-11-11，本轮完成）

- 做到哪：补齐 `60b1c2e` 删除弧面实验时留下的真机验证缺口，在真实 Electron 窗口（1266×763）上复跑三条 e2e。
- 结果：
  - 翻页帧率 `scripts/realbook-flip-fps-e2e.mjs`：`7 项通过，0 项失败`，EXIT 0。基线 827ms/60 帧、中位 13.9ms、最大 20.9ms、40ms 以上长帧 0。
  - 页内批注 `scripts/realbook-annotations-e2e.mjs`：`17 项通过，0 项失败`，EXIT 0。
  - 选区俯仰 `scripts/realbook-selection-pitch-e2e.mjs`：`18 项通过，0 项失败`，EXIT 0（平放 0°、20°、35° 下单行/多行选区的工具条位置与真实划词全部通过）。
- 本轮唯一代码改动是 e2e 脚本：`realbook-selection-pitch-e2e.mjs` 的拖拽起点原先写死「书体左上角 +8px」，选完字后顶部阅读工具栏常显正好盖住该点（`elementFromPoint` 命中「书架」按钮），pointerdown 到不了书体；平放 0° 时该点还落在页内标题区，已有选区时浏览器起原生拖拽并 `pointercancel`，8px 就中止。改成在书体内部扫描「命中书体、不落在正文/批注、不被工具栏或选区工具条盖住」的纸面点，并先清空选区。
- 产品侧判定：不是回归。同一位置无选区时 0° 能拖到 20°、默认 18° 能拖到 35°，俯仰逻辑（`realBookPitch.ts` + `RealBookStage` 指针接管）完好；平面正文路径无变化。
- 未验证/边界：真机只跑一次窗口尺寸；未做多显示器/缩放比例变化下的重现。`realbook-flip-fps-e2e.mjs` 日志里的 `长任务 undefined 次共 NaNms` 是既有统计空值，不是失败项。
- 下一步：无遗留。`git push origin master` 仍需用户点头。

## 弧面排版裁决：删除（2026-11-11，本轮完成）

- 裁决：**删除弧面实验**，保留平面 `.real-book-para` 渲染。理由：
  - 真机截图对比：`realbook-flat.png` 两页干净；`realbook-arc.png` 字被
    `textLength lengthAdjust="spacingAndGlyphs"` 按弧带宽度拉伸成巨型字形、行间重叠、右缘裁切、
    左页整页空白（弧面分支缺空态）。根因在 `layoutArcRuns`：每带给整段几何宽度并把文字拉满，
    未占满全部带的行（段末短行）必然撑大。
  - 叠加此前两次 3D 竖带失败（投影宽度对不上中线），弧面路线没有可交付版本。
- 已删：`RealBookArcPage.ts`、`realBookArcText.ts` 与两份测试；`realBookFlip.ts` 的
  `valleyBands`/`ValleyBand`/`ValleyBandOptions`；`RealBookStage.vue` 的「弧面」按钮、
  谷竖带层与其 CSS、`ENABLE_ARC_TEXT`/`ENABLE_VALLEY_STRIPS` 及全部接线；`scripts/realbook-arc-e2e.mjs`
  与 `scripts/tmp-arc-*`。
- 保留：`realBookMeasure`（分页器依赖）、`spineValleyPoses`（`realBookFlip.test.ts` 仍覆盖）。
- 验证：`npm run typecheck` → EXIT:0；
  `npx vitest run src/renderer/pages/realBook*.test.ts src/renderer/pages/Reader.realBook.ui.test.ts --maxWorkers=6`
  → 7 文件 / 83 用例全通过，EXIT:0。
- 截图不入库（`.gitignore:12` 忽略 `.multi-agent/**/*.png`），证据存于
  `.multi-agent/acceptance/arc-2026-11-11/`，结论以文字留档。计划：`.multi-agent/plan/realbook-arc-adjudication.md`。
- 未验证/边界：删除后未再跑真机翻页/批注 e2e；本轮改动只删弧面分支与竖带层，平面路径代码未变。

## 工作区积压已落成三笔提交（2026-11-11，本轮完成）

- 做到哪：2026-11-09/10 三轮真实书籍工作从工作区拆成三笔提交，`plan:status` 归零。
- 提交：
  - `d1091da` fix(reader): 翻页 84°–91° 竖缝按投影宽度收字 —— `flipContentSideFalloff`、
    书脊纸垛调薄（20→12 层、间距 3→2.5、纵深 8→4）、`valleyBands` 弧面几何、
    2026-11-10 实机复核报告 + 墨迹密度脚本 + 证据截图。
  - `028e32f` feat(reader): 真实书籍页内批注 —— `showInlineNotes` 偏好、`library.readBookStats` IPC、
    批注原子块分页、`RealBookStage` 渲染与编辑浮层、`Reader.vue` 接线、契约与磁盘说明同步。
  - `ab377a8` chore(reader): 留档书脊弧面排版实验 —— `RealBookArcPage` / `realBookArcText`
    与 2 个单测；未接入产品页面。
- 本轮回归证据：`npm run typecheck` 0；`npx vitest run src --exclude .delta/ --exclude .qoder/ --maxWorkers=6`
  → **179 文件 / 1858 用例全绿**；`npm run build` 0。
- 计划：`.multi-agent/plan/workspace-commit-sweep.md`。
- 不入库（已进 `.gitignore`）：`arc*.log`、`scripts/tmp-arc-*`、`.multi-agent/e2e-artifacts/`、
  `docs/img/*.log.bak-*`、`.cancricode/`、`.openbitfun/`。
- 未验证/边界：三笔提交后未再单独跑 e2e（翻页慢动作、批注 17 项）——全量单测与构建已覆盖接线；
  弧面实验只是留档，没有产品入口。
- 下一步：无功能遗留。若要发布，`git push origin master`（需用户点头）。

## 真实书籍页内批注（2026-11-09，已提交 `028e32f`）

- 做到哪：`bookView === 'realbook'` 下加入可持久化的页内批注。选区工具条「批注」写下的内容复用
  `annotations.json` 的 `highlight.note/noteSource/color`，以原子卡片插入锚定段落之后；默认开启，
  关闭只隐藏卡片、保留划线。工具栏「批注」开关带 `aria-pressed`，卡片点击打开固定定位编辑浮层，
  可保存/二次确认删除；AI 批注改写后由主进程既有规则落回 `user`。
- 关键文件：`src/shared/types.ts`、`src/main/settings.ts`、`src/renderer/pages/realBookPager.ts`、
  `realBookNotes.ts`、`RealBookStage.vue`、`Reader.vue`、`readerMarks.ts`、`scripts/realbook-annotations-e2e.mjs`。
- 已验证证据：
  - `npx vitest run src/renderer/pages/realBookPager.test.ts src/renderer/pages/realBookNotes.test.ts src/renderer/pages/RealBookStage.ui.test.ts src/renderer/pages/Reader.realBook.ui.test.ts src/renderer/pages/Reader.marks.ui.test.ts src/renderer/pages/readerMarks.test.ts src/main/settings.test.ts`
    → 7 文件 / 130 用例全绿。
  - `npx vitest run src/renderer/pages/Reader.pagination.contract.test.ts src/renderer/pages/Reader.accessibility.contract.test.ts src/renderer/pages/Reader.selection.contract.test.ts`
    → 3 文件 / 29 用例全绿（选区契约同步改为「批注」）。
  - `npm run typecheck` → 0；`npm run build` → 0。
  - `node scripts/realbook-annotations-e2e.mjs` → 17/17 PASS：预置批注显示、就地编辑落盘、
    关闭后划线保留、设置写盘、重启后开关保持关闭；平放 / 20° / 35° 与四套主题截图产出到
    `%TEMP%\spbf-realbook-annotations-shots`。
- 下一步第一条命令：无功能遗留。若要收工提交，先按用户要求只暂存本任务文件；当前按系统约束未 commit。
- 未验证/边界：`npm run plan:status` 仍因既有 `.multi-agent/plan/realbook-flip-tear-2.md` 未勾项与整个
  工作区未提交改动而失败，属既有基线；真实站点超长章下的批注分页未单独压测；经典/书页模式按设计
  不出现页内批注。

## 当前事实

- **真实书籍翻页起手「撕开」已修（2026-11-09）**：
  - 根因：竖带按 `clip-path` 把纸的上下缘向内裁掉，裁口直接透出下面静态页；
    起手还没转动就先出现上下横缝。另有转轴落在书心正中，比本半页装订边偏 7px，
    右缘也会先裂出竖缝。
  - 修法：竖带保持整页高度、不再裁上下缘；翻动页转轴按方向放到中心线 ±7px。
  - 提交：`cce36a2` fix(reader): 修复真实书籍翻页起手先撕开的分层
  - 验证：`npm run typecheck` 0；3 个 Reader 用例文件 59 用例全绿；`npm run build` 0；
    确定性慢动作截图 12%/20% 帧无横缝、无起手竖缝。
  - 注意：`scripts/realbook-flip-fps-e2e.mjs` 非慢动作收尾仍有既有 `shotDir` 未定义
    的 ReferenceError（帧率 9 项检查本身全过）；慢动作模式 exit 0。
  - 计划：`.multi-agent/plan/realbook-flip-tear.md`。

- **真实书籍翻页外缘竖折缝（2026-11-09 第二轮）**：
  - 用户第二次反馈仍像「先撕开」；宽视口慢动作帧确认外缘额外 20° 翻卷把
    最外一条竖带折成与纸身分离的窄带，窄带里还是同一页的行尾字。
  - 修法：去掉外缘独立翻卷，曲率只由整页连续角度分布给出；另补纸背正文
    90° 淡入（`flipBackContentOpacity`），避免正反面交界硬切文字。
  - 提交：`9a47b32` fix(reader): 翻页外缘连续，去掉撕开式折边
  - 验证：主工作区 typecheck 0、73 用例全绿、build 0；慢动作 21 帧无竖折缝；
    非慢动作 e2e 9/9，55 帧、中位 13.9ms、长帧 0。
  - 干净 worktree 复核（`26408a5`）：本任务 2 个测试文件 59 用例全绿；
    排除既有过期 `realBookSpine.test.ts` 后 `tsc --noEmit` 0；`plan:status` exit 0。
  - 既有基线（父提交 `cce36a2` 同样存在，非本轮引入）：HEAD 上 `realBookSpine.test.ts`
    仍是旧签名 9 处 TS2554；`Reader.realBook.ui.test.ts` 键盘/点按翻页仍断言 +1 页，
    实际书页模式翻一张 +2，工作区已有其他批次未提交的测试修正。
  - 计划：`.multi-agent/plan/realbook-flip-tear-2.md`。

- **真实书籍纸张与翻页弯曲精修（2026-11-08，进行中/待提交）**：
  - 纸张：硬壳封面、三面书口、纸垛层线、纤维斑点、桌面布纹与书下软影；
    书脊改为窄暖谷，不再像金属圆棒。
  - 翻页：书脊侧延后 30% 行程，整页中段弯度约 64°；外角卷曲 20°，
    上下缘连续内收；整张纸加帆起、侧滚与落定余颤。外缘转角用 tanh 软压缩，
    接近挺度上限时增速变缓但不会钉死。
  - 性能：去掉动态模糊与翻页面两层不可见纤维；竖带 `contain` + `will-change`。
    热态真机 823ms / 34 帧 / 中位 21.0ms / 严重长帧 0。
  - 计划：`.multi-agent/plan/realbook-realism.md`。截图脚本新增确定性慢动作帧。
  - 追加（2026-11-09）：书心去掉深色谷与折痕，改为纯纸色；书心向两侧压 2px
    盖住页缘缝，并用纸色渐变过渡。书心剖面 222.8 / 223.1 / 224.2，无暗带。

- **真实书籍翻页鬼影已修（2026-11-07）**：翻页中间态不再出现整页残影。
  - 根因：竖带转过 90° 后仍按 `opacity` 画正面内容，和翻过来的背面叠在一起，
    在下方页面留下半透明的上一页。
  - 修法：`RealBookStage.vue` 的 `flipSlices` 按纸面自身转角下发 `--rb-flip-side`，
    转角 ≥90° 时正面整层停画；补了对应回归用例。
  - 提交：`115a58c` fix(reader): 修复真实书籍翻页中间态重影
  - 验证：`npm run typecheck` 通过；相关单测 56 项通过；
    `npm run build` 后 `node scripts/realbook-flip-fps-e2e.mjs` 10 项通过，
    翻页中态截图无整页重影。
  - 追加修复：纸背不再印字影、纸背色与正面一致；翻过去的那页不再像一块灰影。
    提交：`a17150c` fix(reader): 去掉真实书籍翻页纸背灰影
  - 再追加：保留纸背以维持翻页动作，只把透墨压到 0.08；提交
    `e0e6d6c` fix(reader): 保留真实书籍翻页纸背，只留极淡透墨
  - 计划：`.multi-agent/plan/realbook-flip-ghosting.md`

- **CF 挑战在 Electron 45 上已解决**：`6b5a4f8` + `a164083` + `2c7d8ee`
  - 根因：会话 UA 被覆盖成纯 Chrome，抹掉 `Electron/45.2.1` 与完整版本号，
    造成「UA 与指纹不一致」，Cloudflare 判为伪装（比原生 UA 更严）。
  - 修法：`sessionUserAgent()` 默认返回空串 = 不覆盖，保留 Chromium 原生 UA。
  - 实测（全新分区 + 隐藏视图 + 订阅代理）：uaa001 **26.0s / 54 链接**，
    alicesw **13.8s / 259 链接**，两个站都自动进入正文。
- 工作区有**别人未提交的 agent-integration 改动**（`src/main/agent*.ts`、`src/main/ipc/`、
  `docs/agent-integration-design.md` 等）。不要动，也不要在全量测试里把它算进结论。

- **Electron 45 升级已合入 master**（原分支 `worktree-electron-45-upgrade`，计划见 `.multi-agent/plan/electron-45.md`）：
  - `package.json` electron `^45.2.1` = **Chromium 156.0.8078.75 / Node 24.22.1**（master 的 `package.json` 已是此版本）。
  - 该分支相对 master 无未合入提交（`git log master..worktree-electron-45-upgrade` 为空），升级内容已在 master 上。
  - safeStorage 全部改异步，包括订阅代理新增的密码加解密路径。
  - rebase 时发现：应用内代理在 `settings.ts` 里新增了同步 safeStorage 调用，
    且 `requireEncryptionAvailable()` 漏了 `await`（等于跳过密钥库检查）。已在 `8e6aef6` 修复。
  - 合并后验证：typecheck 通过；全量 142 文件 / 1428 用例全绿；build 通过；
    e2e startup 10/10、ocr 11/11、reader 11/11、mirror 19/19。
- **订阅代理（内置内核）已提交**：`5f4ebbf` feat(proxy): 订阅模式，内置 sing-box 内核
- **应用内代理（proxy）已提交**：`9d33a5e` feat(proxy): 应用内代理，浏览与下载共用同一出口
- **挑战页自动重试（challenge-page）已提交**：
  - `053c13c` feat(download): 站点验证挑战页自动重载 + 落人工续跑
  - `ee80288` docs: 计划与实测结论归档
- **agent 集成（MCP 桥接）已提交并推送**：`5a6d4bf..7fe37f3`（10 个提交，origin/master = 7fe37f3）
  - 能力清单 `src/shared/agentCapabilities.ts` + 两份机器化契约测试
  - 路径预检 `agentPaths.ts`、审计 `agentAudit.ts`、任务注册表 `agentJobs.ts`
  - 协议核心 `agentBridgeCore.ts`、命名管道服务器 `agentBridge.ts`
  - 接线：`index.ts`（注册表 → registerIpc → 开管道、单实例锁、job 事件旁路）、
    `preload` 加 `agentAudit.list`、设置页「Agent 调用记录」
  - MCP 服务端与冒烟脚本：`scripts/agent-mcp-server.mjs`、`scripts/agent-bridge-smoke.mjs`
- 推送注意：本机 `credential.helper-selector` 会让 `git push` 卡在等待凭据，
  用 `git -c credential.helper=manager push origin master` 可非交互推成功。
- master HEAD：`7fe37f3`（master 干净；`.qoder/`、`.probe-cf/` 未跟踪，属并行工作/探针产物）。

## 订阅代理（内置内核）做了什么

用户只有一条订阅链接、机器上没有任何客户端时走这条路。

- `src/main/subscription.ts`：正文解码（base64 / 明文 / JSON 识别）→ 节点 URI 解析
  （vless 含 REALITY、hysteria2、tuic、anytls）→ `buildSingBoxConfig`。
  公告行（剩余流量/到期/通知）按名字过滤。
- `src/main/proxyKernel.ts`：写配置 + `sing-box run -c` 拉起 + 等端口监听 + 停止。
  端口 20801–20899 挑空闲；只监听 127.0.0.1。
- `src/main/proxyRuntime.ts`：解析→挑端口→拉起→把 `persist:novel` 指到内核端口。
  订阅正文缓存在主进程；换节点 = 重启内核。退出时 `stopSubscriptionProxy()`。
- IPC：`proxy.subscribe` / `parseSubscription` / `selectNode` / `kernelState` / `stopKernel`。
- 内核二进制**不随包分发**，放 `userData/proxy-kernel/sing-box.exe`，只认官方 GitHub Release。

### 验证证据（订阅）

- `npx vitest run src/main/subscription.test.ts` → 27/27
- `npx vitest run src/main/proxyKernel.test.ts` → 12/12
- `npx vitest run src/main/proxyRuntime.test.ts` → 12/12
- 全量 `npx vitest run src --exclude '.delta/' --exclude '.qoder/'` → 142 文件 / 1420 用例全绿
- `npm run typecheck` → 0；`npm run build` → 0
- **真实订阅**：88 条里解析出 86 个节点（跳过公告行），
  `hysteria2 30 / tuic 23 / vless 20 / anytls 13`，配置结构正确生成。

### ✅ 已全部实测（2026-11-03）

sing-box 1.14.4 下载成功（32891280 字节，`with_quic`/`with_utls` 齐全）。

| 项目 | 结果 |
|---|---|
| 四份配置 `sing-box check` | 全部 exit=0 |
| hysteria2 / tuic / anytls / vless | 四种都拿到境外出口 IP（302） |
| alicesw.com 经代理 | **200**，项目 Electron 会话加载到 71716 字节真实内容 |
| uaa001.com 经代理 | 403 挑战页（网络已通，剩站点策略） |

### 过程中修掉的两个真实缺陷（`b49a8a1`）

1. **REALITY 缺 utls**：sing-box 强制要求 uTLS，缺这段 `FATAL "uTLS is required
   by reality client"` 拒绝启动。分享链接常不带 `fp`，原代码会省略整段。已改默认 `chrome`。
2. **closeAllConnections 打崩 network service**：代理指向已死进程时，
   「改代理 + 立刻断连」让 network service 崩溃、会话不可用。复现矩阵确认崩 2 次，
   加 300ms 等待后 0 次且会话可用。`proxyRuntime` 也改走 `applyProxyToSession`。

### 剩余边界

- 长时限运行稳定性未测（只做单次连通验证）。
- 订阅自动更新、多节点测速未实现。
- uaa001 这类站仍需用户在浏览页手动过一次 Cloudflare 验证。

## proxy 做了什么

- `src/main/proxy.ts`：`normalizeProxyPrefs` / `buildProxyRules` / `buildProxyBypassList` /
  `applyProxyToSession` / `judgeProxyProbe`。
- 三种模式：`off`（`direct://`，连系统代理也不走，**默认**）、`system`、`manual`
  （http/https/socks4/socks5）。作用于浏览与下载共用的 `persist:novel` 分区。
- 应用后必调 `closeAllConnections()`；否则 `setProxy` 只影响新连接，会表现为
  「改了设置但还要开系统代理才生效」。
- 代理认证走 `app` 级 `login` 事件，只处理 `authInfo.isProxy`；密码经 `safeStorage`，
  `settings.get` 只回 `passwordConfigured`。
- 新 IPC `proxy.test`：一次性隐藏视图 + 真会话加载目标，只判有没有 HTTP 响应。
- 设置界面新增「网络代理」区块。

### 验证证据（代理）

- `npx vitest run src/main/proxy.test.ts` → 29/29
- `npx vitest run src/main/settings.test.ts` → 45/45（含 6 条代理持久化用例）
- `npx vitest run src/preload/ipcContract.test.ts` → 5/5；`Settings.ui.test.ts` → 7/7
- 全量 `npx vitest run src --exclude '.delta/' --exclude '.qoder/'` → 138 文件 / 1359 用例全绿
- `npm run typecheck` → 0；`npm run build` → 0
- **真实链路探针**（本地转发型 HTTP 代理）：
  `resolveProxy → PROXY 127.0.0.1:38084`；`localhost → DIRECT`（`<local>` 生效）；
  `connects: ["example.com:443"]`；`title: "Example Domain"`；切回 direct → `DIRECT`

## electron-45 做了什么

四个提交（按依赖顺序）：

1. `chore(deps)` Electron 45.2.1 + `.npmrc` 的 `electron_mirror`（npmmirror）。
   Electron 42+ 取消 install 时下载二进制，必须 `npx install-electron` 补，
   否则 electron-builder 的 `electronDist` 会把旧内核打进包。
2. `refactor(settings)` safeStorage 同步 API → 异步。45 弃用、46 删除。
   `getSettings` 里四把 Key 并发解且每把只解一次（原实现主 Key 解了两遍）。
3. `build` 显式钉 `build.target`。electron-vite 5 的映射表只到 Electron 39，
   45 会**静默回退到 chrome142**（已实测复算），不会报错。
4. `test(cf)` 挑战页在 Chromium 156 上的复测结论与探针。

## 验证证据（全部实跑）

- `npm run typecheck` → exit 0
- `npx vitest run src` → **136 文件 / 1306 用例全绿**
- `npm run build` → exit 0；`out/preload/index.mjs` 仍是 CJS 且无 Buffer/setImmediate/events
- 真 Electron e2e：startup 10/10、ocr 11/11、reader 11/11、mirror 19/19
- `npm run pack:local` → exit 0，日志 `electronVersion=45.2.1`；
  `release/win-unpacked/version` = `45.2.1`，`app.asar.unpacked` 含 tesseract.js(-core)
- 运行时探针：`{"chrome":"156.0.8078.75","node":"24.22.1","electron":"45.2.1"}`，
  UA 实际变成 `Chrome/156.0.8078.75`

## 升级带来的意外收益（重要）

挑战页战役当时结论是「隐藏下载视图拿不到 `cf_clearance`，只有可见窗口能过」（测于 Electron 43 / Chrome 150）。
在 Chromium 156 上用三个独立变体复测：

| 变体 | clearance | 首载 | 重载后 | 结论 |
|---|---|---|---|---|
| A 可见 BrowserWindow | 4316 ms | 116 字（挑战页） | 14036 字 / 264 链接 | PASS |
| B 下载视图（不挂窗口，产品配置） | 2338 ms | 14028 字 / 264 链接 | 同上 | PASS |
| C 下载视图（挂隐藏窗口） | 2578 ms | 13311 字 / 264 链接 | 同上 | PASS |

→ **产品隐藏下载视图在 45 上能拿到 cookie**，`challengePage.ts` 的自动重试是真有效的；
A 变体首载只有 116 字，证明站点挑战仍在，不是站取消了挑战。
细节：`.multi-agent/evidence/electron-45-cf-2026-11-02/results.md`

## 下一步

1. **人工验收（自动化测不出）**：
   - 常用小说站首页正常出书目（不被新 UA 拦）
   - 打开章节 / 下载本书 / 阅读器翻页
   - 设置里存 API Key → **重启** → 仍显示「已配置」→ AI 请求能返回

## 已知边界

- CF 复测单站单次采样，Cloudflare 按指纹动态调难度。
- 早期一次 B 变体出现 `ERR_FAILED (-2)` 后静默退出；独立 partition 重跑正常，
  判断为 partition 复用偶发，未纳入结论。
- `.qoder/worktrees/electron-45-upgrade` 这个 worktree 目录仍在，但它相对 master
  没有未合入提交，已无用途，可在确认无未提交改动后删除。

## challenge-page 做了什么

- 新增 `src/main/challengePage.ts`：
  - `detectChallengePage(html)`：引用 `challenges.cloudflare.com` / `cdn-cgi/challenge-platform`
    即判挑战页（最硬信号）；无脚本时要求页面近乎空白（可见正文 < 120 字）且命中 CF 专属
    标题 / 话术。**刻意不收「安全验证」这类中文标题**——站点拦截残页也用它，误判会白等。
  - `waitForChallengeClearance({ hasClearance, wait, now })`：轮询 `cf_clearance`，
    1s 间隔、20s 预算；读 cookie 抛错继续等，不打断下载。
- `download.ts`：`retryIfChallengePage(load, url)` 统一两处——`loadAndGetHtml` 与
  `loadPageHtml`（含夹具路径）。命中挑战页 → 等 cookie → 重载一次；仍不放行则原样返回，
  交给正文启发式判 `Intercepted`，落到既有 `download.blocked` / `resumeUnblock` 人在环。
- `extract.ts`：`INTERCEPT_TITLE` / `INTERCEPT_TEXT` 补 CF 挑战页特征，「请稍候…」不再记 `UnknownPage`。
- 契约：`docs/ipc-contract.md` 新增「站点验证挑战页（Cloudflare / Turnstile）」一节。

## 验证证据

- `npx vitest run src/main/challengePage.test.ts` → 17/17
- `npx vitest run src/main/download.test.ts src/main/challengePage.test.ts` → 334/334
- 全量 `npx vitest run src --exclude '.delta/' --exclude '.qoder/'` → 137 文件 / 1324 用例全绿
- `npm run typecheck` → 0；`npm run build` → 0
- `npm run plan:status` → 0

## 关键实测结论（重要，别再重复踩）

对 `https://www.uaa001.com/`（Cloudflare 托管）实测：

| 载体 | 结果 |
|---|---|
| curl（Schannel） | TCP 通但在 TLS 层即失败 |
| ego-browser（Chrome 156） | 正常，47 个书目链接 |
| Electron 43 `BrowserWindow`（Chrome 150） | **曾成功**：`cf_clearance` 约 5–11s 下发，重载后 47 链接 |
| Electron 43 隐藏 `WebContentsView`（产品下载视图） | **拿不到 cookie**，25s 内一直停在挑战页 |

产品下载视图是 `sandbox: true` + `setVisible(false)` + 负坐标 bounds，
与 `BrowserWindow` 唯一差别在可见性/渲染路径。反复请求后连 `BrowserWindow` 也
退回失败，同一时刻 ego-browser 仍正常 → 判断为 Chromium 版本 + 隐藏视图指纹差异，
**不是**自动重试逻辑缺陷。

因此：该站当下实际会落到「人在环」——用户在内置浏览里过验证（`persist:novel`
会话与下载共用，cookie 天然复用），再点「我已处理好，继续下载」。

## 已知边界

- 自动重试只做「等真实浏览器跑完 + 重载」，**不解 Turnstile 载荷、不伪造 cookie**。
- 要求真人点击的挑战，自动重试无效，只能落人工。
- 重载上限 1 次（`CHALLENGE_MAX_RELOAD`），避免对判死的站反复撞。
- 本机并行存在 `.qoder/worktrees/electron-45-upgrade`——升级 Electron 可能才是根治
  该站的办法，但那是另一条线，本次未碰。

## 下一步

1. 若要让 uaa001 这类站真正自动通过：跟踪 `.qoder` 的 electron-45 升级线，
   升级后在真实下载视图上复测 `cf_clearance`。
2. `npm run plan:status` 已 0；`git push` 需用户点头（master）。

## R2 做了什么

- **探针** `.multi-agent/evidence/reader-progress-r2-2026-11-02/r2-probe.mjs`：真实 Electron + CDP，
  六场景「关应用→改排版/改正文→重开」测恢复误差（A 字号 / B 列宽 / C 窗口 / C0 offset=0 / D 清正文 / D2 正文替换同段数）。
- **修复**：
  1. `textPoint` 跳过空文本节点 —— offset=0 锚点（段落开头对齐视口顶，真实可达）不再因空 range 全零矩形滚回章首（探针 C0 复现：修复前 107 段误差，修复后 0）。
  2. `captureProgressWrite` 补写 `bodyHash`（与 TTS 同源 `ttsBodyHash`），`scrollToParagraphAnchor` 经 `progressAnchorBodyMatches` 校验，正文变更回退 scrollRatio；旧书无 bodyHash 跳过校验保持兼容（探针 D2 复现：修复后正确回退比例位）。
- **全书百分比**：保持章节等权估算（已明确「约」标注），不扩范围 —— 极端章节长度差异（1 章 2000 段 + 5 章 10 段）下等权显示 17% vs 真实 98%，但加权需各章段数数据源 + 同源反解联动改，风险大于收益，已记录在 findings。

## 验证证据

- 探针复验：`node .multi-agent/evidence/reader-progress-r2-2026-11-02/r2-probe.mjs` → 6/6 PASS，exit=0（报告 r2-probe-report.json）
- `npm run build` exit=0；`npm run typecheck` exit=0
- 契约：`npx vitest run src/renderer/pages/Reader.progress.contract.test.ts src/renderer/pages/Reader.accessibility.contract.test.ts` → 29 用例全绿
- 主树全量：`npx vitest run src --exclude .delta/` → 136 文件 / 1305 用例全绿（含新增 4 例 progressAnchorBodyMatches）
- 单测：readerHelpers.test.ts（88 例）+ readerPager.test.ts（25 例）全绿
- findings：`.multi-agent/reports/reader-progress-r2-findings.md`

## 下一步

1. **同步 delta worktree**：`.delta/worktrees/{8f792tj3eq1d,sb3j3p5netq9}` 需要同步到 e95f4ce（当前停在 7e2ab6f）。
2. `npm run plan:status` 退出码 0 才算收工（计划追踪器已全勾）。
3. 若用户确认推送：`git push`（上游已配置；涉及 master，需用户点头）。

## 已知边界

- Emulation 视口下 `readerProgress.schedule()` 写盘链被阻塞（探针环境伪影，非产品缺陷），C/C0 场景 A 段用 `setProgress` IPC 直写代替；真实窗口 resize 走 schedule 正常。
- 恢复稳定判定：首可见段连续 4 次采样一致（150ms），采样前强制两帧。
- 计划基线「78 用例」与实测「29 用例」有出入：以实测为准（progress 3 + accessibility 26，全绿）。

## 2026-11-07 收尾复查（回归与覆盖补齐）

上一轮实现收尾后做了一次「实现 vs 覆盖」对账，补掉了三块只有实现没有界面用例的新功能，
并修掉一处 e2e 断言用了过期文案。

**修掉的真实问题**

- `scripts/map-e2e.mjs` 断言「尚未提供书中地图素材」，但界面实际文案是「尚未选择书中地图图片」
  （`BookMapPage.vue` 与 `BookMapPage.ui.test.ts` 都是后者）。e2e 假红。改断言，不改界面。

**补上的覆盖**

- `src/renderer/components/RuleMarketPanel.ui.test.ts`（8 例）：条目列表与来源标签、
  空态、读取失败、应用成功/失败、订阅与取消订阅、空地址不发请求。
- `src/renderer/components/SyncPanel.ui.test.ts`（9 例）：登录状态、令牌为空不发请求、
  登录成功/失败、同步结果摘要、同步失败、退出登录、状态读取失败。
- `src/renderer/components/ProxySubscriptionPanel.ui.test.ts`（9 例）：自动更新状态读取、
  开关保存、保存失败、立即重拉成功/失败（概览抛给设置页）、测速排序、
  全部失败时给警告、测速失败、以及「面板不提供自动换节点入口」这条边界。
- `src/renderer/pages/Library.ui.contract.test.ts`：全书概览入口的契约（剧透提示、
  失败重试、弹层展示、关闭清状态）。
- `src/renderer/pages/Settings.ui.contract.test.ts`：三个新面板在设置页的挂载与接线。

**顺手修掉的测试脆弱点**

Windows 上后台任务（原子写 + rename）落盘期间删临时目录会撞 `ENOTEMPTY` / `EBUSY` / `EPERM`，
全量并行时让 `readingStats` / `bookOverview` / `aiReadingFollow` / `aiEvidenceIndex`
偶发假红（断言已过，清理失败）。抽出 `src/main/testSupport/tempDir.ts` 的 `removeTempDir()`
统一带重试，别处错误码照旧抛出。`aiEvidenceIndex.test.ts` 里原先内联的那段重试逻辑改为复用它。

### 验证证据（本轮实跑）

- `npm run typecheck` → 0
- `npx vitest run src --exclude .delta/ --exclude .qoder/` → **176 文件 / 1805 用例全绿**（默认并发）
- `npm run build` → exit 0（`out/main/index.js` 798.67 kB、`out/preload/index.mjs` 17.94 kB）
- e2e（真起 Electron）：map **13/13**、reader **11/11**、startup **10/10**、mirror **19/19**、
  realbook-selection **18/18**，全部通过

### 已知边界

- 全量并发在 16 核上偶发超时（`readingStats` 405 次写盘、`aiEvidenceIndex` 800 章建索引）。
  降到 `--maxWorkers=6` 必绿；默认并发已用上面的清理重试消掉了目录锁那一类，剩余超时属负载相关。
- 规则市场面板的「已订阅来源」只记在本次会话内（契约里没有「列出订阅来源」的频道），
  重开应用后地址由主机的 `rule-market.json` 保留，重新订阅同址即可。


## 只读检索改指向本地 Crafty（2026-11-29，本轮完成）

- 做到哪：阅读 Agent 的笔记库检索不再连 `mcp.craft.do`，改连同一 Crafty 站点的 `POST /api/mcp`，
  与「推送到 Crafty」共用一份地址 + 一枚写入令牌；`settings.craftMcpUrl` 这一格整体删掉
  （settings 加密读写、shared types 三个字段、agentBridge 禁止键、Reader 侧栏面板改成跟随 Crafty 连接）。
  1. `craftPush.ts`：`normalizeCraftEndpoint` 剥掉 `/api/mcp` 与 `/api/v1/import/markdown` 后缀，
     新增 `craftMcpUrl(endpoint)`——读与写不可能指向两个站点。
  2. `mcpClient/types.ts`：白名单换成 Crafty 的 `documents_list` / `documents_search` / `document_read`；
     `isCraftyMcpUrl` 认 http/https 的 `/api/mcp`、拒带 userinfo 的 URL（本机自建常是 http://localhost:3000）。
  3. `mcpClient/craftSession.ts`：会话带 `Authorization: Bearer`；SDK 建连后会再开一条 GET SSE 流，
     Crafty 的 GET 是说明页，所以用自定义 `fetch` 把 GET 回成 405（规范允许服务端不提供该流）。
  4. `mcpClient/index.ts`：目标从 `craft-push.json` 的地址 + 令牌同一次读取推导；地址或令牌变化即重建会话。
  5. `agentTools.ts`：Crafty 回的是 `JSON.stringify`，引用改成按 id/标题/片段抽（`crafty:<id>`），
     解析不出 JSON 才回退到原来的行启发式。
  6. `craft.configure` 成功后主动 `disconnectCraft()`：同一份凭据，不能让旧连接还指着旧站点。
- 验证：`npm run typecheck`（node + web）0；`npm run build` 0；`npx vitest run src/main/mcpClient` 7/7、
  `craftPush` + `craftIpc` 21/21；全量 `npm test` 2436 通过（`aiEvidenceIndex` / `browseState` 两条
  在满并发下超时，单独重跑 13/13、7/7 绿，属本文件已知负载假红）。
  真机：本机 `next dev` + 自证令牌，`initialize`→`tools/list`→`tools/call` 三跳全通，
  write 档令牌能读（该路由不校验档位）、坏令牌 401。
- 未验证/边界：Electron 界面没有点开走一遍（面板沿用原结构，类型与构建通过）；外部引用暂不带可点击 URL
  （Crafty 文档页路由本轮没核实）。
- 下一步第一条命令：`git log --oneline -3` 复核；分支 `feat/crafty-mcp-read` 已开 PR，
  等 CI 与评审后再合。建议二（Crafty 导出端点 → 阅读器）另开一轮。

## Crafty 稿子拉回书库（2026-11-29，本轮完成）

- 做到哪：补上「写 → 读」那半程。Crafty 侧新增只读导出端点，xsxz 侧新增拉取与入口。
  1. `craft` 仓：`GET /api/v1/documents/<id>/markdown`，复用 `verifyMcpToken`（两档令牌都收）与
     `serializeDocument(content, 'markdown')`；别人的/已删除的一律 404 不区分原因。
  2. `src/main/craftPull.ts`：按 `#`~`###` 切章（`####` 及更深不切，免得目录被小标题切碎）；
     bookId 由「站点 + 文档 id」派生；`withPullLock` 串行化同一本书的拉取。
  3. 原地更新：替换章节表 → 删多余章节文件 → 进度落在还在的章上就保留，落在被删的章上才清空。
  4. `craft.listDocs` 走只读 MCP 的 `documents_list`（解析在 `parseCraftDocList`），
     `craft.pullDoc` 用同一份 craft-push 凭据；两个频道进能力清单与两份文档。
  5. `CraftPanel.vue` 增加「拉到书库」：选一篇 → 拉取 → 提示章数与是否新建。
- 验证：`npx vitest run src/main/craftPull.test.ts` 12/12、`craftPullIpc` 5/5、
  `agentCapabilities` / `ipcChannels` / `preload/ipcContract` 契约全绿；
  `npm run typecheck`（node + web）0；`npm run build` 0；全量 `npm test` 2449 通过
  （`download` / `extract.pager` / `mirror` / `paywallUnlock` / `download.hydrate` 五条 jsdom 用例
  在满并发下超时，单独重跑 40/40 绿，属本机负载假红）。
  craft 侧：`npx vitest run src/app/api/v1/documents` 6/6、`npx tsc --noEmit` 0、
  `eslint` 该目录仅 1 条测试 mock 的 `no-explicit-any` warning。
- 未验证/边界：真实数据库的导出往返没跑（要造用户与文档）；Electron 界面没点开走查；
  拉取会覆盖本地改过的章节正文（按设计，回写不做）。
- 下一步第一条命令：`git log --oneline -3` 复核；两个 PR —— craft#5（导出端点）与
  xsxz#12（拉取）。合并顺序无所谓，但 xsxz 的拉取要等 craft 的端点上线才真正可用。

### 事后评审的两处修复（2026-11-29）

- `craftPull`：`created` 的判定从锁外挪进 `withPullLock`——连点两次「拉到书库」时锁外判定对两次都成立，
  第二次会重跑 `createBookFromBootstrap` 把第一次的书推平。新增用例「连点两次只建一本」，
  先按旧代码跑出红（1 failed），改回修复后 13/13 绿。
- `CraftPanel`：`save()` 成功后按 `res.state.configured` 补一次 `loadDocs()`，否则首次保存后
  选择器一直空着，要关掉面板再进来才有列表。
- 未验证：界面仍未点开走查；这两处都只影响拉取与面板首屏，不影响读写主路径。

- **真实书籍「上一页的字影」已定位并修（2026-11-29）**：
  - 现象：用户反馈真实书籍阅读界面常驻「上一页的字的背影」。
  - 根因：`realBookPaperMaterial.ts` 纸材质按 `uShowThrough=0.16` 把叶子另一面的墨迹
    乘进当前面（拟真透印）。左页是叶背面 → 透出上一页（奇数页）的字影，强度足以读清。
    DOM 阶段同款效果 11 月初已压到 0.08（`e0e6d6c`），WebGL 侧没跟。
  - 修法：材质默认 0.16 → 0.05；`BookModel.setShowThrough` / `scene.setInkShowThrough`
    全链路下发（acquire 的新叶统一覆写，窄屏单页仍强制 0）；`realBookLook.showThrough`
    本机记忆；外观面板新增「透墨」三档（关 0 / 淡 0.05 默认 / 强 0.16）。
  - 提交：`7fa6a12` fix(reader): 真实书籍透墨强度可调，默认压到 0.05
  - 验证：typecheck 0；新增 realBookLook/BookModel/材质/接线契约 13 用例全绿；
    全量 238 文件 2494 用例全绿；`npm run build` 0。
  - 注意：复现陷阱——样书每页版式相同，背影恰好藏在正文正下方；要用版式互异的书验证。
  - 计划：`.multi-agent/plan/realbook-show-through.md`。

### 经典/书页工具栏信息架构收敛（2026-11-29）

- 现象：用户反馈除真实书籍外，其他阅读模式工具栏杂乱找不到功能。
- 根因：顶栏混了应用导航/阅读工具/状态三类入口；「字体」面板 20 项平铺无分组；快捷键说明按钮是 1px 视觉隐藏（offstage）；日/夜、滚翻、单双栏各有两套入口；三模式 chrome 各摆各的。
- 修法（全部在 `Reader.vue` + 测试，真实书籍底栏不动）：
  - 顶栏只留 书名/章节名/后台胶囊/下载进度/沉浸/书架；搜索、标记、地图、朗读、AI、设置、浏览、快捷键全部撤出顶栏。
  - 底栏统一骨架（书页横条与经典竖栏同序）：目录 进度 背景 排版 批注 ‖ 搜索 标记 ‖ AI 朗读 更多 ‖（经典）日/夜；`?` 键开快捷键清单。
  - 「更多」面板推广到三模式共用（平放仅真实书籍）；「字体」面板改名「排版」并分组：界面/文字/滚屏/显示/划线/恢复默认；经典单双栏、阅读方式移入面板（竖栏高度放不下，收进真源）。
  - 经典竖栏 11 颗按钮：间距 14→10，加 max-height wrap 兜底。
- 提交：`refactor(reader): 经典/书页工具栏统一信息架构`
- 验证：typecheck 0；全量 238 文件 2494 用例全绿；`npm run build` 0；更新 5 个测试文件的入口引用（accessibility/bookView/mapEntry/realBook/marks）。
- 计划：`.multi-agent/plan/reader-toolbar-ia.md`。
- 未验证：Electron 界面未点开走查。

## 统一 UI 视觉层（2026-11-30，第一批完成并提交）

- 做了：styles.css 新增黄铜第二强调色、点阵画布+光晕、导航轨刻度；公共类 `.ui-hero/.ui-kicker/.ui-stats/.ui-panel/.ui-section-title`。书库与设置套用（页头 hero、数据条、面板化工具栏/侧栏、卡片标题标记）。浏览页本就有终端风，仅继承画布。
- 验证：typecheck 0；renderer 104 文件 948 用例通过；浅/深皮肤真实 Electron 截图已看（`.multi-agent/tmp/ui-tour/after3/`，脚本 `.multi-agent/tmp/ui-tour.mjs <label>`，需 `timeout` 包一层）。
- 下一步：计划 `.multi-agent/plan/ui-unified-style.md` 第 7 项——浏览页侧栏卡片、阅读器外框/工具条、空态与弹窗套用同一语言。
- 第一条命令：`node .multi-agent/tmp/ui-tour.mjs next`（先 `npm.cmd run build`）。
## 网页阅读模式 M2（2026-11-30，已合并）

- 合并：#24 squash 为提交 cedaeb99 上 master（必需检查全绿、Greptile 重审通过后按长期授权合并）。
- 评审：Greptile 首轮 3 条 finding 全修——设置页站点规则编辑保留 readingVars（补表单字段与四条路径）、
  云同步/市场条目白名单放行 readingVars（ruleMarket + 测试）、版心行旧字体快捷按钮移除（收进独立「字体」行）。
- 验证：契约 61 条（readingMode 18 + siteRules 10 + ruleMarket 新断言）+ 全量 vitest 2502 条全绿；typecheck 0；build 0。
- 未验证：真站点手测（字体切换 / 页边距档位 / 站点 readingVars 生效），合并后走查。
- 下一步：M3 书架与标注闭环，方案 docs/网页阅读模式设计方案.md。


## 网页阅读模式 M3（2026-11-30，已合并）

- 合并：capy#26 squash 为 53ae5ee3 上 master（必需检查全绿、Greptile 无未解决 finding 后按长期授权自动合并）。
- 内容：M3.1 读完末章查书架目录提示剩余章（每本书每次会话一次）；M3.2a 丢失划线「未定位」徽标 + 重新定位（选区归位）；M3.2b 全量网页标注导出 Markdown（抽屉入口 + dialog.openDirectory）；M3.3 web-annotations.json 迁书库根目录进备份（旧 userData 文件一次性迁移，恢复成功后清内存态）。
- 验证：typecheck 0；npm test 238 文件 2512 条全绿；npm run build 0；agentCapabilities.contract 6 条过。
- 未验证：真站点手测（末章提示 / 归位 / 导出 / 备份恢复后标注留存）。
- 评审：Greptile 三轮共 9 条 finding 全部修复（迁移失败不删旧文件、归位同步新摘录、换章作废归位、纯网页库可备份、损坏备份拒绝、会话重置），9 条线程全部 resolved。

## 2026-12-01 书库页重设计（Library.vue 视觉改版）
- 已完成：模板重写 + scoped style 全量替换（约 1300 行竖排书封设计）；npm ci（133s, exit 0）；npm run build（exit 0）；npm run typecheck（exit 0）；npx vitest run src/renderer/visualShell.contract.test.ts（5 passed）
- 下一步第一条命令：`npm run dev`（detached）→ Electron 截图书库页浅色+深色
- 未验证项：Electron 实际渲染截图；提交 / PR / plan:status
- 收尾：PR #33 已开（capy/change3 → master），gh pr merge --auto --squash 已挂；计划 5 项全勾

## 2026-12-01 经典模式差距实现计划（已规划，未开工）

- 做了：对照成熟产品核对 8 项差距证据（进度等权/剩余时间/章内搜索/翻屏切行/排版扩展/标注导出/健康节律/听书角色），方案落盘 `.multi-agent/plan/classic-mode-gaps.md`（P1~P7 分阶段，每阶段含验证命令），已提交 d97f2c0。
- 下一步第一条命令：按计划 P1 开工——`npx vitest run src/renderer/readerHelpers.test.ts` 基线确认后做 P1.1 加权公式设计。
- 未验证项：全部（实现未开始）；`npm run plan:status` 当前因计划未勾而失败，属预期。

## 2026-12-01 经典模式差距 P1（剩余阅读时间 + 进度文案修正）

- 做了：P1 全部实现（`weightedBookRatio` 字数加权其实早已存在，本次修正过期「按章节估算」文案）；新增个人速度剩余阅读时间（readerHelpers 纯函数 + Reader 接线，速度取 getReadingStats 近 30 天，回退 500 字/分钟）；契约白名单登记 getReadingStats。
- 验证：typecheck 0；三文件 vitest 109 条过；build 0；全量 2585 条仅 1 条 main 侧偶发（单独跑通过）。
- PR：capy#35（capy/p1 → master），auto-merge squash 已挂；计划勾 P1.1~P1.3，P1.4 待合并后勾。
- 下一步第一条命令：`gh pr checks 35` 确认全绿合并后，按计划 P2.1（章内搜索命中计数与逐处导航）开工。
- 计划与记录：`.multi-agent/plan/classic-mode-gaps.md`（含 P1 开发记录）+ `.multi-agent/dev-report-cmg-P1.md`。

## 加书架自动下载 + 书库去下载按钮（2026-12-01，已完成并提交）

- `504c4e8`：Browse `addCurrentToShelf` 在目录识别成功（chapters>0）时自动 `download.preview → confirm`，不弹预览浮层；镜像运行中跳过并提示，目录待识别/预览失败回退手动。书架书与书库书共用 `canonicalBookId`，下载完成即与书架条目对上。
- Library 头部「浏览下载」移除（侧边栏有浏览入口）；空态文案改为「加书架自动下载」。
- 本地导入书无需改动：菜单「检查更新」与 `checkAllUpdates` 本就跳过 `importType !== 'download'`。
- 计划：`.multi-agent/plan/shelf-auto-download.md`。验证：typecheck 0；Library/Browse/vueScriptDeclarations 契约测试 22/22 绿。
- 未做：真机手测（需起 electron dev 手点加书架）。

## 加书架自动下载真机 e2e（2026-12-01，已提交）

- `scripts/shelf-auto-download-e2e.mjs`（新）：真起 Electron + 本地夹具站，验证「加书架自动下载」整条链路。一轮 15/15 全过（详见 `.multi-agent/plan/shelf-auto-download.md` 第 5 项）。
- 本机 e2e 基建坑（记下来省下一次一小时）：
  1. **必须 `--disable-gpu`**：真机 GPU 合成会把 CDP 通道整个挂死（evaluate 永久超时、/json/list 无响应）。
  2. CDP 往返可能一次好几秒：主流程要合并进页面内异步 IIFE，减少跨通道往返。
  3. 注入的 `el.click()` 偶发落不到 Vue 处理函数（无 toast、无 IPC），随后通道间歇挂起——UI 最后一厘米以手测为准。
  4. 夹具目录页要 **≥5 条章节链接** 才被判成目录（extract.ts hasCatalog 门槛）；章节页要带「目录」导航链接（findCatalogLink 靠它从章节页反查目录）。
  5. `npm run build` 之后才能跑（electron 加载 out/）。
- 未决：UI 点击路径在本机自动化下不可靠，非产品缺陷证据（直接调用的同一 IPC 链路全部即时成功）。

## 2026-12-01 经典模式差距 P2（章内搜索命中导航，已开 PR）

- 做了：`readerSearchHits.ts` 纯函数（章内枚举/全书序号/视口步进）；Reader 接线：搜索自动落第一处、浮层「第 n / N 处（本章第 m 处）」、Enter/Shift+Enter 与按钮步进、跨章自动换章、尽头提示、大章走分批窗口。
- 验证：typecheck 0；定向 10 条过；全量 2596 条过；build 0。
- PR：capy#36（capy/p2 → master），auto-merge squash 已挂；计划勾 P2.1~P2.3，P2.4 待合并后勾。
- 下一步第一条命令：`gh pr checks 36` 确认全绿合并后，按计划 P3.1（翻屏行边界吸附设计）开工。

## 2026-12-02 经典模式差距 P4（排版扩展，PR 已开）

- 做了：ReaderPrefs 四个新可选字段（页边距/字距/自定义背景/自定义字体）+ normalize 兼容；`library.pickReaderAsset` IPC（校验+复制进书库）；spbf-font host u 与 spbf-image host b 协议；排版/背景面板控件与正文渲染接线；三份契约文档与 agent 能力清单同步。
- 验证：typecheck 0；全量 2605 条过；build 0。计划勾 P4.1~P4.4；P4.5 视觉截图与 P4.6 PR 待 CI 后收尾。
- PR：capy#38（capy/p4 → master），auto-merge squash 已挂。
- 下一步第一条命令：`gh pr checks 38` 全绿合并后勾 P4.5/P4.6，再按计划 P4.5（微信读书风格外观包）开工。


### 真实书籍竖排纹理接线进展（2026-12-08）
- 新增 `verticalRealBookPagination.ts`（纸面页到现有页模型的正文适配及定位）、`referenceBook/verticalPaperCanvas.ts`（Canvas 字体度量与绘制），`realBookTexture.ts` 增加可序列化竖排纹理试验分支；`verticalTexture.integration.test.ts` 验证分页经纹理计划到模拟画布调用。尚无 Stage 调用及用户入口，真实书籍尚未实现竖排。
- 分页适配显式拒绝章节标题、图片与批注；静态页 DOM 文字／选区、源锚点映射、右订页序翻叶与 WebGL 失效降级尚未接入。Canvas 竖排标点仍用水平字形，纵中横只有两端 caret；未做真实字体视觉、Worker 字体一致性及 Windows Electron 验证。不能作为可发布竖排入口。
- 验证：`npm run typecheck`、9 个竖排及横排定向测试文件共 68 条、`npm run build` 通过；测试画布为模拟对象，非真机视觉。工作树未提交。
- 下一步先处理章题／图片／批注完整语义及静态文字层与选择几何，再接 `RealBookStage.vue` 与 `RealBookWebGLStage.vue`；保持横排与原文位置不受影响。

## 2026-12-11 导图改造「前情回顾」（PR 进行中）

- 用户结论：章级导图平常用不到 → 按方案 A 改造。章级 AI 导图保留并改为章末自动生成（默认关、localStorage 开关 `spbf.mindmap.autoGenerate`，抽屉里开），新增抽屉「导图」页签内的「本章 / 前情回顾」二级切换：最近 ≤10 章（当前章之前）已缓存 AI 导图聚成一棵回顾树，缺缓存的章为虚线占位（单击现场生成，单飞）；剧情节点带 chapterId，双击/Alt+Enter 跨章自动换章并按段内偏移落点（划线跳转同一套 pending 机制）。
- 纯数据层 `src/renderer/pages/readerMindmapRecap.ts`（buildRecapTree / createAutoMindmapQueue / RECAP_CHAPTER_LIMIT）；readerMindmap.ts 增 MindmapNode.chapterId、prepareMindmapTree、trimMindmapLabel 导出。
- 无新 IPC、不动 shared/types、不动 preload；Reader.pagination.contract 白名单补了回图直接用的两通道。
- 验证：typecheck 0；定向 readerMindmap/readerMindmapRecap/Reader.mindmap/ReaderMindmap.ui/storageKeys.contract 通过；全量 2852 条中 2 失败=1) chapterBodySessions symlink EPERM（Windows 本机无符号链接权限，预存在环境限制）2) pagination contract 缺白名单（已修，复跑过）。npm run build 0。
- 下一步第一条命令：`git push -u origin capy/mindmap-recap && gh pr create --base master`（用 Capy 的 pr_create 流程开 PR 并挂 auto-merge squash）。
- 未验证项：真机 e2e（章末自动生成触发、真实书籍跨章落页）；回顾入口 UI 的真机观感。
- 收尾：xsxz#70 已 squash 合入 master（CI test/lint/e2e 全绿自动合并）。计划勾账见 mindmap-recap-review.md。
