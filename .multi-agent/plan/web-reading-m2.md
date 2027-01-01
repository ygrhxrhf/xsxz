# 计划：网页阅读模式 M2（排版升级）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 方案：docs/网页阅读模式设计方案.md（M2 节）。

## 目标

网页阅读模式面板可选字体（与本地阅读器共用同一偏好）；站点 CSS 规则可以按域名覆写阅读覆层的排版变量；页边距独立成档。

## 步骤

- [x] 1. M2.1 字体选择：面板加「字体」行（宋体/黑体/等宽/霞鹜文楷），写共享 readerPrefs.fontFamily；--web-font 映射补 wenkai 栈（与 Reader.vue 同一份）
  - 验：vitest 新增契约（面板含字体行、--web-font 认 wenkai）
  - 验：`npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts` → 16 条通过（含字体契约）；`npm run typecheck` 0
- [x] 2. M2.3 页边距：WebReadingPrefs.pageMargin（narrow/normal/wide，缺省 normal），--web-pad 只作用非分栏排版；归一化走 readEnum 逐字段回退
  - 验：`npx vitest run src/main/settings.test.ts` → 58 条通过（含 pageMargin 归一化 4 断言）；`npm run build` 通过
  - 验：settings.test 新增归一化断言；契约测试覆盖面板与 CSS 变量
- [x] 3. M2.2 站点 CSS 规则作用于阅读覆层：SiteRule.readingVars（每行一条 --web-*: value，20 行 x 160 字符上限，非法行忽略），渲染层按 host 匹配后并入阅读舞台的 style 绑定
  - 验：`npx vitest run src/main/siteRules.test.ts src/renderer/pages/Browse.readingMode.ui.test.ts` → 全绿（readingVars 归一化 + 渲染层并入契约）；契约文档已补（ipc-contract / disk-schema）
  - 验：siteRules.test 新增归一化断言；契约测试覆盖并入逻辑
- [x] 4. 全量验证：typecheck 0；npm test 全绿；build 通过
  - 验：`npm run typecheck` 0；`npm test` → 238 文件 2502 条全绿；`npm run build` 通过

- [x] 5. PR 并按仓库长期授权合并
  - 验：#24 已合并（`gh pr view 24 --json state,mergeCommit` → MERGED + cedaeb99）；Greptile 首轮 3 条 finding（规则编辑丢字段 / 云同步丢字段 / 字体按钮重复）全部修复并 resolve，必需检查全绿

## 不做（显式出范围）

- 不做正文落盘、不做网页侧跨章 AI。
- 不动本地阅读器的书页/真实书籍渲染层。

## 已知边界

- 分栏模式的版心已由 contentWidth 控制，页边距只在非分栏排版生效（方案 M2.3 口径）。
- readingVars 只放行 --web- 前缀变量：覆层自己的变量集是封闭集合，不放开任意 CSS。

## 断点记录（每次停下前更新）

- 状态：已完成——#24 已合并，squash 提交 cedaeb99；Greptile 首轮 3 条 finding 全部修复并 resolve，必需检查全绿
- 下一步：M3 书架与标注闭环（方案 docs/网页阅读模式设计方案.md）；真站点手测留合并后走查
- 未验证项：真站点手测（字体切换 / 页边距档位 / 站点 readingVars 生效）
