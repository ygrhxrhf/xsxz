# 计划：修复阅读器左上角返回按钮无响应

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

左上角返回按钮在真实书籍/书页阅读界面点击后能稳定返回书库。

## 步骤

- [x] 1. 调查 / 定位：复现点击路径，确认是事件未触发、事件被拦截，还是页面状态未切换。
      - 验：修复前真实 Electron/CDP 探针显示命中返回键 SVG，但只收到可信 `mousedown`，按钮在 `mouseup/click` 前被卸载。
- [x] 2. 设计：在焦点事件源做最小修复，不改变阅读与翻页手势。
      - 验：返回键获得焦点时不展开工具条，避免按钮在按下与抬起之间被卸载。
- [x] 3. 实现：只改阅读器焦点处理与必要回归测试。
      - 验：`npm.cmd run typecheck` 退出 0。
- [x] 4. 测试：覆盖返回按钮聚焦后保持可点击，以及真实 Electron 点击回到书库。
      - 验：`npx.cmd vitest run src/renderer/pages/Reader.realBook.ui.test.ts --maxWorkers=1` → 39 passed；修复后真实探针收到完整可信 `mousedown/mouseup/click`，`reader=false`、`appReader=false`、`library=true`。
- [x] 5. 提交：用户未要求提交，本项不执行，保留工作区改动。
      - 验：`git status --short` 显示本任务 Reader 两文件及开工前已有 Browse 改动、原生视图计划。
- [x] 6. 审查：检查 diff，确认没有越界修改或手势回归。
      - 验：`git diff --check` 退出 0；差异仅包含 Reader 焦点白名单与两条回归测试。
- [x] 7. 交付物：在回复中说明根因、修复与验证结果。
      - 验：最终回复包含实测证据与未验证边界。

## 不做（显式出范围）

- 不提交、不推送、不打安装包。
- 不修改开工前已有的 Browse.vue 等无关改动。
- 不重构阅读器整体导航或翻页逻辑。

## 已知边界

- 工作区开工时已有未提交改动，`npm run plan:status` 可能因既有脏状态失败。
- 不调用付费 AI，不修改用户书库。

## 断点记录（每次停下前更新）

- 状态：修复与定向验证完成，未提交。
- 根因：按钮聚焦触发阅读器 `focusin` 工具条展开，返回键的 `v-if`/`back-visible` 在 `mouseup` 前将其卸载。
- 修复：`Reader.vue` 的焦点处理跳过 `.real-book-back` 与 `.reader-float-back`，保持按下/抬起之间按钮不消失。
- 验证：真实 Electron/CDP 修复前只收到 `mousedown`；修复后完整收到可信 `mousedown → mouseup → click`，并从阅读器返回书库。39 项定向测试、typecheck、build、diff --check 均通过。
- 未验证项：真实触屏设备；经典悬浮返回键仅覆盖组件回归，未单独跑真实窗口点击。
- 下一步第一条命令：如需提交，先核对 `git diff -- src/renderer/pages/Reader.vue src/renderer/pages/Reader.realBook.ui.test.ts`，仅提交这两个文件。
