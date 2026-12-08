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
