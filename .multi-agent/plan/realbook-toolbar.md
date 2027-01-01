# 计划：真实书籍工具栏归类

> 计划分层：历史归档

## 持久目标

让用户不猜图标、不翻杂乱“更多”，即可找到目录、搜索、标记、听书、AI、字体、夜间与视角；保留沉浸显隐及现有功能。

## 步骤与证据

- [x] 1. 调查与设计：读取 Reader.vue、真实书籍 UI/视觉/可访问性测试及 E2E；用户批准两层文字工具坞方案。
      - 验：规划文件 `C:\Users\zhanh\.claude\plans\inherited-sleeping-hejlsberg.md`。
- [x] 2. 实现工具坞、外观/视角/更多归类、听书宿主、焦点与显隐。
      - 验：`npm run typecheck` → 0；`npm run build` → 0。日志见 `.multi-agent/tmp/realbook-toolbar/realbook-toolbar-{typecheck,build}.log`。
- [x] 3. 更新与新增挂载测试，回归经典模式、听书、进度、标记与翻页。
      - 验：定向 `npx vitest run` → 10 文件 / 97 用例通过；readerHelpers 独立 94 用例通过。定向日志 `realbook-toolbar-tests.log`。
      - 验：`npx vitest run src --maxWorkers=4` → 224 文件通过、7 文件失败；2441 用例通过、9 用例失败，均已记录，不宣称全量全绿。日志 `realbook-toolbar-src-tests.log`。
      - 验：`npm test` 也执行过，但还收进第三方摘录目录：缺上游运行时/字体资源及 node:test 与 Vitest 不兼容，另有源码失败；不改第三方摘录或测试配置来伪造通过。
- [x] 4. 构建并运行隔离书库真实窗口，验证宽窄布局和入口。
      - 验：`npm run e2e:realbook-webgl` → 34 通过 / 0 失败，包含 1440×900、900×700、640×620、420×540、900×420 五种视口，听书宿主、Esc 归焦、外观/视角、翻页/合书、全程无渲染异常。
      - 验：`npm run e2e:realbook-notes` → 18 通过 / 0 失败，批注显隐、编辑落盘、重启持久、主题与俯仰。
      - 已实际查看最终宽屏/窄屏截图，保留 `toolbar-1440x900.png`、`toolbar-420x540.png`。
      - 验：`npm run e2e:realbook-selection` → 14 通过 / 4 失败；4 条为倾斜选字工具条“固定视口底部居中”的定位断言，本轮未改选区布局，不计为通过、不扩大范围修复。
- [x] 5. 自查差异、更新 HANDOFF、记录未验证项。
      - 验：`git diff --check` → 0；`npm run plan:status` 已运行，因其他任务计划与大量已有/并发未提交修改退出 1，不冒充全仓收口。

所有证据日志及两张截图统一位于 `.multi-agent/tmp/realbook-toolbar/`。

## 范围与并发对账

- 本轮只写 Reader 接线、新 RealBookToolbar 组件、相关测试与真实书籍脚本；不改共享类型、IPC、主进程、App 或书籍场景算法。
- 用户在并发冲突确认中明确“保留导图，继续工具栏”；xsxz-63 已从删除前备份定点恢复导图、原有未提交优化及接线，恢复后导图 52 用例通过。本轮未整体覆盖 Reader.vue。
- 后续 xsxz-63 独占导图专属模块；本轮独占 Reader.vue/工具坞。构建目录 out 串行使用，本轮最终 E2E 退出后已交还，不再构建干扰其验收。
- 用户未要求提交；保留工作区全部既有/并发修改，不创建提交，不把处理他任务改动当成本轮授权。

## 非工具栏全量失败与边界

最终源码全量的9个失败：preload/ipcContract 两条（文档白名单与新频道不一致）、agentCapabilities 一条（169 handlers / 163 manifest）、aiAssistantBudget 一条（既有文案契约）、aiRecapIpc 一条（既有 readChapter 契约）、Reader.chatUi 一条及 readerAssistant 两条（会话行为）、Reader.pagination 一条（API 白名单契约）。未修改这些业务来扩大本任务。

未做：Windows 安装包重打包/安装、多显示器切换、真实系统音色长时间播放、付费 AI 调用、用户书库修改。真实窗口测试全部使用隔离夹具，不触碰用户 Key。

## 断点

状态：本轮产品代码与定向/真机验收通过；全仓测试与工作区收口未通过，原因如上，尚未提交。
下一步第一条命令（继续调整工具坞时）：`npx vitest run src/renderer/components/RealBookToolbar.ui.test.ts src/renderer/pages/Reader.realBook.ui.test.ts src/renderer/pages/Reader.bookView.ui.test.ts src/renderer/pages/Reader.visual.contract.test.ts`。
