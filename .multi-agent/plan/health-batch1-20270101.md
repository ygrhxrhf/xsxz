# 计划：体检第一批——凭据与数据安全

> 计划分层：历史归档

## 目标

堵住深度体检第一批真风险：凭据不经 agent 桥/云同步外泄，下载与删除不串章不生成僵尸书，IO 错误不覆盖已下载正文，Reader 失活不抢键盘。

## 步骤

- [x] 1. 凭据面：agent 桥拒绝 ai_test 未信任 baseUrl、map.getKey 移出 agent 能力、黑名单补齐 coverGenApiKey/tencentMapKey/craftMcpUrl；代理订阅 URL 加密存储、agent 脱敏剥离、同步包不含订阅 URL 与敏感代理字段，云端写回不静默改代理
      - 验：定向 vitest（agentBridge/syncCloud/settings/proxy 相关）通过，恶意 baseUrl 不发请求，同步包与 agent 返回不含订阅 URL
- [x] 2. 下载/删除闸门：下载入口原子 reservation（含 preview/镜像/checkUpdate/retry），loadPageHtml 串行或 URL 校验；delete/restore/purge 与下载/导入/AI 互斥
      - 验：并发入口定向测试，后者被拒或排队，无僵尸目录
- [x] 3. IO 错误分类：本地 IO 错误立即停任务、中文原因、绝不写失败占位覆盖已有正文、终态必发
      - 验：故障注入定向测试，正文保留且收到 error 终态
- [x] 4. Reader 小修：键盘/Esc active 门控；WebGL 图片缓存键加 bookId 并有界；批注 reload 与全书搜索竞态守卫
      - 验：定向 vitest 通过，失活按键不换章
- [x] 7. 独立审查修复：settings_set 两步绕过、删除/还原/清空维护锁、删除与 AI/导入原子占位、图片缓存钉住当前窗口、订阅迁移坏密文重加密
      - 验：typecheck + 定向 vitest 9 文件 174 项 + library 回收站子集 7 项通过，本地小步提交未推送
- [x] 5. 全量验证：typecheck、lint、format:changed、build、全量 test、相关 Electron e2e
      - 验：命令输出记录在 HANDOFF
- [ ] 6. 独立审查 + HANDOFF 更新 + 提交推送开 PR，必需检查通过后 squash 合并
      - 验：PR 链接与合并提交

## 不做（显式出范围）

- 体检第二、三批（坏书隔离备份、设置串行化、vue-tsc、e2e 抬必需等）本轮不做。
- 不改分支保护必需检查清单。

## 已知边界

- Windows 真机未验证；订阅 URL 加密需兼容旧明文设置迁移。
