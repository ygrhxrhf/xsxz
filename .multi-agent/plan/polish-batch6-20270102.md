# 计划：第六批体验与透明度打磨

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工。

## 目标

图片段 TTS 不读标记原文、CSS 3D 舞台批注锚点键盘可达、损坏 JSON 隔离有用户可见中文提示、导出跳过未就绪章节透明告知、删 proxy 死分支并给 purgeExpiredTrash 加维护闸门。

## 步骤

- [x] 1. 图片段 TTS：定位 TTS 文本来源，合法图片标记段读「图片：<图注>」/「图片」，非法标记按普通文本；覆盖经典与真实书籍/TTS 队列路径，补回归测试
      - 验：定向 vitest（tts 相关）全过；typecheck 通过
- [x] 2. RealBookStage 批注锚点 roving tabindex：整舞台一个 Tab 停靠点、方向键/Home/End 移焦、Enter/Space 激活、鼠标不变、翻页/换章焦点不丢回 body，补测试
      - 验：定向 vitest（RealBookStage/accessibility）全过；typecheck 通过
- [x] 3. 损坏 JSON 隔离用户可见提示：五类数据隔离时经现有 message/通知机制出中文提示（哪类损坏、原内容已保留、按空数据运行），同文件重复隔离不刷屏，补测试
      - 验：定向 vitest（corruptJson 及接线）全过；typecheck 通过
- [x] 4. 导出未就绪章节透明化：只导 ready 子集时返回值与 UI 文案明确告知跳过章数；全部就绪行为不变，补测试
      - 验：定向 vitest（exportBook 及 UI）全过；typecheck 通过
- [x] 5. 小收口：删 index.ts remoteSettings.proxy 死分支（契约/测试钉住同步不应用 proxy）；purgeExpiredTrash 加维护闸门，恢复/删除进行中不并发清理，补测试
      - 验：定向 vitest（sync/libraryMaintenance/trash 相关）全过；typecheck 通过
- [x] 6. 独立对抗审查：子代理攻击本批改动（TTS 坐标/段下标、焦点丢失、提示刷屏/漏报、导出计数口径、闸门死锁/自等），问题修复并复测
      - 验：审查报告落 `.multi-agent/review-batch6.md`，修复后定向测试全过
- [x] 7. 全量验证：typecheck、lint 棘轮、format:changed（FORMAT_BASE=343717a）、build、全量 test、竖排/横排长章 Electron e2e（环境允许时）
      - 验：各命令退出码 0，数字记入 HANDOFF

## 不做（显式出范围）

- 不动 `.github`、不改分支保护、不推送、不开 PR（主会话统一处理）。
- 不扩围到五项之外的新功能。

## 已知边界

- Windows 真机未验；真读屏未验。

## 断点记录（每次停下前更新）

- 状态：第 1-6 步完成并本地提交（未推送）；第 7 步除横排长章 e2e 外全过。typecheck（含 vue-tsc）0、lint 棘轮 0 error/144 warning 基线持平、FORMAT_BASE=343717a format:changed 通过（25 文件）、build 0、全量 test 311 文件 3188/3189（realBookLeafSim 1 项负载超时，单独复跑 2/2 全绿；另 1 个既有 unhandled error）、经典竖排长章 e2e 12/12。横排长章 e2e 主会话复跑 18/18 全过（2027-01-02，此前两次未跑完系环境负载超时）。审查 P3 未修项：提示重载重弹/多书合并、焦点恢复抢焦边角、onUpdated 扫描热路径（见 review-batch6.md）。
