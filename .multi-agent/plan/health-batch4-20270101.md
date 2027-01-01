# 体检第四批：隔离与代理收尾（2027-01-01）

> 计划分层：历史归档

基线：第三批 HEAD `bc08d4a`（PR #82 已合并；本地树含未推送的 .github 配置，推送时分离）。
依据：体检报告剩余 P2 + 第三批审查顺带发现。

- [x] 1. 腾讯地图远程脚本隔离：不进主渲染进程（独立视图/iframe sandbox/本地化），CSP 不放宽，window.api 不暴露
- [x] 2. 外部请求统一走 session 代理（net.fetch / session.fetch），HTTP 端点带 token 警告
- [x] 3. sing-box 内核下载完整性校验（哈希/签名），节点凭据配置崩溃残留清理，订阅 insecure 提示
- [x] 4. WebGL wheel 双处理修复（舞台与父层只处理一次）
- [x] 5. spbf-* 协议 CORS 收紧（去 ACAO:*），站点规则 credentialed POST 与同源校验加强
- [x] 6. 全量验证：typecheck、lint 棘轮、format、build、全量 test、Electron e2e
- [ ] 7. 独立审查 + HANDOFF + 推送开 PR（.github 分离），必需检查通过后 squash 合并

边界：巨型 SFC 拆分、契约测试大迁移、plan 状态分层不在本批。
