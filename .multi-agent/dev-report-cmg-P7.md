# 开发报告：经典模式差距 P7a——听书分角色朗读

日期：2026-12-08　分支：`capy/p7` → master　状态：已实现待 PR

## 范围

P7 原计划一次覆盖「分角色 + 媒体键 + 浮动控制条」。本轮只做**分角色朗读**，媒体键与浮层拆到 P7b：
浮动控制条要把播放状态提到 App 层（跨页面存活），与分角色的改动面、风险都不同量级，混在一个 PR 里评审成本过高。

## 契约补丁（协调者通道）

- `TtsPrefs.roleVoices?: Record<string, string>`：角色名 → 在线音色。归一化 `normalizeRoleVoices` 限键 ≤12 字、值 ≤120 字符、最多 40 条，坏项逐条丢弃。
- `tts.synthesize` 请求新增可选 `voice`：音色参与缓存键（`[endpoint, model, voice, text]`），避免换角色时命中旁白音频。
- 新频道 `ai.ttsRoles({ bookId, chapterId })` → `{ ok, roles: [{ paragraphIndex, speaker }], speakerCount }`。
- 同步五处：preload 白名单、`docs/ipc-contract.md`（频道行 + preload 形状）、`src/shared/agentCapabilities.ts`（write/dry-run，费+key）、`docs/agent-integration-design.md` §4、`docs/disk-schema.md`。

## 纯逻辑 `src/shared/ttsRoles.ts`

- `parseTtsRoleAssignments(value, paragraphCount)`：接受 `{roles:[...]}` 与裸数组；越界下标、空名、>12 字的名字、非对象条目整条丢弃；同段重复取后者；结果按段落下标升序。
- `voiceForSpeaker(speaker, roleVoices, narratorVoice)`：旁白或未配置角色回落旁白音色。
- `parseRoleVoicesText` / `formatRoleVoicesText`：设置页「角色=音色」多行文本的往返，跳过空行与 `#` 注释。

## 主进程

`src/main/aiTtsRoles.ts`：`generateChapterTtsRoles(config, { title, text })` 用 `runAiTaskCompletion`（task `ttsRoles`，fast、4k 输出、structured）把 `renderedParagraphs` 的编号段落交给模型，只收回「谁在说话」。正文过短/过长给中文错误；JSON 解析失败**不报错**，按空表（全旁白）返回。频道 `ai.ttsRoles` 读章节、调模型、`persistAiUsage` 累计用量。

## 渲染端

- Reader：`needsTtsRoles()` = 在线语音且 `roleVoices` 非空；满足时开播前 `ensureTtsRoles()`，否则完全走原来的同步路径（不给播放加微任务延迟）。标注请求包在 try/catch 里，通道缺失或请求失败都按「不标角色」处理，绝不阻断朗读。换章继续听书时重新标注。
- `useTts`：新增 `voiceForParagraph(index)`，按段把音色透传给 `synthesize`；系统语音路径不读它。
- 设置页：在线听书卡片新增「角色音色」多行输入，保存解析成映射、加载时格式化回填。

## 测试

- `src/shared/ttsRoles.test.ts` 8 条：两种形态、越界/空名/超长/非对象丢弃、去引号、空输入、旁白与未配置回落、多行文本往返。
- `src/main/settings.test.ts` +1 条：`normalizeRoleVoices` 去坏行、限长、限 40 条。
- `Reader.ttsStart.contract.test.ts` +1 条：只在在线+配了音色时标注、失败不阻断、按段音色接线。
- 顺带修正：`Settings.ui.test.ts` 的 `textarea()` 原按「页面里第一个 textarea」取，新增的角色音色框会抢位——改为按「AI 配置」卡片定位（行为更稳，没有放宽断言）。

## 验证

- `npm run typecheck` 0
- 全量 `npx vitest run`：249 文件 / 2651 条全绿（`aiEvidenceIndex` 八百章在满并发下超时一次，单跑 6.4 秒通过，属已记录的机器超订）
- `npm run build` 0

## 未验证项 / 风险

- Electron 真机未验证：分角色音色真的切换、跨章重新标注的耗时。
- 角色标注消耗一次 AI 请求（费用随章节长度），且没有缓存：连续听同一章会重复请求。
- P7b（媒体键 + 浮动控制条）未开工。

---

# 开发报告：经典模式差距 P7b——全局媒体键与浮动控制条

