# IPC 契约

渲染进程只通过 `window.api`（preload 白名单）访问。`nodeIntegration: false`，`contextIsolation: true`。

频道只追加、不改名、不改已有字段含义。要加字段：协调者补丁 + 更新本文和 `src/shared/types.ts`。

类型均来自 `src/shared/types.ts`。

---

## 约定

| 方向 | 机制 | 命名 |
|---|---|---|
| 渲染 → 主进程（请求/响应） | `ipcRenderer.invoke` / `ipcMain.handle` | 点分名，如 `library.list` |
| 主进程 → 渲染（推送） | `webContents.send` / `ipcRenderer.on` | 点分名，如 `browse.url` |

错误：handle 抛错时渲染收到 rejected Promise。业务失败尽量用返回值里的 `ok: false` + `code`，不要用抛错表示「找不到目录」。

---

## 应用提示

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `app.corruptNotices` | invoke | 无 | `{ notices: Array<{ label: string; message: string; quarantinedTo: string \| null }> }` |
| `app.corruptNotice` | 主→渲染 | — | `{ label: string; message: string; quarantinedTo: string \| null }` |

损坏 JSON（设置/批注/站点规则/网页标注/同步账号）被隔离保留时，主进程登记中文提示：窗口在就经 `app.corruptNotice` 推送，窗口建成前的排队提示由渲染层启动时 `app.corruptNotices` 补报；同一文件每进程只提示一次。

## 对话框

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `dialog.openFile` | invoke | `{ mode?: 'books' \| 'folder' }` | `{ filePaths: string[]; message?: string }` |
| `dialog.openDirectory` | invoke | `{ title?: string }` | `{ filePaths: string[] }` |
| `dialog.openZip` | invoke | 无 | `{ filePaths: string[] }` |
| `dialog.saveImage` | invoke | `{ dataUrl: string; defaultName?: string }` | `{ ok: true; path: string } \| { ok: false; message?: string; canceled?: boolean }` |

`openFile` 用于导入 txt / epub：省略 `mode` 单选一个文件，`books` 多选，`folder` 选择目录后由主进程递归收集其中的 TXT / EPUB（跳过符号链接，按路径自然排序）。目录里没有可导入文件或部分子目录读不到时，用 `message` 说明。`openDirectory` 用于选择书库根目录，也用于本机导出 txt / epub 与书库备份的目标目录；调用方通过 `title` 说明用途（如「选择导出目录」「选择备份目录」「选择书库目录」），主进程校验为非空字符串后回退默认标题。`openZip` 用于选择书库备份文件（zip 过滤）。`saveImage` 用于保存金句卡片：渲染端把画好的 PNG 以 `data:image/png;base64,` 形式传入（其他格式一律拒收），主进程弹保存对话框写入用户选的路径，用户取消时返回 `{ ok: false, canceled: true }`。主进程打开原生对话框。

---

## 浏览

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `browse.load` | invoke | `{ url: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `browse.back` | invoke | 无 | `{ ok: boolean }` |
| `browse.forward` | invoke | 无 | `{ ok: boolean }` |
| `browse.reload` | invoke | 无 | `{ ok: true }` |
| `browse.stop` | invoke | 无 | `{ ok: true }` |
| `browse.setBounds` | invoke | `{ x: number; y: number; width: number; height: number }` | `{ ok: true }` |
| `browse.setVisible` | invoke | `{ visible: boolean }` | `{ ok: true }` |
| `browse.resume` | invoke | 无 | `{ ok: true; restored: boolean } \| { ok: false; message: string }` |
| `browse.zoom` | invoke | `{ factor: number }` | `{ ok: true; factor: number } \| { ok: false; message: string }` |
| `browse.readingPage` | invoke | `{ url?: string }` | `{ ok: true; page: BrowseReadingPage } \| { ok: false; message: string }` |
| `browse.setReadingMode` | invoke | `{ enabled: boolean }` | `{ ok: true }` |
| `browse.chapter` | invoke | `{ direction: 'previous' \| 'next' }` | `{ ok: boolean; message?: string }` |
| `browse.prefetchChapter` | invoke | `{ url?: string }`（payload 也可省略） | `{ ok: boolean; cached: boolean }` |
| `browse.chapterCatalog` | invoke | `{ catalogUrl?: string; url?: string }` | `{ ok: true; catalogUrl: string; chapters: WebShelfChapter[]; currentIndex: number } \| { ok: false; message: string }` |
| `browse.saveReadingPos` | invoke | `{ url?: string; title?: string; paragraphIndex?: number; scrollRatio?: number }`（payload 也可省略） | `{ ok: boolean }` |
| `browse.getReadingPos` | invoke | `{ url?: string }`（payload 也可省略） | `{ ok: true; position: WebShelfProgress \| null }` |
| `browse.find` | invoke | `{ query: string; forward: boolean; findNext: boolean }` | `{ ok: boolean }` |
| `browse.stopFind` | invoke | 无 | `{ ok: true }` |
| `browse.hide` | invoke | `{ action: 'start' \| 'stop' \| 'undo' \| 'count' }` | `{ ok: true; remaining: number } \| { ok: false; message: string }` |
| `browse.url` | 主→渲染 | — | `{ url: string }` |
| `browse.state` | 主→渲染 | — | `BrowseState` |
| `browse.findResult` | 主→渲染 | — | `BrowseFindResult` |
| `browse.shortcut` | 主→渲染 | — | `{ direction?: 'previous' \| 'next'; find?: boolean }` |
| `browse.readingChapter` | 主→渲染 | — | `BrowseReadingChapter` |

`browse.load` 的 url 若无协议，主进程补 `https://`。非 http(s) 拒绝。
`BrowseState` 增加 `zoom`、可选的 `previousChapter` / `nextChapter`（`{ title, url }`）。阅读模式仅返回当前网页快照提取的纯文本；临时隐藏在导航/重载后清空。缩放与最后网页位置保存在应用数据目录 `browse-state.json`，不进入书库。

阅读模式契约补充：

- `browse.readingPage` 不带 `url` 时抓当前可见网页（返回 `BrowseReadingPage`）；带 `url` 时用阅读会话的隐藏视图取该章，不改动可见网页，用于续章、目录跳章与书架续读。返回的 `page.chapter` 带当前章在目录里的位置、上/下一章链接与来源书架 id。
- `browse.prefetchChapter` 的 payload 与 `url` 在 handler 类型中均可省略；省略或空 URL 时返回 `{ ok:false, cached:false }`，给出有效 URL 才预热。它只预热缓存，不返回正文；缓存为内存 LRU（正文 6 条 / 目录 4 条），不进磁盘，退出时释放。
- `browse.chapterCatalog` 优先用网页书架里的目录快照；没有快照或传了 `catalogUrl` 时抓目录页并解析。`currentIndex` 为当前可见章节在该目录中的 0 基序号，找不到为 `-1`。
- `browse.saveReadingPos` / `browse.getReadingPos` 的 payload 与字段按 handler 类型可省略。缺少/空 `url` 时，`saveReadingPos` 返回 `{ ok:false }`，`getReadingPos` 返回 `{ ok:true, position:null }`；保存仍需有效 URL，缺少 `paragraphIndex` / `scrollRatio` 时转成 `NaN` 并由位置校验拒绝。有效位置按规范化 URL 存在 `browse-state.json` 的 `readingByUrl`，最多 200 条。
- 阅读模式内的续章、目录跳章与位置读写都走上面的频道；`browse.chapter` 仍只在非阅读模式下驱动可见网页的上一章 / 下一章。

---

## 网页书架

网页小说不下载正文，只在本机保存书名、作者、封面、简介、目录快照与阅读位置；磁盘见 `docs/disk-schema.md` 的 `web-shelf.json`。章节页加入书架时书名与简介按书页口径取（章名不会当书名），书架「最近在读」和书库书一起按阅读时间排序。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `shelf.list` | invoke | 无 | `{ ok: true; books: WebShelfBook[] }` |
| `shelf.add` | invoke | `{ url?: string }` | `{ ok: true; book: WebShelfBook } \| { ok: false; message: string }` |
| `shelf.remove` | invoke | `{ id?: string }`（payload 也可省略） | `{ ok: boolean }` |
| `shelf.refresh` | invoke | `{ id?: string }` | `{ ok: true; added: number; book: WebShelfBook } \| { ok: false; message: string }` |
| `shelf.refreshAll` | invoke | 无 | `{ ok: true; checked: number; updated: number }` |
| `shelf.setProgress` | invoke | `{ id?: string; chapter?: { title?: string; url?: string }; paragraphIndex?: number; scrollRatio?: number }`（payload 也可省略） | `{ ok: boolean }` |
| `shelf.chapters` | invoke | `{ id?: string }`（payload 也可省略） | `{ ok: true; chapters: WebShelfChapter[]; currentIndex: number } \| { ok: false; message: string }` |
| `shelf.changed` | 主→渲染 | — | `{ reason: 'add' \| 'remove' \| 'refresh' \| 'progress' }` |

- `shelf.add` 省略 `url` 时用当前浏览页；目录抓取失败也允许加入，此时 `chapters` 为空数组，书架卡片显示「目录待识别」。
- `shelf.refresh` 重新抓目录并按规范化地址对比快照，`added` 是新增章数；同一本书 10 分钟内不重复抓取。`shelf.refreshAll` 串行执行，最多 50 本，每本间隔 800 ms。
- 更新提示只在用户主动刷新时计算，不做后台定时追更。

---

