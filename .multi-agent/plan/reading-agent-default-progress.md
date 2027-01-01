# 计划：阅读 agent 默认防剧透策略切到 `progress`

> 计划分层：历史归档

> 承接 `reading-agent-p0.md` 收尾时向用户确认的产品决策（2026-12-29）：
> 1. `recallScope` 默认值由 `'book'` 改为 `'progress'`——AI 默认只能读已读边界以内的正文，读者手动打开「问答可聊全书」才放开全书。
> 2. 新默认对所有人生效，不加老用户迁移标记。
> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

读者未改过开关时，阅读 agent 的 `recallScope` 为 `progress`；已读边界 = 当前阅读坐标与已读前沿较远者（P0 围栏）。
显式切到 `book` 时行为保持全书可用，且 `get_memory` 与正文/检索口径一致（不再只过滤记忆）。

## 步骤

- [x] 1. 默认值切换：preload / `aiIpc` handler / `buildReaderAgentSystemPrompt` / `readerAssistant.readChatRecallScope` 的默认值与回退值改为 `'progress'`；划词行内 `ask` 不再硬编码 `'book'`；`agentCapabilities.ts` 与 `docs/ipc-contract.md` 文案同步；`Reader.vue` 开关提示注明默认关闭
      - 验：`grep -rn "recallScope.*book" src docs` 无过期的「默认 book」文案；`npm run typecheck` 通过
- [x] 2. `book` 模式记忆口径对齐：`memoryDigest` 在 `book` 下不按已读前沿过滤，显式允许聊全书时记忆不藏未读章节
      - 验：`npm run typecheck` 通过
- [x] 3. 测试更新与补充：`readerAssistant.test.ts` 默认断言改 `progress`、覆盖切到 `book` 与划词 `ask` 跟随开关；`aiAgent.test.ts` 补默认提示词为防剧透口径；全量回归
      - 验：`npx vitest run src/renderer/pages/readerAssistant.test.ts src/main/aiAgent.test.ts src/main/ai.prompts.test.ts` 通过；`npm test` 288 文件 / 2900 项全过
- [x] 4. 收尾：`npm run typecheck`、`npm run lint`、`npm run format:changed`、提交、HANDOFF、`npm run plan:status`
      - 验：`npm run typecheck` 通过；`npm run lint` 仅既存 warning 无 error；`npm run format:changed` 通过（14 个改动文件）；HANDOFF 已更新；`plan:status` 本文档显示「完成」

## 不做

- 不做授权卡 / `request_spoiler_access`（属 P1）
- 不做老用户迁移标记（用户明确：新默认对所有人生效）
- 不改证据问答管线的范围语义
