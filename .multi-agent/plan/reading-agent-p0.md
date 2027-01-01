# 计划：阅读 agent P0 —— 阅读坐标、防剧透围栏与工具上下文

> 计划分层：历史归档

> 承接 2026-12-28 阅读 agent 调研结论的 P0 第一批：先让 agent 知道「读者正在哪一段」，
> 并在 `recallScope='progress'` 时把取数边界从「整章」细化到「当前阅读坐标」，
> 同时给 `read_chapter` 补分页、新增 `read_around`，修掉 `list_chapters` 逐章读正文与上下文无上限的问题。
> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

读者在阅读器里发问时，渲染端把当前章、段内位置、选区作为可选 `readingContext` 传给主进程；
主进程据此给模型系统提示里的阅读游标，并在「仅限当前进度」模式下按当前阅读坐标裁剪正文/搜索/笔记，
工具只返回有界片段（`read_around` 与 `read_chapter` 分页），不再整章硬截断或逐章读正文。

## 步骤

- [x] 1. 纯逻辑 `src/main/agentReading.ts` + 单测：阅读坐标归一、围栏边界（当前坐标与已读前沿取较远者）、有界窗口切片
      - 验：`npx vitest run src/main/agentReading.test.ts` → 14 项通过
- [x] 2. `src/main/aiAgent.ts` 扩展：阅读游标进入系统提示、新增 `read_around`、`read_chapter` 支持 `offset/maxChars/nextOffset`、历史与工具结果预算、`list_chapters` 轻量已读标签
      - 验：`npx vitest run src/main/ai.prompts.test.ts src/main/aiAgent.test.ts` → 15 项通过；`npm run typecheck` 通过
- [x] 3. 契约同步：`src/shared/types/ai.ts` 定义 `AiReadingContext`，preload 与 `ai.agentChat` 接收可选参数，`docs/ipc-contract.md` 与 `src/shared/agentCapabilities.ts` 同步
      - 验：`npx vitest run src/main/agentCapabilities.contract.test.ts src/main/ipcRequiredSets.contract.test.ts src/preload/ipcContract.test.ts` 通过
- [x] 4. `src/main/ipc/aiIpc.ts` 接线：构建围栏、工具走围栏、`list_chapters` 不逐章读正文、笔记/检索按边界过滤、系统提示带阅读游标
      - 验：`npm run typecheck` 通过；`npx vitest run src/main/agentReading.test.ts src/main/aiAgent.test.ts src/main/ai.prompts.test.ts` 通过
- [x] 5. 渲染端发送 `readingContext`：`readerAssistant.ts` 组装并随 `agentChat` 传入，`Reader.vue` 注入当前实时坐标；旧调用不传仍兼容
      - 验：`npx vitest run src/renderer/pages/readerReadingContext.test.ts src/renderer/pages/readerAssistant.test.ts` → 20 项通过；`npm run typecheck` 通过
- [x] 6. 收尾验证与交付：`npm run typecheck`、定向测试、`npm run lint`、`npm run format:changed`、提交与 HANDOFF、`npm run plan:status`
      - 验：`npm run typecheck` 通过；`npm test` 288 文件 / 2899 项全过；`npm run lint` 0 error；`npm run format:changed` 通过（14 个改动文件）；分 4 次提交（7fe99ea、e61caa2、7f3c681、7adc04c）；HANDOFF 已记录已验与未验项

## 不做（本轮范围外）

- 不改 `recallScope` 默认值（仍为 `'book'`，默认值变更属产品决策，待确认后另行处理）
- 不做逐次 `request_spoiler_access` 授权卡与书级防剧透策略持久化
- 不做写操作提案（批注/笔记/记忆）与确认卡
- 不引入向量库、新 native 模块或外部 agent 框架
- 不重写证据问答管线；历史中的用户/助手消息仍按纯文本传递

## 已知边界

- 渲染端传来的当前坐标只用于定位阅读边界；正文由主进程按书库正文重新读取并切片校验，不信任客户端摘录。
- 旧调用方不传 `readingContext` 时退化为按已读前沿（`reading-frontier.json`）裁剪，行为与旧版 `progress` 模式兼容。
- `read_around` 以段落窗口为单位并带字符上限，超长段会被截断并提示续读。
- 工具结果与历史有字符预算，超过时丢弃最旧历史或截断结果并明确告知模型。

## 断点记录（每次停下前更新）

- 状态：已完成（6 步全勾）
- 下一步第一条命令：`npm run plan:status`
- 未验证项：Windows 真机；真实模型端到端工具调用表现（待手工 `test:live-ai`）
