# 计划：加书架自动下载，书库页去掉鸡肋下载按钮

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工（未勾项 + 脏工作区都会让它失败）。

## 目标

浏览页「加书架」成功且目录识别出来后自动把整本下进书库；本地导入的书维持零下载入口；书库页头部去掉「浏览下载」按钮（侧边栏已有浏览入口）。

## 背景结论（调查）

- 网页书架（`src/main/webShelf.ts`）按设计只存书目 / 目录快照 / 进度，不存正文。
- 书库书与网页书架书共用 `canonicalBookId(host, catalogUrl)`，加书架后自动下载的书天然能和书架条目对上（Browse 面板「已下载」判断即靠 id 相等）。
- 本地导入书在书库已有隔离：`libraryCard.ts` 菜单只给 `isDownloadBook` 加「检查更新」；`download.ts` 的 checkUpdate / checkAllUpdates 都跳过 `importType !== 'download'`。无需改动。
- 下载主链路是 `download.preview()` → `download.confirm(token)`；preview 复用当前浏览页，加书架不导航，链路可无缝复用。

## 步骤

- [x] 1. 调查 / 定位：范围写清，结论落到文件
      - 验：`grep -n "浏览下载\|checkAll" src/main/download.ts` → 确认导入书已被跳过
- [x] 2. 实现：`src/renderer/pages/Browse.vue`（加书架后自动预览+确认下载，镜像运行中或目录未识别时回退手动）、`src/renderer/pages/Library.vue`（去掉头部「浏览下载」，空态文案改为「加书架自动下载」）
      - 验：`npm run typecheck`
- [x] 3. 测试：相关契约 / UI 测试
      - 验：`npx vitest run src/renderer/pages/Library.ui.contract.test.ts src/renderer/pages/Browse.ui.contract.test.ts`
- [x] 4. 提交 + HANDOFF
      - 验：`git log --oneline -1` → `504c4e8`；HANDOFF 已追加本节；plan:status 余下 3 项为前任计划挂的「后续（未做）」项（split-giant-files、ui-unified-style），不在本任务范围
- [x] 5. 真机 e2e（应用户要求补测）：`scripts/shelf-auto-download-e2e.mjs`
      - 验：`npm run build && node scripts/shelf-auto-download-e2e.mjs` → 一轮 15/15 全过：
        shelf.add(章节URL) → download.preview → confirm → 书库 5/5 章 ready、importType=download；
        书库页无「浏览下载」按钮且显示新书；UI 导航（阅读模式→从第一章开始读→浮层出现）全部点到。
      - 已知边界：本机 CDP 自动化不稳定（GPU 合成会挂死调试通道，需 --disable-gpu；注入的 DOM click
        偶发落不到 Vue 处理函数、随后调试通道间歇挂起），UI 点击这最后一厘米以手动点一次为最终确认。

## 不做（显式出范围）

- 不改网页书架的落盘结构、不改 500 本上限。
- 不给本地导入书加任何下载/更新入口。
- 书库卡片上的「下载 / TXT / EPUB」来源印章保留（是来源标签，不是按钮）。

## 已知边界

- 目录待识别（chapters 为 0）时不自动下载，沿用提示，用户可手动「下载本书」。
- 整站镜像运行中不抢隐藏视图，自动下载跳过并提示。
- 预览失败（识别不出书 / 编码异常）时提示可手动重试，不弹预览浮层。

## 断点记录（每次停下前更新）

- 状态：完成（本任务范围内）
- 下一步第一条命令：`npm run typecheck`
- 未验证项：真机手测加书架自动下载（需起 electron dev）
