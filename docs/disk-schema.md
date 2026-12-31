# 磁盘 schema

## 书库根目录

默认：当前用户家目录下的 `spbf/library`（Windows 为 `%USERPROFILE%\spbf\library`）（`Settings.libraryPath`，可改）。清空该项不会写入路径，由当前系统重新解析默认值。

```
<libraryPath>\
  index.json
  fonts\                   # 阅读器自定义正文字体（ttf/otf/woff2），经 library.pickReaderAsset 复制；spbf-font://u/<file> 提供
  backgrounds\             # 阅读器自定义背景图（png/jpg/webp/gif/avif）；spbf-image://b/<file> 提供
  __tmp__\
  __trash__\               # 回收站：删除的书整目录移入 <bookId>-<删除毫秒>；启动时清掉超过 30 天的条目
  <bookId>\
    book.json
    annotations.json       # 书签 / 划线（见下）
    tts-position.json      # 可选，每本书独立的听书续播位置
    reading-frontier.json  # 段落级已读边界、旧进度确认与阅读会话
    origin\                 # 导入时保留的源文件
    images\                 # 章内图片（EPUB 导入抽取），文件名如 c0001-1.png；正文以 [图] 标记引用
    chapters\
      0001.json
    map\
      original.jpg         # 可选的「书中原图」，每本书一张，jpg/png/webp
    ai\
      summaries.json
      bookOverview.json     # AI 全书概览与逐章处理缓存；可含未读剧情和结局
      characters.json      # 旧 AI 人物卡 / 伏笔追踪；兼容保留
      memory.json          # 可核验小说记忆 v1（用户触发后生成）
      chats.json          # 问答会话容器 v1（多条线程），见「ai/chats.json」
      chat.json            # 旧聊天 v1 / 证据问答 v2；只读兼容，不再写入
      notes.json           # AI 生成或读者手写的本章笔记，见「ai/notes.json」
      follow.json          # 自动追剧的队列与进度真源，见「ai/follow.json」
      monthly-usage.json   # 每书每月自动任务额度与预留
      semantic-settings.json # 本书语义索引启用状态；默认关闭
      spoiler-policy.json  # 本书防剧透策略 v1（recallScope: book | progress）；缺失按 progress
      semantic-index.json  # 可重建的已读原文向量缓存
      resume-card.json     # 手动生成的断点续读卡缓存
      timeline.json        # 随记忆更新写入的人物与伏笔变化
      places.json          # AI 抽取的书中地名与腾讯地理编码缓存
      read-stats.json      # 每章字数 + 章文件 mtime；只服务加权阅读进度
      index\               # 问答检索剪枝用的按章布隆过滤器，见「ai/index/」
```

`library/` 目录（默认路径）已在 `.gitignore`。书库备份 zip 不含 `__trash__` / `__tmp__`。

`tts-position.json` 为可选文件：`{ "chapterId": "c0001", "paragraphIndex": 0, "bodyHash": "1234abcd", "updatedAt": "<ISO-8601>" }`。正文指纹或章节不匹配时，阅读器回退到当前阅读位置。文件随书库备份和搬迁。在线 MP3 缓存位于应用 `userData/tts-cache`，总量上限 500 MB，不属于书库备份。

`ai/bookOverview.json` 为可选文件，版本 1。`text` 保存含剧透的全书概览，**一本书只生成一次**：`text` 一旦写入就是最终结果，之后书本卡片与渲染层一律从该文件读，正文改过、新章入库都不再调模型。`chapterSummaries` 按章节 ID 保存正文 SHA-256 和章节摘要，`reduceCache` 保存归并分段结果，二者只用于一次生成中途失败或被打断后的续做。`error` 记录当前失败，手动重试时清除。文件缺失或损坏视为尚未生成，不影响阅读。

`ai/overview-request.json` 是「加入书架、等待生成概览」的登记标记（`{ "requestedAt": "<ISO>" }`）。启动时只续做带该标记、且还没有 `text` 的书，存量旧书不会被排进生成队列；生成成功或记录失败时删除标记。它单独成文件，以免和生成过程反复读改写的 `bookOverview.json` 互相覆盖。

`map/original.<ext>` 是每本书可选的「书中原图」，只接受 jpg/png/webp、最大 8MB，由 `map.setImage` 写入；换图时清掉旧后缀，不写入 book.json，缺图为空态。

`reading-frontier.json` v1 保存 `legacyConfirmed`、按章节 ID 的 `{paragraphIndex, characterOffset, bodyHash, updatedAt}` 和最近阅读会话。旧书 `progress` 只显示为待确认范围；读者确认后才补记以前章节。正文指纹变化时对应位置不能用于 AI。文件原子写入，损坏视为未读。

`ai/semantic-settings.json` v1 保存 `{enabled}`，每书默认关闭。`ai/spoiler-policy.json` v1 保存 `{version: 1, recallScope: 'book' | 'progress', updatedAt}`：这是读者对**这一本书**的防剧透策略，默认 `progress`（AI 只读已读边界以内的正文）；只有 `recallScope` 精确等于 `'book'` 才放开全书，其余脏值、损坏 JSON、版本不符一律按 `progress` 读。缺失即默认，不做老用户迁移。`ai/semantic-index.json` v1 保存向量模型键与已读原文片段、向量及正文哈希；缺失、损坏或模型更换时按未生成重建。只对新增已读片段增量调用 Embeddings API，不保存 Key；Key 加密保存在应用设置存储。`ai/monthly-usage.json` v1 保存自然月、已用估算 tokens 与请求预留；自动概览、自动整理和索引共享每书默认 100000 tokens 上限。未知服务用量按预留计入；此上限不等于服务商账单金额。全库自动任务账本在 `%APPDATA%/spbf/auto-task-budget.json` v1 保存 `{ version: 1, month: 'YYYY-MM', tokens, images }`，跨书共享；按自然月重置，结算用实际用量替换预约，未知用量保留估算。新增用户状态文件写入前都必须先前列在 `src/main/stateFiles.ts` 的 `STATE_FILE`。

`ai/read-stats.json` v1 保存 `bookMtimeMs` 与 `chapters: { <章节 ID>: { chars, mtimeMs } }`：每章正文字数与章节文件的 mtime。`bookMtimeMs` 是算这张表时 book.json 的 mtime——正文改动（下载、解锁、AI 清理、修补）都会写 book.json，所以它没变就整张表直接用，一个章节文件都不碰（6928 章的书实测 26ms，进程内再取 0ms）；对不上时才逐章 stat、只重读 mtime 变过的章。正文被直接改写时（`updateChapterBody` / `writeChapterFile`）会主动删表。阅读器只用它算加权阅读进度（真实书籍模式还用它推书脊厚度），界面上不作为文字展示。算一次即可：章文件的 mtime 没变就不再读正文，只 stat；文件缺失、损坏或版本不符时按全量重算，缺失的章按 0 字算。它是纯缓存，删掉只会让下一次统计慢一点。

