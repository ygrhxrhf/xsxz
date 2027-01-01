# 计划：阅读 agent P1 —— 一次性越界授权卡与书级防剧透策略持久化

> 计划分层：历史归档

> 承接 `reading-agent-p0.md` 与 `reading-agent-default-progress.md`：
> 默认 `progress` 已生效，剩下两件 P1 的事：①读者想被剧透时，模型可以当场请求
> 「一次性越界授权」，同意只对本次回答生效；②「问答可聊全书」从全局 localStorage
> 改为按书落盘，换书各用各的策略。
> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

1. 每本书的防剧透策略存在 `<书>/ai/spoiler-policy.json`（v1，默认 `progress`），
   渲染端开关读写按书走 IPC，不再写全局 localStorage。
2. `progress` 模式下 agent 多一个 `request_spoiler_access` 工具：模型确需读未读内容时调用它，
   主进程挂起本轮并给渲染端发 `ai.spoilerRequest`，读者在侧栏 / 划词卡片点「允许本次」或「拒绝」；
   允许后本轮后续工具、检索、记忆、笔记全部放开到全书，回答落盘范围同步；拒绝 / 超时（90 秒）/ 取消维持原围栏。
3. 契约、能力清单、磁盘 schema 同步；单测与全量回归通过。

## 步骤

- [x] 1. 授权门纯逻辑 `src/main/aiSpoilerAccess.ts` + 单测：挂起请求、响应、超时、作业取消、未知 requestId 失效
      - 验：`npx vitest run src/main/aiSpoilerAccess.test.ts` → 全过
- [x] 2. 书级策略 `src/main/spoilerPolicy.ts` + 单测：默认 `progress`、脏文件/版本不符回落、写入原子落盘
      - 验：`npx vitest run src/main/spoilerPolicy.test.ts` → 全过
- [x] 3. 共享类型与 `aiAgent.ts`：`request_spoiler_access` 工具（仅 `progress` 且提供授权回调时注册）、系统提示与越界报错提示、`TOOL_LABELS`；补 `aiAgent.test.ts`
      - 验：`npx vitest run src/main/aiAgent.test.ts src/main/ai.prompts.test.ts` → 全过
- [x] 4. `aiIpc.ts` 接线：新增 `ai.getSpoilerPolicy` / `ai.setSpoilerPolicy` / `ai.respondSpoilerAccess`；`ai.agentChat` 在 `progress` 模式接入授权门，允许后本轮切到全书围栏并同步目录/检索/记忆/笔记/引用范围，发 `ai.spoilerRequest` / `ai.spoilerResolved`
      - 验：`npm run typecheck` 通过；`npx vitest run src/main/aiAgent.test.ts` 通过
- [x] 5. 契约同步：`src/shared/types/ai.ts` 新类型；preload 新方法与两个监听；`docs/ipc-contract.md`；`src/shared/agentCapabilities.ts`；`docs/agent-integration-design.md` §4.12；`docs/disk-schema.md`；`docs/renderer-local-state.md` 与 `storageKeys.ts` 移除 `spbf.chatRecallScope`
      - 验：`npx vitest run src/main/agentCapabilities.contract.test.ts src/main/ipcRequiredSets.contract.test.ts src/preload/ipcContract.test.ts src/renderer/storageKeys.contract.test.ts` → 全过
- [x] 6. 渲染端：`readerAssistant.ts` 按书读写策略（打开书加载、切换落盘，去掉 localStorage）；`Reader.vue` 订阅 `ai.spoilerRequest` / `ai.spoilerResolved` 并在侧栏问答与划词卡片显示一次性授权卡；补 `readerAssistant.test.ts`
      - 验：`npx vitest run src/renderer/pages/readerAssistant.test.ts src/renderer/pages/Reader.chatUi.test.ts` → 全过；`npm run typecheck` 通过
- [x] 7. 收尾验证与交付：`npm run typecheck`、`npm test`、`npm run lint`、`npm run format:changed`、提交、更新 HANDOFF、勾选本计划、`npm run plan:status`
      - 验：`npm test` 全过；`npm run lint` 无 error；HANDOFF 已记录；本计划显示「完成」

## 不做（本轮范围外）

- 不把一次性授权持久化成本书记忆（读者要长期放开用「问答可聊全书」开关，落书级策略）
- 不做写操作提案（批注/笔记/记忆）与确认卡
- 不引入向量库、新 native 模块或外部 agent 框架
- 不重写证据问答管线；`chatMode='evidence'` 与 `generalChat` 不接授权门
- 主进程不按书级策略反向拦截显式传入的 `recallScope='book'`（策略是渲染端默认，显式参数仍是调用方决定）

## 已知边界

- 授权门等待超时 90 秒视为拒绝；作业取消 / 停止生成时卡片随 `ai.spoilerResolved` 收起。
- 一轮内允许一次即对整轮生效（含后续工具调用）；同一轮已被拒绝后不再重复弹卡，后续请求直接返回拒绝。
- `request_spoiler_access` 只在 `progress` 模式注册；`book` 模式与未注入授权回调的调用方看不到该工具。
- 旧书没有 `ai/spoiler-policy.json` 一律视为 `progress`（与「新默认对所有人生效、不做迁移」一致）。

## 断点记录（每次停下前更新）

- 状态：已完成（7 步全勾；`npm test` 290 文件 / 2917 项全过；`npm run typecheck` 通过；`npm run lint` 无 error）
- 下一步第一条命令：`npm run plan:status`
- 未验证项：Windows 真机；真实模型端到端授权流程（无 `DEEPSEEK_API_KEY`，`test:live-ai` 只能 SKIP）；一次性授权卡在侧栏 / 划词卡片与真实模型交互的观感。
