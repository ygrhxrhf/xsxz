# 计划：网页阅读模式 M3（书架与标注闭环）

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 方案：docs/网页阅读模式设计方案.md（M3 节，§6 已拍板标注进备份）。

## 目标

读完最后一章能知道书架里还有没有没读的章；丢失的划线能看、能手动归位、能整体导出；网页标注随书库备份走。

## 步骤

- [x] 1. M3.1 书架新章提示：书架角标（Library.vue）已存在；补阅读覆层侧——
  读完最后一章（翻章到头 / 连读激活末章且无下一章）时查书架目录，
  当前章之后还有章就提示「还有 N 章没读」，每次阅读会话只提示一次；不在书架的书保持安静
  - 验：Browse.readingMode.ui.test 新增契约（提示函数 + 两个触发点 + 单次守卫）
- [x] 2. M3.2a 丢失划线处置：标记抽屉给丢失划线「未定位」徽标与摘录展示，
  提供「重新定位」入口——进入归位模式后下一次正文选区即可把旧标注归到新位置（updateWebAnnotation 的 start/end patch 已支持）
  - 验：Browse.readingMode.ui.test 新增契约（徽标 / 归位模式 / 选区归位）
  - 证据：bcbbcfaa；npx vitest run src/renderer/pages/Browse.readingMode.ui.test.ts → 21 passed（含 relocate lost highlight 用例）
- [x] 3. M3.2b 导出全部网页标注：主进程 webAnnotations.exportAll 落 Markdown 到所选目录
  （复用 dialog.openDirectory + library.export 的既有模式），标记抽屉加入口
  - 验：webAnnotations.test 新增导出断言；契约测试覆盖抽屉入口
  - 证据：5e2c6b10；npm run typecheck 0；npx vitest run src/main/webAnnotations.test.ts src/renderer/pages/Browse.readingMode.ui.test.ts → 29 passed
- [x] 4. M3.3 网页标注进书库备份：web-annotations.json 迁到书库根目录（旧 userData 文件一次性迁移），
  备份/恢复零改动即覆盖；disk-schema 补路径、迁移与恢复语义
  - 验：webAnnotations.test 迁移断言；disk-schema 更新
  - 证据：9b8b6d21；npx vitest run src/main/webAnnotations.test.ts src/main/backup.test.ts → 26 passed（含迁移 / 保留旧文件 / 备份恢复覆盖用例）
- [x] 5. 全量验证：typecheck 0；npm test 全绿；build 通过
  - 验：命令输出
  - 证据：npm run typecheck 0；npm test 238 文件 2511 条全绿（含 a0b38505 补的能力清单契约）；npm run build 成功
- [x] 6. PR 并按仓库长期授权合并
  - 验：PR 链接
  - 证据：capy#26 squash 为 53ae5ee3 合上 master（必需检查全绿、Greptile 无未解决 finding 后自动合并）
  - 证据：capy#26 squash 为 53ae5ee3 合上 master（必需检查全绿、Greptile 无未解决 finding 后自动合并）

## 不做（显式出范围）

- 不做正文落盘、不做网页侧跨章 AI。
- 网页书架本身不进备份（书架是目录快照，重开站点即可重建；拍板只覆盖标注）。

## 已知边界

- 书架「有新章」判定只看书架目录快照里当前章之后还有没有章，不主动打站点。
- 划线归位依赖读者重新选中文本；换域名改版后旧地址的标注无法自动迁移。

## 断点记录（每次停下前更新）

- 状态：M3.1–M3.3 全部提交，全量验证通过，待开 PR
- 下一步第一条命令：无
- 未验证项：6（PR 与合并）