`ai/places.json` v1 保存 AI 从已读正文抽取的地名词条：名称、别名、类型、章节与段落锚点、原文引文，以及腾讯地理编码返回的坐标、可信度、城市（`region`）、来源（`geocoder / district / search / country`）与解析状态（`pending / resolved / ambiguous / not-found / ignored`）。坐标只来自腾讯 WebService，模型不产出；可信度低于 6 记为 `ambiguous`，由用户确认后改为 `resolved`，忽略则撤掉坐标记为 `ignored`。同名地点只请求一次，已解析、待确认与“未找到/已忽略”的条目复用缓存。文件缺失或损坏按未抽取处理，重新抽取时按地名 id 保留已有坐标与状态。

`ai/resume-card.json` 保存上次会话结束时间、来源哈希、关键变化/冲突/疑问和原文引用；来源或已读范围变化后视为过期。`ai/timeline.json` 保存记忆更新产生的“出现/变化”记录；当前状态从最新记忆读取。来源失效的条目不显示，重建记忆时从受影响章节重建。所有新增缓存原子写入，损坏按未生成处理。旧聊天、摘要与记忆文件继续可读；旧回答无可核验引用时隐藏内容。

---

## reading-stats.json

书库根的全局阅读统计，版本 1。按天累计，供「阅读统计」面板展示连续天数、时长与字数。

```json
{
  "version": 1,
  "lastAt": 1760000000000,
  "days": {
    "2026-10-18": { "seconds": 1830, "chars": 12400, "books": ["d_ab12", "i_cd34"] }
  }
}
```

- `lastAt` 是最后一次上报的时间戳（ms），用于按「距上次上报的间隔」估算时长；单次间隔封顶 5 分钟，挂机不虚增。
- `days` 键为本地日期 `YYYY-MM-DD`；`seconds` 为当天累计阅读秒数，`chars` 为当天累计阅读字数（按已读前沿前进的字符数估算），`books` 为当天读过的书 id。
- 写入点：`markReadFrontier`（已读前沿上报）内顺带累加，不新增 IPC；`chars` 只在同一份正文内前进时累加，换章/改写算 0。
- 最多保留最近 400 天，超出按日期淘汰。文件缺失或损坏视为无统计，不影响阅读与书库。随书库备份与搬迁。

---

## index.json

书列表缓存。启动时若缺失、版本不是 2，或与目录不一致，扫描各 `<bookId>/book.json` 重建。版本 2 起 `BookListItem` 带 `sourceUrl`；旧版索引缺这一列，会重建一次（备份恢复同时接受 1 和 2）。
```json
{
  "version": 2,
  "writtenAt": "2026-10-14T09:20:00.000Z",
  "mtimes": { "d_0a776795d22acb41": 1760435200123.456 },
  "books": [
    {
      "id": "…",
      "title": "…",
      "author": "…",
      "tags": [],
      "coverPath": "cover.jpg",
      "sourceUrl": "https://example.com/book/123/",
      "importType": "download",
      "status": "ready",
      "chapterCount": 12,
      "readyCount": 12,
      "progress": null,
      "updatedAt": "2026-08-13T00:00:00.000Z"
    }
  ]
}
```

字段对齐 `BookListItem`。

---

## book.json

对齐 `Book`（含完整 `chapters: ChapterMeta[]`）。

| 字段 | 说明 |
|---|---|
| id | 见下方身份算法 |
| title / author | 提取或导入得到；作者可空字符串 |
| tags | 可选 `string[]`，缺省或非法当 `[]`。旧书无此字段、非数组或含非字符串项时按空数组读取，不得因此失败 |
| sourceUrl | 规范化后的目录 URL；导入可空 |
| sourceHost | hostname |
| coverPath | 可选，相对书目录；`index.json` / `BookListItem` 同样可选 |
| importType | `download` \| `txt` \| `epub` |
| createdAt / updatedAt | ISO 8601 |
| status | `downloading` \| `ready` \| `partial` |
| chapters[].id | 建议 `c0001` 与文件名序号一致 |
| chapters[].file | 相对书目录，如 `chapters/0001.json` |
| chapters[].index | 从 1 开始的阅读顺序，插章时重排，id 与文件保持不变 |
| chapters[].suggestedUrl | 可选，追更时发现的待核对新地址，不自动覆盖已就绪正文 |
| chapters[].url | 下载章的源 URL；导入可空 |
| chapters[].status | `pending` \| `ready` \| `failed` \| `empty` |
| chapters[].failCode | 可选，`status` 为 `failed` 时携带：`CatalogNotFound` \| `BodyEmpty` \| `BodyGarbled` \| `NeedLogin` \| `Paywall` \| `Intercepted` \| `RateLimited` \| `NavFailed` \| `UnknownPage`；文案取 `FAIL_CODE_ZH`，配套 `failMessage` 为可读说明 |
| progress | `{ chapterId, scrollRatio, bodyHash?, renderedRatio?, paragraphIndex?, paragraphOffset?, updatedAt }` 或 `null`；段落锚点无效时回退到滚动比例。`bodyHash` 为正文指纹，`renderedRatio` 记录当时已渲染到的比例，只用于判「这一章是否读到过末尾」，两者都可选、旧书缺省 |
| updatePaused | 可选布尔；追更收件箱单书暂停追更，缺省按未暂停 |
| ignoredChapterTitles | 可选 `string[]`；追更收件箱忽略的番外标题（精确匹配），缺省 `[]` |
| unreadUpdateChapterIds | 可选 `string[]`；检查更新后登记待读的新章 ID，读到后按进度清除，缺省 `[]` |

---

## chapters/NNNN.json

对齐 `ChapterFile`。

```json
{
  "title": "第一章",
  "url": "https://example.com/book/1.html",
  "body": "当前可读正文（纯文本）",
  "bodyRaw": "下载时抽取出的原文，自动清理或 AI 清正文前保留",
  "status": "ready",
  "unlockedBy": "hiddenDom"
}
```

- 阅读器只读 `body`。
- 下载成功时：`bodyRaw` 保留抽取原文；若高置信度广告段落被自动清理，`body` 为清理结果，否则两者相同。只对新下载和重试章应用自动清理，不批量改旧章。
- `unlockedBy` 可选，缺省表示正常抓取。本章正文是付费墙自动恢复来的才携带，取值 `rule` \| `hiddenDom` \| `embeddedJson` \| `encoded` \| `paged` \| `api` \| `ocr`（中文见 `UNLOCK_METHOD_ZH`）。`paged` = 隐藏续页拼接，`api` = 站点章节接口，`ocr` = 图片 / 字形 OCR 认出来的字（可能有错字，务必核对）。旧书没有这个字段，按正常抓取读。`book.json` 的 `chapters[].unlockedBy` 与章节文件保持一致。
- `failCode` / `failMessage` 可选，`status` 为 `failed` 时携带失败码与可读说明；与 `book.json` 的 `chapters[].failCode` / `chapters[].failMessage` 保持一致，随章节文件一次写入。
- 清正文确认后：只改 `body`；撤销 = `body = bodyRaw`。
- 禁止存 HTML；禁止阅读器 `v-html`。

