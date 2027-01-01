# 真实书籍右订竖排：集成验收

> 计划分层：历史归档

目标：在真实阅读器的外观／排版选择竖排，实际排版、绘制、选区和物理页序共用一份页几何，保留横排以及无 WebGL 的竖排平面显示。各个并行实现只在隔离目录写入，由协调者合入；现有工作树改动保留，不提交、不推送。

- [x] 独立设置、产品入口、分页和同页表平面接线。`npm run typecheck`、读者设置测试和 `npm run build` 通过。
- [x] 合入纸面附件、纹理、物理翻页、选区。相关 Vitest（单 worker）和 `git diff --check` 通过。
- [x] 实际运行 Reader。Linux Electron 45.2.1＋SwiftShader：横排基线 5 项、集成 14 项通过；纸面、方向、复制、批注、经典切换和降级都有实测。复验命令及图证见项目 `工作资料/竖排集成/smoke/report.md`。
- [x] 更新 HANDOFF；阅读器、真实书籍、设置相关 Vitest 66 文件、496 条通过。`npm run plan:status` 已执行，其他计划及未提交文件仍列待处理。
- [ ] Windows 原生字形和 GPU、超长书内存与翻页延迟专项验证。原始矩阵见 [总计划](realbook-vertical.md)。
