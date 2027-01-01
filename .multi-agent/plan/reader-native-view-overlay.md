# 计划：修复切到阅读器后原生网页盖住界面

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

用户从浏览页进入书库阅读器或下载书阅读器时，原生网页视图立即隐藏，不再覆盖阅读器；返回浏览页时按当前状态恢复。

## 步骤

- [x] 1. 调查 / 定位：确认截图是原生 `WebContentsView`，根因是 `v-if + KeepAlive` 切页不会把 `active=false` 传回被缓存的 Browse。
      - 验：`git diff -- src/renderer/pages/Browse.vue`、阅读 `src/renderer/App.vue` → 页面通过 `v-if + KeepAlive` 切换，原生视图位于 Vue DOM 之外。
- [x] 2. 回归测试：先加生命周期契约并确认失败。
      - 验：`npx vitest run src/renderer/pages/Browse.ui.contract.test.ts --maxWorkers=1` → 新用例先失败；修复后相关 4 文件 27 用例通过。
- [x] 3. 实现：Browse 在 `onDeactivated` 隐藏原生视图，在 `onActivated` 按当前状态恢复。
      - 验：`npm run typecheck`、`npm run build`、`git diff --check` → 均退出 0。
- [x] 4. 真实 Electron 验证：本地章节页进入浏览页，再点“阅读”，确认原生网页目标隐藏且阅读器可见；返回浏览页恢复。
      - 验：`node .multi-agent/tmp/native-overlay-e2e.mjs` → 5/5 PASS；已查看 `02-reader.png` 与 `03-browse-restored.png`。
- [x] 5. 交付记录：用户未要求提交，保留工作区改动并更新 HANDOFF，不创建提交。
      - 验：`git status --short` → 仅本轮 2 个产品/测试文件及计划文件；`npm run plan:status` → 因历史未完成项与本轮未提交改动退出 1，已如实记录。

## 不做（显式出范围）

- 不改正文提取算法、阅读器排版或 IPC 契约。
- 不覆盖用户已有的 `Browse.vue` 卸载隐藏改动。
- 不提交其它任务的未提交文件。

## 已知边界

- 当前用户运行中的开发实例未开 CDP；真实验证使用隔离 userData 和本地夹具，不改用户书库。
- 工作区已有其它任务改动，`plan:status` 可能因全局历史计划或其它脏文件失败；如失败将如实记录，不虚勾。

## 断点记录（每次停下前更新）

- 状态：修复与验证完成，未提交（用户未要求）。
- 下一步第一条命令：如需提交，先 `git diff -- src/renderer/pages/Browse.vue src/renderer/pages/Browse.ui.contract.test.ts` 对账后仅提交这两个文件。
- 已验证：typecheck/build/diff --check；4 文件 27 用例；真实 Electron 5/5；截图已查看。
- 未验证项：无本轮阻塞项；`plan:status` 仍因历史计划与未提交工作区退出 1。
