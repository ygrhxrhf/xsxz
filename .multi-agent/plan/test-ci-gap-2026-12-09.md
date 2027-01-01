# 计划：测试与 CI 的断层

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

CI 不再只跑 typecheck + vitest：把本机验证过 0 失败的 e2e 烟囱拉进 CI（Windows runner 真跑 Electron）；渲染端补上最缺的纯逻辑模块测试；.multi-agent 的日志/证据类杂物请出 git。

## 步骤

- [x] 1. 调查：e2e 脚本逐个实跑分类；renderer 无测试的纯逻辑模块清单；.multi-agent 被跟踪文件分类
      - 验：本文件「调查结论」节（每条 e2e 的通过/失败数来自真机实跑，master 干净基线复跑对照）
- [x] 2. 仓库卫生：untrack 日志 / 测试报告 / 证据类文件，.gitignore 收口
      - 验：`git ls-files .multi-agent | wc -l` = 137（原 515）；`git ls-files .multi-agent | grep -c '\.log$'` = 0（提交 15754234）
- [x] 3. 渲染端测试：readerTail + realBookGutterFold 两组单测
      - 验：`npx vitest run src/renderer/pages/readerTail.test.ts src/renderer/pages/realBookGutterFold.test.ts` → 13 全绿（提交 51419666）
- [x] 4. e2e 入 CI：本机装 Electron 二进制、build 后逐条实跑；0 失败的 startup-fallback 与 auto-update 收进 `npm run e2e:ci`，ci.yml 新增独立 e2e job（完整依赖 + build + 失败传 artifact）
      - 验：本机 `npm run e2e:ci` → startup 10/0、auto-update 11/0；ci.yml 新 job 语法与引用核对（`npm pkg get scripts.e2e:ci`）
- [x] 5. 回归：全量测试 + build
      - 验：`npx vitest run` → 254 文件 / 2673 条全绿；`npm run build` → ✓ built
- [x] 6. 交付：push + PR（auto-merge squash），按 Greptile 评审处理
      - 验：`gh pr checks` 绿；SWO-1 挂关联
- [x] 7. 收工：`npm run plan:status`；HANDOFF 更新
      - 验：本计划无未勾项；HANDOFF 顶部有本期条目

## 调查结论

- e2e 七条脚本真机实跑（Electron 45.2.1、真窗口、CDP）：startup-fallback 10/0、auto-update 11/0、realbook-selection-pitch 14/4、reader-features 1/10、map 2/11、mindmap-fullscreen 3/15、realbook-annotations 0/18。
- **锈蚀不是本分支的回归**：在 origin/master（d1c20040）干净 worktree 上复跑 e2e:reader 同样 1/10。五条挂红脚本的第一处脱节已记录在 issue SWO-1。
- renderer 无测试的纯逻辑模块：readerMindmapThemes / readerSelection / readerTail / realBookCaseBinding / realBookGutterFold / realBookLeafMesh / realBookReaderKeyboard / realBookRenderer / realBookStack / realBookTextureRasterizer / realBookTextureWorker / realBookViewGestures / realBookWebGLScene / referencePagination。本期先补纯函数最容易锁死的两个（尾巴净化是行为规则、弯折是几何不变量），其余随各自功能 PR 渐进补。
- .multi-agent 被跟踪 515 个文件里：evidence/ 223、test-reports/ 91、plan/ 54、archive/ 35、其余为脚本与 md 记录；clearly-junk = 日志与证据快照。

## 设计

- e2e 收绿原则：**只收本机 0 失败的脚本**，修好一条收一条，不把红的不加门槛地挂上 CI（ci.yml 注释里写明）。e2e job 独立于 test job（完整依赖含 Electron 二进制、先 build 再跑、失败时上传 .multi-agent/e2e-artifacts/）。当前不是分支保护必需检查，抬必需属于仓库设置变更（本人可改）。
- 被否：一次把五条锈蚀脚本全修好——每条都要先定位「界面/盘面漂移点」，属于独立工作单元，立 SWO-1 逐条消化；本期先让「应用能启动 + 自动追更闭环」这两条最会静默坏的链路有人盯。
- 卫生口径：untrack evidence/、test-reports/、e2e-artifacts/、archive/logs-2026-11-20 与全部 .log；plan/、HANDOFF、决策日志、dev-report 等 md 记录保留（断点协议要靠它们）。

## CI 实验补充（2026-12-09 首跑后）

- runner 上 CDP 的 HTTP 端点整体不回包（端口 LISTENING、TCP 可连、/json/list 挂起；netstat 证据在 SWO-1），本机从不复现。startup-fallback 已改为不依赖 CDP（窗口检查走进程表），在 runner 上 10/0；auto-update 因 CDP 超时移出 e2e:ci。
- e2e:ci 当前 = startup-fallback 一条。其余 GUI e2e 在 runner 上的解锁路径记在 SWO-1（首选 --remote-debugging-pipe）。
- 另：本计划与 structure-debt 计划曾被写进仓库根下误建的 xsxz/ 嵌套目录（write 工具相对路径口径），plan:status 一直没看到它们；本期一并归位到 .multi-agent/plan/。

## 断点记录（每次停下前更新）

- 状态：已完成（待 PR 合并）
- 下一步第一条命令：`gh pr checks <n>`
- 未验证项：CI e2e job 首跑（GitHub Actions 真实 runner 上 Electron 窗口行为待首跑验证；失败会传 artifact）
