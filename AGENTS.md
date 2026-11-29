# 小说浏览器（spbf）

Windows 单机：内置浏览 → 下载本书 → 书库 + 阅读器 → 自备 API Key 的 AI。

需求：`docs/requirements.md`  
IPC：`docs/ipc-contract.md`  
磁盘：`docs/disk-schema.md`  
类型：`src/shared/types.ts`

界面语言：**中文**。

## 技术钉死

- Electron + electron-vite + Vue 3 + TypeScript + Naive UI
- 浏览与下载共用 `session.fromPartition('persist:novel')`
- 下载用隐藏 `webContents` 逐章 `loadURL`，禁止裸 `fetch` 当下书主路径
- 无 native 模块（本机无 VS2022）
- 章节正文只渲染纯文本，禁止 `v-html`

## 可以做

- 内置浏览、下载本书、书库 / 阅读、自备 API Key 的 AI
- 本机按域名配置站点 CSS 规则；导入 txt / epub
- 付费墙自动解锁（页面内恢复正文：隐藏节点 / 内嵌数据 / 编码载荷 / 隐藏续页；服务端不下发的正文不找回）
- 整站镜像、站点 CSS 选择器市场
- 账号 / 云同步

## 不要做

- 工人私自改 `src/preload/index.ts` 或给 `types.ts` 加字段（走协调者补丁）
- 工人改不属于自己的文件

## 文件所有权

| 路径 | 写者 |
|---|---|
| `src/shared/types.ts` | 契约官；之后协调者补丁 |
| `docs/ipc-contract.md` `docs/disk-schema.md` | 同上 |
| `src/main/index.ts` | 脚手架工；之后协调者按 IPC 补丁追加 |
| `src/preload/index.ts` | 契约阶段定白名单；各阶段协调者合并 |
| `src/main/session.ts` 浏览 View | 脚手架 / 浏览 |
| `src/main/library.ts` `importTxt.ts` `importEpub.ts` | 书库工 |
| `src/main/extract.ts` `download.ts` | 下载工 |
| `src/main/ai.ts` `settings.ts` | AI 工 |
| `src/renderer/App.vue` | 脚手架工 |
| `src/renderer/pages/Browse.vue` | 浏览 |
| `src/renderer/pages/Library.vue` | 书库工 |
| `src/renderer/pages/Reader.vue` | 阅读工 |
| `src/renderer/pages/Settings.vue` | AI 工（书库路径经协调者并入） |

需要改非己文件：先问协调者，禁止直接改。

### 协调者补丁的执行方式

协调者负责审核共享类型、契约、IPC 白名单和集成接线的字段级补丁，不要求主 Agent 亲自改产品代码。允许协调者通过 `subagent_implement` 委派一名“契约/集成实现专家”执行已批准补丁；任务必须明确 worktree、文件白名单、字段/IPC 变更、前置依赖与验证方式。此授权仅限该任务，普通工人仍不得越权。

同一 worktree 的实现串行执行。契约/集成专家在 worktree 提交后，由协调者审核变更和验证证据并合入；不得用 shell 绕过写入门禁，不得借集成任务扩大产品范围。

## 工人交付

```
结果: succeeded | failed
做了: （3～8 条）
文件: 逗号分隔路径
怎么验: 命令或手测步骤
风险: 未测的站/边界
需要协调者: 要挂的 IPC 名 / 要求补的类型
```

失败必须明确 failed。产品范围不清就问，不要猜。

## 长任务断点协议（防「活没干完就停」）

turn 边界、上下文上限、子代理静默失败都会把工作停在半路。判断「做完」不许靠自述，只认下面两条硬证据：**计划项都有命令证据** + **工作区干净**。

