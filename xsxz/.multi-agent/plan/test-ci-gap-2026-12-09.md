# 计划：测试与 CI 的断层

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

CI 不再只跑 typecheck + vitest：把「应用能启动 + 阅读器核心功能」的 e2e 烟囱拉进 CI（Windows runner 真跑 Electron）；渲染端补上最缺的纯逻辑模块测试；.multi-agent 的日志/证据类杂物请出 git。

## 步骤

- [ ] 1. 调查：e2e 脚本逐个分类（本地 fixture / mock server vs 真站点网络依赖）；renderer 无测试的纯逻辑模块清单；.multi-agent 被跟踪文件的分类
      - 验：本文件「调查结论」节落结论
- [ ] 2. 仓库卫生：untrack 日志 / 测试报告 / 证据类文件，.gitignore 收口（plan、HANDOFF、决策日志等 .md 记录保留）
      - 验：`git ls-files .multi-agent | wc -l` 显著下降且不再含 .log；`npm run plan:status` 不受影响
- [ ] 3. 渲染端测试：为无测试的纯逻辑模块补单测（选 2–3 个：referencePagination、readerSelection、realBook 几何类之一）
      - 验：`npx vitest run <新测试文件>` 全绿；`npm run typecheck` → 0
- [ ] 4. e2e 入 CI：本机先装 Electron 二进制并跑通候选子集（e2e:startup / e2e:reader），再给 ci.yml 加独立 e2e job（装完整依赖含 Electron、跑验证过的子集、失败传 artifact）
      - 验：本机 `node scripts/startup-fallback-e2e.mjs` 等退出码 0；ci.yml 语法正确
- [ ] 5. 回归：全量测试 + build
      - 验：`npx vitest run` 全绿；`npm run build` → 0
- [ ] 6. 交付：push + PR（auto-merge squash），按 Greptile 评审处理
      - 验：PR 存在；`gh pr checks` 绿
- [ ] 7. 收工：`npm run plan:status`；HANDOFF 更新
      - 验：本计划无未勾项；HANDOFF 顶部有本期条目

## 调查结论

（待填）

## 设计

（待填）

## 断点记录（每次停下前更新）

- 状态：进行中
- 下一步第一条命令：`git ls-files .multi-agent` 分类后动 git
- 未验证项：全部
