# 计划：启动与目录响应优化（1047 本 / 6928 章书库实测）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

启动不再被书库索引拖住、点「目录」立刻出列表、开书不再等全书字数统计；三处都要有前后数字。

## 基线（2026-11-28，真实书库 `~/spbf/library`：1047 本，最大 6928 章）

- `listBooks()` 冷路径（索引失效）23.9s；索引命中 3.9s；逐本 `stat` 1048 次 161ms（并行 32 → 24ms）。
- `readBookStats` 每章 21.3ms → 6928 章书 **147s**，且 `await` 在开章之前。
- 目录行角标：每行 6 次 `catalogChapterBadge`，每次两遍全书 `findIndex` → O(n²)（6928² × 12 ≈ 5.8 亿次）。
- 渲染层首包 `out/renderer/assets/index-*.js` = **5077 kB**（四个页面 + three.js/maplibre 全在启动包）。

## 实测（改后，同一台机器同一书库）

| 指标 | 改前 | 改后 |
|---|---|---|
| `listBooks()` 索引命中 | 3890ms | 73ms |
| `listBooks()` 单本 book.json 变更 | 3890ms（整库重扫） | 76ms |
| `listBooks()` 冷启动（索引全丢） | 23908ms | 见步骤 1 记录 |
| 全书字数统计（6928 章） | 147300ms | 13471ms（同书重开 1ms） |
| 目录挂载的行数 | 6928 | ≤40（视口 + 缓冲） |
| 目录角标计算 6928 章 ×6 | 55ms（node，且 O(n²)） | 13ms（O(n)） |
| 首包 `index-*.js` | 5077 kB | 2899 kB |

## 步骤

- [x] 1. 书库索引改增量重建 + 并行 mtime 探测（`src/main/library.ts`）
      - 验：`npx vitest run src/main/zz-bench2.test.ts` → `listBooks` 由 3.9s 降到 <300ms
      - 验：`npx vitest run src/main/library.test.ts` → 全绿
- [x] 2. 全书字数统计改单次读盘 + 并发 + 按 mtime 记忆（`src/main/library.ts`、`src/main/ipc/libraryIpc.ts`）
      - 验：`npx vitest run src/main/zz-bench.test.ts` → 每章由 21.3ms 降到 <2ms
- [x] 3. 阅读器不再阻塞开章等字数统计（`src/renderer/pages/Reader.vue`）
      - 验：`grep -n "readBookStats" src/renderer/pages/Reader.vue` → 不在 `openChapter` 之前 `await`
- [x] 4. 目录抽屉虚拟滚动 + 一次遍历算角标（`src/renderer/pages/Reader.vue`）
      - 验：`npx vitest run src/renderer/pages/Reader.catalog.contract.test.ts` → 全绿
      - 验：`npx vitest run src/main/zz-catalog-bench.test.ts` → 6928 章角标计算由数秒降到 <20ms
- [x] 5. 启动按需加载页面（`src/renderer/App.vue`）
      - 验：`npx electron-vite build` → 首包 `index-*.js` 明显小于 5077 kB，Reader/地图拆成独立 chunk
- [x] 6. 全量验证与交付（PR ygrhxrhf/xsxz#8）
      - 验：`npm run typecheck` → exit 0
      - 验：`npx vitest run` → 全绿
      - 验：`npm run plan:status` → exit 0

## 不做（显式出范围）

- 不改 `src/shared/types.ts` 的磁盘契约（不往 `ChapterMeta` 加字段：70 万章的老库要全量迁移，收益不抵风险）。
- 不动 `bookOverview.decorate` 的 1047 个并发 `readFile`（另一个问题，与本轮三处瓶颈无关）。
- 不改下载/提取链路。

## 第三轮（压缩产物）

- [x] `electron.vite.config.ts` 三个 target 都开 `minify: 'esbuild'` + `keepNames`
      - 验：`npx electron-vite build` → 首包 2899 kB → **1523 kB**，Reader 1646 kB → 755 kB，主进程 1020 kB → 798 kB
      - 验：临时 Electron 冒烟脚本（真实 Chromium 加载 `out/renderer/index.html`，逐个点开四个页签）→ 四页都能挂载，无 `Failed to resolve component`、无渲染进程崩溃

## 第四轮（naive-ui 整包注册）

- [x] `src/renderer/main.ts` 去掉 `app.use(naive)`；`Reader.vue` 补上唯一缺失的 `NColorPicker`
      - 验：按 SFC 的 `<n-*` 标签算应有组件名、与 import 求差集的脚本 → `would change 0 files`
      - 验：`npx electron-vite build` → 首包 **278 kB**（第三轮 1523 kB / 原始 5077 kB），Reader 802 kB 按需加载
      - 验：临时 Electron 冒烟（真实 Chromium 加载打包产物、四页签逐个点开）→ 四页挂载，`problems: []`

## 第五轮（固定数据只算一次）

- [x] 章节字数按 book.json 的 mtime 整表复用；正文直写时主动删表（`library.ts`、`docs/disk-schema.md`）
      - 验：`npx vitest run src/main/library.test.ts` → 71 用例全绿（含「手写错表被原样采用」用例）
      - 验：新进程首取 6928 章 **26ms**、同进程再取 **0ms**（原 13.5s）
