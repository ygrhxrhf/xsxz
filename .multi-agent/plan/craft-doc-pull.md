# 计划：Crafty 稿子拉回书库（「写 → 读」半程）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

Crafty 里写好的稿子能一键进书库，成为一本「书」：按 Markdown 标题切章、翻页 / 听书 /
划线全都能用；同一篇反复拉取原地更新，不产生副本。

## 步骤

- [x] 1. Crafty 侧只读导出端点 `GET /api/v1/documents/<id>/markdown`
      - 验：`cd craft && npx vitest run src/app/api/v1/documents` → 6/6；`npx tsc --noEmit` → 0
- [x] 2. `craftPull`：切章、书籍身份（站点 + 文档 id 派生）、拉取串行化、中文错误
      - 验：`npx vitest run src/main/craftPull.test.ts` → 12/12
- [x] 3. 两个频道 `craft.listDocs` / `craft.pullDoc` 与 preload、能力清单、契约文档
      - 验：`npx vitest run src/main/craftPullIpc.test.ts src/main/agentCapabilities.contract.test.ts src/main/ipcChannels.contract.test.ts src/preload/ipcContract.test.ts` → 全绿
- [x] 4. CraftPanel 增加「拉到书库」入口（选文档 → 拉取 → 提示章数）
      - 验：`npm run typecheck`（node + web）→ 0；`npm run build` → 0
- [x] 5. 收工：全量 `npm test`、typecheck、build，提交开 PR
      - 验：`npm test` → 2449 通过（jsdom 组 5 条满并发超时，单独重跑 40/40 绿）；PR 已开

## 不做（显式出范围）

- 不做「从阅读器回推改动到 Crafty」：书库侧改正文只影响本地，回写会与 Crafty 的
  协作编辑打架（那边是 LWW + CRDT），留给明确的产品决策。
- 不给外部引用加可点击 URL（Crafty 文档页路由未核实）。
- 不做 Electron 界面的点开走查：面板沿用既有结构，只有选择器与两个按钮。

## 已知边界

- 真实数据库的导出往返没有本机跑过（要造用户与文档）；端点取法照抄 `/api/mcp`，
  归属与删除分支由 mocked DB 用例覆盖。
- 拉取会覆盖本地这本书的章节正文；读者在本地改过的章节正文会被稿子盖掉（按设计）。