文件名四位序号，与 `ChapterMeta.index`（从 1 起）对应：`0001.json`。

---

## ai/summaries.json

对齐 `AiSummaries` v2。缺省文件视为 `{ version: 2, byChapter: {}, updatedAt: <当前 ISO-8601> }`。

```json
{
  "version": 2,
  "byChapter": { "c0001": "本章摘要" },
  "storySoFar": {
    "uptoChapterId": "c0012",
    "text": "合成前情",
    "updatedAt": "ISO-8601"
  },
  "updatedAt": "ISO-8601"
}
```

- `byChapter` 的值只能是单章摘要，不能写合成前情；只可包含已读范围内章节。
- `storySoFar` 只保存基于已读范围内现有 `byChapter` 合成的前情；缺省表示尚未合成。
- 读取旧版（无 `version: 2`）时：旧 `byChapter` 不得作为章摘要送模型。优先把 `book.progress.chapterId` 对应旧文本搬到 `storySoFar`；否则搬迁 chapters 中 index 最大且有旧文本的一条；之后清空 `byChapter` 并以 v2 回写。非对象或 `byChapter` 非对象视为空 v2，不能导致阅读器崩溃。

---

## ai/memory.json

对齐 `AiMemoryFile` v1。文件不存在时表示尚未生成新记忆；损坏时按无新记忆处理，不影响旧 `characters.json` 或阅读器启动。

条目可以带章节坐标的可选字段，用来按阅读进度重放而不是只做全量展示：

- `characters[].reveal = { alias, source }`：真名揭晓门。`source` 那一章之前，界面只显示 `alias`（代称）。
- `characters[].faction = { name, source }`：所属势力（宗门/家族/国家）及其成立章节；图上按它把同一门派的人排在相邻的弧上。
- `relations[].stages = [{ type, chapterId, chapterTitle, paragraphIndex, excerpt }]`：关系演化阶段，按章节升序；
  读到第 N 章时显示最后一段成立的 `type`，`relation` 字段只作为缺阶段时的兜底。

两条旧字段（`uptoChapterId` / `coveredChapterIds`）只决定「哪些章整理过」，不参与显示。

`uptoChapterId` 只是水位；`coveredChapterIds` 记录真正送过模型的章。增量更新按这份名单判断「哪几章还没整理」，
所以跳读、中途失败留下的空洞会在下一次「更新记忆」时自动补上。老记忆没有这份名单时退回水位口径（只处理水位之后的章）。

用户直接修正的条目可带 `userEditedSummary: true`，人物别名可带 `userEditedAliases: true`。重建时这些字段和对应文字优先于模型输出；重新分析来源章节仍只使用已读正文。

```json
{
  "version": 1,
  "uptoChapterId": "c0012",
  "characters": [
    {
      "id": "character-guqing-ev-c0001-p3",
      "name": "顾清",
      "aliases": ["阿清"],
      "role": "主角",
      "status": "正在寻找父亲留下的账册",
      "summary": "顾家长女，回到旧宅调查父亲失踪前留下的线索。",
      "sources": [
        {
          "id": "ev-c0001-p3",
          "chapterId": "c0001",
          "chapterTitle": "第一章 归来",
          "paragraphIndex": 3,
          "excerpt": "顾清拖着旧箱子站在顾宅门前，门环上的铜锈沾了她一手。"
        }
      ],
      "accuracy": "normal",
      "updatedAt": "ISO-8601"
    }
  ],
  "relations": [],
  "foreshadows": [],
  "events": [],
  "updatedAt": "ISO-8601"
}
```

四类数组字段：

- `characters`: `AiMemoryCharacter`，追加 `name`、`aliases`、`role`、`status`。
- `relations`: `AiMemoryRelation`，追加 `from`、`to`、`relation`、`status`。
- `foreshadows`: `AiMemoryForeshadow`，追加 `desc`、`status: open | resolved | uncertain`。
- `events`: `AiMemoryEvent`，追加 `title`、`participants`、`result`。

所有条目共享 `id`、`summary`、`sources`、`accuracy: normal | review | uncertain`、`updatedAt`。每个来源对齐 `AiCitation`，必须包含真实 `chapterId`、章节标题、纯文本段落下标和 80–160 字摘录；未知 citation id 不得入库。

- 稳定 id 由类别、规范化主键和首个来源组成；同批重复先本地合并。
- 写入同目录临时文件，完成 fsync/close 后 rename 原子替换；失败清理临时文件并保留旧正式文件。
- 新 `memory.json` 一旦存在，UI 只展示新记忆；旧 `characters.json` 不删除、不合并，可用于回退兼容读取。
- 读者纠正人物别名时只替换该人物的 `aliases`，保留 id、来源和准确性；同名、空值和重复别名丢弃，单个别名不超过 20 字，最多 12 个。
- `review` / `uncertain` 默认折叠且不得进入前情事实；模型不能覆盖用户已标记的保守状态。

---

## ai/usage.json

对齐 `AiBookUsage`。缺省或损坏文件按全 0 读取，不阻断阅读。每次成功返回的模型请求计一次调用；服务未报告 token 时仍计次，token 记 0。保存重试不重复计次。不保存金额、提示词或 API Key。

```json
{
  "calls": 3,
  "inputTokens": 1200,
  "outputTokens": 400,
  "cacheHitTokens": 0,
  "cacheMissTokens": 0,
  "updatedAt": "ISO-8601"
}
```

---

## ai/chats.json

问答会话容器，版本 1，对齐 `AiChatThreadsFile`。一本书可以有多条互不污染的会话（问人物线 / 问这卷剧情 / 问伏笔各一条）：

```json
{
  "version": 1,
  "activeThreadId": "th_9f2c1a4b8d3e6075",
  "threads": [
    {
      "id": "th_9f2c1a4b8d3e6075",
      "title": "玉印后来去了哪里？",
      "createdAt": "ISO-8601",
      "updatedAt": "ISO-8601",
      "messages": [
        { "role": "user", "content": "玉印后来去了哪里？" },
        {
          "role": "assistant",
          "content": "她把玉印交了出去。",
          "uptoChapterId": "c0012",
          "citations": [
            {
              "id": "ev-c0012-p8",
              "chapterId": "c0012",
              "chapterTitle": "第十二章 旧宅",
              "paragraphIndex": 8,
              "excerpt": "她推开积灰的书房门，想起父亲信中反复提到的那本旧账。"
            }
          ]
        }
      ]
    }
  ]
}
```

