# 计划：书库页视觉重设计

> 计划分层：历史归档

## 目标

书库页（`src/renderer/pages/Library.vue`）样式与设计大幅升级：竖排书封卡片（封面朝前、书脊质感、印章状态签）、氛围光页头、精致工具栏与书立排；全部功能（搜索/筛选/排序/密度/标签/最近在读/卡片操作/网页书架/各弹层）保持不变。

## 步骤

- [x] 1. 调查现状：通读 Library.vue 模板与样式、styles.css 共享骨架、契约测试范围
      - 验：`grep -c "class=" src/renderer/pages/Library.vue` → 模板元素清单在改动前已梳理
- [x] 2. 实现：重写 Library.vue 的 `<template>` 书卡 / 书架网格 / 书立排 / 工具栏 / 空态与整个 `<style>`；脚本仅允许微调（无用导入清理）
      - 验：`npm run typecheck` → 0 错误
- [x] 3. 构建 + 测试：`npm run build` 与 `npx vitest run src/renderer/visualShell.contract.test.ts` 通过
      - 验：`npm run build` → 退出码 0；vitest → 通过
- [x] 4. 视觉验证：Electron 启动书库页截图（浅色 + 深色），确认新设计渲染、无布局破坏
      - 验：截图文件存在且经检查
- [x] 5. 提交 + PR：`git commit` → `pr_create` → `gh pr merge --auto --squash`
      - 验：`git log --oneline -1`；PR 链接

## 不做

- 不改 `src/shared/types.ts`、`docs/*`、`styles.css`、`App.vue`、其他页面
- 不改任何功能逻辑（事件、API 调用、状态管理）

## 断点记录

- 状态：完成（PR #33 已开并挂 auto-merge squash；build/typecheck/vitest/截图全过）
