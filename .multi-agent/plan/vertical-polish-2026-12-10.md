# 计划：经典竖排阅读打磨（2026-12-10）

> 计划分层：历史归档

## 目标

经典阅读切到竖排后，章题跟着竖排走、换方向不丢阅读位置，排版面板的口径和禁用项与竖排一致。

## 步骤

- [x] 1. 定位：用真实 Electron + CDP 量竖排版面（`.tmp-agent/scripts/vertical-classic-probe.mjs`），确认章题 `writing-mode: horizontal-tb` 在竖排流里占掉一整列高度、下方留一大片空列。
      - 验：探针输出 `title.writing=horizontal-tb`、`title` 尺寸 136×61（列宽 44 的题签应为窄列）
- [x] 2. 章题竖排：`reader.css` 里把 `.ch-title` 从「改回横排」的清单里拿出来，改成竖排列样式，边框从左缘画竖线。
      - 验：`node .tmp-agent/scripts/vertical-classic-probe.mjs` → `title.writing=vertical-rl`、`title.w=44`、`scroll.w` 2527→2461
- [x] 3. 换方向守位置：`setTextOrientation` 先在旧方向取原文锚点，切完 `nextTick` 落回。
      - 验：`node .tmp-agent/scripts/vertical-switch-probe.mjs` → 横排可见段 15–21 → 竖排 15–25 → 回横排 16–22
- [x] 4. 面板口径：竖排下「行距/列宽」改称「列距/列高」；双栏按钮禁用并说明；竖排中选屏幕翻页给出提示。
      - 验：`npx vitest run src/renderer/pages/Reader.vertical.contract.test.ts`（5 条）
- [x] 5. 回归：类型检查、Reader 全量用例、全仓用例、格式门。
      - 验：`npm run typecheck` 0；`npx vitest run src/renderer/pages/Reader` 50 文件 / 492 条通过；`npm test` 2828 通过（唯一失败 `chapterBodySessions` 是 Windows 无管理员权限建 symlink 的 EPERM，与本次无关）；`npm run format:changed` 通过
- [x] 6. 提交与交付：分支 + 提交 + PR。
      - 验：`git log --oneline -1`

## 不做（显式出范围）

- 不改真实书籍（WebGL / 平面）竖排的分页与绘制：本期只动经典连续滚动。
- 不动共享契约、preload、主进程设置字段。
- 不引入新字体或 native 依赖。

## 已知边界

- 章题现在是整列高的题签，竖线沿整列高度延伸（对应横排时整行宽的下边框）。
- 超长章题会按竖排列宽自动续到下一列，正文从题签之后开始。
- 换方向落点用「段落 + 段内偏移」锚点，允许因重排出现的细微位置差。

## 断点记录（每次停下前更新）

- 状态：完成，待评审合并
- 下一步第一条命令：`npm run plan:status`
- 未验证项：Windows 150% 缩放下题签竖线与正文列距的观感（只做了逻辑像素测量与几何断言）
