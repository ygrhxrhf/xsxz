# 计划：AI 侧栏暖色阅读工具风格

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。

## 目标

AI 侧栏与真实书籍的深棕黑、奶油白、黄铜色视觉统一，同时保留现有问答、前情、记忆、笔记和设置功能。

## 步骤

- [x] 1. 调查 / 定位：确认 Reader.vue 中侧栏外壳、欢迎态、消息、依据、记忆、输入区和 AI 划词入口的样式与测试约束。
      - 验：`git diff -- src/renderer/pages/Reader.vue` → 仅保留本任务 AI 样式改动，不覆盖已有返回键改动
- [x] 2. 实现：只改 Reader.vue 的 AI 主题、模板和样式，不改业务逻辑、IPC 或共享类型。
      - 验：`npm run typecheck` → 退出码 0
- [x] 3. 测试：更新 aiDensity 样式契约并补充暖色变量、去紫蓝渐变和紧凑欢迎态断言。
      - 验：`npx vitest run src/renderer/pages/Reader.aiDensity.contract.test.ts src/renderer/pages/Reader.assistant.ui.test.ts src/renderer/pages/Reader.chatUi.test.ts src/renderer/pages/Reader.aiAssistant.contract.test.ts` → 4 文件 / 41 用例通过
- [x] 4. 真实界面验收：打开真实书籍 AI 侧栏，检查欢迎态、导航、输入区和消息/记忆页签并截图。
      - 验：`node .multi-agent/tmp/ai-sidebar-visual-e2e.mjs` → 退出码 0，8/8 检查通过，consoleErrors / failures 均为空数组
      - 证据：`.multi-agent/tmp/ai-sidebar-warm-reader/report.json`；已逐张查看欢迎、问答、记忆、前情、笔记、设置 6 张截图
- [x] 5. 回归门槛：`npm run typecheck`、相关 Vitest、`npm run build` 全部通过，`git diff --check` 无输出。
      - 验：typecheck 退出码 0；4 文件 / 41 用例通过；build 退出码 0；diff check 退出码 0

## 不做（显式出范围）

- 不改问答、记忆、笔记等业务逻辑与数据结构。
- 不改 src/preload/index.ts、src/shared/types.ts 和 IPC 契约。
- 不覆盖工作区已有的返回键与 Browse 相关未提交改动。
- 不创建提交，除非用户明确要求。

## 已知边界

- 侧栏始终采用暖色暗面，以匹配真实书籍；应用浅色皮肤下也保持这一定位。
- jsdom 不执行真实 CSS 渲染，样式契约只能证明源样式存在，最终观感必须用真实界面截图确认。

## 断点记录

- 状态：完成（未提交）
- 已验收：类型检查、4 文件 / 41 用例、生产构建、diff check、真实 Electron 8/8 检查及 6 张截图人工查看均通过；控制台无错误。
- 下一步第一条命令：如需提交，先逐段对账 `git diff -- src/renderer/pages/Reader.vue`，仅提取本任务改动。
- 未验证项：真实触屏、不同系统缩放比例；全仓 `plan:status` 退出 1，原因是其他计划共 5 项历史待办及 8 个未提交文件，本计划显示完成。
