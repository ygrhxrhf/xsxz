# 计划：真实书籍透墨强度可调（上一页字影修复）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

真实书籍（WebGL）阅读时，上一页的文字不再以清晰可读的淡影常驻在左页上；透墨强度做成阅读外观面板里的「透墨」选项（关 / 淡 / 强，默认淡 = 0.05），本机记忆。

## 背景

`realBookPaperMaterial.ts` 的纸材质按 `uShowThrough`（默认 0.16）把叶子另一面的墨迹乘进当前面（模拟纸张透印）。左页是叶背面 → 透出的是上一页（奇数页）的字影，用户反馈读成「上一页的阴影」。DOM 阶段同款效果曾压到 0.08（`e0e6d6c`）。

## 步骤

- [x] 1. 定位与验证机制：确认 uniform 链路 material → LeafMesh → BookModel → scene → stage → Reader
      - 验：`grep -n "uShowThrough" src/renderer/pages/*.ts` → 命中 material/BookModel；`node scripts/plan-status.mjs` 前置调查无改动
- [x] 2. 实现：默认值 0.16 → 0.05；BookModel.setShowThrough / scene.setInkShowThrough；RealBookWebGLStage、RealBookStage prop `showThrough`；realBookLook 持久化；Reader 面板「透墨」行
      - 文件白名单：`src/renderer/pages/realBookPaperMaterial.ts`、`realBookBookModel.ts`、`realBookWebGLScene.ts`、`RealBookWebGLStage.vue`、`RealBookStage.vue`、`realBookLook.ts`、`Reader.vue`
      - 验：`npm run typecheck` → 退出码 0（2026-11-29 实跑）
- [x] 3. 测试：透墨默认值 + realBookLook 读写回退 + BookModel 落叶写入 + 接线契约用例
      - 验：`npx vitest run src/renderer/pages/realBookPaperMaterial.test.ts src/renderer/pages/realBookLook.test.ts src/renderer/pages/realBookBookModel.test.ts src/renderer/pages/Reader.showThrough.contract.test.ts` → 13 用例全绿（2026-11-29 实跑）；src/renderer/pages 全量 93 文件 825 用例全绿
- [x] 4. 提交：`fix(reader): 真实书籍透墨强度可调，默认压到 0.05`
      - 验：`git log --oneline -1` → `7fa6a12`（2026-11-29 实跑）
- [x] 5. 交付：PR（auto-merge --squash），正文附机制说明
      - 验：ygrhxrhf/xsxz#20 已开、`gh pr merge 20 --auto --squash` 已挂（2026-11-29 实跑）；必需检查全绿后自动落地

## 不做（显式出范围）

- DOM（CSS 3D）阶段的透墨值（`flipBackContentOpacity` / 0.08 那条路径）不动。
- 不做连续滑杆，只做三档按钮（关 0 / 淡 0.05 / 强 0.16），与面板既有交互一致。

## 已知边界

- 透墨是「纸的背面透出这张纸正面」的拟真：左页透上一页、右页透下一张的左页，方向性由叶绑定决定，属预期行为。
- 样书（每页版式相同）里背影恰好藏在正文正下方，验证需用版式互异的真实书或断言 uniform 数值。

## 断点记录（每次停下前更新）

- 状态：收工（PR #20 auto-merge 已挂，等检查）
- 下一步第一条命令：无（等 CI/Greptile）
- 未验证项：真实书手测（透墨=关/淡 的观感，需用户实测）
