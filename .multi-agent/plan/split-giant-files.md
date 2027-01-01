# 计划：拆分巨文件 main/index.ts 与 Reader.vue

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没跑过的项不许勾。一步一个提交。

## 背景

- `src/main/index.ts` 3255 行：128 个 IPC handler（826–3179 行）+ 约 900 行启动装配。
- `src/renderer/pages/Reader.vue` 9288 行：script 4673 / template 1846 / style 2766。
- 硬约束：9 个契约测试按源码文本解析 `index.ts`；17 个按源码文本解析 `Reader.vue`（约 356 条 `toContain`）。

## 策略

按业务域把 handler 搬进 `src/main/ipc/*Ipc.ts`，沿用既有 `registerLibraryIpc(register, deps)` 样板。
搬完后把受影响契约测试的**读取路径**改到新文件，**断言内容一字不改**（保持保护强度）。
`ipcChannels.contract.test.ts` 的 `mainHandlers()` 本就递归扫描 `src/main/`，且已支持 `register('频道'` 写法，无需改。

## 步骤

### 一、main/index.ts

- [x] 1. 摸底：确认各业务域分别被哪些契约测试锁定。
      - 验：扫描 `*.contract.test.ts`；结论：无任何契约测试锁 `tts.*` / `ocr.*` / `map.*` / `siteRules.*` / `annotations.*` / `dialog.*` / `backup.*` / `mirror.*`；
        `ipcChannels.contract.test.ts` 的 `mainHandlers()` 递归扫描 `src/main/`，拆分后自动覆盖。
- [x] 2. `ipc/ttsIpc.ts`：`tts.getPosition` / `setPosition` / `synthesize` / `cancel`。
      - 验：`npx.cmd vitest run` 契约 5 文件 / 18 用例全绿
- [x] 3. `ipc/ocrIpc.ts`：`ocr.status`。
      - 验：同上
- [x] 4. `ipc/mapIpc.ts`：`map.*` 十一个频道（AI 队列三闭包注入）。
      - 验：契约 + map 相关 9 文件 / 68 用例全绿 → 提交 `65d920c`
- [x] 5. `ipc/annotationsIpc.ts`（9）、`ipc/siteRulesIpc.ts`（4）、`ipc/agentAuditIpc.ts`（1）。
      - 验：契约 + 相关 9 文件 / 47 用例全绿 → 提交 `9810af6`
- [x] 6. `ipc/dialogIpc.ts`（3）、`ipc/backupIpc.ts`（3）、`ipc/mirrorIpc.ts`（3）。
      - 验：契约 + backup/mirror 8 文件 / 57 用例全绿 → 提交 `0678e7a`
- [x] 7. 全量回归。
      - 验：`npm.cmd run typecheck` → 0
      - 验：`npx.cmd vitest run src` → **240 文件 / 2561 用例全绿**（与拆分前基线一致）
      - 结果：`index.ts` 3255 → 2926 行（−329），32 个频道搬出。

### 二、Reader.vue

- [x] 8. 把 `<style scoped>` 搬到 `reader.css`，用 `<style scoped src="./reader.css">` 引入。
      - 验：`npm.cmd run build` → 0；产物 `Reader-*.css` 中字面 `:deep(` / `:global(` 残留均为 0，
        `data-v-` 作用域标记 1846 个（证明 33 处 `:deep` 与 3 处 `:global` 被正确展开，不是「能构建就算过」）
- [x] 9. 改写 5 个按文本断言样式的契约测试：新增 `testSupport/readerSurface.ts`，
      返回 `Reader.vue` + `reader.css` 合并面；断言内容一字未改。
      - 坑：`readerSurface` 必须用 `process.cwd()` 拼路径，不能用 `import.meta.url`——
        带 `@vitest-environment jsdom` 的测试里后者不是 `file:` 协议，`new URL` 抛
        「The URL must be of scheme file」。
      - 验：`npx.cmd vitest run src/renderer/pages` → 94 文件 / 869 用例全绿
- [x] 10. 全量回归并提交。
      - 验：`npm.cmd run typecheck` → 0
      - 验：`npx.cmd vitest run src` → 240 文件 / 2561 用例全绿 → 提交 `10c9f01`
      - 结果：`Reader.vue` 9288 → 6211 行（−3077）

- [ ] 11. 后续（未做）：把 script 段的纯逻辑进一步抽到 `reader*.ts` 组合式函数。
      难点同上——17 个契约测试按文本断言 `Reader.vue` 里出现某段字符串，
      每抽一块都要同步扩 `readerSurface` 的合并面或改读取位置。

## 不做

- 不改任何频道名、入参、返回结构（`docs/ipc-contract.md` 不变）。
- 不删契约测试断言，只改读取位置。
- 不动 preload 白名单、共享类型。

## 已知边界

- 全量并发下存在与机器负载相关的偶发超时（24 进程 / 16 核），若出现需与本次拆分的真实回归区分开。
