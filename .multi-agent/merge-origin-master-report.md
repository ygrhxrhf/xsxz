# origin/master 本地合并报告

远端 `ae10180` 已合入本地 master，合并提交 `1b3e993`。未推送 GitHub。

## 恢复点

- 原 HEAD：`73695c0`，分支 `backup/pre-merge-20261130`。
- 包含全部原有非忽略修改与未跟踪文件的 WIP：`14b6748`，分支 `backup/local-wip-20261130`。
- 初始 `git merge --no-commit --no-ff origin/master` 产生 39 个冲突文件，已逐项处理。
- 编辑器留下的一份旧冲突临时文件已保存在忽略目录 `.multi-agent/tmp/merge-origin-master/Reader.conflict-editor-backup.TMP`，没有加入提交或删除。

## 合并结果

- Crafty/MCP 接入远端后续迁移：本地站点与令牌、推送/拉取共享凭据、只读工具白名单、SDK 懒加载与会话失效保护；保留 IMA。旧云端 Craft 的加密字段仍兼容存储，界面按远端方案改为 Crafty。
- 导图保留本地剧情来源、双面布局、主题、细节层级与可读缩放；补入远端的全屏焦点圈定、按钮归焦及卸载状态归还。统一使用 fullscreen 事件。
- 阅读器保留经典滚动/实际分页统一、真实书籍工具栏和面板互斥；接入目录虚拟滚动、末章完成上报、聊天底部跟随、Crafty 状态与透墨强度（位于新版外观→纸面）。
- 人物图谱保留列表、完整图、多环布局、显式聚焦、光影补间，接入按章关系演化、身份揭晓、势力分组、最短关系链。揭晓前列表/详情/下拉也隐藏真名；测试同时覆盖双方功能。具体见 `graph-merge-report.md`。
- 书库与聊天历史采用远端更完整的上下文/思考链回放、缓存与并发读取优化；地图路由兼容自定义视觉端点、本机探测与聊天视觉回退。
- 远端页面懒加载与本地暂停渲染合并时，补齐 KeepAlive 失活的显式自动滚屏暂停、WebGL 及命中帧暂停/恢复；新增真实挂载回归，验证切回不重建实例。
- 清理自动合并产生的重复事件测试桩、重复变量/图标。测试配置排除 `third_party/**`：该目录是不完整的上游参考摘录，使用 node:test，缺少原项目资源，不能作为 Vitest 测试收集；项目 src 测试全部保留。

## 验证

- `npm.cmd run typecheck`：退出 0。
- `npm.cmd run build`：退出 0，主进程、preload 与 renderer 均构建成功；保留现有 chunk 大小与 proxy 静/动态导入提示。
- 最终 `npm.cmd test -- --maxWorkers=4`：退出 0，**240 个文件 / 2554 项用例通过**。
- 此前 `npx.cmd vitest run src --maxWorkers=4`：240 文件 / 2552 项通过；随后新增两条 KeepAlive 集成回归，定向 29/29 通过，最终全量已包含这两条。
- 主进程/共享模块整组：134 文件 / 1604 用例通过。
- `git diff --cached --check`：退出 0；`git merge-base --is-ancestor origin/master HEAD`：退出 0；合并提交后 `git status --short` 为空。
- 日志位于 `.multi-agent/tmp/merge-origin-master/`（忽略目录）：`final-tests.log`、`final-tests.err.log`、`final-tests.exit`、`typecheck.log`、`build.log`。

## 自检边界

`npm.cmd run plan:status` 在本次计划更新前报告 7 项待处理，其中本次计划 3 项随后按以上证据收口。仍有 **4 项历史待办**：`character-graph-r2.md` 的提交/HANDOFF 项 1 条、`startup-catalog-perf.md` 的懒加载项 3 条；本次不擅自勾掉旧计划，仓库级 plan:status 因此不能判全绿。收尾文档提交后须再确认实际输出与工作区。

未运行本次合并后的真实 Electron 端到端或视觉验收，未调用付费 AI、未推送或发布。人物普通档案缺少逐章版本时不能重放历史，仅 reveal 字段控制身份揭晓；这是现有契约边界。