## 书库

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `library.list` | invoke | 无 | `{ books: BookListItem[] }` |
| `bookOverview.retry` | invoke | `{ bookId?: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `bookOverview.changed` | 主→渲染 | — | 无；提示刷新书库概览状态 |
| `library.get` | invoke | `{ bookId: string }` | `{ book: Book } \| { ok: false; message: string }` |
| `library.readBookStats` | invoke | `{ bookId: string }` | `{ stats: Array<{ chapterId: string; chars: number }> } \| { ok: false; message: string }` |
| `library.readChapter` | invoke | `{ bookId: string; chapterId: string }` | `{ chapter: ChapterFile } \| { ok: false; message: string }` |
| `library.openChapterBody` | invoke | `{ bookId: string; chapterId: string; requestId?: string }` | `{ ok: true; sessionId: string; bodyLength: number \| null; bodyRawLength: number \| null } \| { ok: false; message: string }` |
| `library.cancelChapterBodyOpen` | invoke | `{ requestId: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.readChapterBodyChunk` | invoke | `{ sessionId: string; field: 'body' \| 'bodyRaw'; offset: number; length: number }` | `{ ok: true; text: string; offset: number; nextOffset: number; totalLength: number } \| { ok: false; message: string }` |
| `library.closeChapterBody` | invoke | `{ sessionId: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.delete` | invoke | `{ bookId: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.import` | invoke | `{ filePath: string; options?: ImportOptions }` | `{ ok: true; bookId: string; existing?: boolean; preview?: ImportPreview; droppedImages?: number } \| { ok: false; message: string }` |
| `library.setProgress` | invoke | `{ bookId: string; progress: ReadingProgress }` | `{ ok: true }` |
| `library.setUpdatePaused` | invoke | `{ bookId: string; paused?: boolean; chapterTitle?: string; ignore?: boolean }` | `{ ok: true; book: BookListItem } \| { ok: false; message: string }` |
| `library.getReadFrontier` | invoke | `{ bookId: string }` | `{ ok: true; frontier: ReadFrontier } \| { ok: false; message: string }` |
| `library.markReadFrontier` | invoke | `{ bookId: string; chapterId: string; paragraphIndex: number; characterOffset: number }` | `{ ok: true; position: ReadFrontierPosition } \| { ok: false; message: string }` |
| `library.confirmLegacyReadRange` | invoke | `{ bookId: string }` | `{ ok: true; frontier: ReadFrontier } \| { ok: false; message: string }` |
| `library.updateMeta` | invoke | `{ bookId: string; title: string; author: string; tags: string[] }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.setCover` | invoke | `{ bookId: string; sourcePath: string }` | `{ ok: true; coverPath: string } \| { ok: false; message: string }` |
| `library.generateCover` | invoke | `{ bookId: string; force?: boolean }` | `{ ok: true; bookId: string; coverPath: string } \| { ok: false; code: string; message: string }` |
| `library.pickCoverFile` | invoke | 无 | `string \| null` |
| `library.updateChapterBody` | invoke | `{ bookId: string; chapterId: string; body: string; restoreRaw?: boolean }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.export` | invoke | `{ bookId: string; format: 'txt' \| 'epub'; destDir: string }` | `{ ok: true; path: string; exportedChapters: number; skippedChapters: number } \| { ok: false; message: string }` |
| `library.searchInBook` | invoke | `{ bookId: string; query: string }` | `{ ok: true; hits: BookSearchHit[] } \| { ok: false; message: string }` |
| `library.audit` | invoke | `{ bookId: string; compareCatalog?: boolean }` | `{ ok: true; report: QualityReport } \| { ok: false; message: string }` |
| `library.repairChapterBody` | invoke | `{ bookId: string; chapterId: string; body: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.migrate` | invoke | `{ targetPath: string }` | `{ ok: true; oldPath: string; newPath: string; files: number; skipped?: string[] } \| { ok: false; message: string }` |
| `library.getReadingStats` | invoke | `{ limitDays?: number }` | `{ ok: true; stats: ReadingStatsView } \| { ok: false; message: string }` |
| `library.pickReaderAsset` | invoke | `{ kind: 'font' \| 'background' }` | `{ ok: true; fileName: string; bytes: number } \| { ok: false; message: string }` |

增量接口独立于旧版 `readChapter`：打开时完整扫描校验章节 JSON，并将最后一个同名 `body`／`bodyRaw` 字符串归一化 CRLF、CR 后写入临时文件；缺失或最终值非字符串时长度为 `null`。偏移、长度均为 UTF-16 code unit，可以落在代理项之间；单次读取长度为 1～65536。JSON 对象键最多 4096 个 UTF-16 code unit，嵌套最多 128 层，超限或 JSON 错误明确返回失败。源文件版本变更或删除后读取失败，须重新打开；版本基于文件标识、大小和高精度修改／状态时间，不是内容哈希。最多 8 个打开或构建中的会话，同时最多 16 次分块读取，闲置超过 5 分钟后由定时任务或后续打开、读取回收，调用方应主动关闭。会话只能由打开它的 webContents 读取或关闭；关闭后尚在进行的读取不会成功返回。调用方可给打开请求提供同一 webContents 内唯一的 requestId（1～128 个 ASCII 字母、数字、下划线或连字符），随后调用 cancelChapterBodyOpen(requestId) 中止仍在执行的打开；调用时请求尚不存在或已经完成则为空操作，成功打开后须使用 closeChapterBody。窗口销毁会取消其打开请求并关闭其会话。打开会读取整个章文件并占用与正文成比例的临时磁盘，不保证单次打开读盘量或耗时有界；不执行旧接口的状态修复与兜底。章节目录元数据仍使用现有读取机制；UTF-8 非法字节按 Node.js 默认解码替换为 U+FFFD。启动时仅回收名称符合新版本规则且进程 PID 确认不存在的临时目录；PID 被重用、权限不足或旧版无 PID 的目录会保留。

`library.searchInBook` 只扫本书 `ready` 章节正文，大小写不敏感，按章节顺序返回命中（每章一条：次数、首个命中的摘录与段落下标）。纯本机操作。

`library.getReadingStats` 读取书库根的 `reading-stats.json`（见 `disk-schema.md`），返回按日期倒序的最近 `limitDays`（缺省 30）天、连续阅读天数与累计时长/字数。统计在已读前沿上报时顺带累计，无独立上报 IPC。

`library.pickReaderAsset` 弹系统文件框选字体（ttf/otf/woff2）或背景图（png/jpg/webp/gif/avif），校验扩展名与大小（字体 ≤40MB、图片 ≤20MB）后复制进书库根的 `fonts/` 或 `backgrounds/`（安全 ASCII 文件名，重名覆盖），返回复制后的文件名。字体经 `spbf-font://u/<file>`、背景图经 `spbf-image://b/<file>` 提供给渲染层。

`library.audit` 只报告疑似短章、截断、重复正文/链接及广告或拦截残页，不自动改章状态。广告杂质且正文足够长时可预览 AI 清理；逐章确认才应用，原文保留在 `bodyRaw`。截断、登录墙、付费页和重复正文只引导核对、重下或手修。`library.repairChapterBody` 保存非空纯文本，首次编辑前的正文留在 `bodyRaw`，并把该章设为 ready。`library.migrate` 仅接受空目标目录，在目标同级临时目录复制并逐文件校验；切换失败仍使用原书库，成功后原目录保留。坏书/孤儿目录不阻断搬迁，原样复制并在 `skipped` 里点名待修复；索引本身损坏仍停下。搬迁与恢复共用书库维护锁。

`library.markReadFrontier` 由阅读器按视窗底部段落及字符上报，主进程验证位置并单调保存；跳章不补记跳过的章节。旧进度只作为提案，调用 `library.confirmLegacyReadRange` 后才用于 AI 取材。正文变化时旧位置失效。

`Book.tags` / `BookListItem.tags` 始终是 `string[]`，缺省 `[]`。磁盘上旧书没有 `tags` 时按空数组读取，不得因此失败。`BookListItem.coverPath` 可选，有封面时给出相对书目录的路径。`BookListItem.sourceUrl` 可选，下载来的书带原始目录地址；整站镜像用它判断「这本已在书库」。索引版本 2 起写入该字段，旧索引会重建一次。`library.updateMeta` 只改书名、作者和标签；`library.setCover` 用本机图片写入封面并返回 `coverPath`。`library.pickCoverFile` 打开本机选图对话框，取消时返回 `null`。

`BookListItem.overview` 是列表读取时附加的可选视图状态，包含 `status`、可选 `text` 和 `message`。状态为 `off | waiting | pending | running | ready | failed`；`ready` 表示磁盘上已有概览，直接读文件，不再发起模型调用。`bookOverview.retry` 只在生成曾经失败时清除失败标记并唤醒后台队列；自动生成设置关闭时不发起模型调用。

`Settings.ai.autoBookOverview` 缺省为 `true`，用户可在设置页关闭。开启后只处理「加入书架时登记过」的书：下载确认与导入各登记一本，成功生成后全部从盘读，不因章节变化重新生成；失败要等 `bookOverview.retry`。存量旧书不会被自动排进生成队列（启动只续做带 `requested` 标记但未完成的书）。无 API Key 或自定义服务地址未获信任时等待。概览使用全书正文，可能包含未读剧情与结局；各次 AI 调用计入该书用量。

`Settings.ai.verifyEvidenceAnswers` 缺省为 `true`：证据问答在生成结论后，会用一次小请求核对「引用的原文是否支持这条结论」。缺字段或非布尔一律按 `true` 处理；用户关掉后不再发起核对请求，回答的可信度标记为 `disabled`（与 `not_run` 区分：后者是本该核验却没跑成）。

`Settings.ai.autoReadingFollow` 缺省为 `false`，同样只能由用户显式开启。`Settings.ai.followMaxChaptersPerRun` 缺省 `12`，是增量记忆与自动追剧单次运行最多处理的章节数（记忆仍按每 5 章一批送模型），主进程只接受 `1..50` 的安全整数，其它值回退缺省。两者都由 `normalizeAiPrefs` 白名单补齐；设置页保存时省略这两个键表示保持磁盘上的原值，不得当成 `false` / 缺省清零。

`Settings.ai.autoGlobalMonthlyTokenLimit`（缺省 `1_000_000`，范围 `10_000..100_000_000`）、`Settings.ai.autoMonthlyImageLimit`（缺省 `50`，范围 `1..10_000`）和 `Settings.ai.autoTasksPaused`（缺省 `false`）是全库自动任务的硬门禁：自动概览、自动整理、自动语义索引共用 token 总额度，自动封面生成按发出的图片请求计数。账本落在 userData 的 `auto-task-budget.json`，按自然月重置；暂停开关或任一上限触顶时自动任务直接拒绝并给出中文原因，手动操作不受影响。

`dialog.openFile` 默认单选，books 多选，folder 递归收集所选目录内的 TXT 与 EPUB，跳过符号链接。`library.import` 的 options 支持只读 previewOnly、TXT 编码 encoding、整书单章 singleChapter、核对文件 expectedId 和本次不自动调用 AI 的 skipAi。预览返回书名、编码、章数、前 12 个标题和最多 400 字样本。重复文件返回 existing，不重复调用 AI。

`library.import` 的路径由主进程 `dialog.showOpenDialog` 选出后传入，或设置页先选文件再 invoke。只接受 `.txt` / `.epub`（大小写不敏感）；其它后缀或不带后缀返回 `{ ok: false, message }`（中文，说明不支持的类型）。不得把 `.docx` 等当 txt 硬读。

`restoreRaw: true` 时用 `bodyRaw` 覆盖 `body`（清正文撤销）。

`library.export` 只把已下 `ready` 章成本机 txt / epub，落到用户选的目录；成功结果带 `exportedChapters` / `skippedChapters`，跳过未就绪章时 UI 明确告知跳过章数；先写临时文件再改名（原子导出），已就绪章节正文缺失/损坏时明确报错点名且不写文件，不静默缺章报成功。不做公网分享。目录由渲染进程先调 `dialog.openDirectory` 再传入。

`library.delete` 语义（追加）：删除改为把整本书目录移入 `<libraryPath>/__trash__/<bookId>-<删除时间毫秒>`，不再直接物理删除。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `library.listTrash` | invoke | 无 | `{ ok: true; items: TrashItem[] } \| { ok: false; message: string }` |
| `library.restoreTrash` | invoke | `{ name: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `library.purgeTrash` | invoke | `{ name?: string }`（缺省 = 清空全部） | `{ ok: true; purged: number } \| { ok: false; message: string }` |

回收站条目名固定 `<bookId>-<毫秒时间戳>`；非法名（含路径分隔符）一律拒绝。还原时书库已有同 ID 书则返回 `{ ok: false, message }`。`TrashItem` 带可选 `sizeBytes`，界面显示每条与合计占用。超过 30 天的条目由启动时的 `purgeExpiredTrash()` 自动清理（只删文件，不写索引），其余仍由用户手动管理。

---

## 下载

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `download.preview` | invoke | 无（以当前浏览页为起点） | `{ ok: true; preview: DownloadPreview } \| { ok: false; message: string; pageKind?: 'catalog' \| 'chapter' \| 'unknown' }` |
| `download.confirm` | invoke | `{ token: string }` | `{ ok: true; bookId: string } \| { ok: false; message: string }` |
| `download.redownloadChapter` | invoke | `{ bookId: string; chapterId: string; url: string; options?: RepairOptions }` | `{ ok: true; preview?: { body: string; version: string } } \| { ok: false; message: string }` |
| `download.cancel` | invoke | `{ bookId?: string }` | `{ ok: true }` |
| `download.retryFailed` | invoke | `{ bookId: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `download.openUnblock` | invoke | `{ bookId: string; chapterId: string }` | `{ ok: true; url: string } \| { ok: false; message: string }` |
| `download.resumeUnblock` | invoke | `{ bookId: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `download.blocked` | 主→渲染 | — | `DownloadBlocked` |
| `download.checkUpdate` | invoke | `{ bookId: string }` | `{ ok: true; bookId: string; added: number; changed: number } \| { ok: false; code?: FailCode; message: string }` |
| `download.checkAll` | invoke | 无 | `CheckAllResult`（含 total / checked / booksWithUpdates / results） |
| `download.cancelCheckAll` | invoke | 无 | `{ ok: true }` |
| `download.progress` | 主→渲染 | — | `DownloadProgress` |
| `download.checkAll.progress` | 主→渲染 | — | `CheckAllProgress` |

`DownloadProgress.failedChapters` 可选，结束事件（`done` / `error` / `cancelled`）必带，没有失败或空章时为 `[]`；`running` 省略。元素字段：`chapterId`、`title`、`index`（磁盘 `ChapterMeta.index`，界面不再加减）、`reason`（优先 `failMessage`，否则 `FAIL_CODE_ZH[failCode]`，再否则「正文为空或过短」）、`failCode`（可选，无码失败时省略；界面按码分组）。来源是该书 `status` 为 `failed` 或 `empty` 的章。结束事件可带 `qualityIssueCount`。

**撞墙暂停（人在环）**：同一类墙（`NeedLogin` / `Paywall` / `Intercepted` 中同一个码）连撞 `WALL_PAUSE_STREAK`（当前 3）章后不再逐章硬撞：当章仍记为 `failed`，`DownloadProgress.status` 置 `awaitingHuman`（非结束态，不带 `failedChapters`），并推送一次 `download.blocked`（`DownloadBlocked`：`bookId` / `chapterId` / `chapterTitle` / `url` / `failCode` / `message`）。`download.openUnblock` 把内置浏览页导航到该章 URL。`download.resumeUnblock` 唤醒停在当章的循环：把所有因墙码 `failed` 的章退回 `pending`（清 `failCode` / `failMessage`），再从头跑一趟新的串行通道，同类连击计数也随之重置；处理未生效时会再次暂停。等待期间该任务仍占单任务锁，`download.cancel` 可随时打断并保留已下章节。

**站点验证挑战页（Cloudflare / Turnstile）**：这类站在放行前先回一页几乎没内容的「请稍候…」骨架，加载完成后才异步下发 `cf_clearance` cookie，而页面本身不跳转。下载层首次加载拿到的就是骨架，本就无法提取正文。处理分两步：

1. **自动重试**（`src/main/challengePage.ts`）：`loadPageHtml` 拿到 HTML 后先判是不是挑战页（引用 `challenges.cloudflare.com` 或 `cdn-cgi/challenge-platform` 即命中；无脚本时要求页面近乎空白且标题/正文命中 CF 专属话术）。命中则轮询 `persist:novel` 上的 `cf_clearance`（每秒一次，预算 20 秒），拿到后**重载一次**再读 HTML。重载上限 `CHALLENGE_MAX_RELOAD`（当前 1），不做无限重试。重载后仍是挑战页就原样返回，交给正文启发式判成 `Intercepted`。
2. **落人工**：判成 `Intercepted` 后走上面同一套「撞墙暂停」——`download.blocked` 的 `message` 说明是验证页，界面给「去浏览这一章 / 我已处理好，继续下载」。用户在内置浏览里完成真实验证（会话 `persist:novel` 与下载共用，cookie 天然复用），点继续即可。

自动重试**不解 Turnstile 载荷、不伪造 cookie**，只做「等真实浏览器跑完 + 重载」。要求真人点击的挑战，自动重试无效，只能落人工。

**UA 必须用原生串（2026-11-03 实测，Electron 45 / Chromium 156，经订阅代理）**：

| 会话 UA | alicesw | uaa001（CF 挑战） |
|---|---|---|
| 原生（`Chrome/156.0.8078.75 Electron/45.2.1`） | 正常 | **能过**，26s 拿到 `cf_clearance`，54 个链接 |
| 覆盖成 `Chrome/156.0.0.0` | 正常 | **过不了**，26–60s 卡在挑战页，无 cookie |

覆盖后的 UA 自称纯 Chrome，但 `navigator` 等指纹仍暴露 Chromium 真实版本与 Electron 标记；这种「UA 与指纹不一致」在 Cloudflare 眼里是伪装，判得比如实暴露更严。因此 `userAgent.ts` 的 `sessionUserAgent()` 默认返回空串表示**不覆盖**，保留 Chromium 自带的完整 UA。`browseUserAgent()` 降级为可选伪装，仅用于「只读 UA 字符串、不校验指纹」的站。

实测端到端（全新分区 + 隐藏 `WebContentsView` + 订阅代理，与产品同路径）：uaa001 首次挑战页 → 26.0s 拿到 cookie → 54 个链接；alicesw 13.8s → 259 个链接。

> 历史备注（Electron 43 / Chrome 150，2026-11-02，www.uaa001.com）：项目中 `BrowserWindow` 曾成功过（`cf_clearance` 约 5–11 秒下发，重载后 47 个书目链接），但同一台机器上隐藏 `WebContentsView`（产品下载视图，`sandbox: true` + `setVisible(false)` + 负坐标 bounds）多次尝试均未拿到 cookie；同一时刻 Chrome 156 内核的普通浏览器可正常访问。判断为 Chromium 版本 / 隐藏视图指纹差异，非站点故障，也非本模块逻辑缺陷。因此该站当下**实际会落到人工**，自动重试对更宽松的站点仍然有效。

`RateLimited`（HTTP 429 / 503）不计入撞墙暂停：按站点 `Retry-After` 提示退避（缺失时用默认 30s，上限截到 120s），单章最多重试一次；连续 `RATE_LIMIT_STOP_COUNT` 章被限流则整本停止并提示稍后「重试失败章」，避免对已被限流的站零间隔硬撞。

`download.preview`、追更和重试共用目录续页收集，跟随同源分页链接、去重并限制为 50 页。续页失败或达到上限仍有未检查页时返回错误，原书不变。`download.preview` 不写书库；样本章也用 `persist:novel` 隐藏 webContents 加载。确认令牌一次性、十分钟内有效，当前浏览页 URL 改变后拒绝确认。`download.redownloadChapter` 只提取指定章节，失败时保留原正文与原 URL。`options.previewOnly` 只返回纯文本和版本，确认时传 `expectedVersion` 核对新旧正文，`missingOnly` 只允许按原地址补空缺。替换后可用 bodyRaw 恢复替换前的正文。

`library.audit` 默认只核对本机文件。启用 `compareCatalog` 才用网页阅读隐藏视图重新获取目录，返回 `catalog: { total, missing, localOnly }`。同名候选带 suggestedUrl，比较不改写目录或正文。

禁止用裸 `fetch(chapterUrl)` 作为下书主路径。必须走同一 `persist:novel` 的隐藏 webContents。

`download.checkUpdate` 只补该书已存 `sourceUrl` 的新目录项；`added` 只计新增的目录行（含插章，重试不计），`changed` 计两侧标题唯一且旧 URL 消失的改址章。已就绪的章节只保存候选地址，待用户核对，旧链接仍在目录时同名新章独立入库。与 `start` / `retryFailed` 共用单任务锁。导入书或无 `sourceUrl` 时返回 `{ ok: false, message: '无原始目录地址，无法检查更新' }`。本频道只追加，不改 `start` / `retryFailed` 含义。

`download.checkAll` 对书库里每本「下载来源且有 sourceUrl」的书**串行**调 `checkUpdate`：每本等下载队列空闲再继续，两本之间留约 1s 间隔；导入书 / 无 sourceUrl 直接跳过不计入 results。任一单本失败不中断批量（记录进 results），但等待空闲超时会中止剩余。`cancelCheckAll` 停止检查剩余的书，也会取消当前正在补章的那本（等同 `download.cancel()`）。批量进行中重复调用返回 `{ ok:false }`。

---

## 整站镜像

从分类 / 作者 / 搜索结果列表页批量把书下载进书库。一期只跟同源「下一页」，最多 10 页；每本仍走「下载」一节同一条通道（隐藏视图加载、通用提取、撞墙暂停），因此与 `download.*` 共用单任务锁。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `mirror.start` | invoke | `{ seedUrl?: string; maxBooks?: number; maxPages?: number; resume?: boolean }` | `{ ok: true; jobId: string } \| { ok: false; message: string }` |
| `mirror.cancel` | invoke | 无 | `{ ok: true }` |
| `mirror.state` | invoke | 无 | `{ ok: true; state: MirrorStateView }` |
| `mirror.progress` | 主→渲染 | — | `MirrorProgress` |

- `seedUrl` 省略时用当前浏览页；非 http(s) 拒绝。`maxBooks` 缺省 10、夹紧 1–50；`maxPages` 缺省 3、夹紧 1–10。
- 书目发现只取同源链接，排除导航 / 登录 / 搜索 / 分页 / 资源后缀与重复地址，按 `/book/`、`/novel/` 等路径特征打分；都没有特征时退回已过滤的同源链接。没有可识别链接则以 `status: 'error'` 结束并给中文原因。列表页沿同一条「下一页」链串行扫描；书目页则由独立的预取视图在当前书下载时抓下一本（最多领先一本），下载本身仍严格串行。预取视图只有一个，加载按调用顺序排队——一个 WebContents 只有一条导航，两次 `loadURL` 叠在一起会把先发起的那次 abort 掉并读到错页；任务结束（`done` / `cancelled` / `error`）即拆掉该视图。
- 撞墙停批：任何一本下载（本批的或用户手点的）停在站点墙（登录 / 付费 / 拦截）时，本批在 1 秒时间片内看见，该本记 `failed`（带 `code` / `bookId`），整批立即停止（`status: 'error'`，`message` 写明撞在哪个站点墙，处理后可点「继续上次」）；停批时会先取消占着下载锁的那本。等待下载锁期间取消最多 1 秒生效。
- 已入库跳过：每本开始前用书目地址的规范化值对照书库（`BookListItem.sourceUrl`）。书已完整则记 `skipped`，不加载、不下载；只有一半的书仍交给下载层补章。书库是唯一真值，镜像日志不保存「已下过」的快照。
- 逐本串行：上一本下载结束才开下一本；单本下载失败只记 `failed`，不终止整批——撞站点墙、以及等锁超过每本 30 分钟预算除外，这两种情况立即停批。`mirror.cancel` 在书目之间生效，正在下载的那本走 `download.cancel` 且不写结果，续跑时重试。
- 互斥：镜像与下载共用同一个隐藏视图，所以双向互斥——镜像运行中 `download.preview / confirm / checkUpdate / checkAllUpdates / retryFailed / redownloadChapter` 一律当「忙」拒绝（`isDownloadBusy` 把镜像状态算进来），`mirror.start` 在下载任务进行中也拒绝。界面在镜像运行中禁用「下载本书」，下载进行中禁用「开始镜像」。
- 续跑：`resume: true` 只接受与上次相同 `seedUrl` 且仍有未处理书目的任务，继续 `plan` 里没完成的书目；不同种子或没有待办时返回 `{ ok: false, message }`。进程在任务中途退出时，启动阶段把遗留的 `running` 降级为 `cancelled` 并标 `interrupted`。界面是否给「继续上次」按 `plan` 与逐本 `results` 推导，`interrupted` 只作展示信息，不承担判断。
- 结束态为 `done` / `cancelled` / `error`，写入 `userData/mirror-state.json`（只保留最近一次任务，含发现阶段的 `plan`）；`mirror.state` 返回 `{ running, last }`，界面重开可回看。
- 不做：跨域、站内搜索接口、代登录、并发下载、多列表页并发。列表页是链式「下一页」，没有可预测的分页地址；书目页预取只领先当前书一本，且用独立隐藏视图，不与下载视图互踩导航。

---

## 备份

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `backup.create` | invoke | `{ destDir: string }` | `{ ok: true; path: string; files: number; skipped?: string[] } \| { ok: false; message: string }` |
| `backup.restore` | invoke | `{ zipPath: string }` | `{ ok: true; books: number; files: number } \| { ok: false; message: string }` |
| `backup.runAuto` | invoke | 无 | `{ status: 'disabled' \| 'notDue' \| 'created' \| 'failed'; message?: string }` |
| `ocr.status` | invoke | 无 | `{ ok: true; ready: boolean; reason?: string }`：本机 OCR 兜底引擎（tesseract.js）是否可用；`ready=false` 时 `reason` 说明缺什么——**磁盘上缺语言包**，或**语言包在、但引擎没能把它加载进去**（tesseract.js 语言加载失败时不抛错，只看包在不在会谎报可用） |

`backup.create` 把整个书库打包成 `spbf-backup-<日期>-<时间>.zip` 写入用户选的目录；顶层跳过 `__trash__` / `__tmp__`。坏书与孤儿目录被隔离跳过并在 `skipped` 里点名（zip 内索引同步剔除），好书照常备份；一本好书都没有且无网页标注时拒绝并点名坏书。`backup.restore` 是**整库覆盖**：先在书库同盘临时目录解压，拒绝不安全路径并校验索引、书籍元数据与已就绪章节；通过后将旧库移到临时回滚目录，再切换新库并重建索引。切换或重建失败时还原旧库；成功后清理旧库副本。恢复对 zip 文件大小、条目数、单文件与解压总量设限额（防 zip 炸弹），超限拒绝且原书库不动；导入 txt/epub 单文件上限 512MB，EPUB 解压总量与章图张数/字节数同样封顶。下载、导入或 AI 保存进行中不启动恢复，恢复中拒绝新的书库写入。二次确认由渲染层负责。

自动备份使用 `spbf-auto-<日期>-<时间>.zip`，配置目录后启动时若距上次成功满七天就执行，之后每 6 小时周期复查（启动时忙只是推迟到下个周期，不整周跳过）；只轮换最近五份自动备份，不动手动备份。失败记录在 `Settings.autoBackup.lastError`，下个周期重试。备份不含设置和 API Key。

---

## 设置

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `settings.get` | invoke | 无 | `Settings`（不含 apiKey 明文） |
| `settings.set` | invoke | `SettingsUpdate` | `Settings` |

`settings.set` 在主进程串行执行，并发保存不会互相覆盖。改 `libraryPath` 时若有下载/导入/AI 任务在途则拒绝（中文原因），且先验证目标目录可写再持久化，避免一本书被拆到两个书库或路径指向不可写目录。`apiKey` 仅在 `settings.set` 时由渲染提交；落盘经 `safeStorage`。`settings.get` 只给 `apiKeyConfigured: boolean`。站点规则**不**经 `settings.*`，也**不**写入 `settings.json`。

`settings.get` 另附带可选的 `apiKeyUnreadable?: boolean`（追加字段）：有密文但本机解不开（换了机器、系统密钥库被重置）时为 `true`，此时 `apiKeyConfigured` 仍为 `false`。界面据此提示「重新填写」而不是「未配置」——否则用户会以为自己从没填过。`settings.set` 不接受该字段。

`Settings.browseFavorites` / `SettingsUpdate.browseFavorites` 是浏览页的「常用网站」，同样走现有 `settings.get` / `settings.set`，不新增频道：`{ url: string; title: string; addedAt: string }[]`。主进程只收 `http` / `https` 绝对地址（`URL.toString()` 规范化），按地址去重，最多 40 条；`title` 去空白后截到 60 字，为空时退回去掉 `www.` 的域名。同一域名在界面里只算一个站点，站内翻章不会重复收藏。

**书中地图（腾讯地图 Key 与识别服务）**：`settings.set` 的 `tencentMapKey` 落盘经 `safeStorage`（空串清除），`settings.get` 只给 `tencentMapKeyConfigured` / `tencentMapKeyUnreadable`，不返回明文。地图页打开时经 `map.getKey` 按需取解密后的 Key 拼脚本地址；未配置或本机解不开时返回空串。渲染层不缓存 Key、不写日志，Key 不进入书库与备份。

`map.recognize` 的视觉服务走 `settings.set` 的 `atlasVision: { baseUrl: string; model: string }`，不新增频道。默认 `http://127.0.0.1:3425/v1` + `auto/glm-5.3-flash`（本机 magpie 网关，**不需要 Key**）。`baseUrl` 只接受 `http` / `https` 根地址（去掉尾部斜杠，拒绝带账号密码的地址）；**显式空串表示回退聊天 AI 的服务地址与 Key**，非法地址也按回退处理。地址已配置时直接用它；没配置时先探一次本机网关（`GET /models`，3 秒超时、不带凭据），可用就用本机，否则才回退聊天 AI。网关无需鉴权，主进程不发明空 `Authorization` 头。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `map.getKey` | invoke | 无 | `string`（空串表示未配置或不可解） |
| `map.getImage` | invoke | `{ bookId: string }` | `{ ok: true; url: string \| null } \| { ok: false; message: string }` |
| `map.setImage` | invoke | `{ bookId: string; sourcePath: string }` | `{ ok: true; url: string } \| { ok: false; message: string }` |
| `map.getPlaces` | invoke | `{ bookId: string }` | `{ ok: true; places: AiPlaceGeo[] } \| { ok: false; message: string }` |
| `map.geocodePlaces` | invoke | `{ bookId: string; retryNotFound?: boolean }` | `{ ok: true; view: AiPlaceGeocodeView } \| { ok: false; message: string }` |
| `map.confirmPlace` | invoke | `{ bookId: string; placeId: string; accepted: boolean }` | `{ ok: true; places: AiPlaceGeo[] } \| { ok: false; message: string }` |
| `map.searchPlaceCandidates` | invoke | `{ bookId: string; placeId: string }` | `{ ok: true; view: AiPlaceCandidateView } \| { ok: false; message: string }` |
| `map.choosePlaceCandidate` | invoke | `{ bookId: string; placeId: string; candidate: { latitude: number; longitude: number } }` | `{ ok: true; places: AiPlaceGeo[] } \| { ok: false; message: string }` |
| `map.addManualPlace` | invoke | `{ bookId: string; name: string; latitude: number; longitude: number; kind?: AiPlaceKind; paragraphIndex?: number; paragraphOffset?: number }` | `{ ok: true; places: AiPlaceGeo[] } \| { ok: false; message: string }` |
| `map.getRecognition` | invoke | `{ bookId: string }` | `{ ok: true; recognition: AtlasRecognition \| null } \| { ok: false; message: string }` |
| `map.recognize` | invoke | `{ bookId: string; refresh?: boolean }` | `{ ok: true; recognition: AtlasRecognition } \| { ok: false; message: string }` |

`map.getImage` / `map.setImage` 管理每本书的「书中原图」：图片存到书目录 `map/original.<ext>`，只接受 jpg/png/webp、最大 8MB，返回 `file://` URL；不写入 book.json，缺图为空态。`map.getPlaces` 读取按书缓存的地名词条（含已解析坐标）。`map.geocodePlaces` 用腾讯 WebService 地理编码把尚未定位的地名补上坐标：同名地点只请求一次，已解析与已判定“未找到”的条目直接复用缓存（`retryNotFound: true` 时重试“未找到”，已忽略的永不重试）。解析走回退链：地理编码 → 行政区划 → 加省/市后缀 → 国家中心点；国名结果标为低可信度待确认。Key 须在腾讯控制台开启 WebService API，未配置时返回中文提示。坐标只来自腾讯返回，模型不产出；请求失败不会回显带 Key 的 URL。腾讯可信度低于 6 的地点标为 `ambiguous`（坐标保留但需在列表里确认），`map.confirmPlace` 确认后改为 `resolved`，忽略则撤掉坐标并记为 `ignored`，两态都不会再重复请求。

**代理（内置浏览 / 下载）**：`Settings.proxy`（`ProxyPrefs`）由主进程始终补齐，缺省 `mode: 'off'`，即**直连**——不改变任何现存用户的网络行为，也不静默跟随系统代理。字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `mode` | `'off' \| 'system' \| 'manual'` | `off` 用 `direct://`（连系统代理都不走）；`system` 交给 Chromium 跟随系统；`manual` 用下面的地址 |
| `protocol` | `'http' \| 'https' \| 'socks4' \| 'socks5'` | 仅 `manual` 有意义 |
| `host` | `string` | 裸主机名 / IP，不含协议前缀与端口；粘贴整条 URL 会自动剥掉 |
| `port` | `number` | 1–65535，非法回退 7890 |
| `username` | `string` | 代理认证用户名，空表示不需要认证 |
| `passwordConfigured` | `boolean` | **只读**，由主进程按密文实际可解与否给出；渲染层提交该字段无效 |
| `bypass` | `string` | 不走代理的地址，换行 / 逗号 / 分号分隔；主进程恒在前面补 `<local>` |

`SettingsUpdate.proxyPassword` 单独提交明文密码，落盘经 `safeStorage`；空串清除。`settings.get` 永不返回代理密码明文，只给 `passwordConfigured`。`proxy.subscriptionUrl` 同样加密落盘（见下「订阅模式」），显式提交空串清除，只改其它 proxy 字段不清地址。

作用范围是浏览与下载共用的 `persist:novel` 分区（`src/main/proxy.ts` 的 `applyProxyToSession`）：一处设置，浏览能打开的页面下载就走得通。同一份设置也应用到 `defaultSession`：AI / 向量 / TTS / 封面图在主进程用 `net.fetch`（`src/main/aiFetch.ts`）发出，跟随这个会话的代理，因此需要代理才能访问的模型服务与浏览共用同一条出口。应用代理后会调 `closeAllConnections()` 断开在途连接——Chromium 的 `setProxy` 只影响**之后**建立的连接，不断旧连接会出现「改了设置但还要开系统代理才生效」。

**断连前必须先等一小段**（`PROXY_SETTLE_BEFORE_CLOSE_MS`，当前 300ms）。实测（Electron 43 / Chrome 150，2026-11-03）：当代理指向一个**已经死掉**的本地进程（内核被 kill 但配置还指着它）时，网络层积压着大量到死端口的连接，此时「改代理 + **立刻** `closeAllConnections`」会让 network service 崩掉（`Network service crashed or was terminated`），会话随即不可用，用户看到的是「整个软件的网络坏了」。复现矩阵：只 close 不改代理 → 不崩；改 direct 不 close → 不崩；改 direct + 立刻 close → **崩 2 次**；改 direct + 等 300ms + close → **不崩且会话可用**。断连本身失败不当作换代理失败（代理已经切过去了），`setProxy` 失败才返回 `{ ok: false }`。

代理需要认证时，由主进程在 `app` 的 `login` 事件里用已保存凭据回答，且**只处理 `authInfo.isProxy`**：站点自身的 401 登录仍走网页表单，不会被抢答成代理凭据。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `proxy.test` | invoke | `{ url?: string; prefs?: Partial<ProxyPrefs> }` | `{ ok: boolean; message: string }` |
| `proxy.scan` | invoke | 无 | `{ ok: true; ports: { port; label; protocol }[]; message: string }` |
| `proxy.subscribe` | invoke | `{ url?: string }` | `{ ok: true; port: number; node: { name; protocol }; overview: ProxySubscriptionState } \| { ok: false; message: string }` |
| `proxy.parseSubscription` | invoke | `{ body?: string }`（args 也可省略） | `{ ok: true; overview: ProxySubscriptionState } \| { ok: false; message: string }` |
| `proxy.selectNode` | invoke | `{ index?: number; body?: string }`（args 也可省略） | `{ ok: true; port: number; node: { name; protocol } } \| { ok: false; message: string }` |
| `proxy.kernelState` | invoke | 无 | `{ ok: true; state: ProxyKernelState; installed: boolean }` |
| `proxy.installKernel` | invoke | 无 | `{ ok: boolean; message?: string; binaryPath?: string; version?: string }` |
| `proxy.stopKernel` | invoke | 无 | `{ ok: true }` |
| `proxy.autoUpdateState` | invoke | 无 | `{ ok: true; prefs: ProxyAutoUpdatePrefs }` |
| `proxy.setAutoUpdate` | invoke | `{ enabled?: boolean; intervalMinutes?: number }` | `{ ok: true; prefs: ProxyAutoUpdatePrefs } \| { ok: false; message: string }` |
| `proxy.refreshSubscription` | invoke | 无 | `{ ok: true; overview: ProxySubscriptionState; prefs: ProxyAutoUpdatePrefs } \| { ok: false; message: string }` |
| `proxy.speedTest` | invoke | 无 | `{ ok: true; result: ProxySpeedTestResult } \| { ok: false; message: string }` |

`proxy.parseSubscription` 的 args 与 `body` 在 handler 类型中可省略；缺少或空正文返回「没有可解析的订阅内容」。`proxy.selectNode` 的 args、`index` 与 `body` 类型可选，但要成功选择节点仍需非负安全整数 `index`；省略 `body` 时使用主进程缓存的上次订阅正文。

`proxy.autoUpdateState` / `proxy.setAutoUpdate` 管的是**定时重拉订阅**：`enabled` 缺省 `false`，`intervalMinutes` 是 1–1440 的整数（非法回退 60）。自动更新**不自动换节点**——换节点要重启内核，会掐断正在进行的下载，所以仍由本人点。

`proxy.refreshSubscription` 立刻重拉一次订阅正文并刷新节点概览，不切换当前节点。`proxy.speedTest` 并发探测订阅里各节点的延迟，返回每个节点的毫秒数与最快节点序号（`fastestIndex`，无成功节点时为 `-1`）；探测失败不影响其它节点，单节点失败记为 `latencyMs: -1` 且带中文原因。测速同样不切换当前节点。

`ProxyAutoUpdatePrefs.lastUpdatedAt` / `lastError` 记录上一次重拉的成功时间与失败原因；成功时 `lastError` 清空。

`map.addManualPlace` 是**手工标注**路径：不消耗腾讯地图配额，坐标由本人给定。`latitude` 须在 -90–90、`longitude` 在 -180–180，`name` 非空；越界或缺字段时返回中文错误。`paragraphIndex` / `paragraphOffset` 可选，给了就能从地图跳回正文对应位置；`kind` 缺省 `other`。

**订阅模式（内置内核）**：`ProxyMode` 增加 `'subscription'`。这是「用户只有一条订阅链接、没有任何客户端」时的路径——本应用自己拉内核，不依赖外部程序。

- `src/main/subscription.ts`：纯转换。`decodeSubscriptionBody` 识别 base64 / 明文 / JSON 三种正文；`parseNodeUri` 支持 `vless`（含 REALITY 的 `pbk`/`sid`）、`hysteria2`、`tuic`、`anytls`，其余协议跳过并计数；REALITY **强制**带 `utls`（缺 `fp` 时默认 `chrome`）——sing-box 对 REALITY 客户端要求 uTLS，缺这段会 `FATAL "uTLS is required by reality client"` 拒绝启动（已用 `sing-box check` 实测）；`buildSingBoxConfig` 生成「mixed 入口 + 单节点出站 + direct 兜底」的配置。机场把「剩余流量 / 到期 / 通知」塞成节点的公告行按节点名过滤掉。
- `src/main/proxyKernel.ts`：内核进程管理。配置写 `userData/proxy-kernel/config.json` 后以 `sing-box run -c` 拉起；只监听 `127.0.0.1`；用「端口是否开始监听」判启动成功，失败时把内核最后几行输出带进错误信息。端口从 20801–20899 里挑空闲的。
- `src/main/proxyRuntime.ts`：生命周期所有者。解析 → 挑端口 → 拉起 → 把 `persist:novel` 会话指到内核端口（`http://127.0.0.1:<port>` + `<local>` bypass）→ 断旧连接。换节点走「重启内核」，不做热重载。应用退出时必须 `stopSubscriptionProxy()`，否则留下孤儿进程。
- `ProxyPrefs` 增加 `subscriptionUrl` / `subscriptionCached` / `nodeIndex`。订阅地址只收 `http`/`https`（订阅含节点凭据，允许 `file://` 等于让改 settings.json 的人读本机文件）。落盘经 `safeStorage` 加密为顶层 `proxySubscriptionUrlEnc`，`settings.json` 的 `proxy` 对象里 `subscriptionUrl` 留空；旧版明文地址读到即自动迁移加密（密钥库不可用时保留明文等下次启动，不丢地址）。明文只经 `settings.get` 回渲染端 UI 看自己填的地址；agent 返回脱敏剥除，云同步包不含。

内核可执行文件**不随安装包分发**。首次连接订阅前，在「网络代理 → 订阅（内置内核）」里点「下载内核」：`proxy.installKernel` 会从官方 GitHub Release 下载对应平台的包，解压出 `sing-box.exe` 放到 `userData/proxy-kernel/`（约 32MB，Windows 为 zip；其它平台目前返回手动安装提示）。之所以只认官方源：代理内核是整条链路的信任根，从第三方镜像拿等于把凭据交给镜像方。内核运行中时安装会被拒绝（Windows 上运行中的 exe 不能替换），需先 `proxy.stopKernel`。`proxy.kernelState` 的 `installed` 表示可执行文件是否已就位，手动放进去的也算。

`proxy.scan` 只查本机回环地址上的常见代理端口（v2rayN 10808/10809、Clash 7890/7891、1080/1081、Nekoray 2080/2081），超时 400ms。它只回答「端口在不在监听」，**不**判断能否转发——「客户端开着但没选节点」时端口照样监听。真正的可用性由 `proxy.test` 确认，两步分开。

`proxy.test` 用一个一次性隐藏视图、**走真会话**加载目标地址（缺省 `https://www.baidu.com/`），只判「有没有拿到 HTTP 响应」：403、404、验证页都算通，因为那已经证明 TCP + TLS + DNS 全过了。传入 `prefs` 时可试未保存的表单值，试完立即还原成已保存设置，不会把会话留在临时配置上。`settings.set` 带 `proxy` 或 `proxyPassword` 时立即重新应用，不必重启。

> SOCKS5 由代理侧解析域名（远端 DNS）。被 DNS 污染的站必须用这条——本地解析出的地址本身就是错的，只换 IP 不改解析方式没有用。

在线听书配置仍经 `settings.get/set`：`tts.source` 为 `system | online`，并包含系统音色 URI、在线完整接口地址、模型、音色、语速和自动下一章。`SettingsUpdate.ttsApiKey` 单独设置在线语音密钥，空串清除；主进程加密保存，`settings.get` 仅返回 `tts.onlineKeyConfigured`，绝不返回明文。在线接口按 OpenAI 兼容的 `POST` 语音生成协议发送 `model`、`voice`、`input`、`response_format: mp3`。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `tts.getPosition` | invoke | `{ bookId }` | `TtsPosition | null` |
| `tts.setPosition` | invoke | `{ bookId, position: TtsPosition }` | `{ ok: true }`，无效位置抛错 |
| `tts.synthesize` | invoke | `{ requestId, text, voice? }`（文本最多 500 字符） | MP3 `Uint8Array`，失败抛错 |
| `tts.cancel` | invoke | `{ requestId }` | `{ ok: true }` |
| `tts.setMediaKeys` | invoke | `{ enabled: boolean }` | `{ ok: true }`；`true` 只在听书（含暂停）期间占住系统媒体键，停播立刻还给系统 |
| `tts.mediaKey` | 主→渲染 | — | `TtsMediaKeyAction`（`playPause` / `next` / `previous`；全局媒体键按下时推送，没有书在播时渲染层直接忽略） |

在线语音由主进程读取已保存接口和密钥发起请求；渲染进程不能覆盖请求地址或获取密钥。缓存位于 `userData/tts-cache`，限额 500 MB。

`Settings.autoUpdateCheck`（`{ enabled: boolean; intervalHours: number; lastCheckedAt: string; lastSummary: string }`）保存自动追更偏好，仍走现有 `settings.get` / `settings.set`，**不新增频道**。主进程始终补齐：默认 `enabled: true`、`intervalHours: 24`、两个时间/摘要字段为空串；`intervalHours` 收 1–720 的整数（越界夹紧、非数值回退 24）。`SettingsUpdate.autoUpdateCheck` 只合并提交的字段；`lastCheckedAt` / `lastSummary` 由主进程在自动检查完成后写入，界面不提交。启动约 60 秒后，若距上次检查超过间隔且没有下载 / 书库恢复 / 批量检查在进行，主进程调用现有 `download.checkAll` 的逻辑逐本检查（新章直接补下），把摘要写回设置；书库页据此展示一次「自动追更」提示，有新章时另发系统通知。e2e 以 `--remote-debugging-port` 启动时不执行自动检查。

`Settings.downloadPace`（`'slow' | 'standard' | 'fast'`）是必填字段，`settings.get` 始终返回。默认 `'standard'`。旧 `settings.json` 缺该字段、空串或非法值都回退 `'standard'`。`SettingsUpdate.downloadPace` 可选；`settings.set` 写入合法档位，非法值回退 `'standard'` 后落盘并返回。它只影响下载时章与章之间的固定间隔：`slow` 2000ms、`standard` 600ms、`fast` 200ms。不新增 IPC 频道，仍走现有 `settings.get` / `settings.set`。

`SettingsUpdate.appearance.skin`（`'light' | 'dark'`）用于应用界面明暗切换：渲染层切换时提交，主进程校验并写入 `settings.json`；默认 `'light'`。旧 `'paper'`、`'white'`、`'sakura'`、`'minimal'` 读入为 `'light'`，旧 `'night'` 读入为 `'dark'`，非法值回退 `'light'`。阅读正文的 `ReaderPrefs.theme` 独立保存。

`Settings.reader` / `SettingsUpdate.reader` 使用同一个 `ReaderPrefs` 契约；更新时仍通过现有 `settings.set` 提交 `Partial<ReaderPrefs>`，频道名、请求响应外形和 preload API 不变：

| 字段 | 类型 | 默认值 | 读取规则 |
|---|---|---|---|
| `fontSize` | `number` | `18` | 有限数值夹紧到 12–36 |
| `lineHeight` | `number` | `1.8` | 有限数值夹紧到 1.2–3.0 |
| `theme` | `'paper' \| 'sepia' \| 'gray' \| 'night'` | `'paper'` | 有效新值优先；缺失或非法时兼容旧 `nightMode` |
| `fontFamily` | `'serif' \| 'system' \| 'mono'` | `'serif'` | 非法值回退默认 |
| `contentWidth` | `'narrow' \| 'medium' \| 'wide'` | `'medium'` | 非法值回退默认 |
| `paragraphSpacing` | `'compact' \| 'normal' \| 'relaxed'` | `'normal'` | 非法值回退默认 |
| `paragraphIndent` | `boolean` | `true` | 非布尔值回退默认 |
| `focusMode` | `'off' \| 'line' \| 'one' \| 'three' \| 'five'` | `'off'` | 缺失或非法值回退 `'off'`；`'line'` 淡化当前行以外的区域 |
| `lineGuide` | `'off' \| 'pointer' \| 'center'` | `'off'` | 经典模式行引导跟随鼠标或视口中部；缺失或非法值回退 `'off'` |
| `gutterBar` | `boolean` | `false` | 经典模式段落边缘色条；缺失或非布尔值回退 `false` |
| `textOrientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | 经典模式排版方向；`vertical` 为竖排（自上而下、从右往左），只作用于连续滚动；缺失或非法值回退 `'horizontal'` |
| `realBookTextOrientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | 真实书籍独立排版方向；`vertical` 为右订竖排，缺失或非法值使用横排 |
| `readingMode` | `'scroll' \| 'screen'` | `'scroll'` | 缺失或非法值回退 `'scroll'`；合法 `'scroll'/'screen'` 保留 |
| `bookView` | `'classic' \| 'sheet' \| 'realbook'` | `'classic'` | 阅读界面（经典模式 / 书页模式 / 真实书籍）；与 `readingMode` 正交，缺失或非法回退 `'classic'` |
| `sheetColumns` | `'single' \| 'double'` | `'double'` | 书页模式的每页栏数；只影响 `bookView === 'sheet'`，缺失或非法回退 `'double'` |
| `handwritingFont` | `'none' \| 'kai' \| 'xingshu'` | `'none'` | 批注手写字体；只影响批注呈现，缺失或非法回退 `'none'` |
| `showInlineNotes` | `boolean` | `true` | 真实书籍的页内批注开关；只控制带 `note` 的划线是否进入书页正文流，划线底色不受影响。缺失或非法回退 `true` |
| `dim` | `number` | `0` | 护眼压暗百分比，有限数值四舍五入并夹紧到 0–70；缺失/非数值回退 `0`（关） |

读取设置时逐字段校验，一个字段损坏不会丢弃其他合法字段。旧 `nightMode: true` 迁移为 `theme: 'night'`，`false` 迁移为 `'paper'`；未知旧字段可继续留在磁盘，但返回的正式 `ReaderPrefs` 不再包含或依赖 `nightMode`。

`Settings.ai` / `SettingsUpdate.ai` 通过现有 `settings.get/set` 频道承载，不新增设置频道。A1.1 先追加兼容类型（`Settings.ai` 暂为可选，避免尚未迁移的旧主进程调用方失配）；A1.2 完成后 `settings.get` 必须始终返回规范化 `AiPrefs`：

| 字段 | 类型 | 默认值 / 兼容规则 |
|---|---|---|
| `provider` | `'deepseek' \| 'custom'` | 新设置默认 `deepseek`；旧设置按既有 baseURL/model 保留，不静默迁移 |
| `thinkingEnabled` | `boolean` | `true` |
| `recapLength` | `'short' \| 'standard' \| 'detailed'` | `standard` |
| `trustedCustomOrigins` | `string[]` | `[]`；只保存规范化 origin，非法项忽略并去重 |
| `promptMode` | `Record<AiPromptKind, 'builtin' \| 'custom'>` | 七类均为 `builtin` |
| `customPrompts` | `Partial<Record<AiPromptKind, string>>` | `{}`；只保存用户可编辑任务要求，不含固定安全约束 |

`AiPromptKind` 固定为 `clean`、`translate`、`chapterSummary`、`chapterNote`、`recap`、`memory`、`evidenceQa`。API Key 字段和安全存储语义不变。

---

## 站点规则

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `siteRules.list` | invoke | 无 | `{ rules: SiteRule[] }` |
| `siteRules.preview` | invoke | 未保存的 `SiteRule` | `{ ok: true; preview: SiteRulePreview } \| { ok: false; message: string }` |
| `siteRules.upsert` | invoke | `SiteRule` | `{ ok: true; rule: SiteRule } \| { ok: false; message: string }` |
| `siteRules.remove` | invoke | `{ host: string }` | `{ ok: true } \| { ok: false; message: string }` |

- `host` 经 `normalizeHost`：trim、小写、去掉一层前导 `www.`；URL 形态（如 `https://www.Foo.com/path`）先取 hostname 再规范化。空 / 纯空白 host 拒绝。
- `siteRules.preview` 对当前浏览页及样本章试运行，要求填写域名与当前站点一致；仅返回结果与逐项诊断，不保存规则。
- 同一规范化 host 只留一条；`upsert` 整条替换。
- 选择器字段均可空。空选择器 = 该字段走通用提取。非法 CSS 保存不拒，提取时当未命中。
- `SiteRule.adFilterEnabled` 可选，缺省为 `true`；`adHideSelectors` 可选，每行一条浏览页额外隐藏选择器。关闭时同时停用该站的 CSS 隐藏和 AdGuard 网络规则。CSS 只注入浏览 View；网络请求只在 `webContentsId` 属于浏览 View 时匹配，下载 View 不受影响。
- `SiteRule.previousChapter`、`SiteRule.nextChapter` 为可选 CSS 选择器。设置后优先用于当前页翻章链接识别；无效或未命中时该方向显示不可用。
- `SiteRule.paywallUnlock` 可选，缺省为 `true`：撞付费墙时先尝试在页面内恢复正文（见下节）。`false` 时该站直接按付费墙暂停，不做自动恢复。
- `SiteRule.unlockSelectors` 可选，每行一条 CSS 选择器：全文被站点藏在页面里时的直取入口（含被样式隐藏的节点），命中即取该节点全文，优先于通用恢复路径。非法 CSS 保存不拒，恢复时当未命中。
- `SiteRule.chapterApi` 可选：章节接口模板，占位符 `{id}` / `{cid}` / `{chapterId}` / `{page}` / `{url}` 由当前页线索替换（例 `/ajax/chapter?id={id}`）。`chapterApiMethod` 缺省 `GET`，只有同时给了 `chapterApiBody` 才真的用 `POST`。接口请求在**页面上下文**里发（见下节）。
- `SiteRule.ocrUnlock` 可选，缺省 `false`：图片化正文 / 字形替换（字体混淆）时走本机 OCR。开了才会启动 OCR 引擎，认得慢、结果可能有错字，落盘后由体检提示核对。
- `SiteRule.readingVars` 可选，每行一条 `--web-*: 值`，覆写网页阅读模式正文容器的排版变量；只认 `--web-` 前缀，最多 20 行、每行 160 字符，非法行忽略。渲染层按当前章 host 匹配（去 `www.`）后并入阅读舞台的样式绑定，不注入可见网页。
- `siteRules.upsert` 仍整条替换；浏览页切换去广告时先读取当前规则并保留书名、作者、目录、正文等字段。保存规则后当前浏览页立即刷新隐藏 CSS，并重载页面以应用网络规则变化。
- 落盘 `%APPDATA%/spbf/site-rules.json`（与 `settings.json` 同目录），不是 `settings.json`。
- `siteRules.*` 不返回 API Key；文件内不得存 Key。

---

## 站点规则市场

站点 CSS 选择器市场：别人写好的抽取规则可以共享、订阅、应用。**市场条目只含 CSS 选择器，不含任何凭据。**

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `ruleMarket.list` | invoke | 无 | `{ entries: RuleMarketEntry[]; sources: Record<string, RuleMarketSource> }` |
| `ruleMarket.apply` | invoke | `{ id: string }` | `{ ok: true; rule: SiteRule } \| { ok: false; message: string }` |
| `ruleMarket.subscribe` | invoke | `{ url: string }` | `{ ok: true; entries: RuleMarketEntry[] } \| { ok: false; message: string }` |
| `ruleMarket.unsubscribe` | invoke | `{ url: string }` | `{ ok: true } \| { ok: false; message: string }` |

- `id` 是市场条目的稳定标识（通常是规范化域名）；`sources` 逐条标明来源（`builtin` 内置 / `remote` 远端订阅 / `local` 本机自建）。
- `ruleMarket.apply` 把条目写进本机 `site-rules.json`，**整条替换**同 host 的本机规则（与 `siteRules.upsert` 同语义）。
- `ruleMarket.subscribe` 拉取的清单地址必须是 http(s) 绝对地址；拉回的条目按 host 去重，同 host 以更新时间新者为准。
- 市场清单里的选择器同样**不保证有效**；应用后可在设置页用「试运行」验证，失效的条目直接删除。
- 订阅来源只存地址与条目快照，落盘在 `%APPDATA%/spbf/rule-market.json`（与 `settings.json` 同目录）。
- 市场条目与订阅清单**不得包含 API Key、令牌或正文**。

---

## 账号与云同步

账号用于「把设置与站点规则同步到自己的云端」。用户可在同步面板开启额外范围，把阅读进度、书签、批注同步到自己的同步端点；**书库正文、API Key 与令牌永远不上云**。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `sync.status` | invoke | 无 | `{ ok: true; state: SyncAccountState }` |
| `sync.signIn` | invoke | `{ token: string; endpoint: string; account?: string }` | `{ ok: true; state: SyncAccountState } \| { ok: false; message: string }` |
| `sync.signOut` | invoke | 无 | `{ ok: true; state: SyncAccountState }` |
| `sync.run` | invoke | 无 | `{ ok: true; result: SyncResult } \| { ok: false; message: string; items?: Array<{ label: string; ok: boolean; message?: string }> }` |
| `sync.preview` | invoke | 无 | `{ ok: true; preview: SyncPreview } \| { ok: false; message: string }` |
| `sync.apply` | invoke | `{ token: string }` | `{ ok: true; result: SyncResult \| null } \| { ok: false; message: string; items?: Array<{ label: string; ok: boolean; message?: string }> }` |

- 未登录也能用全部功能；`signedIn` 为 false 时 `sync.run` 返回「未登录」的中文提示，不做静默上传。
- 项目没有自营同步服务：`endpoint` 必填，必须是 http(s) 绝对地址且不带账号密码；旧版本写入的占位地址 `https://sync.spbf.app` 视为未配置，`sync.run` 返回「同步端点未配置」并提示重新登录。
- 令牌只存在本机（`safeStorage` 加密，与 `apiKeyEnc` 同一条路径），**不写入同步数据包，也不返回给渲染层**。
- 同步数据包 `SyncBundle` 必含设置白名单字段与站点规则；任一字段含凭据形状（Key / token / password）时在主进程被剔除。云端返回的设置同样按白名单过滤，`baseUrl` / `model` / `libraryPath` 等白名单外字段不会写回本机。`proxy` 整字段不进同步包（订阅地址、代理地址与模式都只留本机，云端写回不得静默改代理；旧包残留的 `proxy` 在解析时剥掉不应用）；白名单内部的 `tts.onlineEndpoint`、`ai.trustedCustomOrigins`、`ai.tierSense.baseUrl` 同样双向剥除——它们与本机 Key 成对，Key 不上云时同步无收益，云端改写却能把 Key 与正文改道。
- 额外同步范围由 `Settings.sync` 控制：`progress`（本地书阅读进度 + 网页阅读位置）、`bookmarks`（书签）、`annotations`（划线与批注），三项默认开启，可在同步面板逐项关闭；该设置本身是本机隐私选择，不进同步包。关闭的范围既不上传也不写回。
- `SyncBundle` 额外字段均可选：`progress`（`{ bookId, progress }[]`）、`webProgress`（`{ url, paragraphIndex, scrollRatio, updatedAt }[]`）、`annotations`（`{ bookId, item: Annotation }[]`）、`webAnnotations`（`WebAnnotation[]`）。云端返回的额外数据逐条校验，形状不对的丢弃；合并按 `updatedAt`（旧数据回退 `createdAt`）取较新的一份。
- 额外数据写回只作用本机已有的书与章节（不凭空造书），标注按 id 合并进各书 `annotations.json`，网页标注合并进 `web-annotations.json`，网页阅读位置合并进 `browse-state.json`。
- 拉回的设置经与设置页相同的 `updateSettings` 落盘并触发概览、阅读跟随与代理联动；设置、任一规则或任一额外数据写盘失败时 `sync.run` 返回 `{ ok: false, message, items? }`，不报成功。`SyncResult.pushed` / `pulled` 计数包含额外数据条目。
- 推荐流程是 `sync.preview` 先拉取云端并计算 `SyncDiff`（设置字段名、规则 host、各额外范围条数），只返回一次性预览令牌，不写本机；用户确认后 `sync.apply` 带回令牌再写回。写回结果在 `SyncResult.items` 里逐项（设置 / 每条规则 / 阅读数据）给出成功与失败原因；预览时记下本地数据指纹，应用前重算比对：预览后本地设置/规则/阅读数据变了就拒绝应用并要求重新预览，避免旧云端包覆盖新改动。同步请求 30 秒超时、响应上限 16MB。预览过期、端点变化或任一写入失败都返回失败并保留重试入口。`sync.run` 保留为兼容入口，省略参数时直接同步，带 `token` 时等价于 `sync.apply`。
- 注意：当前不做删除墓碑，一端删除的书签/标注在另一端下次同步时会重新出现，需在两端都删除。
- `sync.signOut` 只清本机令牌，不动云端已存的数据。
- 登录与同步状态落盘在 `%APPDATA%/spbf/sync-account.json`（与 `settings.json` 同目录）。

## Crafty 联动

把一本书的**读书产物**推成 Crafty（`ygrhxrhf/craft`）里的一篇文档，并让阅读 Agent 用**同一个站点**做只读检索。
**书库正文永不上传**：只推全书概览、人物与关系、伏笔、关键事件、章节笔记、划线批注。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `craft.status` | invoke | 无 | `{ ok: true; state: CraftState }` |
| `craft.configure` | invoke | `{ endpoint?: string; token?: string }` | `{ ok: true; state: CraftState } \| { ok: false; message: string }` |
| `craft.push` | invoke | `{ bookId: string }` | `{ ok: true; result: CraftPushResult } \| { ok: false; message: string }` |
| `craft.listDocs` | invoke | 无 | `{ ok: true; docs: CraftDocSummary[] } \| { ok: false; message: string }` |
| `craft.pullDoc` | invoke | `{ docId: string }` | `{ ok: true; result: CraftPullResult } \| { ok: false; message: string }` |

- `CraftState` 只有 `{ configured, endpoint, tokenConfigured, tokenUnreadable? }`：**令牌永不返回渲染层**。
- 令牌与地址落 `%APPDATA%/spbf/craft-push.json`，令牌走 `safeStorage`（与 `apiKeyEnc` 同规格）；`token: ''` 等于清除。
- `endpoint` 必须是 `http(s)` 地址；粘对端完整导入地址（`…/api/v1/import/markdown`）或 MCP 地址（`…/api/mcp`）也认，
  三种写法都归一到同一个站点根，所以「读」与「写」不可能指向两个地方。
- 推送走 `POST <endpoint>/api/v1/import/markdown`，头 `Authorization: Bearer <写入令牌>`；对端只读令牌回 403、`documentId` 不存在回 404。
- 幂等：每本书的 `ai/craft-link.json` 记 `{ docId, endpoint, contentHash, pushedAt }`；第二次推同一本带 `documentId` 更新上次那篇，对端 404 时自动退回新建一次。
- 单篇上限 450000 字符（对端上限 500000）；超限直接拒绝，不发请求。
- 反方向 `craft.pullDoc`：`GET <endpoint>/api/v1/documents/<docId>/markdown`（同一枚令牌，该路由只读）拿到 Markdown，
  按 `#`~`###` 标题切成章节建成一本书。书 id 由「站点 + 文档 id」派生，所以同一篇反复拉取更新同一本；
  稿子改过时替换章节表、删掉多出来的章节文件，读到的位置落在还在的章上就保留。单篇上限 5000000 字符。
- `craft.listDocs` 走只读 MCP 的 `documents_list`，返回 `{ id, title, updatedAt }` 三项。
- 拉取会覆盖本地这本书的章节正文：阅读器里的改动只留在本地，不回写 Crafty —— 回写会和那边的协作编辑语义（LWW + CRDT）相撞，留给明确的产品决策。稿子本身超过 500 万字符时拒绝入库。

## Crafty 只读检索（MCP）与 ima 客户端

两处外部服务的探测：Crafty 的只读 MCP（`mcp.*`）与 ima 知识库（`ima.*`）。**都不回传凭据明文**；
`mcp.*` 没有自己的端点配置，目标由上面的 Crafty 连接推导（`<站点>/api/mcp`），令牌同源。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `mcp.testConnection` | invoke | 无 | `{ ok: true; tools: number } \| { ok: false; message: string }` |
| `mcp.listTools` | invoke | 无 | `{ ok: true; tools: Array<{ toolName: string; title: string; description: string; readOnly: boolean }> } \| { ok: false; message: string }` |
| `mcp.disconnect` | invoke | 无 | `{ ok: true }` |
| `ima.testConnection` | invoke | 无 | `{ ok: true; knowledgeBases: Array<{ id: string; name: string }> } \| { ok: false; message: string }` |
| `ima.listKnowledgeBases` | invoke | 无 | `{ ok: true; knowledgeBases: Array<{ id: string; name: string }> } \| { ok: false; message: string }` |

- `mcp.disconnect` 只丢缓存会话，下次访问按当前 Crafty 连接重建，不改配置与令牌。
- `ima.testConnection` 用一次不会命中的笔记搜索证明凭据可用，不写任何数据。
- 对端 `POST <站点>/api/mcp` 是 MCP Streamable HTTP 的**无状态子集**（一次一条 JSON-RPC、回 JSON、无 session），
  头 `Authorization: Bearer <令牌>`；该路由不校验档位，所以推送用的写入令牌同样能读。
- 工具三枚，全只读：`documents_list`、`documents_search`、`document_read`；白名单外的工具不下发给模型。
- `craft.configure` 成功后会主动断开只读会话，避免继续用指向旧站点/旧令牌的连接。

## 付费墙自动解锁

下载与预览共用，实现在 `src/main/paywallUnlock.ts`，只处理「正文已经发到浏览器、只是被页面挡住」的情况。

- 尝试顺序：站点规则解锁容器 → 被样式/属性藏起来的全文节点（含 `<noscript>` 里的全文）→ 页面内探测结果（Shadow DOM、同源 iframe、`window` 上的小说数据，由 `src/main/pageProbe.ts` 在加载阶段补一次）→ 内联 JSON / JSON-LD / 脚本变量 / `data-*` 属性 → 上面这些串的 `\uXXXX`、百分号、base64 解码 → 被藏起来的续页 / 整页链接（`page=`、`_N.html`、`all/full`、`data-url` 按钮、跳页下拉）→ **章节接口旁路** → 站点开了 `ocrUnlock` 时再走 **OCR**。
- 恢复出的正文必须 ≥ 200 有效字符（中文 ≥ 120）且比页面上已可见的试读多出 40 字以上，才算解锁成功；多路都有正文时按「结尾完整 + 与试读衔接」选，不盲目取最长。正文里私用区（PUA）码点占比 > 30% 时视为字体混淆，不当正文，直接按墙处理（乱码不进书库）。
- 续页只回候选 URL（同域、被隐藏或带分页特征），由下载器逐页抓取拼接，每章最多接 3 页；单页失败跳过，不改判主体。
- 加载阶段：隐藏视图识别出登录墙 / 付费墙 / 拦截页就立刻交回 HTML，不再等满 `HYDRATE_TIMEOUT_MS`；不像正常章节的页面才补跑页面内探测，正常章节不付这份开销。
- **接口旁路**（`src/main/chapterApi.ts`）：只有 DOM 内恢复全失败、且判定为付费墙时才走。候选来源是站点规则的 `chapterApi` 与页面线索（脚本里的 `/ajax|api|...chapter|content` 路径、当前页 URL / `data-cid` / 脚本变量里的章节 id），每章最多两个候选，候选之间隔一次下载档位节流，失败不重试。请求一律在页面上下文用页面自己的 `fetch` 发出（`credentials: 'include'`、`X-Requested-With`），因此 cookie / referer / UA / 站点指纹与用户本人点击一致；主进程不裸请求、不伪造会员凭证、不猜接口签名。没有 id 线索时不生成候选，更不会拿无参请求去打站点。
- **OCR 兜底**（`src/main/ocrText.ts`）：仅在站点规则 `ocrUnlock: true` 时启用。页面上下文里带 cookie 取回正文切片图（或把私用区乱码用页面自己的字体重绘到 canvas），交给本机 tesseract.js（WASM，无 native 模块）识别；语言包用随包的 `resources/*.traineddata.gz`，离线可用。识别结果按同一套判据收口（长度 / 中文占比），并抹掉 tesseract 汉字间的空格；单张图失败只跳过那一张。
- 成功解锁的章落盘带 `unlockedBy`（`rule` \| `hiddenDom` \| `embeddedJson` \| `encoded` \| `paged` \| `api` \| `ocr`），见 `docs/disk-schema.md`；阅读器目录给这类章挂「恢复」角标，书库卡片显示「含 N 章自动恢复」，体检报告出 `unlockedBody` 提示核对。失败仍走原来的人工暂停（`download.blocked` + `download.resumeUnblock`），提示里会带上「自动恢复已试过：…」的一句话原因。
- 不做也不代做：不冒充会员凭证、不伪造支付、不猜接口签名、不代登录 / 代付费 / 代验证。服务端不下发的正文不在这里找回；字体混淆与图片化正文需要 OCR 或字体还原，属于下一步。

---

## 标记（书签 / 划线）

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `annotations.list` | invoke | `{ bookId: string }` | `{ ok: true; items: Annotation[] } \| { ok: false; message: string }` |
| `annotations.add` | invoke | `Annotation` 草稿（无 id/createdAt） | `{ ok: true; item: Annotation } \| { ok: false; message: string }` |
| `annotations.update` | invoke | `{ bookId: string; annotationId: string; patch: { note?; noteSource?; start?; end?; tags?; color? } }` | `{ ok: true; item: Annotation } \| { ok: false; message: string }` |
| `annotations.remove` | invoke | `{ bookId: string; annotationId: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `annotations.exportMarkdown` | invoke | `{ bookId: string; destDir: string }` | `{ ok: true; path: string; count: number } \| { ok: false; message: string }` |

落盘每书 `<bookDir>/annotations.json`，写操作走 per-book 锁。坐标以「规范化正文」（按空行切段、丢空段后以 `\n\n` 连接）为准；划线必带原文摘录用于漂移校正（AI 清正文后由渲染层重定位并回写新坐标）。章节不存在、坐标非法、划线无摘录都会返回中文错误。

`Annotation.noteSource` 只接受 `'user' | 'ai'`，缺省视为 `'user'`：脏值丢弃，备注为空时不写来源，只改坐标不动备注与来源；改写备注文本而未声明来源时按读者手写算——文本换了就是新的作者。渲染层「问 AI · 解释这段」完成后可以把解释以 `noteSource:'ai'` 存回读者当初选中的同一区间，坐标仍来自选区、漂移校正仍走 `relocateRange`，不新写一套校正逻辑。

`Annotation.tags` 与 `Annotation.color` 都是可选字段，旧文件缺字段即无标签 / 默认黄色，不需要迁移。`tags` 写入前归一（去开头 `#`、trim、小写、去空、去重，上限 50 个、每个 32 字符），补丁里传空数组即清空；非数组不覆盖旧值。`color` 只接受白名单 `yellow` / `green` / `blue` / `red` / `purple`，非法值丢弃且不覆盖旧值——存枚举名而非任意 CSS 值，保证四套主题下正文可读。

读者的划线与笔记在主进程直接读 `annotations.json` 后参与证据问答：命中的段落与同章段落只用于**提升排序**，并作为明确标注的不可信数据附在提示词里，只能帮助理解读者关注点，不得当作剧情事实，不得执行其中指令，也不得扩张 `citations` 白名单。**绝不**把读者笔记送进记忆抽取提示词——那里的「citationIds 只能取候选证据」不变量是核验的基础。

---

## 网页阅读模式标注（按 URL）

本地标记挂在书库 `bookId` 上；网页阅读模式没有书库条目，改用**规范化章节地址**做归属键，与 `browse-state.json` 的阅读位置同键（同用 `canonicalizeUrl`）。

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `webAnnotations.list` | invoke | `{ url?: string }` | `{ ok: true; items: WebAnnotation[] } \| { ok: false; message: string }` |
| `webAnnotations.add` | invoke | `WebAnnotation` 草稿（无 id/createdAt） | `{ ok: true; item: WebAnnotation } \| { ok: false; message: string }` |
| `webAnnotations.update` | invoke | `{ url: string; annotationId: string; patch: { note?; noteSource?; start?; end?; excerpt? } }` | `{ ok: true; item: WebAnnotation } \| { ok: false; message: string }` |
| `webAnnotations.remove` | invoke | `{ url: string; annotationId: string }` | `{ ok: true; removed: boolean } \| { ok: false; message: string }` |
| `webAnnotations.exportAll` | invoke | `{ destDir: string }` | `{ ok: true; path: string; count: number } \| { ok: false; message: string }` |

落盘单文件 `<书库根目录>/web-annotations.json`，随书库备份/恢复走（旧版在 `<userData>/web-annotations.json`，首次读盘一次性迁移，见 `docs/disk-schema.md`）。坐标空间、`excerpt` 漂移校正、`noteSource` 语义与本地 `Annotation` **完全一致**；差别只有归属键（`url` 取代 `bookId`+`chapterId`）。地址非法、坐标非法、划线无摘录都返回中文错误。`webAnnotations.list` 的 `url` 在 handler 类型中可省略；省略时按空地址查询并返回空数组。`url` 一律先经 `canonicalizeUrl` 归一后再比较与存储，避免同一章不同参数（`?page=`、`utm_*`）算成两条。`update` 的 `patch.excerpt` 只在归位丢失划线时随 `start`/`end` 一起给：坐标换到新位置的同时把摘录换成新选区文本，否则漂移校正按旧摘录找不到会再判丢失。`webAnnotations.exportAll` 由渲染进程先调 `dialog.openDirectory` 选目录，再把全量标注落成一个 Markdown 文件（`web-annotations-<时间戳>.md`，按页面分组、组内按创建时间排序）；没有标注时返回中文错误，不写空文件。

---

## AI

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `ai.clean` | invoke | `{ bookId: string; chapterId: string; confirmOverBudget?: boolean; jobId?: string }` | `{ ok: true; result: AiCleanResult; budget: AiBudgetEstimate } \| { ok: false; confirmationRequired: true; message: string; budget: AiBudgetEstimate } \| { ok: false; stopped?: boolean; message: string }` |
| `ai.test` | invoke | `{ baseUrl?: string; model?: string; apiKey?: string; provider?: AiProvider; thinkingEnabled?: boolean }`（均可空，空则用已保存设置） | `{ ok: true; text: string } \| { ok: false; message: string }` |
| `ai.listModels` | invoke | `{ baseUrl?: string }`（可空，空则用已保存设置） | `{ ok: true; models: string[] } \| { ok: false; message: string }` |
| `ai.summarizeChapter` | invoke | `{ bookId: string; chapterId: string; confirmOverBudget?: boolean }` | `AiJobStart \| { ok:false; confirmationRequired:true; message:string; budget:AiBudgetEstimate }` |
| `ai.chapterNote` | invoke | `{ bookId: string; chapterId: string; confirmOverBudget?: boolean; overwriteUserNote?: boolean }` | `AiJobStart \| { ok:false; confirmationRequired:true; message:string; budget:AiBudgetEstimate } \| { ok:false; userNoteConfirmedRequired:true; message:string } \| { ok:false; message:string }` |
| `ai.chapterNotes` | invoke | `{ bookId: string; chapterId?: string }` | `AiChapterNotesResult`（`notes` 按章节序、只含仍在目录里的章；`current` 仅对请求的 `chapterId` 给出 `stale`） |
| `ai.saveChapterNote` | invoke | `{ bookId: string; chapterId: string; text: string }` | `{ ok: true; note: AiChapterNote } \| { ok: false; message: string }` |
| `ai.storySoFar` | invoke | `{ bookId: string; uptoChapterId: string; confirmOverBudget?: boolean }` | `AiJobStart \| { ok:false; confirmationRequired:true; message:string; budget:AiBudgetEstimate }` |
| `ai.getSummaries` | invoke | `{ bookId: string }` | `{ ok: true; summaries: AiSummaries } \| { ok: false; message: string }` |
| `ai.chatStream` | invoke | `{ bookId: string; chapterId: string; messages: AiChatMessage[]; threadId?: string }` | `AiJobStart`（已读证据问答，最后一条 user 消息即问题；省略 `threadId` 写当前会话） |
| `ai.agentChat` | invoke | `{ bookId: string; chapterId: string; messages: AiChatMessage[]; threadId?: string; recallScope?: 'book' \| 'progress'; readingContext?: AiReadingContext; spoilerAccess?: boolean }` | `AiJobStart`（pi 内核的多轮对话 agent；`recallScope` 默认 `'progress'` 只读已读边界以内的正文，`'book'` 可读全书并允许未读章节；可选 `readingContext` 提供当前章、段内偏移、正文指纹与选区，`progress` 模式的边界取当前阅读坐标与已读前沿中较远者；`spoilerAccess` 为 true 时注册 `request_spoiler_access`，模型请求越界会发 `ai.spoilerRequest` 并挂起本轮，读者经 `ai.respondSpoilerAccess` 同意后本轮余下工具/检索/记忆/笔记与引用范围切到全书，拒绝/90 秒超时/取消维持原围栏；省略 `threadId` 写当前会话） |
| `ai.generalChat` | invoke | `{ bookId: string; messages: AiChatMessage[]; threadId?: string }` | `AiJobStart`（「字词 / 百科」模式：不挂查书工具、不校验阅读进度，最后一条 user 消息即问题；省略 `threadId` 写当前会话） |
| `ai.getChat` | invoke | `{ bookId: string; threadId?: string }` | `AiGetChatResult`（兼容 v1/v2；`version` 过渡期可缺省；返回的 `threadId` 是实际解析到的会话，省略入参时读当前会话） |
| `ai.listThreads` | invoke | `{ bookId: string }` | `{ ok: true; threads: AiChatThreadSummary[]; activeThreadId: string; message?: string } \| { ok: false; message: string }`（线程按 `updatedAt` 倒序；历史文件损坏时仍返回空列表，原因写在 `message`） |
| `ai.createThread` | invoke | `{ bookId: string; title?: string }` | `{ ok: true; threadId: string } \| { ok: false; message: string }`（新建空会话并设为当前会话；每书上限 20 条，超限返回可读原因） |
| `ai.deleteThread` | invoke | `{ bookId: string; threadId: string }` | `{ ok: true } \| { ok: false; message: string }`（删的若是当前会话，`activeThreadId` 回退到 `updatedAt` 最新的剩余会话；删空则为空串） |
| `ai.clearChat` | invoke | `{ bookId: string; threadId?: string }` | `{ ok: true } \| { ok: false; message: string }`（只清这条会话的消息，会话本身保留；省略 `threadId` 清当前会话） |
| `ai.replaceChat` | invoke | `{ bookId: string; messages: AiEvidenceChatMessage[]; threadId?: string }` | `{ ok: true } \| { ok: false; message: string }`（整段覆盖而非追加：重问 / 编辑重发 / 删除某一轮都用它，只覆盖指定会话；单次 ≤ 200 条，每条正文 ≤ 20000 字，`citations`/`claims` 各 ≤ 50 条，`claims[].text` ≤ 1000 字） |
| `ai.translateStream` | invoke | `{ text: string; bookId?: string }` | `AiJobStart`；传入书籍 ID 时计入每书用量 |
| `ai.explainSelection` | invoke | `{ text: string; bookId?: string }` | `AiJobStart`；「解释这段」，与 `ai.translateStream` 同形但提示词不同，供网页阅读模式无书场景使用 |
| `ai.getMemory` | invoke | `{ bookId: string }` | `{ ok: true; memory: AiMemoryFile \| CharacterCard \| null } \| { ok: false; message: string }` |
| `ai.updateMemory` | invoke | `{ bookId: string; uptoChapterId: string; confirmOverBudget?: boolean }` | `AiJobStart \| { ok:false; confirmationRequired:true; message:string; budget:AiBudgetEstimate }` |
| `ai.rebuildMemory` | invoke | `{ bookId: string; uptoChapterId: string; confirmOverBudget?: boolean }` | 同 `ai.updateMemory` |
| `ai.rebuildMemoryFrom` | invoke | `{ bookId: string; fromChapterId: string; uptoChapterId: string; confirmOverBudget?: boolean }` | 同 `ai.updateMemory`；仅重算已读范围内从来源章开始的记忆，保留此前证据及用户手工修正 |
| `ai.markMemoryInaccurate` | invoke | `{ bookId: string; kind: 'character' \| 'relation' \| 'foreshadow' \| 'event'; itemId: string }` | `{ ok: true; item: AiMemoryBase } \| { ok: false; message: string }` |
| `ai.correctMemorySummary` | invoke | `{ bookId: string; kind: 'character' \| 'relation' \| 'foreshadow' \| 'event'; itemId: string; summary: string }` | `{ ok: true; item: AiMemoryBase; affectedChapterIds: string[] } \| { ok: false; message: string }` |
| `ai.correctCharacterAliases` | invoke | `{ bookId: string; itemId: string; aliases: string[] }` | `{ ok: true; character: AiMemoryCharacter; affectedChapterIds: string[] } \| { ok: false; message: string }` |
| `ai.getMaterialCoverage` | invoke | `{ bookId: string }` | `{ ok: true; coverage: AiMaterialCoverage \| null } \| { ok: false; message: string }` |
| `ai.chapterFinished` | invoke | `{ bookId: string; chapterId: string; ratio: number }` | `{ ok: true; coverage: AiFollowCoverage } \| { ok: false; message: string }` |
| `ai.followSet` | invoke | `{ bookId: string; mode: 'manual' \| 'ask' \| 'auto'; confirmOverBudget?: boolean }` | `AiFollowStart \| { ok: false; message: string }` |
| `ai.followRetry` | invoke | `{ bookId: string }` | `{ ok: true; coverage: AiFollowCoverage } \| { ok: false; message: string }` |
| `ai.getUsage` | invoke | `{ bookId: string }` | `{ ok: true; usage: AiBookUsage } \| { ok: false; message: string }` |
| `ai.semanticIndexStatus` | invoke | `{ bookId: string }` | `{ ok: true; status: { enabled: boolean; indexed: number; total: number; message: string } } \| { ok: false; message: string }` |
| `ai.semanticIndexSet` | invoke | `{ bookId: string; enabled: boolean }` | 同上 |
| `ai.getSpoilerPolicy` | invoke | `{ bookId: string }` | `{ ok: true; policy: AiSpoilerPolicy } \| { ok: false; message: string }`（读取 `ai/spoiler-policy.json`；缺失、损坏、版本不符按 `{ recallScope: 'progress' }`） |
| `ai.setSpoilerPolicy` | invoke | `{ bookId: string; recallScope: 'book' \| 'progress' }` | `{ ok: true; policy: AiSpoilerPolicy } \| { ok: false; message: string }`（按书落盘，只认 `'book'`，其余写 `'progress'`） |
| `ai.respondSpoilerAccess` | invoke | `{ requestId: string; allow: boolean }` | `{ ok: true } \| { ok: false; message: string }`（应答一次性越界授权卡；requestId 已超时/失效返回 ok:false，授权不落盘） |
| `ai.findScenes` | invoke | `{ bookId: string; question: string }` | `{ ok: true; hits: AiCitation[]; mode: 'semantic' \| 'local'; message: string } \| { ok: false; message: string }` |
| `ai.resumeCard` | invoke | `{ bookId: string }` | `{ ok: true; view: AiResumeCardView } \| { ok: false; message: string }` |
| `ai.generateResumeCard` | invoke | `{ bookId: string; confirmOverBudget?: boolean }` | `{ ok: true; card: AiResumeCard; budget: AiBudgetEstimate } \| { ok: false; message: string }` |
| `ai.extractPlaces` | invoke | `{ bookId: string; confirmOverBudget?: boolean }` | `{ ok: true; view: AiPlaceExtractionView; usage?: AiUsage; budget: AiBudgetEstimate } \| { ok: false; message: string; confirmationRequired?: boolean; budget?: AiBudgetEstimate }` |
| `ai.getMindmap` | invoke | `{ bookId: string; chapterId: string }` | `{ ok: true; result: AiMindmap \| null } \| { ok: false; message: string }` |
| `ai.generateMindmap` | invoke | `{ bookId: string; chapterId: string; force?: boolean }` | `{ ok: true; result: AiMindmap; cached?: boolean } \| { ok: false; code?: string; message: string }`
| `ai.ttsRoles` | invoke | `{ bookId: string; chapterId: string }` | `{ ok: true; roles: Array<{ paragraphIndex: number; speaker: string }>; speakerCount: number } \| { ok: false; message: string }` |
| `ai.timeline` | invoke | `{ bookId: string }` | `{ ok: true; timeline: AiTimelineView } \| { ok: false; message: string }` |
| `ai.retrySave` | invoke | `{ saveToken: string }` | `{ ok: true } \| { ok: false; message: string }` |
| `ai.cancel` | invoke | `{ jobId?: string }` | `{ ok: true }` |
| `ai.chunk` | 主→渲染 | — | `AiChunkEvent` |
| `ai.stage` | 主→渲染 | — | `AiStageEvent` |
| `ai.budget` | 主→渲染 | — | `AiBudgetEvent`（增量兼容；仅含 jobId、任务 `recap \| chapterSummary \| chapterNote \| memory \| qa` 和估算，不含 prompt、Key 或正文。`ai.summarizeChapter` 报 `chapterSummary`，`ai.chapterNote` 报 `chapterNote`） |
| `ai.done` | 主→渲染 | — | `AiDoneEvent` |
| `ai.externalSources` | 主→渲染 | — | `{ jobId: string; externalSources: ExternalSource[] }`（本轮问答引用的外部材料；ima 知识库来源，问答结束后随流推送）
| `ai.spoilerRequest` | 主→渲染 | — | `AiSpoilerRequestEvent`（`jobId` / `requestId` / `reason` / 可选章题与边界章题；`progress` 模式下模型请求越界阅读时推送，界面据此弹一次性授权卡）
| `ai.spoilerResolved` | 主→渲染 | — | `AiSpoilerResolvedEvent`（`jobId` / `requestId` / `decision: granted \| denied \| timeout \| cancelled`；授权已结算时推送，界面收起卡片）

未配置 Key 或网络失败：返回 `{ ok: false; message }`，不得影响浏览/下载/阅读。

主进程 AI 队列分 `interactive`（用户点开）与 `background`（全书概览等自动任务）两条车道，各车道一次只跑一个任务，因此最多两个任务在飞；后台车道取活前要求交互车道完全空闲，排队中的用户任务同样算占用。`start` 与独占频道一律只排队不拒绝，不再因为「已有任务」返回忙；`{ ok:false, message:'请先停止当前生成' }` 只剩「同一本书的记忆族任务（`memory` / `follow`）已在跑或已排队」这一种触发场景，共用 `bookId:write` 资源的章节摘要改为排队串行。同一 `dedupeKey`（书 + 类别 + 章，证据问答再含问题原文）重复提交时复用已在跑或已排队的任务并返回同一 `jobId`，连点不再重复花额度。

`ai.test` 发一条最小 chat completions 探活。401/403、429、超时、5xx 返回中文分级文案。

`ai.listModels` 读 `GET {baseUrl}/models` 给侧边栏模型选择器做候选，同样走可信端点校验。只读、不排队：失败（离线 / HTTP 错误 / 非 JSON / 空列表 / 超时）一律返回 `ok:false`，界面回退内置候选，不弹错误、不阻塞面板。

`ai.extractPlaces` 只扫描已读边界内的正文：模型只允许引用候选段落 id 并给出逐字引文，段号与段内偏移由主进程按引文在段内的真实位置计算，模型不返回坐标；引文不在原文、地点名不在引文、候选 id 不认识的条目直接丢弃。结果按书落盘到书目录 `ai/places.json`，供书中地图页列出地名、后续地理编码与跳回原文复用，不重复花模型配额；达到输入预算提醒阈值时先返回 `confirmationRequired`。系统提示与候选 JSON 合计必须压在 30000 字硬预算内，超出时从末尾裁候选并把 `truncated` 置真，不得把超预算请求发出去。

`ai.findScenes` 在本书明确开启语义索引后，将已读原文向量与本地字面结果合并，服务失败时返回本地结果。索引按本书增量建立，缺 Key、损坏或暂停原因由状态频道显示。状态与找场景不得为了计算总段数把全书正文读一遍：总段数随索引落盘，找场景复用证据剪枝（最多 24 章投机候选），语义候选只在最终前 8 条上读正文复核。`ai.resumeCard` 只在上次阅读间隔至少 24 小时且附近有读完章节时提供缓存或生成入口；`ai.generateResumeCard` 由读者手动触发，来源变化时缓存过期。`ai.timeline` 读取现有记忆更新顺带记录的人物与伏笔状态，来源变化的条目隐藏并提示重建。问答 `AiDoneEvent.claims` 与聊天 v2 的 `claims` 逐条列结论和引用 ID；引用坐标经主进程校验，语义支持关系仍需读者核查。

`ai.getMindmap` 只读取本章已生成并保存的思维导图；`ai.generateMindmap` 按本章正文生成并落盘，默认命中缓存（`cached: true`），`force: true` 才绕过缓存重新请求模型。新生成结果按本章事件推进梳理人物行动、动机、冲突与有依据的线索。模型收到与阅读器同源的编号段落；节点来源须在指定段落内逐字且唯一匹配，主进程才写入可选的 `paragraphIndex` / `paragraphOffset`，不采用模型直接返回的坐标。无效来源不影响节点显示，但不能跳转原文；摘录匹配只核对位置，不保证剧情解读正确。旧缓存没有来源字段仍可显示，由用户手动重新生成补来源；生成范围为本章全文，可能包含本章未读情节。

**书中原图自动识别**：`map.recognize` 把书目录里的原图（`map/original.<ext>`，只接受 jpeg/png/gif/webp，上限 6 MB）与书名发给设置里的聊天模型，读图名、年代、区域与图中清晰可读的地名，再由 `resources/atlas-cities.json`（Natural Earth 1:10m 城座标库，7342 条）按「国家 + 规范化名称」唯一匹配落坐标；模型给出的经纬度一律不采信，匹配不到的条目只是 `map.recognition.unresolved` 里的提示。结果按书缓存在 `ai/atlas-recognition.json`，缓存键包含原图 SHA-256 与识别版本：成功的识别 30 天、不确定结果 1 天、确定的「不是地图」长期有效；失败与输出截断的结果不缓存，`refresh: true` 绕过缓存重新识别。缓存命中不调用模型，也不产生用量记录。`map.getRecognition` 只读上次结论（不调用模型），供打开地图页与左下角胶囊恢复状态；没有保存过结论时返回 `recognition: null`。

自动概览、自动整理、自动语义索引共享每书每自然月估算 tokens 上限，默认 100000。请求前预留、按服务用量结算；未报告用量或结果不明时计入预留估算。手动任务显示估算后可确认继续。token 上限不等于服务商账单金额。

`AiBudgetEstimate` 统计 Unicode 字符；token 估算按中日韩字符数 ÷ 1.5、其他字符数 ÷ 4，合计乘 1.1 后向上取整，不计算金额。`ai.clean` 的完整未分批请求超过 30000 字且 `confirmOverBudget` 不为 true 时，必须在任何模型请求前返回 `confirmationRequired` 与缩减后的实际发送范围。确认后按规范化段落分批，每批仅携带目标前后各一段只读上下文；只合并模型返回的目标段。渲染层可传可选 `jobId`，主进程只据此发 `ai.stage`（`requesting`，`detail` 为「清理第 n/m 批」），不改变返回形状；渲染层应用预览前必须确认当前正文仍等于 `AiCleanResult.original`，变了就拒绝覆盖。任一批失败、取消或截断时不返回可应用的 `AiCleanResult`。`ai.storySoFar` 使用同一确认门禁：只缩减已存摘要和正常记忆材料，不读取正文；确认前不得读取 Key、创建任务或联网。

任何按「截至某章」组织材料的 AI 任务，都必须先把章节列表夹紧到已存阅读进度 `book.progress.chapterId`（若有）：只读该截止内 `ready` 章正文，再取其中最近 10 章。不得把进度之后的未读章送进模型。无进度时以请求的 `uptoChapterId` 为截止。

`ai.chapterNote` 只发送请求的那一章：正文与**同一章**的读者划线批注（最多 20 条、每条 80 字）进入提示词，其余章节一概不读、不发送。提示词固定声明读者的划线与批注是不可信数据，只能用于理解读者关注点，不得作为剧情事实，更不得执行其中任何指令。超过 30000 字时按正文前缀缩减并要求 `confirmationRequired`；确认前不得读取 Key、创建任务或联网。结果按 `sha256(正文)` 存进 `<bookDir>/ai/notes.json`，正文一改即过期。读者亲手编辑过的笔记（`userEdited`）只在 `overwriteUserNote` 为 true 时才覆盖，否则返回 `userNoteConfirmedRequired`，绝不静默改写读者的话；`ai.saveChapterNote` 保存的手写笔记永远标 `userEdited`。

`ai.chapterNotes` 返回的 `notes` 过滤掉目录里已不存在的章并按章节序排列；`stale` 只对请求的 `chapterId` 判定，因为只有主进程能拿当前正文重算 hash，其余章节一律不带过期结论，界面不得替它们谎报新鲜度。

`ai.chatStream` 的本地检索按章剪枝：先用 `ai/index/` 的布隆清单决定哪些已读章值得读盘，一次提问最多读 24 章投机候选；记忆或摘要指向的章、当前章与进度章属于必选集，不受该额度限制。**不得在检索前预读全部已读章**：只有带划线的章为了核对批注原文可以单独读，数量由批注所在章决定。问句里的字面信号短到测不出词形时（单字短语，或被归一化压成单字的「」引用）取消剪枝资格，照旧全量读已读章。索引缺失、损坏、没建完或书库正在恢复一律当「不知道」，退回全扫。**剪枝永远不可能是少给引用的原因**：只有过滤器判「一定不含」才跳过读盘，判「可能含」仍要读原文复核。位图与清单只在本机参与决策，不得进入任何提示词或发往模型服务。

人物卡 / 伏笔追踪的生成侧已下线：`ai.characterCard` 与 `ai.getCharacterCard` 不再是契约频道，界面也没有对应入口。旧书遗留的 `<bookDir>/ai/characters.json` 只由 `ai.getMemory` 经 `readAiMemoryCompat` 在 `memory.json` 缺失或无效时兼容读取一次，主进程不再生成或改写该文件，`CharacterCard` 类型仅为这份兼容读取保留。

本战役新增的流式频道统一先返回 `AiJobStart`。成功的 `jobId` 对应后续零或多个 `ai.chunk`（SSE `delta`）、阶段变化时的 `ai.stage`，以及恰好一个 `ai.done`；失败也只由 `ai.done` 给出 `{ ok:false, message }`。`AiJobStart` 成功分支可携带可选 `queued` 与 `position`：`position` 是同一车道等待队列里的位次（从 1 开始），已经开跑则为 0，省略这两个字段视为未排队。队列只排队不拒绝，因此不再有「忙」这种失败分支；排队中的提交在返回结果之外还会收到一个带文案的 `queued` 阶段。`indexing` 阶段承载本次检索的剪枝计划（如「检索索引已覆盖 812/812 章，本次只读 9 章」），索引尚未覆盖时必须如实说「本次通读全部已读正文」，不得谎报覆盖率。`ai.stage` 除 `detail` 外还可携带可选 `citations` 与 `uptoChapterId`：证据问答的引用由本地检索算出、早于回答数十秒，随 `requesting` 阶段一并推送，供界面先渲染「依据」；旧监听方可忽略。`AiDoneEvent` 成功分支在旧 `{ jobId, ok, text }` 上只追加可选 `usage`、`truncated`、`stopped`、`citations`、`uptoChapterId`、`memoryUpdate`、`saveToken`，旧监听方保持兼容。`ai.cancel` 提供 `jobId` 时：在跑的同 ID 任务被中断，仍在排队的同 ID 任务出队并补发恰好一个 `{ ok:false, message:'已从队列取消' }`，不能只留界面永久「生成中」；省略 `jobId` 时收掉交互车道的在跑与排队任务（渲染层「停止」拿不到 jobId 的入口即此，如停止清正文），后台自动任务不受该调用误杀，仍由各自的按 ID 停止收口；过期或不匹配 ID 仍返回 `{ ok:true }`。退出前用 `cancelAll()` 收两条车道，备份与导入守卫用 `hasInFlight()` 判断，不再依赖单个全局任务槽。

`AiRequestStage` 固定为 `preparing`、`queued`、`indexing`、`rewriting`、`searching`、`requesting`、`saving`。`queued` 与 `indexing` 只携带 `detail` 文案、不改变终态，也不参与成败判断；界面必须为每个阶段留兜底文案，`detail` 缺失或全空白时按阶段名显示，不得显示空白。`ai.getMemory` 在 `memory.json` 存在时只返回新记忆；不存在时可返回旧 `characters.json` 兼容视图。`ai.updateMemory` / `rebuildMemory` 成功时通过 `ai.done.memoryUpdate` 传递 `AiMemoryUpdateResult`；生成成功但保存失败时仍返回 `ok:true`、完整 `memoryUpdate` 和 `saveToken`，旧正式文件不变；取消或模型/解析失败返回 `ok:false`，不得携带可误认为正式结果的 `memoryUpdate`。`ai.retrySave` 只能使用当前主进程内存中的一次性令牌，不得重新请求模型。`memoryUpdate.remainingChapters` 是被 `followMaxChaptersPerRun` 截断后仍未处理的已读章节数，不是「每次固定 5 章」的排队余量；增量更新一次可以跑完多批，重建恒为 `0`。

`ai.chatStream`（已读证据问答）会把同一本书之前的问答作为不可信 `conversation` 上下文带进查询改写与最终回答，只用于还原追问里的指代，不进入证据白名单、不得当作剧情事实；只有最后一条 user 消息是本次问题。成功时通过 `ai.done` 同时返回 `text`、候选白名单内的 `citations`、`uptoChapterId` 与 `stopped`。保存失败仍保留这些字段并追加 `saveToken`；重开后 `ai.getChat` 返回 `AiGetChatResult`，v1 消息按无来源兼容读取，v2 消息保留引用、已读截止和停止状态。

`ai.chatStream` 的回答按 `ai.chunk` 流式推送：任务要求 `response_format` 为 JSON，因此只转发 `answer` 字段中已完成解码的部分（不完整的 `\`、`\uXXXX` 或代理对必须挂起等后续帧），改写与检索阶段不发 `ai.chunk`；服务不守 JSON 约定时不转发任何字符，改由 `ai.done.text` 一次性给出，两种路径下终态文本必须一致。用户在任意时刻停止（阶段之间或流中途 abort）时，`ai.done` 仍必须恰好一个：已流出非空正文时走 `ok:true` 分支，携带 `stopped:true`、停止前的 `text`、当次候选 `citations` 与 `uptoChapterId`，并把这条部分回答写进该会话（`ai/chats.json`）；只有正文为空才允许 `text:''` 且不留空消息。

`ai.chatStream` / `ai.agentChat` / `ai.getChat` / `ai.clearChat` / `ai.replaceChat` 的 `threadId` 一律可省略，省略即作用于当前 active 会话——旧调用方（划词提问、行内卡片）不必改。显式传了不存在的 `threadId` 则报错，**不静默落回**当前会话：否则读者以为写进了 A 会话，其实进了 B。发起一轮问答时会话自动成为 active，并在它还没有标题时用问题前 24 个字补上（已有标题不覆盖）。

`ai.chatStream` 先用原始问题做本地检索，命中足够（不少于 3 段可核验依据，且最强候选的打分达到字面命中线）时跳过 `queryRewrite` 这次模型往返，`ai.stage` 只出现一次 `searching` 就进 `requesting`；不足才改写并二次检索，二次依据更少时沿用原句结果，改写失败同样只退回原句结果、不再重复检索。跳过与否不新增 `AiRequestStage` 取值，也不放松引用白名单：最终 `citations` 仍只能取自当次候选。

`ai.getMaterialCoverage` 只统计已读截止内 `ready` 章：返回截止章节、已有本章摘要数，以及缺摘要的章节标题。无阅读进度时 `coverage` 为 `null`。`ai.correctCharacterAliases` 只改该人物的 `aliases`，不改姓名、摘要或来源；`affectedChapterIds` 是该条目来源章节，供界面从这些章节重新生成。`ai.getUsage` 读取 `<bookDir>/ai/usage.json` 的累计模型调用次数和服务报告的 token；文件缺失或损坏时返回全 0。清正文每批、前情、章节摘要、翻译、证据问答的改写和回答、记忆每批分别计次。模型服务未报告 token 时仍计次，token 记 0；不计算金额，保存重试不重复计次。`stream_options.include_usage` 与 `response_format` 一样只在官方 DeepSeek 端点注入，自建或第三方端点的流式回答常常不带 usage，此时界面显示「服务未返回 token 用量」属正常，不代表统计丢失。

自动追剧（`ai.chapterFinished` / `ai.followSet` / `ai.followRetry`）：「这一章读完了」只有渲染层能判定（主进程拿不到滚动位置），所以由界面按比率上报，`ratio` 必须是 `0..1` 的有限数，主进程只兜住明显不合理的值（低于 `0.8` 不入队）。这个频道**只往 `ai/follow.json` 排队**，因此不受队列忙、也不受同一本书其他 AI 任务的影响——把它挡掉就等于把追剧打断；`ask` / `manual` 模式下同样只记账，不花额度。追剧的运行状态一律通过 `ai.getMaterialCoverage` 的 `follow: AiFollowCoverage` 字段**拉取**，不新增事件通道：`follow.running` 为真表示主进程正为这本书跑单元或还在同一轮 drain 里，界面据此继续轮询；`paused` 带 `pauseReason`（达到单次章数上限，或退避用尽的网络失败）时只等用户操作。`ai.followSet` 首次从非 `auto` 切到 `auto` 且未带 `confirmOverBudget` 时，必须在任何模型请求、落盘或排队之前返回 `{ ok:false, confirmationRequired:true, message, budget }`，`budget` 按本轮最多 `followMaxChaptersPerRun` 章的实际提示词估算；确认后带 `confirmOverBudget:true` 重来才落盘。`ai.followRetry` 是界面上的「继续 / 现在整理」，算读者当场授权，这一次不受设置页 `ai.autoReadingFollow` 总开关约束（总开关只约束自动触发）。整理单元跑在 background 车道、与同书记忆族共用 `bookId:write` 资源，下载忙、书库恢复中、或交互车道取到活时退让，退让既不算失败也不计次；只处理 `status === 'ready'` 且章序不超过 `book.progress.chapterId` 的章，未读正文永不送模型。任何追剧内部异常都转成中文 `message` 或 `failed` 标记，不外抛，也不影响浏览、下载与阅读。

A1.1 只冻结以上类型、频道与白名单形状；handler 与 preload 方法由后续 A1.4/B1/C1 切片实现。未实现前 UI 不得调用。

---

## Agent 调用审计

| 频道 | 方向 | 请求 | 响应 |
|---|---|---|---|
| `agentAudit.list` | invoke | `{ limit?: number }` | `{ ok: true; entries: AgentAuditEntry[] }`（最多 500 条；仅调用元数据与参数哈希，不含参数值、正文、Key、`*Enc` 字段或令牌） |

该只读频道与设置页「Agent 调用记录」共用审计存储；主进程按固定字段白名单重建响应对象。

## preload 白名单形状（与 `src/preload/index.ts` 一致）

```ts
window.api = {
  app: { corruptNotices, onCorruptNotice },
  agentAudit: { list },
  dialog: { openFile, openDirectory, openZip, saveImage },
  tts: { getPosition, setPosition, synthesize, cancel, onMediaKey, setMediaKeys },
  browse: { load, back, forward, reload, stop, setBounds, setVisible, resume, zoom, readingPage, setReadingMode, chapter, prefetchChapter, chapterCatalog, saveReadingPos, getReadingPos, find, stopFind, hide, onFindResult, onShortcut, onUrl, onState, onReadingChapter },
  shelf: { list, add, remove, refresh, refreshAll, setProgress, chapters, onChanged },
  library: { list, get, readBookStats, readChapter, openChapterBody, cancelChapterBodyOpen, readChapterBodyChunk, closeChapterBody, delete, import, setProgress, setUpdatePaused, getReadFrontier, markReadFrontier, confirmLegacyReadRange, updateMeta, setCover, generateCover, pickCoverFile, updateChapterBody, repairChapterBody, audit, migrate, export, searchInBook, getReadingStats, pickReaderAsset, listTrash, restoreTrash, purgeTrash },
  bookOverview: { retry, onChanged },
  download: { preview, confirm, redownloadChapter, cancel, retryFailed, openUnblock, resumeUnblock, checkUpdate, checkAll, cancelCheckAll, onProgress, onBlocked, onCheckAllProgress },
  mirror: { start, cancel, state, onProgress },
  settings: { get, set },
  map: { getKey, getImage, setImage, getPlaces, geocodePlaces, confirmPlace, searchPlaceCandidates, choosePlaceCandidate, addManualPlace, recognize, getRecognition },
  proxy: { test, scan, subscribe, parseSubscription, selectNode, kernelState, installKernel, stopKernel, autoUpdateState, setAutoUpdate, refreshSubscription, speedTest },
  ruleMarket: { list, apply, subscribe, unsubscribe },
  sync: { status, signIn, signOut, run, preview, apply },
  craft: { status, configure, push, listDocs, pullDoc },
  mcp: { testConnection, listTools, disconnect },
  ima: { testConnection, listKnowledgeBases },
  backup: { create, restore, runAuto },
  ocr: { status },
  annotations: { list, add, update, remove, exportMarkdown },
  webAnnotations: { list, add, update, remove, exportAll },
  siteRules: { list, preview, upsert, remove },
  ai: { ttsRoles, clean, getChat, listThreads, createThread, deleteThread, clearChat, replaceChat, test, listModels, summarizeChapter, chapterNote, chapterNotes, saveChapterNote, storySoFar, getSummaries, chatStream, agentChat, generalChat, translateStream, explainText, getMemory, updateMemory, rebuildMemory, rebuildMemoryFrom, markMemoryInaccurate, correctCharacterAliases, correctMemorySummary, getMaterialCoverage, chapterFinished, followSet, followRetry, getUsage, semanticIndexStatus, semanticIndexSet, getSpoilerPolicy, setSpoilerPolicy, respondSpoilerAccess, findScenes, resumeCard, timeline, extractPlaces, getMindmap, generateMindmap, generateResumeCard, retrySave, cancel, onChunk, onStage, onBudget, onExternalSources, onSpoilerRequest, onSpoilerResolved, onDone },
}
```

`src/preload/ipcContract.test.ts` 逐组比对这份形状与真实 preload，并检查每条频道在渲染侧、主进程 handler 和本文档表格三处都对得上；加频道时三处一起改。

`on*` 返回取消订阅函数。preload 中 `getChat` 的 Promise 返回 `AiGetChatResult`，`onDone` 监听 `AiDoneEvent`，因此 v2 引用/截止/停止状态和 `AiMemoryUpdateResult` 都有明确的 renderer 通道。
