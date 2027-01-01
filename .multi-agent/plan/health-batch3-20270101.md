# 体检第三批：门禁与体验（2027-01-01）

> 计划分层：历史归档

基线：第二批 HEAD `ec9a196`（PR #81 已合并，树与 master 一致）。
依据：体检报告第三批。分支保护必需检查变更需所有者决定，本批不擅自改，只加 CI job 与本地门禁。

- [x] 1. vue-tsc 进 typecheck：.vue 文件类型检查，修存量错误或合理收口（typescript 降 ^5.9 + vue-tsc，target ES2022，43 个存量错误全修）
- [x] 2. Windows pack 冒烟 CI job + lint 警告棘轮（警告数只降不升）
- [x] 3. 供应链：Dependabot 配置、未声明传递依赖显式声明、许可文件进包
- [x] 4. 经典模式滚动 capture 延迟/节流，不在 scroll 同步跑重活（schedule 只登记脏标记，停稳 250ms 防抖 capture；bodyHash 单条缓存；visibleReadEnd 二分；切章/关书/失活/visibilitychange/换渲染层/换方向 flush，上下文键防串章）
- [x] 5. 经典竖排超长章窗口化（复用横排 240 段窗口：占位撑宽、阅读轴迁窗补偿、锚点/搜索/批注走 waitForParagraph；新增经典竖排长章 e2e）
- [x] 6. 安全小项：远程视图窗口打开/导航守卫、站点规则正则复杂度防护
- [x] 7. 全量验证：typecheck（含 vue-tsc）、lint、format、build、全量 test、Electron e2e
- [ ] 8. 独立审查 + HANDOFF + 推送开 PR，必需检查通过后 squash 合并

边界：地图隔离、代理统一 net.fetch、巨型 SFC 拆分、契约测试大迁移不在本批，记 HANDOFF；e2e 抬必需检查需所有者改分支保护。
