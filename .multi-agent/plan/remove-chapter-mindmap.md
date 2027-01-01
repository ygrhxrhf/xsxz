# 章节导图移除任务：已取消并撤回

> 计划分层：历史归档

用户在实施期间明确改为“不要删除了，还是保留，甚至优化功能”。此前删除方案终止，禁止继续按删除计划执行。

## 恢复结果
- [x] 导图专属模块、测试、E2E脚本按删除前备份恢复，包含当时未提交的缩放/全屏优化。
- [x] IPC、preload、能力目录、缓存函数、AI task、文档和 npm 命令恢复；检查 git status 不再有本任务造成的删除。
- [x] Reader.vue 仅反向恢复本任务片段：导图 Tab/状态/模板、mindmapFullscreen ref、关闭抽屉清状态、@fullscreen 接线、Esc 处理与样式。保留另一会话真实书籍工具栏修改。
- [x] 本任务新增 Reader.catalog.ui.test.ts 删除；Reader.visual.contract.test.ts 只撤销本任务两条变更，保留工具栏断言。
- [x] `npm run typecheck` 通过，日志 `.multi-agent/mindmap-restored-typecheck.log`。
- [x] 导图5文件52用例通过，日志 `.multi-agent/mindmap-restored-tests.log`。原 Reader.mindmap.ui.test.ts 更新目录选择器以兼容新的工具栏。

恢复后重新构建已通过（`.multi-agent/mindmap-restored-build.log`）；后续剧情优化记录见 `mindmap-plot-outline.md`。未调用付费AI、未删除书库数据、未提交/推送。备份后缀改为 .bak，避免被 Vitest 误收集。

先前 remove-chapter-mindmap-* 日志均为已取消删除方案的中间态，不得当作最终保留版本的验证。

## 接续
后续优化方向待用户选择：小说剧情梳理与原文定位 / 跨章回顾 / 画布交互。Reader.vue 写权已交回真实书籍工具栏会话；优化该文件前需要再次协调，不能并行写。
