# 本章剧情梳理导图

> 计划分层：历史归档

## 目标
保留导图并提升小说阅读用途：AI 按事件推进、人物动机、冲突与有依据的线索梳理本章；节点回到经程序核对的原文。

## 范围/所有权
本任务改 aiMindmap.ts/test、shared/mindmap.ts、readerMindmap.ts/test、ReaderMindmap.vue/ui.test、Reader.mindmap.ui.test.ts 与 IPC 说明。Reader.vue 仅在工具栏会话交还后补 jumpToTextAnchor 的连排定位：原始段号换局部段号 + chapterId。不覆盖工具栏/听书/外观/视角修改。
不调用真实付费模型、不扩展跨章数据、不删除本地导图或缓存、不自动重生成旧缓存、未提交/推送。

## 验收证据
- [x] 恢复保留导图：删除前备份恢复，原有全屏/缩放优化保留；优化前52测试通过。
- [x] 剧情组织与来源校验：编号段落采用 shared/aiText.renderedParagraphs；模型交逐字摘录，主进程计算偏移。越界/伪造/同段重复摘录不产生锚点，根节点不定位，旧树兼容。
      - 验：`npx vitest run src/main/aiMindmap.test.ts src/renderer/pages/readerMindmap.test.ts src/renderer/pages/readerMindmapCanvas.test.ts src/renderer/components/ReaderMindmap.ui.test.ts src/renderer/pages/Reader.mindmap.ui.test.ts src/renderer/pages/Reader.mapEntry.ui.test.ts src/renderer/pages/Reader.memoryGraph.ui.test.ts` → 7文件74用例通过；`.multi-agent/mindmap-plot-outline-tests.log`。
- [x] 定位与交互：AI坐标经 convert 接入现有跳转，显示本章全文/来源限制；双击或 Alt+Enter 定位，阻止键盘冒泡到全局快捷键；修连排缺 chapterId 与段号转换。
      - 验：隔离Electron窗口缓存夹具（不调用模型），`PLOT_MODE=classic node .multi-agent/tmp/mindmap-plot-smoke.mjs` / `PLOT_MODE=realbook ...` → 各6通过0失败；对应 `mindmap-plot-classic-e2e.log` / `mindmap-plot-realbook-e2e.log`。实际查看 `.multi-agent/mindmap-plot-shots/` 导图与正文落点截图，WebGL落到第9/12页含第31段。
- [x] 类型/构建/格式检查与全局结果记录。
      - `npm run typecheck` 0（`.multi-agent/mindmap-plot-outline-typecheck.log`）；`npm run build` 0（`.multi-agent/mindmap-plot-outline-build.log`）；`git diff --check` 0。
      - `npx vitest run src` 退出1：222文件/2442用例通过，9文件/12用例失败。失败集中在IPC/能力清单、AI预算/摘要/会话、分页契约及证据索引超时。完整 `.multi-agent/mindmap-plot-src-tests.log`，未扩范围修复。
      - `npm run plan:status` 退出1：原有/其他任务计划与未提交工作区，不改其他计划、不提交别人的修改来求全绿。

## 边界与使用
打开“目录→导图→AI提炼”；已有结果点“重新生成”采用新剧情提示与原文来源。旧缓存仍展示、无有效来源节点仍可看但不跳。包含本章全文，可能透露本章未读部分；摘录核对只保证坐标存在，不证明模型解读正确。
未调用真实模型验证剧情概括质量，未重打安装包；当前构建产物已包含本轮改动。暂时诊断日志已从产品代码移除。
