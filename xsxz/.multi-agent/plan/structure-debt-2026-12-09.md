# 计划：结构债第一期——巨石文件与单点契约

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

不改变任何行为与 IPC 契约的前提下，把三大单点拆开：`src/main/index.ts`（3241 行 / 111 个 IPC handler）按域拆成 IPC 注册模块；`src/shared/types.ts`（1937 行 / 160 类型）按域拆成类型文件并保留原导入路径；巨石 SFC（Reader.vue 7206 行等）做安全的逻辑抽离。

## 步骤

- [ ] 1. 调查：摸清 index.ts handler 按域分组、跨 handler 共享的闭包/状态、types.ts 按域分块；结论落本文件「调查结论」节
      - 验：`node -e "…"` 统计 handler 清单 → 覆盖全部 114 个 ipcMain.handle/on
- [ ] 2. 设计：确定 src/main/ipc/<domain>.ts 的注册函数形状、共享上下文（窗口 getter 等）传参方式；types.ts 拆分保持 `import … from '…/shared/types'` 不变
      - 验：本文件「设计」节写明被否方案（如删 types.ts 换目录 —— 违反 AGENTS.md 契约路径，否）
- [ ] 3. 实现①：index.ts → 域 IPC 模块（分批提交，每批 typecheck + 全量测试）
      - 验：`npm run typecheck` → 0 错；`npm test` → 全绿；handler 总数拆分前后一致
- [ ] 4. 实现②：src/shared/types.ts → src/shared/types/<domain>.ts，types.ts 变 barrel
      - 验：`npm run typecheck` → 0 错；`npm test` → 全绿
- [ ] 5. 实现③：Reader.vue / Browse.vue 等巨石 SFC 的低风险逻辑抽离（纯函数 / composable 优先，不动模板结构）
      - 验：`npm run typecheck` → 0 错；`npm test` → 全绿
- [ ] 6. 回归：全量测试 + build
      - 验：`npm test` → 全绿；`npm run build` → 0
- [ ] 7. 提交与 PR：push 分支、开 PR（auto-merge squash）
      - 验：`git log --oneline` 提交链完整；PR 存在且检查启动
- [ ] 8. 收工：`npm run plan:status` 退出码 0；HANDOFF 更新
      - 验：`npm run plan:status` → 「可以收工」

## 不做（显式出范围）

- 不改任何 IPC 通道名、payload 字段、行为；不更新 docs/ipc-contract.md 的契约内容（拆分不改契约）
- 不动 .github/（hold-labels 门）、不碰 preload 白名单
- 不做激进的 SFC 模板拆分（无法在本机手测真机行为，风险不可控）
- 不引入新依赖、不建 lint（另一笔债，单独做）

## 已知边界

- 本 worktree 无 node_modules，先 `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci`
- e2e 脚本需真机 Electron，本任务不跑（行为未变的纯搬迁靠单测 + typecheck 兜底）
- Greptile 评审若对搬迁文件提 finding，按 PR 流程处理

## 调查结论

（待填）

## 设计

（待填）

## 断点记录（每次停下前更新）

- 状态：进行中
- 下一步第一条命令：`npm ci` 完成后 `cd xsxz && npm run typecheck`
- 未验证项：全部
