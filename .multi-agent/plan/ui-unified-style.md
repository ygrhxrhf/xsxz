# 计划：统一 UI 视觉层（橄榄 + 黄铜，网格与光晕）

> 规则：勾选必须有命令证据。

## 目标

书库 / 设置 / 浏览 / 阅读共用一套更丰富的视觉语言：橄榄绿负责交互，黄铜（与阅读器 AI 侧栏同源）作第二强调色，点阵画布 + 光晕 + 折角/刻度作装饰层。不改业务逻辑、IPC、类型。

## 步骤

- [x] 1. 基线截图：真实 Electron 逐页截图。
      - 验：`node .multi-agent/tmp/ui-tour.mjs before` → 8 张图
- [x] 2. 全局视觉层：styles.css 新增黄铜/光晕/点阵 token（浅深两套）、画布背景、导航轨刻度、`.ui-hero/.ui-kicker/.ui-stats/.ui-panel/.ui-section-title`。
      - 验：`npx vitest run src/renderer/visualShell.contract.test.ts` → 6 passed
- [x] 3. 书库：页头 hero + 数据条（藏书/在读/已存章节）、工具栏面板、卡片黄铜 hover、进度条渐变。
- [x] 4. 设置：hero 页头、侧栏分类面板 + 序号、卡片标题标记 + 折角。
- [x] 5. 回归：typecheck 0；`npx vitest run src/renderer` → 104 文件 / 948 用例通过。
- [x] 6. 真实界面验收：浅/深皮肤书库、设置、浏览截图已逐张查看（`.multi-agent/tmp/ui-tour/after3/`）。
- [ ] 7. 后续：浏览页侧栏卡片、阅读器外框与工具条套用 `.ui-panel` / 黄铜点缀；空态/弹窗统一。

## 已知边界

- ui-tour 里切深色必须点设置页「切换到深色」；直接改 body.dataset.skin 不会让 Naive UI 换主题（会误导截图）。
- 未验证真实触屏、非 100% 缩放。