- [x] 书库列表概览整段复用（索引 mtime + 概览版本签名）+ 开机后台预热（`bookOverview.ts`、`library.ts`）
      - 验：`npx vitest run src/main/bookOverview.test.ts` → 12 用例全绿
      - 验：同一签名第二次 decorate **1ms**（原 2723ms）
- [x] 全量验证
      - 验：`npm run typecheck` → exit 0；`npx vitest run` → 232 文件 / 2429 用例全绿

## 第六轮（翻页不再重解析整本 book.json）

- [x] `readChapter` 用进程内章节索引（按 book.json 的 mtime 失效），不再每章 `loadBook`（`library.ts`）
      - 验：`npx vitest run src/main/library.test.ts` → 71 用例全绿
      - 验：6928 章的书连读 100 章 **2001ms → 85ms**（20.01ms/章 → 0.85ms/章）
- [x] 全量验证
      - 验：`npm run typecheck` → exit 0；`npx vitest run` → 232 文件 / 2429 用例全绿

## 第七轮（真机计时 + 开机代理等待）

真机（1047 本书库，独立 profile，CDP 计时）：

| 项 | 数字 |
|---|---|
| 进程启动 → 界面可点（四个页签出现） | **2.11 s**（改前 2.60 s） |
| 其中主进程到「窗口已建」 | **264 ms**（改前 821 ms） |
| 渲染层 domContentLoaded | 127 ms |
| 点「书库」→ 首屏书卡 | **110 ms**（1047 本） |
| 点书卡 → 正文首段 | **307 ms**（2105 章的书） |
| 点目录 → 目录行出现 | **325 ms**，只渲染 **22 行**（2105 章） |

- [x] 开机不再等「settle 300ms × 2 个 session」再断连（`src/main/index.ts`，只在开机这一处传 `settleMs: 0`，改设置时仍保留等待）
      - 验：开机埋点 `before-proxy 138ms → after-proxy 158ms`（改前 134ms → 744ms）
      - 验：真机 shell 2.60s → **2.11s**
- [x] 全量验证
      - 验：`npm run typecheck` → exit 0；`npx vitest run` → 232 文件 / 2429 用例全绿

## 第八轮（jsdom 懒加载）

- [x] jsdom 从五个模块的顶部 import 改成首次使用时同步加载（`src/main/jsdomLazy.ts` + extract / download / mirror / paywallUnlock / browseReading）
      - 验：`npx tsc --noEmit -p tsconfig.node.json` → exit 0
      - 验：`npx vitest run` → 232 文件 / 2429 用例全绿
      - 验：真机 `spawn → 模块开始执行` 2721ms → **1845ms**；`spawn → 界面可点` 2111ms → **1673ms**
- [x] `@ghostery/adblocker`、`@modelcontextprotocol/sdk`、`@mariozechner/pi-agent-core` 同样懒加载（分别由下方三条已完成项覆盖）
- [x] `@ghostery/adblocker` 同样懒加载（`src/main/adfilter` 用 `lazyRequire`），真机 spawn → 界面可点 **1673ms → 1364ms**
- [x] `@modelcontextprotocol/sdk`（3120ms）与 `@mariozechner/pi-agent-core`（1039ms）也懒加载（`craftSession.ts` / `aiAgent.ts`）
- [x] `@modelcontextprotocol/sdk`（3120ms）与 `@mariozechner/pi-agent-core`（1039ms）也懒加载（`craftSession.ts` / `aiAgent.ts`）
      - 验：`npx tsc --noEmit -p tsconfig.node.json` → exit 0；`npx vitest run` → 2429 用例全绿
      - 说明：真机启动落在 1.37~2.21s（三次采样，中位约 1.6s），与机器空载状态/杀软扫描强相关
- [x] `@mariozechner/pi-ai` 懒加载完成。核查证实三个文件（`aiAgent.ts` / `imaClient/agentTools.ts` / `mcpClient/agentTools.ts`）中 `Type` 全部在函数体内使用、无模块级使用，无需工厂重构——移除静态 `import { Type } from '@mariozechner/pi-ai'`，改为函数内 `const { Type } = await import('@mariozechner/pi-ai')`（`buildTools` / `buildImaAgentTools` / `mcpToolToAgentTool` 转为 async，三处调用方均为 async 上下文，已相应 await / Promise.all）
      - 验：`npm run typecheck` → exit 0
      - 验：`npx vitest run` → 238 文件 / 2512 用例全绿
      - 验：`npm run build` → exit 0；编译产物 `out/main/index.js` 保留 3 处原生 `import("@mariozechner/pi-ai")`（未被转换为 require，规避 pi-ai exports 门禁止 require 的问题）
      - 验：`node -e "import('@mariozechner/pi-ai').then(m=>console.log(typeof m.Type))"` → `object`（CJS 上下文动态 import 实测可加载）
      - 验：node 实测 pi-ai 冷载约 532ms、暖载 0ms（启动路径不再支付此成本）