- `activeThreadId` 是当前会话；没有会话时为空串（界面回到欢迎态，首次发送再建）。线程被删或被裁掉后 active 不能悬空，读写两侧都会把它落到 `updatedAt` 最新的那条。
- 线程顺序以 `updatedAt` 倒序为准；同一份文件最多 **20 条**会话（超过就删旧的），再多会话栏就滚不动了。
- **每条线程内部的消息沿用 `trimChatPairs` 的 40 条规则**：一问一答算一个单位，从最新往后按单位累加，超出 40 条就丢掉最旧的完整单位——永远不会留下没有对应问题的孤立 assistant。裁剪只在读取与写入时统一做一次。
- 消息字段与旧 `chat.json` v2 完全相同；逐条宽容解析，单条脏记录只丢那一条，不会让整条会话打不开。
- `chats.json` 声称有线程却一条都解析不出来、版本不是 1、或是坏 JSON：一律按「没有会话」读，`ai.listThreads` 仍返回空列表并在 `message` 里说明原因。
- 写入：只改指定线程的消息与 `updatedAt`，其余线程原样保留；整文件经同目录临时文件 fsync/close 后 rename 原子替换，失败保留旧文件。读写都是 read-modify-write，所以同一本书内加了锁，两个会话同时保存不会互相丢更新。
- 会话 ID 收紧到 `[A-Za-z0-9_-]{1,64}`；第一条隐式会话固定用 `default`，让迁移与回退指向同一条。

## ai/chat.json（只读兼容）

**新数据不再写这里**。问答分成多条会话后，存储迁到 `ai/chats.json`；这份文件原样留着，供旧版本回退时看到最后一份状态。读顺序是「有 `chats.json` 就只读它，没有才回落到 `chat.json`」。

旧版对齐 `AiChatFile` v1；新版证据问答对齐 `AiChatFileV2`：

```json
{
  "version": 2,
  "messages": [
    { "role": "user", "content": "顾清为什么回到旧宅？", "uptoChapterId": "c0012" },
    {
      "role": "assistant",
      "content": "她回来是为了寻找父亲留下的账册。",
      "uptoChapterId": "c0012",
      "stopped": false,
      "citations": [
        {
          "id": "ev-c0012-p8",
          "chapterId": "c0012",
          "chapterTitle": "第十二章 旧宅",
          "paragraphIndex": 8,
          "excerpt": "她推开积灰的书房门，想起父亲信中反复提到的那本旧账。"
        }
      ]
    }
  ],
  "updatedAt": "ISO-8601"
}
```

- v1 消息无 `citations` / `uptoChapterId` / `stopped`，按“旧版回答，无来源”读取。
- 每书独立保存，不含 system、reasoning 或 API Key。
- 最多 40 条；超限时删除最旧的完整问答，不能留下没有对应问题的孤立 assistant（与 `chats.json` 每条线程一致）。
- 缺失或损坏按空历史读取。
- **迁移只在内存里发生**：读到 `chat.json` 就当成一条 id 为 `default`、标题为「默认会话」的线程展示，打开侧栏不产生任何写盘；下一次写操作才整体落成 `chats.json`。因此迁移幂等，重启不会长出第二条默认会话。
---

## annotations.json

对齐 `Annotation[]`（`{ version: 1, items: [...] }`）。书签与划线共用；坐标以「规范化正文」（按空行切段、丢空段后 `\n\n` 连接）为准，划线必带 `excerpt` 供漂移校正。缺省文件视为无标记。

`note` 可空；`noteSource` 只允许 `"user"` 或 `"ai"`，缺省视为 `"user"`。它记的是「这段批注的话是谁写的」：读者自己敲的、或在选区里让 AI 解释后存回来的。只有 AI 来源的批注在界面上标「AI 解释」，改了 `note` 正文就必须同时把 `noteSource` 落回 `"user"`，否则读者改过的话会一直顶着 AI 的名。书签不带 `note`，也就永远不带 `noteSource`。

`tags` 与 `color` 均可选，旧文件缺字段即无标签 / 默认黄色（`yellow`），无需迁移。`tags` 是 `#tag` 去 `#` 后的小写词（最多 50 个、每个 32 字符），读盘与写入都归一化去重；`color` 只接受 `yellow` / `green` / `blue` / `red` / `purple` 白名单，脏值丢弃。

`updatedAt` 可选：新增与修改标注时写入（ISO 8601），旧数据缺省时按 `createdAt` 比较；仅用于云同步按更新时间合并冲突。

---

## web-annotations.json

网页阅读模式的标注，对齐 `WebAnnotation[]`（`{ version: 1, items: [...] }`）。放在书库根目录（与 `index.json` 同级），随书库备份/恢复走：备份打包书库全部文件时它一并进 zip，恢复整体替换书库目录时它随之就位（恢复成功后主进程会清掉内存态，下次读盘重读）。

旧版把文件放在 `userData` 根目录（与 `web-shelf.json`、`browse-state.json` 同级）。首次读盘时若书库根目录没有此文件而旧位置有，就一次性迁移：内容落到书库根目录成功后删除旧文件；写失败则旧文件保留，下次再迁。书库根目录已有文件时以新位置为准，不动旧文件。

与 `annotations.json` 的唯一差别是归属键：本地标记挂书库 `bookId` + 章节 `chapterId`，网页阅读模式没有书库条目，改用**规范化章节地址** `url`（`canonicalizeUrl` 归一，与 `browse-state.json` 的阅读位置同键）。坐标空间、`excerpt` 漂移校正、`noteSource` 语义与 `annotations.json` 完全一致；`updatedAt` 同样可选，用于云同步合并。

```json
{
  "version": 1,
  "items": [
    {
      "id": "<uuid>",
      "url": "https://example.com/book/1/2.html",
      "kind": "highlight",
      "start": 128,
      "end": 141,
      "excerpt": "风从山口压下来",
      "note": "这段写得好",
      "noteSource": "user",
      "createdAt": "ISO 8601"
    }
  ]
}
```

- 地址非法（非 http/https 或无法解析）的条目在读盘时丢弃；同一 `url` 的不同参数（`?page=`、`utm_*`）经归一后视为同一章。
- 全文件上限 5000 条，超限时保留最新的（按 `createdAt`）；缺省或坏 JSON 视为「还没有标记」。
- 写操作走单文件原子写（临时文件 + fsync + rename）；本文件不与书库共享锁，主进程内按串行 promise 链落盘。

---

## ai/notes.json

「一键本章笔记」的结果，对齐 `AiChapterNote[]`：

```json
{
  "version": 1,
  "notes": [
    {
      "chapterId": "c0012",
      "bodyHash": "<64 位十六进制 sha256>",
      "text": "这一章记下：玉印交到了码头账房手里。",
      "updatedAt": "ISO 8601",
      "userEdited": true
    }
  ]
}
```

