# 体检遗留项（2026-12-08 体检的第 3/4/5 条）

来源：2026-12-08 的「项目自身缺点」体检。第 1 条结构债（巨石文件）与第 2 条测试/CI 断层已在前几轮合并；
本计划处理剩下的三条：可观测性、硬编码与双状态源、工程化缺口。

## A. 可观测性（体检第 3 条）

- 现状：主进程只有 31 处 `console.*`，无落盘，无 `uncaughtException` / `unhandledRejection`，崩溃拿不到现场。

- [ ] A1. 主进程日志：`src/main/logger.ts` 把 console tee 到 `userData/logs/main.log`，4 MB 滚动，写盘失败不干扰主流程
      - 验：`npx vitest run src/main/logger.test.ts` → 全过
- [ ] A2. 异常兜底：`uncaughtException` 落盘后交回默认处理，`unhandledRejection` 落盘；渲染进程退出/假死进日志
      - 验：`npm run typecheck` → 0；`npm run build` 后 `npm run e2e:ci` → 应用仍能启动
- [ ] A3. README 写明日志位置与 `SPBF_LOG_LEVEL=debug`
      - 验：README 「## 日志」段落

## B. 硬编码与一致性（体检第 4 条）

- 现状：`persist:novel` 4 处独立字面量（index.ts / download.ts 两处 / proxyRuntime.ts），靠 AGENTS.md 纪律约束。

- [x] B1. 分区名单点化：`src/shared/session.ts` 导出 `NOVEL_SESSION_PARTITION`，四处引用同一常量
      - 验：`npx vitest run src/main/download.test.ts src/main/sessionPartition.contract.test.ts` → 78 + 2 全过；主进程已无第二份字面量（契约测试守着）
- [x] B2. 渲染端 13 个 localStorage 键收成 `src/renderer/storageKeys.ts` 一份清单，`docs/renderer-local-state.md` 逐键登记「为什么留在渲染端」
      - 验：`npx vitest run src/renderer/storageKeys.contract.test.ts` → 4 条全过（查重名、查前缀、查清单外字面量、查文档登记）

## C. 工程化缺口（体检第 5 条）

- 现状：无 lint/format，无 CSP，electron-builder 打包整个 node_modules，`pack:local` 是 cmd 专有语法，无 `engines`。

- [ ] C1. ESLint（扁平配置，只收能拦真 bug 的规则）+ Prettier 配置与 `lint`/`format` 脚本
      - 验：`npm run lint` → 0 error；`npm run format:check` → 通过
- [ ] C2. CI 增 `lint` job（不设必需检查，分支保护清单归仓库所有者）
      - 验：PR 上 `lint` check 绿
- [ ] C3. 渲染页加 CSP meta，生产构建后应用仍能启动、页面不白屏
      - 验：`npm run build` + 起应用实测；`npm run e2e:ci` → 通过
- [ ] C4. 打包不再整包 node_modules；`pack:local` / `dist:local` 改成跨平台；补 `engines`
      - 验：`npm run pack` → `release/win-unpacked` 生成且应用可启动；`npm run pack:local` 在 PowerShell 下退出码 0
