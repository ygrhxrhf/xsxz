# 体检遗留项（2026-12-08 体检的第 3/4/5 条）

> 计划分层：历史归档

来源：2026-12-08 的「项目自身缺点」体检。第 1 条结构债（巨石文件）与第 2 条测试/CI 断层已在前几轮合并；
本计划处理剩下的三条：可观测性、硬编码与双状态源、工程化缺口。

## A. 可观测性（体检第 3 条）

- 现状：主进程只有 31 处 `console.*`，无落盘，无 `uncaughtException` / `unhandledRejection`，崩溃拿不到现场。

- [x] A1. 主进程日志：`src/main/logger.ts` 把 console tee 到 `userData/logs/main.log`，4 MB 滚动，写盘失败不干扰主流程
      - 验：`npx vitest run src/main/logger.test.ts` → 全过
- [x] A2. 异常兜底：`uncaughtException` 落盘后交回默认处理，`unhandledRejection` 落盘；渲染进程退出/假死进日志
      - 验：`npm run typecheck` → 0；`npm run build` 后 `npm run e2e:ci` → 应用仍能启动
- [x] A3. README 写明日志位置与 `SPBF_LOG_LEVEL=debug`
      - 验：README 「## 日志」段落

## B. 硬编码与一致性（体检第 4 条）

- 现状：`persist:novel` 4 处独立字面量（index.ts / download.ts 两处 / proxyRuntime.ts），靠 AGENTS.md 纪律约束。

- [x] B1. 分区名单点化：`src/shared/session.ts` 导出 `NOVEL_SESSION_PARTITION`，四处引用同一常量
      - 验：`npx vitest run src/main/download.test.ts src/main/sessionPartition.contract.test.ts` → 78 + 2 全过；主进程已无第二份字面量（契约测试守着）
- [x] B2. 渲染端 13 个 localStorage 键收成 `src/renderer/storageKeys.ts` 一份清单，`docs/renderer-local-state.md` 逐键登记「为什么留在渲染端」
      - 验：`npx vitest run src/renderer/storageKeys.contract.test.ts` → 4 条全过（查重名、查前缀、查清单外字面量、查文档登记）

- [x] B3. 状态文件定位层：`src/main/stateFiles.ts` 点名 userData 下五个状态文件，路径由一个函数拼；browseState / craftPush / agentAudit / agentBridge / mirrorState 五处改用（模块自己的测试钩子保留，只取默认值）
      - 验：`npx vitest run src/main/stateFiles.test.ts src/main/agentAudit.test.ts src/main/agentBridge.test.ts src/main/browseState.test.ts src/main/craftPush.test.ts` → 26 + 22 全过

## C. 工程化缺口（体检第 5 条）

- 现状：无 lint/format，无 CSP，electron-builder 打包整个 node_modules，`pack:local` 是 cmd 专有语法，无 `engines`。

- [x] C1. 静态检查：`typescript-eslint` 与项目的 TS 7.0.2 冲突（peer 只到 <6.1），改用 oxlint + Prettier；只收能拦真 bug 的规则，风格类降为 warning
      - 验：`npm run lint` → 0 error / 139 warning；`npm run format:changed` → 通过（13 个改动文件，6 个基线脏文件放行）
- [x] C1b. 顺手修掉 lint 抓到的真问题：两处 `(event: 'select', event: MouseEvent)` 参数重名、`drawPlanInk` 的死变量 `tone`、测试里 emoji 字符类的歧义写法
      - 验：`npx vitest run src/renderer/visualShell.contract.test.ts` → 5/5
- [x] C2. CI 增 `lint` job（不设必需检查，分支保护清单归仓库所有者）
      - 验：PR 上 `lint` check 绿
- [x] C3. 生产构建注入 CSP（vite 插件，dev 不注入）：脚本只许 'self'，样式 'unsafe-inline'，图片/字体/地图走 spbf-* 协议
      - 验：CDP 实测打包版：`#app` 渲染、书库封面 `spbf-cover://` 全部 naturalWidth>0、console 0 错误
- [x] C4. 打包只带运行时依赖（devDependencies 不进包）；`pack:local`/`dist:local` 改走 `scripts/pack-local.mjs`；`engines.node >= 22`
      - 验：`npm run pack` → app.asar 内 three/maplibre/tesseract/jsdom 在、typescript/vite/vitest/electron 不在；`npm run pack:local` 退出码 0
