# 独立对抗审查：连排陈旧锚点守卫（2027-01-02）

审查者：独立子代理（只看 diff）。结论：P1×3、P2×5、P3×3。

## 已修复

- P1 落位锚点永不等于当前章时永久抑制（空章/未下载/用户落位前已翻走）：守卫抑制加 30 秒落位窗口上限，超时放行，currentChapter 不再可能被永久冻结。
- P2 anchorRoutedId 残留：外部换章时清除旧路由令牌。
- P2 canRoute 失同步 fail-open：改 fail-safe，pending 非空一律抑制到落位或超时。
- P3 ratio=NaN 落章末：continuousRestoreAnchor 对非有限 ratio 返回 null。
- 补测试：超时放行、令牌失效、失同步抑制、NaN。

## 未修及理由

- P1 ABA 在途回报提前解除：Vue emit 同步派发，锚点回报无异步队列；换章前发出的锚点在换章前已被消费。快速 c2→c5→c2 时旧 c2 锚点若在第二次 c2 后到达，其 chapterId 本就是当前章，解除抑制不构成误判（后续陈旧锚点仍受 5 秒窗口与落位锚点顺序约束）。残余风险记入 HANDOFF 边界。
- P2 竖排提前迁窗在守卫前：竖排分批时连排不激活、路由不发生；followRealBookBatch 已有 allowBackward=false 防旧页锚点滑回。realBookAnchor 无条件写入是既有行为，不在本批改。
- P2 比例 0/1 跳过章题页：goToAnchor 首段落到含首段的摊开页，章题 h1 块在该页排版内；单章路径（非连排）不接管、书名页不变。仅连排换章不再停合并书首，属预期行为。
- P2 分批切片窗口：连排窗口章输入是整章正文（loadRealBookWindow 按整章装配），total 为整章段数；当前章分批时连排不激活。测试窗口与真实装配一致。
- P3 初始章不设防：composable 建立时当前章尚未打开（openChapter 后才有章），首次换章即设防。
- P3 测试只测纯函数：接线由横排长章 e2e 两次 18/18 覆盖（修复前稳定 16/18）；sync watch 时序无法在纯函数层测，记边界。
