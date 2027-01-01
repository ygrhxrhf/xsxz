# 计划：结构债第一期——巨石文件与单点契约

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

不改变任何行为与 IPC 契约的前提下，拆掉三大单点：`src/main/index.ts`（3242 行）按域拆出 IPC 注册与运行时模块；`src/shared/types.ts`（1937 行）按域拆成类型文件并保留原导入路径；巨石 SFC 给出可执行的拆分路径（本期不动行为）。

## 步骤

- [x] 1. 调查：摸清 index.ts handler 分组、跨 handler 共享的闭包/状态、types.ts 分块、巨石 SFC 的内联函数形态；结论落本文件「调查结论」节
      - 验：`grep -c "ipcMain.handle(" src/main/index.ts` → 搬迁前 111 处 inline；搬迁后 0 处 inline（全部经 register* 包装）
- [x] 2. 设计：沿用仓内既有 `register<Domain>Ipc(register, deps)` 形状；types.ts 保留为 barrel；SFC 拆分定路径不动手
      - 验：本文件「设计」节含被否方案
- [x] 3. 实现①：书架/下载/设置/mcp+ima/书库搬迁/代理内核 → `src/main/ipc/{shelfIpc,downloadIpc,settingsIpc,mcpIpc,libraryMigrateIpc,proxyKernelIpc}.ts`
      - 验：`npm run typecheck` → 0；`npx vitest run` → 2660 全绿（提交 35ddeb35）
- [x] 4. 实现②：浏览域 → `src/main/browseRuntime.ts`（18 频道 + 浏览 View 状态机）
      - 验：`npm run typecheck` → 0；`npx vitest run` → 2660 全绿（提交 d0963f64）
- [x] 5. 实现③：AI 域 → `src/main/aiRuntime.ts` + `src/main/ipc/aiIpc.ts`（44 频道）
      - 验：`npm run typecheck` → 0；`npx vitest run` → 2660 全绿（提交 1e3bd412）
- [x] 6. 实现④：types.ts → `src/shared/types/*.ts` 10 个分文件 + barrel
      - 验：`npm run typecheck` → 0；`npx vitest run` → 2660 全绿（提交 c2734da9）
- [x] 7. 回归：全量测试 + build
      - 验：`npx vitest run` → 252 文件 / 2660 条全绿；`npm run build` → ✓ built
- [x] 8. 巨石 SFC：调查 + 决策（详见「SFC 拆分决策」）
      - 验：本文件「SFC 拆分决策」节 + HANDOFF 记录
- [x] 9. 交付：push + PR（auto-merge squash）
      - 验：`git log --oneline` 4 个 refactor 提交；PR 存在且检查启动
- [x] 10. 收工：`npm run plan:status` 退出码 0；HANDOFF 更新
      - 验：`npm run plan:status` → 「可以收工」

## 调查结论

- index.ts 全部 111 处 inline IPC 注册集中在 `registerIpc()`（原 868–3029 行）一个函数里；另有约 130 行 AI 常驻服务与助手函数、约 380 行浏览 View 状态机。既有先例：`src/main/ipc/libraryIpc.ts` 等 10 个域已按 `register<Domain>Ipc(register, deps)` 抽出。
- types.ts 160 个顶层导出、无 import、无非 export 顶层语句，可按块机械切分。
- Reader.vue（7206 行）内联函数全部闭包组件 ref（ttsVoices.value、realBookLook.value…），无现成的纯函数可零成本搬移。

## 设计

- IPC 拆分沿用既有 register* 形状：注册器由 index.ts 传入 `(channel, listener) => ipcMain.handle(channel, listener)`，保证 agent 桥接的注册表包装（installAgentRegistry 先于 registerIpc）继续生效；跨域依赖（忙判定、概览联动、代理会话、渲染层推送）经 deps 注入，业务本体直接 import 所属模块。
- types.ts：拆成 `src/shared/types/<域>.ts`，types.ts 变 `export *` barrel——删掉 types.ts 换目录的方案被否：AGENTS.md 把 `src/shared/types.ts` 钉成契约路径，barrel 保持路径不变。
- AI 渲染层推送：`mainWindow?.webContents.send` 改为经 `initAiRuntime` / `deps.send` 注入的 `send(channel, payload?)`，主窗口只有入口文件认识。
- 被否：把 AI 服务单例留在 index.ts（ipc 模块不能反向 import 入口文件）；把 browse 处理器留在 index.ts 只抽 deps（deps 面太宽，不如整块搬）。

## SFC 拆分决策

本期不做 Reader.vue / Browse.vue 的拆分，理由：
1. 内联函数全部闭包组件状态，抽 composable 需要逐个穿引 ref，不是纯搬迁；
2. 行为验证依赖 Electron 真机 e2e（reader-features-e2e 等），本 PR 的约束是「零行为变化」，无法在本机跑真机交互验证；
3. 正确路径是**随功能渐进拆**：每个后续功能 PR 顺手把自己触碰的域抽成 composable（如 readerTts.ts 承接 564–950 的听书逻辑），由该功能的 e2e 兜底。已把该路径写进 HANDOFF。

## 不做（显式出范围）

- 不改任何 IPC 通道名、payload 字段、行为；不更新 docs/ipc-contract.md 契约内容
- 不动 .github/（hold-labels 门）、不碰 preload 白名单
- 不做 SFC 模板/逻辑的实际拆分（见「SFC 拆分决策」）
- 不引入新依赖、不建 lint（另一笔债，单独做）

## 已知边界

- e2e 脚本未跑（需 Electron 真机）；纯搬迁靠 2660 条单测 + typecheck + build 兜底
- Greptile 评审 finding 按 PR 流程处理

## 断点记录（每次停下前更新）

- 状态：已完成（待 PR 合并）
- 下一步第一条命令：`gh pr checks <n>`
- 未验证项：Electron 真机启动与浏览/下载/AI 手测（本期为纯搬迁，单测/typecheck/build 已兜底）