日期：2026-12-08　分支：`capy/p7b` → master（PR capy#50）

## 范围

P7a 已落分角色朗读（capy#49，合并 b6ea664f）。本轮补 P7 的另一半：离开阅读页还能控制听书。

## 契约补丁（协调者通道）

- 新推送事件 `tts.mediaKey`（主→渲染），载荷 `TtsMediaKeyAction = 'playPause' | 'next' | 'previous'`。按仓库惯例，推送事件不进 agent 能力清单（`ai.chunk` / `browse.state` 同此），只同步 `docs/ipc-contract.md`（频道行 + preload 形状）与 `docs/agent-integration-design.md`（主进程模块表 12 → 13，加 `mediaKeys`）。
- `src/shared/ttsMediaKey.ts`：动作类型 + `isTtsMediaKeyAction` 校验，主进程与渲染端共用。

## 主进程 `src/main/mediaKeys.ts`

- `globalShortcut` 注册 `MediaPlayPause` / `MediaNextTrack` / `MediaPreviousTrack`，回调直接把动作推给主窗口；`before-quit` 统一收回。
- 注册被别的程序占着或平台不支持时静默跳过：媒体键是增强，不能因为拿不到键让应用起不来。
- 选 `globalShortcut` 而不是 `MediaSession` 的原因（沿用 P7.1 设计结论）：Electron 对系统 MediaSession 的支持随版本漂移，`navigator.mediaSession` 在渲染进程里拿不到稳定的播放控制回调；`globalShortcut` 无 native 模块、Windows 上可靠。

## 渲染端 `src/renderer/pages/ttsBridge.ts`

- 桥里只放最小状态（`active` / `bookTitle` / `chapterTitle` / `playing` / `paused` / `error`）与四条命令（`toggle` / `next` / `previous` / `stop`）。
- 真正的播放器仍是阅读页那一个 `useTts` 实例；阅读页被 App 的 `KeepAlive` 保留，所以离开页面命令照样生效，不存在第二份播放状态。
- 漂移保护：`unregister(commands)` 只在自己仍是当前注册者时才清空，旧页面卸载不会摘掉后挂页面的命令；`reset()` 在阅读页卸载时把状态收干净，浮层不会停在最后一次的假播放上。

## 浮层 `src/renderer/components/TtsFloatBar.vue`

- `App.vue` 只在「`ttsBridge.state.active` 且当前不在阅读页」时渲染，居中贴底，展示书名 / 章节 / 播放态，按钮为上一段、暂停·继续、下一段、停止；标题点一下回阅读页。
- 不起新的计时器、不订阅 IPC：一切状态来自桥。

## 阅读页接线

- `onMounted`：`ttsBridge.register(ttsCommands)` + 订阅 `window.api.tts?.onMediaKey?.(...)`；`onUnmounted`：退订、`unregister`、`reset`。
- 媒体键只在 `ttsSpeaking` 为真时响应，避免一次误按凭空开始朗读。
- `watch([ttsSpeaking, ttsPaused, ttsError, 书名, 章节名], publishTtsBridge, { immediate: true })` 把状态推给浮层。

## 测试

- `src/main/mediaKeys.test.ts` 3 条：三个 accelerator 都注册、按下分别派发 `playPause` / `next` / `previous`；退出收回；动作名白名单。
- `src/renderer/pages/ttsBridge.test.ts` 3 条：发布与 reset、命令只转给已注册者、覆盖注册与空命令不抛错。
- `src/renderer/components/TtsFloatBar.ui.test.ts` 2 条：播放态决定按钮文案与 aria-label；四个按钮与标题都走桥。
- `Reader.ttsStart.contract.test.ts` 扩展：媒体键订阅 / 退订、在播才响应、桥注册与注销。
- `Reader.pagination.contract.test.ts`：白名单加 `window.api.tts.onMediaKey`。

## 验证

- `npm run typecheck` 0
- 全量 `npx vitest run`：252 文件 / 2660 条全绿
- `npm run build` 0

## 未验证项 / 风险

- 真机媒体键没有验证：本机键盘没有媒体键，只验证到 `globalShortcut` 注册与派发路径。
- 浮层在真实窗口里的视觉（贴底位置、深色主题下的对比）未截图确认。
- 被别的程序抢占媒体键时静默失效，界面上没有提示——属有意取舍，避免每条启动都弹警告。