- 一章只留最新一条：同 `chapterId` 再写就覆盖，笔记多了不堆历史。文件内按 `chapterId` 定序，重复保存不产生无意义的 diff；界面展示顺序另按 `book.json` 的目录章序排。
- `bodyHash` 是 `chapters/NNNN.json` 里 `body` 字段**原文**的 SHA-256，即生成这条笔记时发给模型的那份正文。读者改过正文（清正文、重新下载、撤销清理）之后 hash 变了，笔记就过期，但内容不删——过期只是提示，不是作废。
- 过期判定要拿正文重算 hash，所以只有阅读器正看着的那一章能被判；其余章节既不为难读者也不谎报新鲜度，界面上不得给它们挂「正文已变」。
- `userEdited` 为真表示这条是读者自己保存的话：AI 重新生成前必须先经读者确认（`ai.chapterNote` 带 `overwriteUserNote`），主进程在没有该标记时才直接覆写。`ai.saveChapterNote` 写入一律带 `userEdited: true`。
- 缺省文件或坏 JSON 视为「还没有笔记」，读取路径照常返回空列表；这个文件随书库备份和搬迁，删掉只等于丢掉笔记，不影响阅读。
- 笔记是读者的私人痕迹：`text` 只作为生成本章笔记与证据问答时「读者关心什么」的不可信线索发往模型，永不当作剧情事实，也永不参与全书概览、记忆抽取等需要引用可核验的 prompt。

---

## ai/follow.json

自动追剧的队列与进度真源，对齐主进程 `FollowFile`。放在磁盘而不是渲染进程，是为了关窗、切书、重启后都能接着跑。

```json
{
  "version": 1,
  "mode": "auto",
  "uptoChapterId": "c0012",
  "queued": ["c0013"],
  "done": { "c0012": { "sig": "<64 位十六进制 sha256>", "at": "ISO-8601", "memoryApplied": true } },
  "paused": false,
  "runChapters": 3,
  "budget": { "calls": 4, "estimatedTokens": 1800 },
  "updatedAt": "ISO-8601"
}
```

- `mode` 只有 `manual | ask | auto`；缺省 `manual`，即永不自己花额度。`ask` 只记账，等读者点「现在整理」。
- `queued` 是「已判定读完、摘要还没跑完」的章；`done[chapterId].sig` 是那次整理所用的正文指纹，同一份正文不会再花第二次钱。`memoryApplied` 表示这一章已进过记忆批次，攒够 5 章才送一批。
- `uptoChapterId` 只记**摘要真正落盘**的最后一章：正文没了、超出已读范围而跳过的章不推进它，也永不倒退。
- 写入必须在书锁内基于「此刻磁盘上的最新内容」只套用增量。一次模型请求要跑几十秒，期间读者还会继续上报新章，把开始时读到的整份快照写回去会抹掉那些新章和 `runChapters`，单次章数上限就此失效、额度白花。
- `runChapters` 对应 `ai.followMaxChaptersPerRun` 护栏，到点置 `paused: true` 并写 `pauseReason`；`retry`（界面「继续 / 现在整理」）清零后才继续。
- `failed.sig` 存的是**本批第一章自己的正文指纹**（记忆批次也一样）。它必须能和「这一章正文变了没」直接比较，存整批合成哈希会让同一批正文被当成正文已变而无限重试。指纹相同就停住等用户，正文真的变了才自动重来。
- 连续网络失败按 5s / 15s / 60s 退避，用尽才落 `failed` 并 `paused`；退避期间被取消不算失败，也不计次。
- 文件缺失、JSON 损坏或字段类型不符一律按缺省读取（`manual`、空队列、计数 0），非法字段单项忽略，不影响阅读与浏览。
- `budget.calls` / `estimatedTokens` 只记次数与估算字数，不记金额、正文或提示词；实际用量以 `ai/usage.json` 为准。
- 这个文件随书库备份和搬迁，删掉只等于「追剧进度没了」；它本身也永不作为任何提示词的材料。

---

## ai/characters.json（只读兼容）

旧版本生成的人物卡 / 伏笔追踪，对齐 `CharacterCard`。**本程序不再生成或改写这个文件**（`ai.characterCard` / `ai.getCharacterCard` 频道已移除），只在 `memory.json` 缺失或无效时由 `ai.getMemory` 经 `readAiMemoryCompat` 读取一次，供升级后仍能取到旧数据。文件不存在或损坏时按「没有旧卡」处理。形状保留如下，便于解读历史文件：

```json
{
  "version": 1,
  "uptoChapterId": "c0012",
  "characters": [{ "name": "张若尘", "role": "主角", "relations": "…", "status": "…" }],
  "foreshadows": [{ "desc": "…", "where": "第三章", "open": true }],
  "raw": "模型原始返回（解析失败时兜底展示）",
  "updatedAt": "ISO 8601"
}
```

---

## ai/index/

问答检索的剪枝索引，可选、可整目录删除。`index-manifest.json` 对齐：

```json
{
  "version": 1,
  "chapters": { "c0012": { "sig": "48123:1728350000000.5", "bits": 16384, "terms": 1432 } }
}
```

每章一个位图侧挂文件 `<chapterId>.json`（`chapterId` 必须匹配 `^[A-Za-z0-9_-]+$`，否则当没建过）：

```json
{ "version": 1, "sig": "48123:1728350000000.5", "bits": 16384, "k": 4, "filter": "base64 位图" }
```

- `sig` 是该章 `chapters/NNNN.json` 的 `size:mtimeMs`。正文变了只有那一章重算，其余不动；备份恢复后时间戳全变只会触发重建，不影响正确性。
- 位图里只有该章的词形哈希（归一化视图的相邻二元窗 + 二元组与拉丁词），**不含任何连续正文**，因此不可能泄漏未读剧情；`bits: 0` 表示空章或解析不出正文，不写侧挂。
- 只索引 `index ≤ book.progress.chapterId` 的章。构建点：读章成功后 `wakeEvidenceIndex(bookId)` 后台补建，不阻塞读章返回；提问时只读清单、不建索引。
- 缺文件、坏 JSON、清单损坏、没建完、书库正在恢复 —— 一律按「不知道」处理，调用方照旧全量读盘。**索引坏掉的后果只能是问答变慢，绝不可能是漏引用**；剪枝只在布隆过滤器判「一定不含」时跳过读盘，判「可能含」仍要读原文复核。
- 这些文件只在本机参与剪枝决策，永不进提示词、永不发往模型服务。

---

## 书身份 / 去重

**下载**

1. 取目录页 URL（章节页则先解析出目录 URL）。
2. 规范化：小写 host + URL；去掉 hash；去掉 `page` / `utm_*` 查询参数；再去掉残留的 `?`、末尾 `&`、空 search；去掉末尾 `/`。**不**去掉 `www.`（那是站点规则 `normalizeHost` 的事）。
3. `bookId = "d_" + sha256(host + "\n" + normalizedUrl).slice(0, 16)`

同一 `bookId` 再次「下载本书」= 合并目录、只补 `pending` / `failed` / `empty` 章，**不建第二本**。

**导入**

1. 读取文件字节，`bookId = "i_" + sha256(bytes).slice(0, 16)`。
2. 不与在线书自动合并。
3. 源文件复制到 `origin/`（保留原名）。

---

## 设置

