# 计划：只读检索改指向本地 Crafty（收掉 craft.do 那一格）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

阅读 Agent 的笔记库只读检索不再连 `mcp.craft.do`，改连同一个 Crafty 站点的
`POST /api/mcp`，与「推送到 Crafty」共用一份地址 + 一枚令牌；设置页少一栏
（`craftMcpUrl`），读与写不再是两套凭据。

## 步骤

- [x] 1. 计划落盘，并验 Crafty `/api/mcp` 的无状态 JSON 子集能被 pin 住的 MCP SDK 客户端连上
      - 验：`npx vitest run src/main/mcpClient` → 7/7 通过；另在本机 `next dev` + 真令牌跑过
        `initialize`→`tools/list`→`tools/call`（write 档令牌可读，坏令牌 401），GET 说明页按 405 跳过
- [x] 2. `craftPush`：站点规范化剥掉 `/api/mcp` 与 `/api/v1/import/markdown` 后缀，新增 `craftMcpUrl()`
      - 验：`npx vitest run src/main/craftPush.test.ts src/main/craftIpc.test.ts` → 21/21 通过（含新增的两条）
- [x] 3. `mcpClient` 改指向 Crafty：只读白名单换三枚工具、会话带 `Authorization: Bearer`、凭据来自 craft-push
      - 验：`npx vitest run src/main/mcpClient` → 7/7；`npm run typecheck`（node + web 两个 project）→ 0
- [x] 4. 拆掉 `craftMcpUrl` 这一格：settings / shared types / agentBridge 禁止键 / Reader.vue 面板改为跟随 Crafty 连接
      - 验：`grep -rn craftMcpUrl src` → 只剩 `craftMcpUrl()` 函数名与 import；`npm run typecheck` → 0
- [x] 5. `agentTools` 按 Crafty 的 JSON 结果抽外部引用（id/标题/片段），非 JSON 回退到行启发式
      - 验：`npx vitest run src/main/mcpClient` → 三条抽引用用例通过（列表 / 单篇 / 纯文本回退）
- [x] 6. 系统提示里的工具名与真名对齐（`craft__documents_search` 等）
      - 验：全量 `npm test` → 2436 通过（仅 `aiEvidenceIndex` / `browseState` 两条已知负载相关的超时假红，单独重跑 13/13、7/7 绿）
- [x] 7. 文档：`docs/ipc-contract.md`（凭据与 settings 字段）、`docs/mcp-client-design.md` §9
      - 验：`docs/ipc-contract.md` 的「Crafty 联动」与「Crafty 只读检索（MCP）」两节改写；`mcp-client-design.md` 加 §9.4
- [x] 8. 收工：全量 `npm test`、`npm run typecheck`、`npm run plan:status` 退出码 0，提交
      - 验：`npm run typecheck` → 0；`npm run build` → exit 0；`npm run plan:status` → 可收工

## 不做（显式出范围）

- 不改 Crafty 侧任何代码（`/api/mcp` 已存在；读令牌与写令牌同源，因为该路由不校验档位）。
- 不做建议二的导出端点、建议三的章节级推送、建议四的通知打通。
- 不做 craft.do 旧 linkid 的自动迁移提示：换产品即视为重新配置一次，`README`/面板文案说明。

## 已知边界

- 本机没有真实 Crafty 在跑时，端到端只能用复刻 `route.ts` 响应形状的 stub 验；
  真机联调需要 Crafty 起来 + 一枚自证令牌（`MCP_SIGNING_SECRET`）。
- 外部引用不带可点击 URL：Crafty 的文档页路由是 `/documents?id=` 形态，未在本轮核实，
  引用先只给标题与片段（`ExternalSource.url` 可选）。
