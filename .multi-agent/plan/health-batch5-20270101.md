# 体检第五批：工程债与体验收尾（2027-01-01）

> 计划分层：历史归档

基线：拆分 HEAD 7a57796（PR #84 已合并）。
依据：体检报告剩余 P2/P3。

- [x] 1. plan:status 分层：历史未完成项归档/标注，当前任务状态可读（不再永久红）
- [x] 2. 契约测试行为化切片：挑高价值源码文本断言改行为测试（IPC 契约优先），不降覆盖
  - preload 侧已行为化（mock electron 真导入、逐方法调用枚举 190 invoke + 19 on*）；主进程 handler/推送仍扫源码，原因与覆盖对照见 HANDOFF 第五批第 2 步
- [x] 3. 无障碍：WebGL aria 与批注按钮焦点、经典模式 Tab 停靠点收敛
- [x] 4. RealBook 连排预载字节预算 + ResizeObserver 防抖
- [x] 5. 经典模式图片标记渲染（不再显示字面标记文本）
- [x] 6. 全量验证：typecheck、lint 棘轮、format、build、全量 test、Electron e2e
- [ ] 7. 独立审查 + HANDOFF + 推送开 PR，必需检查通过后 squash 合并
