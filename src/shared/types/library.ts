/** 书库与书目的共享类型：书、章、进度、回收站、阅读统计。 */
import type { UnlockMethod } from './download'

export type ImportType = 'download' | 'txt' | 'epub'

export interface ImportOptions {
  previewOnly?: boolean
  encoding?: string
  singleChapter?: boolean
  skipAi?: boolean
  expectedId?: string
}

export interface ImportPreview {
  title: string
  encoding: string
  count: number
  titles: string[]
  sample: string
}

export type ImportResult =
  { ok: true; bookId: string; existing?: boolean; preview?: ImportPreview; droppedImages?: number } | { ok: false; message: string }

export type ChapterStatus = 'pending' | 'ready' | 'failed' | 'empty'

export type FailCode =
  | 'CatalogNotFound'
  | 'BodyEmpty'
  | 'NeedLogin'
  | 'Paywall'
  | 'Intercepted'
  | 'RateLimited'
  | 'NavFailed'
  | 'UnknownPage'
  /** 抽到的正文疑似乱码或字形替换（PUA），不入库。 */
  | 'BodyGarbled'

export const FAIL_CODE_ZH: Record<FailCode, string> = {
  CatalogNotFound: '找不到目录',
  BodyEmpty: '正文为空或过短',
  NeedLogin: '需要登录后才能看',
  Paywall: '本章需要付费或会员',
  Intercepted: '页面不像正文（拦截或残页）',
  RateLimited: '站点限流，请求过于频繁',
  NavFailed: '章节地址加载失败',
  UnknownPage: '无法识别为书',
  BodyGarbled: '正文疑似乱码或字形替换，未入库',
}

export type PageKind = 'catalog' | 'chapter' | 'unknown'

export interface ChapterMeta {
  id: string
  index: number
  title: string
  url?: string
  /** 同名但地址已改变，待核对的候选链接。 */
  suggestedUrl?: string
  file: string
  status: ChapterStatus
  failCode?: FailCode
  failMessage?: string
  /** 正文是付费墙自动恢复来的；缺省表示正常抓取。见 `UNLOCK_METHOD_ZH`。 */
  unlockedBy?: UnlockMethod
}

export type ChapterBodyField = 'body' | 'bodyRaw'
export type ChapterBodyOpenResult =
  | { ok: true; sessionId: string; bodyLength: number | null; bodyRawLength: number | null }
  | { ok: false; message: string }
export type ChapterBodyChunkResult =
  { ok: true; text: string; offset: number; nextOffset: number; totalLength: number } | { ok: false; message: string }
export type ChapterBodyCloseResult = { ok: true } | { ok: false; message: string }

export interface ChapterFile {
  title: string
  url?: string
  body: string
  bodyRaw?: string
  status: ChapterStatus
  failCode?: FailCode
  /** 失败原因的可读说明；与 `ChapterMeta.failMessage` 保持一致。 */
  failMessage?: string
  /** 本章正文是付费墙自动恢复来的；缺省表示正常抓取。见 `UNLOCK_METHOD_ZH`。 */
  unlockedBy?: UnlockMethod
}

export interface Book {
  id: string
  title: string
  author: string
  /** 缺省 []；磁盘旧书无此字段时按空数组读取 */
  tags: string[]
  sourceUrl?: string
  sourceHost?: string
  coverPath?: string
  importType: ImportType
  createdAt: string
  updatedAt: string
  status: 'downloading' | 'ready' | 'partial'
  chapters: ChapterMeta[]
  progress: ReadingProgress | null
  /** 追更收件箱：单书暂停追更；缺省按未暂停。 */
  updatePaused?: boolean
  /** 追更收件箱：用户忽略的番外标题（精确匹配）。 */
  ignoredChapterTitles?: string[]
  /** 上次检查更新后新增的待读章 ID；读过后清掉。 */
  unreadUpdateChapterIds?: string[]
}

export interface BookListItem {
  id: string
  title: string
  author: string
  tags: string[]
  coverPath?: string
  /** 下载来源地址；导入书或缺省。整站镜像用它判断这本书是否已经入库。 */
  sourceUrl?: string
  importType: ImportType
  status: Book['status']
  chapterCount: number
  readyCount: number
  /** 其中正文由付费墙自动恢复来的章数；缺省 0。 */
  unlockedCount?: number
  progress: ReadingProgress | null
  updatedAt: string
  overview?: BookOverviewView
  /** 追更收件箱：单书暂停追更。 */
  updatePaused?: boolean
  /** 追更收件箱：已忽略的番外标题；缺省为空。 */
  ignoredChapterTitles?: string[]
  /** 上次检查更新后仍在的待读新章数；缺省 0。 */
  unreadUpdates?: number
  /** 首章未读的章节 ID；没有时缺省。 */
  firstUnreadChapterId?: string
  /** 是否有失败 / 空 / 未就绪章节；缺省 false。 */
  hasUpdateAnomaly?: boolean
}

export interface BookOverviewView {
  status: 'off' | 'waiting' | 'pending' | 'running' | 'ready' | 'failed'
  text?: string
  message?: string
}

/** 回收站条目（<libraryPath>/__trash__/<bookId>-<删除时间毫秒>）。 */
export interface TrashItem {
  name: string
  bookId: string
  title: string
  author: string
  chapterCount: number
  trashedAt: string
  /** 回收站内占用字节数；旧条目缺省时不显示。 */
  sizeBytes?: number
}

export interface CatalogChapter {
  title: string
  url: string
  index: number
}

/** 某一天的阅读统计（reading-stats.json 里的一天）。 */
export interface ReadingStatsDay {
  /** 当天累计阅读秒数（按上报间隔估算，单次不超过 5 分钟）。 */
  seconds: number
  /** 当天累计阅读字数（按已读前沿前进的字符数估算）。 */
  chars: number
  /** 当天读过的书 id 列表。 */
  books: string[]
}

/** `library.getReadingStats` 的响应；days 按日期倒序。 */
export interface ReadingStatsView {
  days: Array<{ date: string } & ReadingStatsDay>
  /** 连续阅读天数（从今天或昨天往前数）。 */
  streak: number
  totalSeconds: number
  totalChars: number
}

/** 本书内全文搜索的单章命中 */
export interface BookSearchHit {
  chapterId: string
  chapterIndex: number
  chapterTitle: string
  /** 本章命中次数 */
  count: number
  /** 首个命中摘录（含前后约 20 字） */
  excerpt: string
  /** 首个命中所在段落下标 */
  paraIndex: number
}

export interface ReadingProgress {
  chapterId: string
  /** 0–1，章内滚动比例 */
  scrollRatio: number
  /** 规范化正文的段落位置；旧书缺省时回退到 scrollRatio。 */
  paragraphIndex?: number
  paragraphOffset?: number
  /** 正文指纹：恢复锚点时校验章节正文未被重下/清理过；旧文件缺省即不校验。 */
  bodyHash?: string
  /** 分批渲染期间的实测位置比（渲染进度与滚动比例的中间量）；旧文件缺省即只用 scrollRatio。 */
  renderedRatio?: number
  updatedAt: string
}

/** 已显示到视窗底部的正文位置；正文变化后旧记录不能用于 AI 取材。 */
export interface ReadFrontierPosition {
  paragraphIndex: number
  characterOffset: number
  bodyHash: string
  updatedAt: string
}

export interface ReadFrontier {
  chapters: Record<string, ReadFrontierPosition>
  legacyConfirmed: boolean
  legacyProposal: ReadingProgress | null
  sessions: Array<{ startedAt: string; lastActivityAt: string; fromChapterId: string; toChapterId: string }>
}
