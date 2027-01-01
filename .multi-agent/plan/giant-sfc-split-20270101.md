# 巨型 SFC 拆分（2027-01-01）

> 计划分层：历史归档

基线：第四批 HEAD 1c166e1（PR #83 检查中，本批叠在其上，PR 等 #83 合并后开）。
目标：行为不变的职责拆分（composables/子组件/纯函数模块），不是搬行数游戏；每文件有实质下降并写明拆出什么。

- [x] 1. Reader.vue（8146 行）拆分 → 4895 行（-39.9%），拆出 10 个 composable（见提交记录）
- [x] 2. Browse.vue（4363 行）拆分 → 2955 行（-32.3%），拆出 8 个 composable 到 browse/（见提交记录）
- [x] 3. RealBookStage.vue（4187 行）拆分 → 2940 行（-29.8%），拆出 5 个 composable（见提交记录）
- [x] 4. Library.vue（3649 行）拆分 → 2680 行（-26.6%），拆出 8 个 composable 到 libraryPage/（见提交记录）
- [x] 5. 全量验证：typecheck、lint 棘轮、format、build、全量 test、Electron e2e
- [ ] 6. 独立审查 + HANDOFF + 推送开 PR，必需检查通过后 squash 合并