路径：`%APPDATA%/spbf/settings.json`。损坏的 JSON 状态文件（`settings.json`、每书 `annotations.json`、`site-rules.json`、书库根 `web-annotations.json`、`sync-account.json`）解析失败时改名隔离为 `<原名>.corrupt-<时间>-<随机>` 保留原内容，应用按空数据继续运行，后续保存写新文件、不覆盖隔离副本。主进程在读取设置 / `userData` 之前调用 `app.setName('spbf')`，因此 `app.getPath('userData')` 即此目录。不从 `%APPDATA%/小说浏览器` 迁移。

```json
{
  "libraryPath": "D:\\spbf\\library",
  "baseUrl": "https://api.deepseek.com/v1",
  "model": "deepseek-v4-flash",
  "apiKeyEnc": "safeStorage 产出的 base64，未配置则省略",
  "ttsApiKeyEnc": "独立的在线语音 Key，safeStorage 产出的 base64，未配置则省略",
  "reader": {
    "fontSize": 18,
    "lineHeight": 1.8,
    "theme": "paper",
    "fontFamily": "serif",
    "contentWidth": "medium",
    "paragraphSpacing": "normal",
    "paragraphIndent": true,
    "focusMode": "off",
    "lineGuide": "off",
    "gutterBar": false,
    "textOrientation": "horizontal",
    "realBookTextOrientation": "horizontal",
    "readingMode": "scroll",
    "showInlineNotes": true,
    "dim": 0
  },
  "tts": {
    "rate": 1,
    "autoNextChapter": true,
    "source": "system",
    "systemVoiceURI": "",
    "onlineEndpoint": "",
    "onlineModel": "",
    "onlineVoice": "",
    "roleVoices": { "林月如": "verse" }
  },
  "appearance": {
    "skin": "light"
  },
  "autoBackup": {
    "destDir": "D:\\spbf\\backups",
    "lastSuccessAt": "2026-09-30T00:00:00.000Z",
    "lastError": ""
  },
  "autoUpdateCheck": {
    "enabled": true,
    "intervalHours": 24,
    "lastCheckedAt": "2026-11-21T00:00:00.000Z",
    "lastSummary": "已检查 5 本，《某书》有新章，共补 3 章"
  },
  "ai": {
    "provider": "deepseek",
    "thinkingEnabled": true,
    "recapLength": "standard",
    "trustedCustomOrigins": [],
    "promptMode": {
      "clean": "builtin",
      "translate": "builtin",
      "chapterSummary": "builtin",
      "recap": "builtin",
      "memory": "builtin",
      "evidenceQa": "builtin"
    },
    "customPrompts": {}
  }
}
```

