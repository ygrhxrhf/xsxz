# 开发报告：经典模式差距 P4.5——微信读书风格外观包

日期：2026-12-02　分支：`capy/p45` → master　状态：已实现待 PR

## 现状修正（对计划条目的落地口径）

计划写「chrome 结构重排（顶部极简栏、底部图标栏、细进度线、深色选区工具条）」。读现状后发现经典模式已有其中三件：深色圆角选区工具条（`.reader-wrap.is-classic .sel-bar`，注释即「微信读书式深色圆角胶囊」）、底部细进度条（`reader-progress-track`，全书/章双行、可拖动跳章）、微信读书蓝 accent。重排 DOM 会波及数十个按文本断言的契约测试与 E2E。因此本阶段按「主题即外观包」实现：DOM 不动，外观由主题驱动，差异集中在 chrome 色板与排版观感。

## 契约补丁（协调者通道，已记录）

- `src/shared/types.ts`：`ReaderTheme` 扩为 `'paper' | 'sepia' | 'gray' | 'night' | 'weread-light' | 'weread-night'`。
- `src/main/settings.ts`：`READER_THEMES` 白名单同步（非法值照旧回退）。
- `src/shared/readerTheme.ts`：新增两行色表——
  - `weread-light`: paper `#FAFBFC` / text `#3D4348` / outer `#ECEEF0`（冷灰白：红分量 ≤ 蓝分量，与暖黄系区分）；
  - `weread-night`: paper `#16181A` / text `#A9AEB4` / outer `#0F1112`（深灰底 + 弱化正文灰）。
  - 两主题正文对比度均 ≥ 4.5:1（单测锁定）。
- `docs/disk-schema.md`：theme 枚举同步。
- `Record<ReaderTheme, …>` 的类型约束保证两界（本地阅读器 / 网页阅读模式）不可能漏配新键。

## 主题接线（Reader.vue）

- `isWeread`（weread-light 或 weread-night）、`isDarkReadingTheme`（night 或 weread-night）两个 computed。
- `reader-wrap` 挂 `is-weread`；`is-night` 改绑 `isDarkReadingTheme`——weread-night 直接复用整套夜间 chrome（顶栏文字、底栏面板、选区工具条深色胶囊），不另写一套。
- 系统深色联动：appSkin 变 dark 时 `paper→night`、`weread-light→weread-night`（外观包家族内切换）。
- 日/夜切换按钮与 `toggleClassicNightTheme` 认 `isDarkReadingTheme`；weread-light 切夜进入 weread-night，普通浅色切夜仍是 night；`lastLightTheme` 恢复语义不变。

## chrome 差异（reader.css，`is-weread` 段）

- 主题色板：weread 自有 `--classic-*` 变量（rail 白底 `#ffffff`、fg `#3D4348`、accent `#3B74F0`；夜间 rail `#232528`、fg `#B9BEC4`、accent `#5C8BF5`，带细阴影弱化）。
- 顶栏极简化：`.reader-toolbar.is-classic` 收窄到 48px、去底边线与毛玻璃。
- 底部图标栏：`.bottom-button-text { display: none }`，文字标签弱化成纯图标（限定 `.reader-bottombar.is-classic`，不波及真实书籍底栏）。
- 正文观感：去卡片化——`.reader-wrap.is-weread.is-classic .reader-content` 去边框圆角阴影、宽页边距 `clamp(48px, 8vw, 120px)`（4 类选择器压过 is-classic 卡片规则）。
- 主题色板 UI：两处 swatch 列表（经典抽屉、真实书籍抽屉）加「微信白 / 微信夜」按钮与色块。
- 不另加底部细进度线元素：复用既有 `reader-progress-track`（填充色已经走 `--classic-accent`）。

## 范围声明

字号 / 行距 / 段距保持用户既有偏好，不强改存储值；「微信读书口径」落在版心观感（去卡片化 + 宽边距 + 居中，版心本就 `margin: 0 auto`）。

## 测试与验证

- 新增 `src/renderer/pages/readerTheme.test.ts` 3 条：色表对每个 ReaderTheme 键完整且格式合法、全主题正文对比度 ≥4.5、外观包色性断言（浅色冷灰白、夜间比标准夜更暗）。
- `Reader.visual.contract.test.ts` 新增 1 条：is-weread / is-night 并轨绑定、切换函数外观包分支、色板档位、chrome 差异规则存在、不为进度线另加元素。
- `src/main/settings.test.ts` 新增 1 条：weread 两值归一化通过、非法 `weread` 回退 paper。
- `npm run typecheck` 0；全量 `npx vitest run` 244 文件 / 2610 条全绿；`npm run build` 0。

## 未验证项 / 风险

- Electron 真机截图（浅/夜两态与微信读书对照）未做，随 P1/P2/P4 累积手测一并验。
- weread 主题下双栏（`is-classic-double`）共用宽边距观感，未单独调优。
- weread-night 挂 is-night 后，若未来有「夜间 chrome 但非夜间纸色」的组合需求，需要把 is-night 拆成语义类。