1. **开工先挂 goal**：多步任务第一条动作是建持久目标（objective 可验收）。goal 没到 complete，不许把回复写成「已完成」。
2. **计划落盘**：`.multi-agent/plan/<task>.md`，模板 `TEMPLATE.md`；每项写清「验：命令 → 期望」。没跑过的项不许勾。
3. **一步一提交**：一个可验证的小单元一个 commit。工作区脏着 = 没有断点，不许停手。
4. **停手前写 HANDOFF**：更新 `.multi-agent/HANDOFF.md`——做到哪、下一步第一条命令、已验证证据、未验证项。新会话读它，不读上一轮的聊天记录。
5. **收工自检**：`npm run plan:status` 退出码 0 才允许说完成（未勾项、未提交改动都会让它失败）。
6. **子代理只信文件**：委派必须给报告文件路径，并要求回复不超过 5 行。子代理 error / 超时 → 换模型重试一次，仍失败就自己做，**不许把没产出当通过**。
7. **一个 worktree 一个写者**：并行前先分文件范围；出现来源不明的提交就停下来对账，别在别人半截工作上加码。

## 评审与合并（2026-11-29 定）

- **谁在评**：Greptile（`greptile-apps` GitHub App）自动评审本仓库，推一次 commit 就触发；Capy 侧的自动评审对本仓库关闭。`chatgpt-codex-connector[bot]` 也会在 PR 上留言，但它的结论不作为门。
- **门是什么**：`master` 受分支保护，必需检查 = `test` + `Greptile Review` + `hold-labels`；必需批准数 = 0，即不要求人工批准。
- **置信度口径**：Greptile 的 `Required confidence to pass` 设为 4（4/5 即可过检查），但它的自动批准只认干净的 5/5 —— 所以 4/5 的 PR 能合、却没有批准记录，这是有意保留的差距。
- **想让人过目**：给 PR 打 `manual-review` 或 `do-not-merge` 标签，**同时取消已挂的自动合并**（`gh pr merge --disable-auto`）。两步缺一不可：Greptile 只会因为标签放弃自动批准，而标签本身既不阻止合并、也不会撤销已经挂上的 auto-merge（当前必需批准数为 0，检查全绿就能合）。这个硬门由 `.github/workflows/hold-labels.yml` 实现：检查名 `hold-labels` 是分支保护的必需项，带标签时它直接失败，合并被真正挡住；去掉标签后它会自动重跑并通过。注意它的已知边界：`pull_request` 触发意味着跑的是 PR 分支里的那份工作流，所以**修改 `.github/workflows/hold-labels.yml` 本身必须由人工批准**，agent 也不得在带 hold 标签的 PR 里动它。这条只靠约定，别再走 CODEOWNERS 那条路：2026-11-29 实测，`.github/CODEOWNERS` 把 `.github/workflows/` 归给仓库所有者 + 分支保护勾 `Require review from Code Owners` 并不生效——本仓库唯一的 code owner 就是每个 PR 的作者，GitHub 不会让作者自己满足自己的 owner 批准（把必需批准数抬到 1，`Greptile` 的批准确实算数、PR 照样自动合，可 4/5 的 PR 就会卡着等人，等于放弃全自动）。目前真正拦住「偷改这道门」的是 Greptile：它读工作流 diff，把判定拆掉会直接在 `Greptile Review` 上失败；改用 `pull_request_target` 虽然能堵住这一条，但那样检查不挂在 head 提交上，必需检查会永远显示「预期中」，反而让门失效。
- **合并方式**：`--squash`。仓库设置只负责「允许」自动合并，不会替任何 PR 打开它——开 PR 时要显式带 `gh pr merge --auto --squash`（本仓库的 agent 一律这么做），之后该 PR 才会在「必需检查全绿 + 所有对话已解决」时自动落地；合并后自动删 head 分支。
- **长期授权（免问合并）**：本仓库允许 agent 直接合并自己开的 PR，前提是必需检查全部通过且 Greptile 没有未解决的 finding；出现失败检查、未解决对话，或 PR 带 `manual-review` / `do-not-merge` 标签时不得合并，也不得绕过分支保护（不改保护规则、不直推 master）。
- **不记的东西**：组织 credits 是否可用属于临时状态，不作为评审或合并的判断依据，也不写进本文件。