- API Key **不得**明文写入书库或 git。
- `settings.get` IPC 不返回明文，只返回 `apiKeyConfigured`。
- 新安装默认 `baseUrl=https://api.deepseek.com/v1`、`model=deepseek-v4-flash`、`ai.provider=deepseek`；已有用户的 `baseUrl`、`model`、`apiKeyEnc` 原样保留，旧模型名只提示、不得静默改写。
- 旧设置缺 `ai` 或其中字段损坏时逐字段补默认：`thinkingEnabled=true`、`recapLength=standard`、`budgetWarningTokens=8000`、trusted 空、`autoBookOverview=true`、`autoReadingFollow=false`、`followMaxChaptersPerRun=12`（只接受 1–50 的整数）、`autoGlobalMonthlyTokenLimit=1000000`、`autoMonthlyImageLimit=50`、`autoTasksPaused=false`、六类 `promptMode=builtin`、`customPrompts={}`。预算提醒阈值限制在 1000–50000 tokens。非法 provider/origin/prompt kind 单项忽略，不丢弃其他合法字段。
- `trustedCustomOrigins` 只保存协议 + hostname + 有效端口组成的规范化 origin；路径变化不产生新信任项，协议或端口变化需要重新确认。
- `settings.json` **不含**站点规则（没有 `rules` / `siteRules` 数组）。规则见同级 `site-rules.json`。
- 同级 `browse-state.json` 保存最近网页 `{ url, ratio, updatedAt }` 与按规范化域名映射的缩放比例；不属于书库备份。缺失或损坏时按无恢复位置、默认 100% 缩放读取。
- `browse-state.json` 另存 `readingByUrl`：按 `canonicalizeUrl` 归一后的网页地址映射到阅读模式的 `{ paragraphIndex, scrollRatio, updatedAt }`，最多 200 条（超出按 `updatedAt` 淘汰最旧）。缺这个字段或条目非法时按无位置读取，不影响 `last` 与 `zoomByHost`。
- 同级 `mirror-state.json` 保存最近一次整站镜像任务（`MirrorProgress`：种子地址、状态、已下/跳过/失败/总数、已扫描页数、发现阶段的书目计划 `plan` 与逐本结果），不属于书库备份。`plan` 让取消或进程中断后能从同一列表页继续；书是否已入库以书库为准，文件里不存「已下过」快照。缺失或损坏时按无历史任务读取，不影响镜像功能；读到遗留的 `running` 时启动阶段降级为 `cancelled` 并标 `interrupted`（界面据 `plan` 与逐本 `results` 决定是否给「继续上次」，该字段只作展示）。写入走原子写：这个文件的唯一用途就是崩溃后续跑，截断的 JSON 等于丢掉整份 `plan`。
- `settings.json` 的 `webReading` 保存网页阅读模式偏好：`autoSpeed` 为 1–5 的整数（默认 3，越界夹紧、非数值回退默认），`autoPage` 为布尔值（默认 `true`），`columns` 为翻页模式的栏数（`1` 单栏 / `2` 双栏，默认 1；其它值回退 1）。缺失或损坏时补默认，不丢弃其他设置。 `pageMargin` 为页边距档位（`narrow` / `normal` / `wide`，默认 `normal`；非法回退 `normal`），只作用阅读覆层的非分栏排版。
- 代理订阅地址含节点凭据 token，加密保存在顶层 `proxySubscriptionUrlEnc`（safeStorage base64，未配置则省略）；`proxy` 对象里的 `subscriptionUrl` 落盘留空。旧版明文 `proxy.subscriptionUrl` 读到即迁移加密并回写，密钥库不可用时保留明文等下次启动。订阅地址不进云同步包，agent 返回脱敏剥除，明文只回渲染端 UI。
- `settings.json` 的 `sync` 保存额外同步范围 `{ progress, bookmarks, annotations }`，三项缺省均为 `true`，逐项只认布尔值、非法回退当前有效值；该字段只留在本机，不进同步包。
- `autoBackup.destDir` 为空表示关闭；主进程启动时距上次成功满七天则创建 `spbf-auto-*.zip`，仅保留最近五份自动备份。旧设置缺失时按关闭读取。备份包不含设置与 API Key。
- `autoUpdateCheck` 保存自动追更偏好：`enabled` 默认 `true`，`intervalHours` 为 1–720 的整数小时（默认 24，越界夹紧、非数值回退）。`lastCheckedAt` 为空或时间戳损坏都视为到期，不会永久不再检查；`lastSummary` 是上次检查的中文摘要，供书库页展示。下载任务在跑、书库正在恢复或已有批量检查时不写时间戳，留给下次启动重试。只检查 `importType === 'download'` 且带 `sourceUrl` 的书；检查会把新章直接补下来。
- `coverGen` 保存 AI 封面生成偏好：`enabled`（默认 `true`）与 `autoOnImport`（默认 `true`）只接受布尔值；`baseUrl` 只接受 http(s) 并去掉尾部斜杠，留空或非法即「沿用 AI 的地址」；`model` 为非空字符串（默认 `gpt-image-1`，超长截断到 100 字符）；`size` 只接受 `1024x1536` / `1024x1024` / `768x1024`（默认 `1024x1536`）；`style` 默认给一段竖版构图说明，超长截断到 200 字符。保存时逐字段合并，非法值回退**当前有效值**而不是默认值。图片 Key 可选 `coverGenApiKeyEnc`（`coverGenApiKey` 提交后加密落盘，空串清除），未配置时回退 AI 的 `apiKeyEnc`；两者都只在主进程解密，`getSettings` 只回 `coverGenKeyConfigured` 布尔。图片请求只发提示词（书名/题材/梗概），不带正文全文；本字段只影响封面，不影响其他 AI 功能。
- `appearance.skin` 取值 `light`（浅色，默认）/ `dark`（深色）。旧 `paper`、`white`、`sakura`、`minimal` 读入为 `light`，旧 `night` 读入为 `dark`；非法值回退 `light`。读取迁移不改动其他设置，下一次保存外观时写入正式值。
- `reader.fontSize` 为 12–36 的有限数值，默认 18；`reader.lineHeight` 为 1.2–3.0 的有限数值，默认 1.8。越界值夹紧，NaN/Infinity 或非数值回退默认。
- `reader.lineGuide` 取值 `off`（默认）/ `pointer` / `center`，`reader.gutterBar` 为布尔值（默认 `false`），`reader.textOrientation` 取值 `horizontal`（默认）/ `vertical`（竖排，自上而下、从右往左；只作用于经典模式的连续滚动）。经典横排滚动和屏幕翻页会应用这些偏好；真实书籍与网页阅读不应用，经典竖排下行引导、色条与单行专注不生效。
- `reader.realBookTextOrientation` 独立保存真实书籍的排版方向：`horizontal`（默认）或 `vertical`（右订竖排），不影响经典模式。
- `reader.theme` 取值 `paper`（默认）/ `sepia` / `gray` / `night` / `weread-light` / `weread-night`（后两个为微信读书风格外观包）；`reader.fontFamily` 取值 `serif`（默认）/ `system` / `mono`；`reader.contentWidth` 取值 `narrow` / `medium`（默认）/ `wide`；`reader.paragraphSpacing` 取值 `compact` / `normal`（默认）/ `relaxed`；`reader.paragraphIndent` 为布尔值，默认 `true`；`reader.focusMode` 取值 `off`（默认）/ `line`（单行专注，仅经典横排）/ `one` / `three` / `five`；`reader.readingMode` 取值 `scroll`（默认）/ `screen`；`reader.bookView` 取值 `classic`（默认）/ `sheet` / `realbook`；`reader.sheetColumns` 取值 `single` / `double`（默认 `double`，只影响 `bookView === 'sheet'`）。非法字段逐项回退，不影响其他合法设置。缺失或非法的 `focusMode` 回退 `off`。缺失或非法的 `readingMode` 回退 `scroll`。缺失或非法的 `bookView` 回退 `classic`（旧设置文件无此字段即经典模式）。缺失或非法的 `sheetColumns` 回退 `double`（旧设置文件无此字段即双栏）。
- `reader.theme` 取值 `paper`（默认）/ `sepia` / `gray` / `night` / `weread-light` / `weread-night`（后两个为微信读书风格外观包）；`reader.fontFamily` 取值 `serif`（默认）/ `system` / `mono`；`reader.contentWidth` 取值 `narrow` / `medium`（默认）/ `wide`；`reader.paragraphSpacing` 取值 `compact` / `normal`（默认）/ `relaxed`；`reader.paragraphIndent` 为布尔值，默认 `true`；`reader.focusMode` 取值 `off`（默认）/ `one` / `three` / `five`；`reader.readingMode` 取值 `scroll`（默认）/ `screen`；`reader.bookView` 取值 `classic`（默认）/ `sheet` / `realbook`；`reader.sheetColumns` 取值 `single` / `double`（默认 `double`，只影响 `bookView === 'sheet'`）。`tts.roleVoices` 为分角色听书的「角色名 → 在线音色」映射（键 ≤12 字、值 ≤120 字符、最多 40 条，坏项逐条丢弃）；旁白固定用 `onlineVoice`，未配置的角色回落到旁白音色，缺省无此字段即不分角色。
`reader.nightSchedule` 为 `{ enabled: boolean; start: "HH:mm"; end: "HH:mm" }`，缺省 `{ enabled: false, start: "22:00", end: "07:00" }`，时间非法逐项回退缺省，支持跨零点、起止同值视为空窗口；`reader.restReminderMinutes` 为久坐提醒间隔（`0` 关闭，其余夹到 5–120 分钟），缺省 `0`。非法字段逐项回退，不影响其他合法设置。缺失或非法的 `focusMode` 回退 `off`。缺失或非法的 `readingMode` 回退 `scroll`。缺失或非法的 `bookView` 回退 `classic`（旧设置文件无此字段即经典模式）。缺失或非法的 `sheetColumns` 回退 `double`（旧设置文件无此字段即双栏）。
- `reader.handwritingFont` 取值 `none`（默认，批注与正文同体）/ `kai` / `xingshu`，只影响批注呈现，不参与正文字体与分页量测；缺失或非法回退 `none`。
- `reader.showInlineNotes` 为布尔值，默认 `true`：控制真实书籍页面上带 `note` 的划线是否以批注卡片进入正文流；缺失或非法回退 `true`。关闭只隐藏批注卡片，`annotations.json` 里的 `highlight.note` 与划线底色原样保留，不新增磁盘字段。
- `reader.dim` 为护眼压暗百分比（正文区黑色遮罩的不透明度），有限数值四舍五入并夹紧到 0–70，默认 `0`（关）；缺失/非数值回退 `0`。旧设置无此字段时按 `0` 启动，不改变其他偏好。
- 向后兼容：有效的新 `theme` 优先；新主题缺失或非法时，旧 `nightMode: true` 迁移为 `night`、`false` 迁移为 `paper`。首次成功保存新偏好后写入新字段；未知旧字段允许继续保留，但读取逻辑不再依赖它们。设置文件整体损坏时按默认值启动，不重建书库、章节、进度或标记数据。

---

## 站点规则

路径：`%APPDATA%/spbf/site-rules.json`（与 `settings.json` 同目录）。

