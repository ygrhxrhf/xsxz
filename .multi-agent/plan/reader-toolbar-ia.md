# 计划：经典 / 书页模式工具栏信息架构收敛

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

经典与书页模式的工具入口按统一骨架重排：顶栏只留语境与系统项，阅读工具全在底栏（经典为右侧竖栏），「字体」面板改为分组「排版」面板；真实书籍已定稿的底栏图标带不动。

## 步骤

- [x] 1. 调查 / 定位：摸清三模式 chrome 现状与「乱」的根因（顶栏混三类入口、字体面板 20 项平铺、快捷键按钮视觉隐藏、日/夜双入口行为不一致）
      - 验：对话内对比图 + 本文件「现状诊断」节
- [x] 2. 设计：统一骨架 + 分组面板，用户已确认（真实书籍底栏不动）
      - 验：用户消息「其他阅读模式的工具栏也需要好好规划一下…其他的按你说的来」
- [x] 3. 实现：`src/renderer/pages/Reader.vue`（模板 + 样式，不动 preload/types）
      - 顶栏：撤 搜索/标记/地图/朗读/AI/设置/浏览/快捷键，删两枚死代码按钮（`!isRealBook` 模板里的 `v-if="isRealBook"`），留 书名/章节名/后台胶囊/下载进度/沉浸/书架
      - 底栏骨架：目录 进度 背景 排版 批注 ‖ 搜索 标记 ‖ AI 朗读 更多 ‖（经典）日/夜
      - 经典竖栏放不下单双栏/滚翻两个快切（11 颗按钮已到高度上限），移入「排版」面板的「界面」组，与面板真源合一
      - 「更多」面板推广到三模式共用（平放仅真实书籍），快捷键入口 = 更多 → 快捷键 + `?` 键
      - 「字体」面板改名「排版」，分组：界面 / 文字 / 滚屏 / 显示 / 划线 / 恢复默认
      - 验：`npm run typecheck`
- [x] 4. 测试：更新按 aria-label / 面板文案定位的契约与 UI 测试
      - Reader.accessibility.contract.test.ts（入口清单、快捷键焦点用例改 `?` 键）
      - Reader.bookView.ui.test.ts（openFontPanel 助手认「排版」）
      - Reader.mapEntry.ui.test.ts（地图入口改走「更多」）
      - Reader.realBook.ui.test.ts（更多面板文案「字体 / 排版」→「排版」）
      - 验：`npx vitest run src/renderer/pages/Reader.accessibility.contract.test.ts src/renderer/pages/Reader.bookView.ui.test.ts src/renderer/pages/Reader.mapEntry.ui.test.ts src/renderer/pages/Reader.realBook.ui.test.ts`
- [x] 5. 提交：`refactor(reader): 经典/书页工具栏统一信息架构`
      - 验：`git log --oneline -1` → `e01a412`
- [x] 6. 全量验证：typecheck + 全量单测 + build
      - 验：`npm run typecheck && npm run test && npm run build`（或 setup 命令 test）
- [x] 7. 交付物：PR（含手测步骤），PR 挂 auto-merge 前先过 Greptile 无未解决 finding 的门槛
      - 验：已交付并合并为 #21（master 上的 b96b56b1），HANDOFF.md 有对应记录
      - 验：PR 链接

## 不做（显式出范围）

- 真实书籍底栏图标带与其专属面板项（书桌/衬纸/透墨/视角/渲染层/连排）一律不动
- 不改 `src/preload/index.ts`、`src/shared/types.ts`（`?` 键走 Reader 本地分支，不加 ReaderKeyAction）
- 不动划词工具条、AI 助手抽屉、进度滑条的结构

## 已知边界

- 经典竖栏 11 颗按钮在矮窗口靠 wrap 折成两列兜底，未逐档验证窗口高度
- 「朗读」面板仍锚定顶栏右上（与真实书籍行为一致），未挪到栏边

## 断点记录（每次停下前更新）

- 状态：待提交 PR
- 下一步第一条命令：git log --oneline -1 复核提交
- 未验证项：Electron 界面未点开走查（矮窗口下经典竖栏 wrap 折列仅靠样式兜底）
