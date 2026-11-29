# 合并 origin/master（2026-11-30）

## 持久目标
在不丢失本地已提交与未提交功能的前提下，将 GitHub origin/master 合入本地 master；不推送。

- [ ] 备份现有 HEAD 和全部非忽略的本地改动。
  - 验：`git show-ref`、`git log -1` → 备份分支存在，WIP 快照可恢复。
- [ ] 合并远端，逐项处理冲突保留双方已有功能。
  - 验：`git merge-base --is-ancestor origin/master HEAD`、`git diff --check` → 退出码 0。
- [ ] 运行类型检查、测试、构建并记录真实结果。
  - 验：`npm.cmd run typecheck`、`npm.cmd test`、`npm.cmd run build` → 记录退出码及失败边界，不伪称全绿。
- [ ] 更新 HANDOFF 和合并报告、提交收尾并检查工作区。
  - 验：`git status --porcelain`、`npm.cmd run plan:status` → 记录真实结果；不篡改其他任务未完成项。

## 约束
已有工作包括导图情节大纲、经典分页统一、真实书籍工具栏与帧循环等，先快照再合并；禁止整文件选 ours/theirs 丢功能，禁止 reset --hard。