```json
{
  "version": 1,
  "rules": [
    { "host": "example.com", "title": "h1", "author": ".author", "catalog": "#list", "body": "#content", "previousChapter": ".prev a", "nextChapter": ".next a", "adFilterEnabled": true, "adHideSelectors": ".floating-ad\n#banner", "bodyCleanPatterns": "^最新网址$|^手机版阅读$" }
  ]
}
```

- 缺省文件视为 `{ version: 1, rules: [] }`。
- 旧规则缺少 `adFilterEnabled` 时浏览页去广告默认开启；`adHideSelectors` 缺省为空。每行一条额外隐藏选择器，无效选择器不影响内置隐藏规则。
- `previousChapter` 与 `nextChapter` 可选，分别指向本页上一章、下一章的链接元素；旧规则缺少时自动识别。
- `bodyCleanPatterns` 可选，每行一条正则，命中整段正文即删除（阅读模式与下载共用）。最多 20 行、每行 200 字符；非法正则忽略该行，不影响其它行与内置噪音规则。
- `readingVars` 可选，每行一条 `--web-*: 值`，覆写网页阅读模式正文容器的排版变量。只认 `--web-` 前缀变量；最多 20 行、每行 160 字符；非法行忽略。
- 文件内不得存 API Key。
- `%APPDATA%/spbf/adguard-network.bin` 是从 [AdGuard Base filter](https://filters.adtidy.org/extension/chromium/filters/2.txt) 编译出的本地网络规则缓存；只解析网络规则，不加载浏览器扩展或脚本注入规则。`adguard-network.json` 记录来源和更新时间。应用启动后后台加载缓存，并在缓存超过 8 天时从官方 HTTPS 地址更新。下载或解析失败时保留上次有效缓存；首次离线时只有本地 CSS 隐藏生效。缓存不含浏览历史或 API Key。

---

## 规则市场

路径：`%APPDATA%/spbf/rule-market.json`（与 `settings.json` 同目录），**不属于**书库备份。

```json
{
  "version": 1,
  "subscriptions": [
    { "url": "https://example.com/rules.json", "entries": [], "updatedAt": "<ISO-8601>" }
  ]
}
```

- 缺省文件视为 `{ version: 1, subscriptions: [] }`；损坏按无订阅处理，不影响本机已装的站点规则。
- 每条订阅只存**清单地址**与上次拉回的条目快照（CSS 选择器），不存账号凭据、API Key 或正文。
- 取消订阅只删这条订阅关系，已经应用到本机的规则不动。
- 条目按 host 去重，同 host 以更新时间新者为准；应用一条就是把它写进 `site-rules.json`（整条替换同 host 的本机规则）。

---

## 账号与云同步

路径：`%APPDATA%/spbf/sync-account.json`（与 `settings.json` 同目录），**不属于**书库备份。

```json
{
  "version": 1,
  "account": "<账号标识>",
  "endpoint": "https://sync.example.com",
  "tokenEnc": "<safeStorage 密文>"
}
```

- `account` 与 `endpoint` 是明文的登录状态；`tokenEnc` 是 `safeStorage` 加密后的令牌，**只在主进程可解**，不返回渲染层、不写进同步数据包。
- `endpoint` 必须是用户自己的 http(s) 服务地址，没有内置默认值；旧文件里的 `https://sync.spbf.app` 视为未配置。
- `sync.signOut` 只清本机令牌与登录状态，不动云端已存的数据。
- 同步数据包 `SyncBundle` 必含设置白名单字段与站点规则；用户开启额外范围后还会带阅读进度、书签与批注。任一字段名带凭据形状（Key / token / password / `*Enc`）时在主进程被剔除。书库正文与 API Key 永远不上云。

---

## 代理订阅自动更新

路径：`%APPDATA%/spbf/proxy-auto-update/proxy-auto-update.json`（`userData` 下的子目录，与 `settings.json` 同级但单独一层），**不属于**书库备份。

```json
{
  "enabled": false,
  "intervalMinutes": 60,
  "lastUpdatedAt": "",
  "lastError": ""
}
```

- `intervalMinutes` 只接受 1–1440 的整数，非法值回退 60。
- `lastUpdatedAt` 是上次成功重拉的时间；`lastError` 是上次失败的中文原因，成功时清空。
- 自动更新**只更新缓存的订阅正文**，不切换节点、不重启内置内核（换节点会掐断在途下载）；换节点仍由本人点。
- 缺失或损坏时按「未开启、间隔 60 分钟」读取，不影响浏览与下载。

---

## 网页书架

路径：`%APPDATA%/spbf/web-shelf.json`（与 `settings.json` 同目录），**不属于**书库备份，不保存在书库根目录里。

```json
{
  "version": 1,
  "books": [
    {
      "id": "site-9f2c1a4b",
      "host": "example.com",
      "title": "示例书名",
      "author": "示例作者",
      "coverUrl": "https://example.com/cover.jpg",
      "description": "站点书页上的简介，最多 800 字；抓不到为空串。",
      "catalogUrl": "https://example.com/book/65/",
      "lastChapter": { "title": "第 12 章 起风", "url": "https://example.com/book/65/12.html" },
      "chapters": [
        { "title": "第 1 章 开端", "url": "https://example.com/book/65/1.html" }
      ],
      "chaptersFetchedAt": "2026-10-12T09:00:00.000Z",
      "addedChapters": 3,
      "lastRefreshedAt": "2026-10-12T09:00:00.000Z",
      "progress": { "paragraphIndex": 24, "scrollRatio": 0.31, "updatedAt": "2026-10-12T09:20:00.000Z" },
      "createdAt": "2026-10-10T08:00:00.000Z",
      "updatedAt": "2026-10-12T09:20:00.000Z"
    }
  ]
}
```

- 网页书只保存书目、目录快照与阅读位置，**不保存正文**；打开与续读都在内置浏览器里进行。
- 书目字段（`title` / `author` / `coverUrl` / `description`）按「书页」口径取：章节页上的章名不会写成书名（`og:novel:book_name`、书页容器、目录链接文字、`<title>` 里剥掉章名与站点名）；加入时优先用目录页的书目信息，刷新目录时补齐旧的缺字段条目。
- 上限：最多 500 本；每本 `chapters` 最多 3000 条，超出时保留靠前的 3000 条并把目录标为截断。
- `chapters` 允许为空数组（抓不到目录的站），此时书架显示「目录待识别」，跳章依赖页面里的上一章 / 下一章。
- `id` 由 host + 规范化 `catalogUrl` 生成，同一本书重复加入时更新原条目而不新增。
- 文件缺失视为空书架；整体损坏时按空读取，不重建书库。单条非法（缺 `id` / 非 http(s) 地址 / 字段类型不对）时只丢弃该条，不影响其他条目。
- `addedChapters` 是上次刷新发现的更新章数，只用于书架角标；刷新之间的变化不累计。
- 读取顺序：先 `createdAt` 倒序，`progress` 非空的书按 `progress.updatedAt` 优先。（渲染侧排序口径见书架卡片实现。）
