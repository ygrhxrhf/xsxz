/** 共享类型契约。工人只读；要加字段走协调者补丁。 */

export type ImportType = 'download' | 'txt' | 'epub'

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

/**
 * 付费墙自动恢复正文的手段；`paywallUnlock.ts` 的尝试顺序即下方的排列顺序。
 * 只见于「正文已到浏览器、只是被页面挡住」的情形。
 */
export type UnlockMethod = 'rule' | 'hiddenDom' | 'embeddedJson' | 'encoded' | 'paged' | 'api' | 'ocr'

export const UNLOCK_METHOD_ZH: Record<UnlockMethod, string> = {
  rule: '站点规则容器',
  hiddenDom: '页面隐藏正文',
  embeddedJson: '页面内嵌数据',
  encoded: '编码载荷',
  paged: '隐藏续页拼接',
  api: '站点章节接口',
  ocr: '图片/字形 OCR',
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

/** 每本书独立的听书续播位置。 */
export interface TtsPosition {
  chapterId: string
  paragraphIndex: number
  bodyHash: string
  updatedAt: string
}

export interface ChapterMeta {
  id: string
  index: number
  title: string
  url?: string
  file: string
  status: ChapterStatus
  failCode?: FailCode
  failMessage?: string
  /** 正文是付费墙自动恢复来的；缺省表示正常抓取。见 `UNLOCK_METHOD_ZH`。 */
  unlockedBy?: UnlockMethod
}

export type ChapterBodyField = 'body' | 'bodyRaw'
export type ChapterBodyOpenResult = { ok: true; sessionId: string; bodyLength: number | null; bodyRawLength: number | null } | { ok: false; message: string }
export type ChapterBodyChunkResult = { ok: true; text: string; offset: number; nextOffset: number; totalLength: number } | { ok: false; message: string }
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

export interface ExtractBootstrap {
  pageKind: PageKind
  bookTitle: string
  author: string
  coverUrl?: string
  catalogUrl?: string
  chapters: CatalogChapter[]
}

export interface FailedChapterItem {
  chapterId: string
  title: string
  index: number
  reason: string
  /** 缺省表示「正文为空或过短」等无码失败；界面按码分组展示。 */
  failCode?: FailCode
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

export interface DownloadProgress {
  bookId: string
  title: string
  total: number
  done: number
  failed: number
  currentTitle?: string
  /**
   * `awaitingHuman` 是 running 的子态：撞见登录 / 付费 / 验证页后暂停在当章，
   * 等用户在内置浏览页亲自处理后用 `download.resumeUnblock` 续跑。
   * 它不是结束态，不携带 `failedChapters`。
   */
  status: 'running' | 'awaitingHuman' | 'done' | 'cancelled' | 'error'
  lastError?: string
  /** 仅结束事件（done / error / cancelled）携带；无失败或空章时为 []。running 省略。 */
  failedChapters?: FailedChapterItem[]
  qualityIssueCount?: number
}

/** 下载暂停等人工时推送的那一章（主进程只做导航，不代用户点击或登录）。 */
export interface DownloadBlocked {
  bookId: string
  chapterId: string
  chapterTitle: string
  url: string
  failCode: FailCode
  /** 给人看的一句话：失败原因 + 该去浏览页做什么。 */
  message: string
}

/** 预览失败时附带的页面类型，界面据此决定提示和后续动作。 */
export type PreviewPageKind = 'catalog' | 'chapter' | 'unknown'

/**
 * 整站镜像：从分类 / 作者等列表页批量把书下载进书库。
 * 一期只镜像当前列表页及其同源「下一页」，不跨域、不猜接口。
 */
export interface MirrorBookResult {
  url: string
  title: string
  status: 'downloaded' | 'failed' | 'skipped'
  bookId?: string
  message?: string
  code?: FailCode
}

/** 发现阶段保存的书目；用于取消 / 中断后继续。 */
export interface MirrorPlanItem {
  url: string
  title: string
}

export interface MirrorProgress {
  jobId: string
  seedUrl: string
  /** `running` 之外都是结束态，结束时结果不再变化。 */
  status: 'running' | 'done' | 'cancelled' | 'error'
  /** 已发现的待处理书目数；书目发现完成后才稳定。 */
  total: number
  done: number
  failed: number
  /** 书库里已经完整、这次没有重新下载的本数。 */
  skipped: number
  /** 已扫描的列表页数（含种子页）。 */
  pagesScanned: number
  currentTitle?: string
  results: MirrorBookResult[]
  /** 发现阶段的书目计划；旧状态文件可能没有。 */
  plan?: MirrorPlanItem[]
  /** 上次进程在任务中途退出，启动时降级为可继续的取消态。 */
  interrupted?: boolean
  /** 结束态的一句话原因；running 时不带。 */
  message?: string
}

export interface MirrorStateView {
  running: boolean
  last: MirrorProgress | null
}

export interface DownloadPreview {
  token: string
  pageUrl: string
  bookTitle: string
  author: string
  chapterCount: number
  chapterTitles: string[]
  sampleTitle: string
  sampleBody: string
  sampleError?: string
}

export interface QualityIssue {
  chapterId: string
  chapterIndex: number
  chapterTitle: string
  kind:
    | 'short'
    | 'truncated'
    | 'duplicateBody'
    | 'duplicateUrl'
    | 'suspectedAd'
    | 'suspectedWall'
    /** 正文疑似乱码或字形替换（PUA 码点），阅读时不可读。 */
    | 'garbled'
    /** 正文是付费墙自动恢复来的：内容是否完整要本人核对。 */
    | 'unlockedBody'
  reason: string
}

export interface QualityReport {
  bookId: string
  checked: number
  issues: QualityIssue[]
}

export interface SiteRulePreview {
  pageUrl: string
  title: string
  author: string
  chapterCount: number
  chapterTitles: string[]
  bodySample: string
  diagnostics: Record<'title' | 'author' | 'catalog' | 'body', string>
}

/** 批量检查更新：逐本进度推送（download.checkAll.progress） */
export interface CheckAllProgress {
  current: number
  total: number
  bookId: string
  title: string
}

export type CheckOneResult =
  | { ok: true; bookId: string; title: string; added: number; /** 同名但章节地址已变、被重新排队的章数。 */ changed?: number }
  | { ok: false; bookId: string; title: string; message: string }

/** download.checkAll 的聚合结果。checked = 已尝试的本数；total = 候选总本数。 */
export interface CheckAllResult {
  ok: boolean
  message?: string
  total: number
  checked: number
  booksWithUpdates: number
  results: CheckOneResult[]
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

/**
 * 书签 / 划线笔记。坐标以「规范化正文」为准：
 * 章节正文按空行切段、丢弃空段后用 '\n\n' 连接的文本。
 */
export interface Annotation {
  id: string
  bookId: string
  chapterId: string
  kind: 'highlight' | 'bookmark'
  start: number
  end: number
  /** 原文片段，用于漂移校正；书签为空串 */
  excerpt: string
  note?: string
  /**
   * 备注出处：AI 生成（解释/本章笔记）标 'ai'，读者自己写的标 'user'。
   * 缺省视为 'user'，旧数据不需要迁移。界面据此区分「AI 建议」和「我的话」，
   * 也让 AI 知道这段关注点是读者本人的判断还是模型自己的上一轮输出。
   */
  noteSource?: AnnotationNoteSource
  /** `#tag` 标签：去 `#` 后的小写词，按书聚类笔记用；缺省不参与任何分组。 */
  tags?: string[]
  /** 划线颜色；缺省黄色。书签不渲染底色，可以不存。 */
  color?: AnnotationColor
  createdAt: string
}

export type AnnotationNoteSource = 'user' | 'ai'

/**
 * 划线颜色：白名单枚举而非任意 CSS 值，四套阅读主题下都能保证正文可读。
 * 缺省按 `yellow`，即引入该字段之前的观感。
 */
export type AnnotationColor = 'yellow' | 'green' | 'blue' | 'red' | 'purple'

export interface AnnotationUpdate {
  note?: string
  /** 备注出处，只在与 note 一起提交时生效；note 被清空时该字段自动删除 */
  noteSource?: AnnotationNoteSource
  /** 漂移校正后的新坐标（成对提供才生效） */
  start?: number
  end?: number
  /** 标签全量替换；传空数组即清空标签。 */
  tags?: string[]
  /** 划线颜色；非法值丢弃，不覆盖旧值。 */
  color?: AnnotationColor
}

/**
 * 网页阅读模式的标注：与本地阅读器的 `Annotation` 平行，但归属键是**规范化章节地址**。
 *
 * 网页阅读模式没有书库条目、也没有章节 id，所以不能挂 `bookId`/`chapterId`；
 * 它沿用 `browse-state.json` 按 URL 存阅读位置的先例，坐标空间与本地一致
 * （规范化正文：按空行切段、丢空段后以 '\n\n' 连接）。
 */
export interface WebAnnotation {
  id: string
  /** 规范化后的章节地址（canonicalizeUrl）；非法地址不接受 */
  url: string
  kind: 'highlight' | 'bookmark'
  start: number
  end: number
  /** 原文片段，用于漂移校正；书签为空串 */
  excerpt: string
  note?: string
  noteSource?: AnnotationNoteSource
  createdAt: string
}

export interface WebAnnotationUpdate {
  note?: string
  noteSource?: AnnotationNoteSource
  start?: number
  end?: number
  /** 丢失划线归位时的新摘录：必须与 start/end 一起给，否则正文按旧摘录对不上会再判为丢失。 */
  excerpt?: string
}

export interface CharacterEntry {
  name: string
  role?: string
  relations?: string
  status?: string
}

export interface ForeshadowEntry {
  desc: string
  where?: string
  open?: boolean
}

/**
 * ai/characters.json 的内容。
 *
 * @deprecated 人物卡生成侧已下线（无 `ai.characterCard` / `ai.getCharacterCard` 频道）。
 * 这个形状只保留给 `readAiMemoryCompat` 读旧书，并作为 `ai.getMemory` 的兼容返回；
 * 新写入路径一律用 `AiMemoryFile`，不要再为它添加生成入口。
 */
export interface CharacterCard {
  version: number
  uptoChapterId?: string
  characters: CharacterEntry[]
  foreshadows: ForeshadowEntry[]
  /** 模型原始返回，JSON 解析失败时兜底展示 */
  raw: string
  updatedAt: string
}

export interface BrowseState {
  url: string
  title: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  zoom: number
  previousChapter?: BrowseChapterLink
  nextChapter?: BrowseChapterLink
}

export interface BrowseChapterLink { title: string; url: string }

/** 阅读模式当前章在整本书里的位置；目录不可用时只给 previous/next。 */
export interface BrowseReadingChapter {
  title: string
  url: string
  /** 目录里的 0 基序号；目录不可用时缺省。 */
  index?: number
  /** 目录总章数；目录不可用时缺省。 */
  total?: number
  previous?: BrowseChapterLink
  next?: BrowseChapterLink
  /** 这一章来自书架里的哪本网页书。 */
  shelfBookId?: string
}

export interface BrowseReadingPage {
  url: string
  title: string
  body: string
  /** 阅读模式续章与目录跳章时携带的上下文。 */
  chapter?: BrowseReadingChapter
}
export interface BrowseFindResult { matches: number; activeMatch: number }

/**
 * 浏览页的常用网站。地址是身份：同一地址只存一条，按收藏顺序排列。
 * 不依赖站点图标（离线、跨域都拿不到），首字色块由界面按地址散列生成。
 */
export interface BrowseFavorite {
  url: string
  title: string
  addedAt: string
}

/** 网页书的一章：只用标题 + 绝对地址，不保存正文。 */
export interface WebShelfChapter { title: string; url: string }

/** 网页书的阅读位置：段落锚点优先，滚动比例兜底。 */
export interface WebShelfProgress {
  paragraphIndex: number
  scrollRatio: number
  updatedAt: string
}

/**
 * 网页书：加入书架的站点小说。正文不落盘，只存目录快照与阅读位置。
 * 磁盘见 `docs/disk-schema.md` 的 `web-shelf.json`。
 */
export interface WebShelfBook {
  id: string
  host: string
  title: string
  author: string
  coverUrl?: string
  /** 站点书页上的简介；抓不到为空串。口径与书库书目一致。 */
  description: string
  catalogUrl: string
  /** 最近读到的章节。 */
  lastChapter: WebShelfChapter
  /** 目录快照；抓不到目录时为空数组。 */
  chapters: WebShelfChapter[]
  chaptersFetchedAt: string
  /** 上次刷新发现的更新章数，供书架角标展示。 */
  addedChapters: number
  lastRefreshedAt: string
  progress: WebShelfProgress | null
  createdAt: string
  updatedAt: string
}

/**
 * 阅读纸面主题。`weread-light` / `weread-night` 是微信读书风格外观包（P4.5）：
 * 冷灰白纸面 + 微信读书式 chrome（主题驱动，见 reader.css 的 is-weread 段）。
 */
export type ReaderTheme = 'paper' | 'sepia' | 'gray' | 'night' | 'weread-light' | 'weread-night'
export type ReaderFontFamily = 'serif' | 'system' | 'mono' | 'wenkai'
export type ReaderContentWidth = 'narrow' | 'medium' | 'wide'
export type ReaderParagraphSpacing = 'compact' | 'normal' | 'relaxed'
export type ReaderFocusMode = 'off' | 'line' | 'one' | 'three' | 'five'
export type ReaderLineGuide = 'off' | 'pointer' | 'center'
/**
 * 经典阅读的排版方向：`horizontal` 横排（左起右行），`vertical` 竖排
 * （`writing-mode: vertical-rl`，自上而下、从右往左）。竖排只作用于经典阅读的
 * 连续滚动；屏幕翻页、真实书籍与网页阅读不受影响。
 */
export type ReaderTextOrientation = 'horizontal' | 'vertical'
export type ReaderReadingMode = 'scroll' | 'screen'
/**
 * 阅读界面（与 `ReaderReadingMode` 正交）：`classic` 是现有的滚动/翻屏，
 * `sheet` 是单张书页的分页排版（单栏或双栏），`realbook` 是双页 3D 的「真实书籍」。
 * 对外文案只用「经典模式 / 书页模式 / 真实书籍」。
 */
export type ReaderBookView = 'classic' | 'sheet' | 'realbook'
/** 书页模式的每页栏数：`single` 一栏到底，`double` 左右两栏续排。 */
export type ReaderSheetColumns = 'single' | 'double'
/** 批注手写字体：只影响批注呈现，不改正文字体与分页量测。 */
export type ReaderHandwritingFont = 'none' | 'kai' | 'xingshu'

export interface ReaderPrefs {
  fontSize: number
  lineHeight: number
  theme: ReaderTheme
  fontFamily: ReaderFontFamily
  /**
   * 真实书籍的书页字体；缺省 `wenkai`（参考站默认的霞鹜文楷）。
   * 只影响书页排版，不改经典模式的正文。
   */
  bookFontFamily?: ReaderFontFamily
  /**
   * 真实书籍模式的字号（px，12–40）；缺省 22。
   * 与经典模式的 `fontSize` 独立存储，切换模式时不互相覆盖。
   */
  realBookFontSize?: number
  /** 真实书籍的版式方向；与经典阅读的 textOrientation 独立。 */
  realBookTextOrientation?: ReaderTextOrientation
  /**
   * 真实书籍模式的行距（倍数，1.2–2.5）；缺省 1.5。
   * 与经典模式的 `lineHeight` 独立存储，切换模式时不互相覆盖。
   */
  realBookLineHeight?: number
  contentWidth: ReaderContentWidth
  paragraphSpacing: ReaderParagraphSpacing
  paragraphIndent: boolean
  focusMode: ReaderFocusMode
  /** 经典阅读的当前行提示；缺省关闭。 */
  lineGuide?: ReaderLineGuide
  /** 经典阅读的段落边缘色条；缺省关闭。 */
  gutterBar?: boolean
  /** 经典阅读的排版方向；缺省 `horizontal`（横排），旧设置文件缺字段即横排。 */
  textOrientation?: ReaderTextOrientation
  readingMode: ReaderReadingMode
  /** 阅读界面；缺省 `classic`（连续滚动），旧设置文件缺字段同样落到经典模式。 */
  bookView?: ReaderBookView
  /** 书页模式的每页栏数；缺省 `double`，旧设置文件缺字段即双栏。 */
  sheetColumns?: ReaderSheetColumns
  /** 批注手写字体；缺省 `none`（与正文同体）。 */
  handwritingFont?: ReaderHandwritingFont
  /**
   * 真实书籍的页内批注开关；缺省 `true`。
   * 只控制带 note 的划线是否在书页正文流中显示，不影响划线底色。
   */
  showInlineNotes?: boolean
  /** 自动滚屏速度档，1–5（越界夹紧）；缺省按 DEFAULT_READER_PREFS。 */
  autoScrollSpeed?: number
  /** 连续滚动到章末时自动接下一章；缺省按 DEFAULT_READER_PREFS。 */
  autoNextChapter?: boolean
  /** 护眼压暗：正文区叠一层黑色遮罩的不透明度百分比，0–70（越界夹紧）；0 = 关，缺省按 DEFAULT_READER_PREFS。 */
  dim?: number
  /** 渲染层净化整段站点尾巴（字体面板「净化」）；缺省 true，旧文件缺字段等于 true。 */
  hideSiteTail?: boolean
  /** 是否默认收起顶栏与右侧胶囊（字体面板「工具一直显示」的反义）；缺省 true，旧文件缺字段等于 true。 */
  hideReaderChrome?: boolean
  /** 高亮色带颜色（十六进制，如 #ffe45c）；缺省按主题内置黄色。 */
  highlightColor?: string
  /** 高亮色带透明度 0–100；缺省 35。 */
  highlightOpacity?: number
  /**
   * 经典模式页边距档位：窄 / 标准 / 宽。只改正文的水平留白；
   * 缺省 `normal`，旧设置文件缺字段按标准。
   */
  pageMargin?: 'narrow' | 'normal' | 'wide'
  /** 文字间距（px，0–6，0.5 步进）；缺省 0（不加字距）。 */
  letterSpacing?: number
  /**
   * 经典模式自定义背景：纯色或书库 `backgrounds/` 目录里的图片（安全文件名）。
   * 缺省无（跟随主题纸色）。设置后覆盖主题纸色，夜间主题下仍按主题混合压暗。
   */
  customBackground?: { kind: 'color'; color: string } | { kind: 'image'; image: string }
  /**
   * 自定义正文字体：书库 `fonts/` 目录里的字体文件安全文件名（经 `spbf-font://u/` 提供）。
   * 存在时覆盖 `fontFamily` 的取值；删除/清空后回退四族。
   */
  customFontName?: string
}

/** 网页阅读模式的页边距档位。 */
export type WebReadingPageMargin = 'narrow' | 'normal' | 'wide'
/** 网页阅读模式（内置浏览器的阅读模式）偏好；与本地阅读器 ReaderPrefs 分开。 */
export interface WebReadingPrefs {
  /** 自动模式用翻页（true，一屏一页）还是连续滚动（false）。 */
  autoPage: boolean
  /** 自动滚动/自动翻页速度档，1–5。 */
  autoSpeed: number
  /** 翻页模式下的版面：1 单栏、2 双栏（左右两页，像翻开的书）。滚动模式下忽略。 */
  columns: 1 | 2
  /** 排版页边距档位：窄 / 标准 / 宽。只改阅读覆层非分栏排版的留白；分栏版心仍随 contentWidth。 */
  pageMargin: WebReadingPageMargin
}

/**
 * 内置浏览 / 下载的代理方式。
 *
 * - `off`：直连（默认）。系统代理也不走——很多人装着 PAC / 全局代理但只想让本站直连。
 * - `system`：跟随操作系统代理设置（Chromium 的默认行为）。
 * - `manual`：用下面 `ProxyPrefs.server` 指定的代理。
 */
/**
 * - `subscription`：本应用自己拉 sing-box 内核，用户只贴一条订阅链接。
 *   不依赖任何外部客户端，是「我只有订阅链接」时唯一可行的模式。
 */
export type ProxyMode = 'off' | 'system' | 'manual' | 'subscription'

/** 代理协议。只收这三种：Chromium 的 setProxy 也主要认这几个。 */
export type ProxyProtocol = 'http' | 'https' | 'socks4' | 'socks5'

/**
 * 代理配置。作用范围是浏览与下载共用的 `persist:novel` 分区，
 * 因此「浏览页能打开」与「下载能下」永远走同一条出口。
 */
export interface ProxyPrefs {
  mode: ProxyMode
  /** `http` / `https` / `socks4` / `socks5`。`manual` 模式才有意义。 */
  protocol: ProxyProtocol
  /** 主机名或 IP，不含协议前缀与端口。 */
  host: string
  /** 1–65535。 */
  port: number
  /** 代理认证用户名；留空表示不需要认证。 */
  username: string
  /** 是否已保存密码（渲染进程只拿布尔，明文只在主进程）。 */
  passwordConfigured: boolean
  /** 每行一条不走代理的地址，逗号或换行分隔；支持 `*` 通配与 CIDR。 */
  bypass: string
  /** 订阅地址；`subscription` 模式必填。 */
  subscriptionUrl: string
  /** 上次拉到的订阅正文是否还在（缓存命中与否只影响界面提示）。 */
  subscriptionCached: boolean
  /** 选中的节点序号；越界时按 0 处理。 */
  nodeIndex: number
}

/**
 * 内置代理内核（sing-box）的运行状态。
 *
 * 与 `ProxyPrefs` 是并列的两条来源：`ProxyPrefs` 连用户自己的本地代理，
 * 这个状态描述的是「本应用自己拉起来的内核」。
 */
export interface ProxyKernelState {
  status: 'stopped' | 'starting' | 'running' | 'error'
  /** 内核本地 mixed 端口；只有 running 时有值。 */
  port?: number
  /** 当前选中的节点名。 */
  nodeName?: string
  /** 当前节点的协议。 */
  nodeProtocol?: string
  /** 失败原因。 */
  message?: string
}

/**
 * 下载并安装内置内核（sing-box）的结果。
 *
 * 安装是「下载官方 Release → 解压 → 落到 userData/proxy-kernel」，
 * 因此成功时带回文件路径与版本，界面不必再猜。
 */
export interface ProxyKernelInstallResult {
  ok: boolean
  message?: string
  /** 安装后的可执行文件路径；成功时有值。 */
  binaryPath?: string
  /** 安装的版本号；成功时有值。 */
  version?: string
}

/** 订阅解析结果概览，给界面显示节点数与协议分布。 */
export interface ProxySubscriptionState {
  total: number
  skipped: number
  byProtocol: Record<string, number>
  nodes: { name: string; protocol: string }[]
}

/**
 * 订阅自动更新：定时重新拉订阅、比对节点、失败原因留给人看。
 *
 * 一期只做「定时重拉」——自动更新不等于自动换节点：换节点要重启内核，
 * 而重启会掐断正在进行的下载，所以换节点仍由本人点。
 */
export interface ProxyAutoUpdatePrefs {
  /** 是否开启定时重拉订阅。缺省 false。 */
  enabled: boolean
  /** 重拉间隔（分钟）。整数，1–1440；缺省 60。 */
  intervalMinutes: number
  /** 上次成功重拉的时间（ISO 字符串）；从未成功过为空串。 */
  lastUpdatedAt: string
  /** 上次重拉的失败原因；成功过或从未跑过为空串。 */
  lastError: string
}

/** 单个节点的测速结果。 */
export interface ProxyNodeSpeed {
  /** 节点序号，对应 `ProxySubscriptionState.nodes` 的下标。 */
  index: number
  name: string
  protocol: string
  /** 握手到首字节的毫秒数；探测失败为 -1。 */
  latencyMs: number
  /** 探测是否成功。 */
  ok: boolean
  /** 失败原因；成功时为空串。 */
  message: string
}

/** 一次多节点测速的完整结果。 */
export interface ProxySpeedTestResult {
  /** 各节点的测速结果，按节点序号升序。 */
  nodes: ProxyNodeSpeed[]
  /** 成功测速的节点数。 */
  succeeded: number
  /** 参与测速的节点总数。 */
  total: number
  /** 最快的节点序号；没有成功节点时为 -1。 */
  fastestIndex: number
}

/**
 * 账号与云同步的状态。本机自用优先：没有账号也能用全部功能。
 *
 * 账号只用于「把设置与站点规则同步到自己的云端」，书库正文不上云。
 */
export interface SyncAccountState {
  /** 是否已登录（已保存访问令牌）。 */
  signedIn: boolean
  /** 显示用的账号标识（邮箱或用户名）；未登录为空串。 */
  account: string
  /** 令牌所在存储的同步端点；未登录为空串。 */
  endpoint: string
}

/** 一次同步的结果摘要。 */
export interface SyncResult {
  ok: boolean
  /** 同步完成时间（ISO 字符串）。 */
  updatedAt: string
  /** 本次上传的条目数。 */
  pushed: number
  /** 本次拉回的条目数。 */
  pulled: number
  /** 失败原因；成功时为空串。 */
  message: string
}

/** 云同步传输的数据包：设置快照 + 站点规则 + 标注摘要。 */
export interface SyncBundle {
  version: 1
  updatedAt: string
  /** 同步的设置字段（只取白名单字段，不含 API Key 与正文）。 */
  settings: Record<string, unknown>
  /** 同步的站点规则（按 host 唯一）。 */
  rules: SiteRule[]
}

/**
 * Crafty 联动（把读书笔记推成文档）的连接状态。
 *
 * 只推读书产物：全书概览、人物与伏笔、章节笔记、划线批注。书库正文不上传。
 * 令牌与云同步的账号令牌分开存，同样走 safeStorage，渲染层只拿布尔位。
 */
export interface CraftState {
  /** 端点可推送：填了 http(s) 地址且令牌已保存。 */
  configured: boolean
  /** Crafty 站点根地址，如 https://craft.example.com；未配置为空串。 */
  endpoint: string
  tokenConfigured: boolean
  /** 有密文但本机解不开：界面提示「重新填写」而不是「未配置」。 */
  tokenUnreadable?: boolean
}

/** 一次推送的结果。 */
export interface CraftPushResult {
  /** Crafty 里的文档 id；下次推同一本书用它做幂等更新。 */
  docId: string
  title: string
  /** true = 新建了一篇；false = 更新了上次推的那篇。 */
  created: boolean
  /** 推送的 Markdown 字节数（UTF-8）。 */
  bytes: number
  pushedAt: string
  endpoint: string
}

/** Crafty 里的一篇文档（拉取时给读者挑的那一列）。 */
export interface CraftDocSummary {
  id: string
  title: string
  /** ISO 8601；Crafty 没给就是空串。 */
  updatedAt: string
}

/** 一次「拉到书库」的结果。 */
export interface CraftPullResult {
  /** 书库里的书 id；同一篇 Crafty 文档反复拉取始终是这一本。 */
  bookId: string
  docId: string
  title: string
  chapters: number
  chars: number
  /** true = 新建了一本；false = 更新了上次拉的那本。 */
  created: boolean
  pulledAt: string
}

/**
 * 站点规则市场里的一条共享规则。
 *
 * 市场的规则是「别人写好的抽取规则」：只含 CSS 选择器，不含任何凭据。
 */
export interface RuleMarketEntry {
  /** 规则的稳定标识（通常是 host）。 */
  id: string
  /** 规范化后的域名。 */
  host: string
  /** 规则适用的站点名，供界面显示。 */
  title: string
  /** 抽取规则本体。 */
  rule: SiteRule
  /** 规则作者的自述说明。 */
  note: string
  /** 更新时间（ISO 字符串）。 */
  updatedAt: string
  /** 订阅该规则的人数；本机不上报，仅作展示。 */
  uses: number
}

/** 市场里某条规则的来源渠道。 */
export type RuleMarketSource = 'builtin' | 'remote' | 'local'

/** 市场列表的一次查询结果。 */
export interface RuleMarketListing {
  /** 规则条目。 */
  entries: RuleMarketEntry[]
  /** 每条规则的来源。 */
  sources: Record<string, RuleMarketSource>
}

/** 朗读偏好（Web speechSynthesis） */
export interface TtsPrefs {
  /** 语速，0.5–2 */
  rate: number
  /** 一章读完后自动跳下一章继续 */
  autoNextChapter: boolean
  source: 'system' | 'online'
  systemVoiceURI: string
  onlineEndpoint: string
  onlineModel: string
  onlineVoice: string
  /** 在线密钥只存在主进程；此字段不含明文。 */
  onlineKeyConfigured: boolean
}

/** 应用界面外观：浅色 / 深色；阅读正文主题独立保存。 */
export type Skin = 'light' | 'dark'

/** 下载章与章之间的固定间隔档位。 */
export type DownloadPace = 'slow' | 'standard' | 'fast'

/** 外观偏好 */
export interface AppearancePrefs {
  skin: Skin
}

export type AiProvider = 'deepseek' | 'custom'
export type AiPromptKind =
  | 'clean' | 'translate' | 'chapterSummary' | 'chapterNote' | 'recap' | 'memory' | 'evidenceQa'
export type AiPromptMode = 'builtin' | 'custom'

export interface TierSensePrefs {
  enabled: boolean
  baseUrl: string
  difficultyEnabled: boolean
  compressionEnabled: boolean
  memoryDecideEnabled: boolean
  compressionMinTokens: number
  difficultyThreshold: number
}

/** AI 供应商、思考模式、前情长度和用户可编辑提示词偏好。 */
export interface AiPrefs {
  provider: AiProvider
  thinkingEnabled: boolean
  /**
   * 回答后核对原文：每条结论额外发一次小请求，让模型判断原文是否真的支持它。
   * 默认开启——关掉只省一次调用，但回答的可信度就只能如实说「未做支持性判断」。
   * 字段缺失（老设置文件）时必须按开启处理：核验是这功能的安全网，不能因为没写过这个键就静默退化。
   */
  verifyEvidenceAnswers: boolean
  recapLength: 'short' | 'standard' | 'detailed'
  /** 单次预计输入达到此 token 数时，联网前提醒确认。 */
  budgetWarningTokens: number
  /** 已由用户确认信任的规范化 origin；不含路径、query 或 fragment。 */
  trustedCustomOrigins: string[]
  /** 默认开启：书一进书架就在后台生成一次全书概览，之后只读磁盘结果，不再调模型。 */
  autoBookOverview: boolean
  /** 自动追剧：读完一章后自动整理本章摘要与记忆。默认关闭，必须由用户明确开启。 */
  autoReadingFollow: boolean
  /** 单次追剧/记忆更新最多处理的章节数；记忆仍按每 5 章一批送模型。 */
  followMaxChaptersPerRun: number
  /** 每书每自然月的自动任务估算 token 门禁；不代表服务商账单金额。 */
  autoMonthlyTokenLimit: number
  /** 全书概览专用模型；留空沿用 Settings.model。只影响概览，不影响聊天、证据问答等其他功能。 */
  overviewModel: string
  promptMode: Record<AiPromptKind, AiPromptMode>
  customPrompts: Partial<Record<AiPromptKind, string>>
  tierSense: TierSensePrefs
}

/**
 * AI 生成书籍封面：没有封面的书按梗概画一张竖版封面。
 * 默认沿用聊天用的服务地址与 Key；图片模型与聊天模型常常不是同一个服务，
 * 所以 `baseUrl` 与独立的 Key 都允许单独填，留空才回退到 AI 的配置。
 */
export interface CoverGenPrefs {
  /** 总开关；关掉后不自动生成，界面上也不给单本/批量入口。 */
  enabled: boolean
  /** 导入入架时如果还没有封面，自动生成一张。 */
  autoOnImport: boolean
  /** 图片模型名，走 OpenAI 兼容的 `/images/generations`。 */
  /** 图片服务地址（OpenAI 兼容根，例如 `https://api.example.com/v1`）；空串表示沿用 AI 的 baseUrl。 */
  baseUrl: string
  model: string
  /** 出图尺寸，只接受 COVER_GEN_SIZES 里的值。 */
  size: string
  /** 追加到提示词的风格说明（不含书名等变量）。 */
  style: string
}

/**
 * 书中地图识别用的视觉服务。
 *
 * 与聊天模型分开：识别只需要「看图 + 返回严格 JSON」，用本机 magpie 这类网关既快又不花钱。
 * `baseUrl` 留空表示回退到聊天 AI 的服务地址与 Key（旧行为）。
 */
export interface AtlasVisionPrefs {
  /** OpenAI 兼容根，例如 `http://127.0.0.1:3425/v1`；空串表示回退聊天 AI 配置。 */
  baseUrl: string
  /** 视觉模型名，例如 `auto/glm-5.3-flash`。 */
  model: string
}

export const DEFAULT_ATLAS_VISION_PREFS: AtlasVisionPrefs = {
  // 本机 magpie 网关：不需要 Key，`auto/glm-5.3-flash` 支持图像输入并稳定返回 JSON。
  baseUrl: 'http://127.0.0.1:3425/v1',
  model: 'auto/glm-5.3-flash',
}

export interface AutoUpdateCheckPrefs {
  enabled: boolean
  /** 两次自动检查的最小间隔（小时），1–720。 */
  intervalHours: number
  /** 上次自动检查完成时间（ISO）；空串表示从未检查过。 */
  lastCheckedAt: string
  /** 上次自动检查的中文结果摘要，供书库页展示。 */
  lastSummary: string
}

export interface Settings {
  libraryPath: string
  baseUrl: string
  model: string
  /** 渲染进程只拿是否已配置，不回传明文 */
  apiKeyConfigured: boolean
  /**
   * 有密文但本机解不开（换了机器、系统密钥库被重置）。此时 apiKeyConfigured 仍是 false，
   * 但界面要提示「重新填写」而不是「未配置」——否则用户会以为自己从没填过。
   */
  apiKeyUnreadable?: boolean
  /** 主进程始终补齐；可选仅为旧调用方与测试兼容。 */
  embedding?: { baseUrl: string; model: string; keyConfigured: boolean }
  /** TierSense API Key 是否已配置；渲染进程只拿布尔值。 */
  tierSenseKeyConfigured: boolean
  /** 腾讯地图 Key 是否已配置；主进程始终补齐，可选仅为旧调用方与测试兼容。 */
  tencentMapKeyConfigured?: boolean
  /** 有密文但本机解不开；界面据此提示「重新填写」而不是「未配置」。 */
  tencentMapKeyUnreadable?: boolean
  reader: ReaderPrefs
  tts: TtsPrefs
  appearance: AppearancePrefs
  /** 网页阅读模式偏好；主进程始终补齐，缺省按 DEFAULT_WEB_READING_PREFS。 */
  webReading?: WebReadingPrefs
  /** 浏览页常用网站；主进程始终补齐，缺省空数组。 */
  browseFavorites?: BrowseFavorite[]
  /** A1.2 起主进程始终补齐；可选用于兼容尚未迁移的旧调用方。 */
  ai?: AiPrefs
  /** 章间间隔档位。getSettings 始终返回；缺省或非法回退 standard。 */
  downloadPace: DownloadPace
  /** 主进程总补齐；可选仅用于兼容旧调用方和测试数据。 */
  autoBackup?: { destDir: string; lastSuccessAt: string; lastError: string }
  /** 到期自动检查追更；主进程始终补齐，缺省按开启、每 24 小时一次。 */
  autoUpdateCheck?: AutoUpdateCheckPrefs
  /** 浏览 / 下载代理；主进程始终补齐，缺省直连。 */
  proxy?: ProxyPrefs
  /** 封面生成偏好；主进程始终补齐，缺省按默认值读取。 */
  coverGen?: CoverGenPrefs
  /** 书中地图识别用的视觉服务；主进程始终补齐，缺省走本机 magpie。 */
  atlasVision?: AtlasVisionPrefs
  /** 图片服务独立 Key 是否已配置；渲染层只拿布尔值。未配置时回退 AI 的 Key。 */
  coverGenKeyConfigured?: boolean
  /** 有密文但本机解不开；界面据此提示「重新填写」。 */
  coverGenKeyUnreadable?: boolean
  /** Craft MCP 端点是否已配置（渲染层只拿布尔值，不回传含 linkid 的 URL）。 */
  craftMcpUrlConfigured?: boolean
  /** 有密文但本机解不开；界面据此提示「重新填写」。 */
  craftMcpUrlUnreadable?: boolean
  /** ima OpenAPI 凭据是否已配置；渲染层只拿布尔值，不回传明文。 */
  imaConfigured?: boolean
  /** 有密文但本机解不开。 */
  imaUnreadable?: boolean
  /** 选定的 ima 知识库（非凭据，可直接下发）；空串表示只用笔记检索。 */
  imaKnowledgeBaseId?: string
}

export interface SettingsUpdate {
  libraryPath?: string
  baseUrl?: string
  model?: string
  /** 空字符串表示清除 */
  apiKey?: string
  embedding?: { baseUrl?: string; model?: string }
  /** 空字符串清除独立的向量服务密钥。 */
  embeddingApiKey?: string
  reader?: Partial<ReaderPrefs>
  tts?: Partial<TtsPrefs>
  /** 空字符串清除在线语音密钥。 */
  ttsApiKey?: string
  /** 空字符串清除 TierSense 密钥。 */
  tierSenseApiKey?: string
  /** 空字符串清除腾讯地图 Key。 */
  tencentMapKey?: string
  appearance?: Partial<AppearancePrefs>
  webReading?: Partial<WebReadingPrefs>
  /** 整份替换常用网站列表；主进程按地址去重并夹紧上限。 */
  browseFavorites?: BrowseFavorite[]
  ai?: Partial<AiPrefs>
  /** 省略则不改已保存档位。 */
  downloadPace?: DownloadPace
  autoBackup?: { destDir?: string; lastSuccessAt?: string; lastError?: string }
  /** 只合并提交的字段；`lastCheckedAt` / `lastSummary` 由主进程写。 */
  autoUpdateCheck?: Partial<AutoUpdateCheckPrefs>
  /** 代理配置；`password` 单独走明文提交，落盘前加密。 */
  proxy?: Partial<Omit<ProxyPrefs, 'passwordConfigured'>>
  /** 空字符串清除已保存的代理密码。 */
  proxyPassword?: string
  /** 只合并提交的字段，非法值逐项回退默认。 */
  coverGen?: Partial<CoverGenPrefs>
  /** 书中地图识别用的视觉服务；`baseUrl` 空串表示回退聊天 AI 配置。 */
  atlasVision?: Partial<AtlasVisionPrefs>
  /** 图片服务独立的 Key；空字符串清除（清除后回退 AI 的 Key）。 */
  coverGenApiKey?: string
  /** Craft MCP 端点 URL（含 linkid，是凭据）；空字符串清除。 */
  craftMcpUrl?: string
  /** ima OpenAPI 的 Client ID；空字符串清除。 */
  imaClientId?: string
  /** ima OpenAPI 的 API Key；空字符串清除。 */
  imaApiKey?: string
  /** 选定的 ima 知识库 ID；空字符串表示只用笔记检索。 */
  imaKnowledgeBaseId?: string
}

/** 本机按域名的 CSS 规则。不进 Settings / settings.json。 */
export interface SiteRule {
  host: string
  title?: string
  author?: string
  catalog?: string
  body?: string
  previousChapter?: string
  nextChapter?: string
  /** 缺省开启；仅影响内置浏览页的广告元素显示。 */
  adFilterEnabled?: boolean
  /** 每行一个额外的广告元素 CSS 选择器。 */
  adHideSelectors?: string
  /**
   * 每行一个正则，命中整段的正文噪音直接删掉（阅读模式与下载共用）。
   * 最多 20 行、每行 200 字符以内；非法行忽略，不影响其它行。
   */
  bodyCleanPatterns?: string
  /**
   * 付费墙自动恢复正文：缺省开启。false 时遇到付费墙直接按墙暂停等本人处理。
   */
  paywallUnlock?: boolean
  /**
   * 每行一个解锁容器 CSS 选择器：站点把全文藏在页面里时直取。
   * 命中即取该节点全文（含被样式隐藏的部分），不看可见性。
   */
  unlockSelectors?: string
  /**
   * 章节接口模板：首屏只有试读、正文要走站点自己的接口时填这个。
   * 占位符 `{id}` / `{cid}` / `{chapterId}` / `{page}` 用当前页线索替换。
   * 例：`/ajax/chapter?id={id}`、`/api/novel/content/{id}`。留空则只用页面里现成的线索。
   */
  chapterApi?: string
  /** 接口方法，缺省 GET。只有配上 `chapterApiBody` 才会真的用 POST。 */
  chapterApiMethod?: 'GET' | 'POST'
  /** POST 请求体模板（JSON 文本），同样支持 `{id}` 占位。 */
  chapterApiBody?: string
  /**
   * 图片正文 / 字形替换（字体混淆）时走 OCR：缺省关闭（要装 OCR 引擎、也慢）。
   * 开了之后，接口也没拿到正文才认得动图，认得的结果要本人核对。
   */
  ocrUnlock?: boolean
  /**
   * 阅读覆层的排版变量覆写：每行一条 `--web-*: 值`（如 `--web-col-pad: 12px`），
   * 作用于网页阅读模式的正文容器。只认 `--web-` 前缀变量；最多 20 行、每行 160 字符，非法行忽略。
   */
  readingVars?: string
}

export interface AiCleanResult {
  original: string
  cleaned: string
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
}

/** 可回跳到本地纯文本正文的来源坐标。 */
export interface AiCitation {
  id: string
  chapterId: string
  chapterTitle: string
  paragraphIndex: number
  excerpt: string
}

/**
 * 外部 MCP 来源引用（Craft 等）。刻意与 AiCitation 分开：后者是纯书籍坐标类型，
 * 没有 url；MCP 来源没有章节坐标，硬塞进 citations 会让 isChatCitation 拒掉整轮消息。
 */
export interface ExternalSource {
  /** 稳定 id：`craft:<文档或块 id>`；同一轮内去重靠它。 */
  id: string
  providerName: string
  /** 页面/文档标题；标题缺失时用 id 兜底。 */
  title: string
  /** 可点击链接；服务端没给就只有标题。 */
  url?: string
  /** 命中的片段，截断到 300 字符。 */
  excerpt: string
}

export type AiPlaceKind = 'city' | 'region' | 'landmark' | 'other'

/**
 * 从已读正文抽取的地名词条。锚点与阅读器/标注共用同一坐标：
 * 段号是渲染段号，`paragraphOffset` 是地点名在该段里的 UTF-16 起始偏移。
 * 这里没有坐标——经纬度只能由地理编码服务给出。
 */
export interface AiPlace {
  id: string
  name: string
  aliases: string[]
  kind: AiPlaceKind
  chapterId: string
  chapterTitle: string
  paragraphIndex: number
  paragraphOffset: number
  /** 支撑该地点的原文引文（逐字来自正文）。 */
  excerpt: string
}

export interface AiPlaceExtractionView {
  places: AiPlace[]
  /** 本次实际扫描的已读章节数与非空段落数。 */
  chapterCount: number
  paragraphCount: number
  /** 已读正文超过本次抽取上限，结果不是全书全量。 */
  truncated: boolean
  message: string
}

export type AiPlaceGeocodeStatus = 'pending' | 'resolved' | 'ambiguous' | 'not-found' | 'ignored'

/** 腾讯地理编码返回的坐标；坐标只来自服务端，模型不产出。 */
export interface AiPlaceLocation {
  latitude: number
  longitude: number
  /** 腾讯返回的可信度（1–10），用于提示解析质量。 */
  reliability?: number
  /** 腾讯返回的精度等级。 */
  level?: string
  /** 坐标来源：地址解析、行政区划、地点搜索或国家中心点回退。 */
  source?: 'geocoder' | 'district' | 'search' | 'country'
  /** 解析结果所属城市/省，作为同名地点搜索的 boundary。 */
  region?: string
}

/** 腾讯地点搜索返回的一个候选点。 */
export interface AiPlaceCandidate {
  id: string
  title: string
  address: string
  latitude: number
  longitude: number
  category?: string
}

export interface AiPlaceCandidateView {
  candidates: AiPlaceCandidate[]
  /** 实际使用的 boundary，便于界面说明“在哪个范围里找的”。 */
  boundary: string
  message: string
}

export interface AiPlaceGeo extends AiPlace {
  location?: AiPlaceLocation
  geocodeStatus: AiPlaceGeocodeStatus
}

/**
 * 手工标注一个地名坐标的入参。
 *
 * 与 `map.geocodePlaces` 的区别：不消耗腾讯配额，坐标由本人给定。
 * 仍然要求地名能落到正文里的某一段——没有锚点的地名在地图上点了也跳不回原文。
 */
export interface MapManualPlaceInput {
  /** 所属书。 */
  bookId: string
  /** 地名（必填，非空）。 */
  name: string
  /** 纬度，-90–90。 */
  latitude: number
  /** 经度，-180–180。 */
  longitude: number
  /** 地点类型；缺省 `other`。 */
  kind?: AiPlaceKind
  /** 正文锚点：段号与段内偏移；缺省表示该地名只作地图标记、不跳回原文。 */
  paragraphIndex?: number
  /** 段内 UTF-16 起始偏移；与 `paragraphIndex` 一起给才有意义。 */
  paragraphOffset?: number
}

export interface AiPlaceGeocodeView {
  places: AiPlaceGeo[]
  resolved: number
  /** 可信度低、等待用户确认的地点。 */
  ambiguous: number
  notFound: number
  cached: number
  message: string
}

export interface AiMemoryBase {
  id: string
  summary: string
  sources: AiCitation[]
  accuracy: 'normal' | 'review' | 'uncertain'
  /** 用户直接修正的摘要，后续模型更新不得静默覆盖。 */
  userEditedSummary?: boolean
  updatedAt: string
}

/**
 * 身份揭晓门：`name` 是真名，但在 `source` 那一章之前，读者看到的只是 `alias`（「黑衣人」）。
 *
 * 没有这一层，防剧透会在最容易漏的地方漏——真名本身就是一个大剧透，
 * 而且这类角色在网文里极多（黑袍人、紫衣男子、蒙面人）。
 */
export interface AiMemoryReveal {
  alias: string
  /** 真名被说破的那一章及其原文片段。 */
  source: AiCitation
}

export interface AiMemoryCharacter extends AiMemoryBase {
  name: string
  aliases: string[]
  /** 用户直接修正的别名，后续模型更新不得静默覆盖。 */
  userEditedAliases?: boolean
  role: string
  status: string
  /** 真名揭晓门；缺省表示一开始就叫这个名字。 */
  reveal?: AiMemoryReveal
  /**
   * 所属势力（宗门 / 家族 / 国家 …），带它成立的章节。
   *
   * 人物会换门派，所以它和 reveal 一样带坐标：画到第 N 章时看到的必须是当时的势力。
   */
  faction?: AiMemoryFactionRef
}

export interface AiMemoryFactionRef {
  name: string
  source: AiCitation
}

/** 关系演化的一个阶段：第 N 章时这层关系变成了什么（陌生 → 相识 → 敌对）。 */
export interface AiMemoryRelationStage extends AiCitation {
  /** 该阶段的关系词，如「陌生」「师徒」「反目」。 */
  type: string
}

export interface AiMemoryRelation extends AiMemoryBase {
  from: string
  to: string
  /** 当前（最后一次）的关系词；`stages` 不缺时由最后一段决定。 */
  relation: string
  status: string
  /** 按章节升序的演化阶段；缺省表示这层关系从出现到最近都没变过说法。 */
  stages?: AiMemoryRelationStage[]
}

export interface AiMemoryForeshadow extends AiMemoryBase {
  desc: string
  status: 'open' | 'resolved' | 'uncertain'
}

export interface AiMemoryEvent extends AiMemoryBase {
  title: string
  participants: string[]
  result: string
}

/** 每书 ai/memory.json v1。 */
export interface AiMemoryFile {
  version: 1
  uptoChapterId?: string
  /**
   * 已经送去分析过的章节 id。
   *
   * uptoChapterId 只是水位：跳读、少读一章、中途失败都会让水位之前的章里有空洞，
   * 而水位只会往后走，空洞永远补不回来。记一份覆盖名单才知道「哪些章真的看过」。
   */
  coveredChapterIds?: string[]
  characters: AiMemoryCharacter[]
  relations: AiMemoryRelation[]
  foreshadows: AiMemoryForeshadow[]
  events: AiMemoryEvent[]
  updatedAt: string
}

export interface AiMemoryUpdateResult {
  memory: AiMemoryFile
  /** 本次实际送模型的章节数。 */
  processedChapters: number
  changedItems: number
  /** 模型返回但被校验丢弃的条目数（缺证据、字段不全）。0 表示这一轮没丢东西。 */
  rejectedItems: number
  /** 受 followMaxChaptersPerRun 截断后仍未处理的已读章节数；重建恒为 0。 */
  remainingChapters: number
}

export interface AiResumeCard {
  generatedAt: string
  sessionEndedAt: string
  sourceHash: string
  chapters: Array<{ id: string; title: string }>
  changes: Array<{ text: string; sources: AiCitation[] }>
  conflicts: Array<{ text: string; sources: AiCitation[] }>
  questions: Array<{ text: string; sources: AiCitation[] }>
}

export interface AiResumeCardView {
  available: boolean
  reason: string
  stale: boolean
  card: AiResumeCard | null
}

export interface AiTimelineEntry {
  id: string
  kind: 'character' | 'foreshadow'
  name: string
  phase: '出现' | '变化' | '当前状态'
  text: string
  uncertain: boolean
  userEdited: boolean
  source: AiCitation
}

export interface AiTimelineView {
  entries: AiTimelineEntry[]
  stale: boolean
  message: string
}

export interface AiUsage {
  inputTokens?: number
  outputTokens?: number
  cacheHitTokens?: number
  cacheMissTokens?: number
}

/** 每书累计用量，只记 token 计数，不估算金额。 */
export interface AiBookUsage {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheHitTokens: number
  cacheMissTokens: number
  updatedAt: string
}

/**
 * 追剧整理的每本书选择：manual 不自动整理；ask 读完只记账、等用户点「现在整理」；
 * auto 读完即排队整理（仍受设置页总开关与单次章数上限约束）。
 */
export type AiFollowMode = 'manual' | 'ask' | 'auto'

/** 自动追剧的运行视图，随 `ai.getMaterialCoverage` 返回，不另开事件通道。 */
export interface AiFollowCoverage {
  mode: AiFollowMode
  /** 主进程当前是否正为这本书跑整理单元。 */
  running: boolean
  /** 因单次章数上限或连续网络失败而停住，等用户点「继续」。 */
  paused: boolean
  pauseReason?: string
  /** 已判定读完、摘要或记忆还没跑完的章节数。 */
  queuedChapters: number
  /** 摘要已落盘的章节数。 */
  organizedChapters: number
  /** 摘要真正落盘到的最后一章；跳过的章（正文没了、超出已读范围）不会推进它。 */
  uptoChapterId?: string
  uptoChapterTitle?: string
  failed?: { message: string; at: string }
  calls: number
  estimatedTokens: number
}

/**
 * `ai.followSet` 的成功与预算确认结果。首次开启 auto 时与 `ai.updateMemory` 用同一套门禁：
 * 没带 `confirmOverBudget` 就只回预算与文案，不落盘、不排队、不花额度。
 * 只带 `message` 的失败（书不存在、模式非法）由 handler 的 catch 追加，见 preload 与契约文档。
 */
export type AiFollowStart =
  | { ok: true; coverage: AiFollowCoverage }
  | { ok: false; confirmationRequired: true; message: string; budget: AiBudgetEstimate }

/** 已读范围内章节摘要覆盖情况；缺摘要的章节仍可被原文检索。 */
export interface AiMaterialCoverage {
  uptoChapterId: string
  uptoChapterTitle: string
  readyChapters: number
  summarizedChapters: number
  missing: Array<{ chapterId: string; title: string }>
  /** 自动追剧的运行状态；主进程按当前 follow.json 与在跑标记填充。 */
  follow: AiFollowCoverage
}

export interface AiBudgetEstimate {
  originalCharacters: number
  sentCharacters: number
  estimatedTokens: number
  chapterCount: number
  paragraphCount: number
  batchCount: number
  range: string
}

/**
 * `queued` / `indexing` / `verifying` 只携带 `detail` 文案，不改变终态：旧监听方按未知阶段忽略即可，
 * 界面拿它们解释「为什么还没开始出字」或「字出完了为什么还没结束」，不拿它们推断成败。
 * `verifying` 在正文流完之后才开始：结论逐条跟原文比对，读者看到它在收尾，而不是卡住。
 */
export type AiRequestStage =
  | 'preparing' | 'queued' | 'indexing' | 'rewriting' | 'searching' | 'requesting' | 'verifying' | 'saving'

export interface AiStageEvent {
  jobId: string
  stage: AiRequestStage
  /** 面向用户的一句话进度（排队位置、索引覆盖度、批次进度）；缺省时界面按阶段名显示。 */
  detail?: string
  /** 证据问答的本地引用已先于回答算出，可提前展示；旧监听方可忽略。 */
  citations?: AiCitation[]
  /** 与 citations 同时推送的已读夹紧截止。 */
  uptoChapterId?: string
  /** 外部 MCP 来源（Craft 等），与 citations 并列。 */
  externalSources?: ExternalSource[]
}

export interface AiBudgetEvent {
  jobId: string
  task: 'recap' | 'chapterSummary' | 'chapterNote' | 'memory' | 'qa'
  budget: AiBudgetEstimate
}

/**
 * 一条结论与它引用的原文。
 *
 * `quote` 是「从 citationIds 指向的 excerpt 里逐字抄下来的那一句」：它让界面外的东西
 * （引文校验、批量 judge）能真的核一遍，而不是只听模型说「我引用了第 3 段」。
 * 旧模型可能完全不返回 quote，所以它是可选的——缺省表示这条结论没有逐字引文。
 */
export interface AiEvidenceClaim {
  text: string
  citationIds: string[]
  quote?: string
}

/**
 * 一条回答的可信度结论，只由后端判定，界面不自己推：
 * - `verified`：所有结论都给出了逐字引文，且批量 judge 认为原文支持它们（一条都没删）；
 * - `partial`：judge 跑成了，但有结论被删掉（引文对不上或原文不支持）；
 * - `not_run`：本该核验却没跑成（请求失败、judge 返回非法格式），结论原样留下，但不代表可信；
 * - `disabled`：读者在设置里主动关掉了「回答后核对原文」，这一轮压根没发核验请求。
 *   `not_run` 是「出故障」，`disabled` 是「你自己选的」——两者文案绝不能混，
 *   否则关掉开关的人会以为核验坏了，跑去反复重试。
 * 缺省（旧记录）表示不知道——界面不显示任何「已核验」字样。
 */
export type AiEvidenceVerification = 'verified' | 'partial' | 'not_run' | 'disabled'

/** 问答回答的知识范围：book 为结合本书已读内容，general 为脱离书籍的字词释义/通识百科。 */
export type AiChatScope = 'book' | 'general'

/**
 * 思考链的一步：这一轮「正在怎么干」的工具进度。
 *
 * 以前它只活在界面的扩展类型里、不落盘，重开侧栏就没了。现在随消息持久化，
 * 让读者重开侧栏还能看到这轮回答去了哪些工具（查目录 / 读原文 / 检索 / 看记忆）。
 * `state` 只有 running/done/error 三种，落盘前都已被收尾成终态。
 */
export interface AiChatStep {
  label: string
  state: 'running' | 'done' | 'error'
}

/**
 * 消息附带的选区锚点：把「这一问基于哪段原文」结构化存下来。
 *
 * 以前划词提问只把前后文拼成一次性 prompt 文本，追问时锚点就丢了。现在随消息落盘，
 * 追问、重开侧栏都能复用同一处原文出处。`start`/`end` 是规范化正文里的字符区间；
 * `excerpt` 是所选原文摘录，`label` 是气泡里给人看的出处（章节 + 段号）。
 * 旧记录没有这个字段时照常加载，不崩。
 */
export interface AiChatContextAnchor {
  kind: 'selection'
  chapterId: string
  chapterTitle: string
  start?: number
  end?: number
  excerpt: string
  label: string
}

export interface AiEvidenceChatMessage {
  role: 'user' | 'assistant'
  content: string
  citations?: AiCitation[]
  claims?: AiEvidenceClaim[]
  verification?: AiEvidenceVerification
  /** 本轮因引文对不上或 judge 判不支持而删掉的结论条数；界面用它解释 partial。 */
  droppedClaims?: number
  uptoChapterId?: string
  stopped?: boolean
  /** 回答所属范围：general 表示纯字词/通识百科回答（未引用本书内容）。 */
  scope?: AiChatScope
  /**
   * 外部 MCP 来源（Craft 等）。与 citations 并列、互不污染：MCP 来源没有章节坐标，
   * 塞进 citations 会被 isChatCitation 拒掉整轮消息。缺省（旧记录）表示没有。
   */
  externalSources?: ExternalSource[]
  /** 这一轮的工具进度（思考链），随消息落盘，重开侧栏后可回放。缺省（旧记录）表示没有。 */
  steps?: AiChatStep[]
  /** 这条消息附带的选区锚点，追问可复用原文出处。缺省（旧记录）表示没有。 */
  context?: AiChatContextAnchor[]
}

/**
 * ai.getChat 的兼容响应：旧 handler 可暂不返回 version，消息字段保持可读。
 * `threadId` 是主进程实际解析到的会话线程；省略 threadId 时它告诉渲染层「当前 active 是哪条」，
 * 一本书还没有任何会话时为空串（欢迎态，首次发送再建）。
 */
export type AiGetChatResult =
  | { ok: true; version?: 1 | 2; messages: AiEvidenceChatMessage[]; threadId?: string }
  | { ok: false; message: string }

/**
 * ai.listModels 的响应：从已配置端点读到的可选模型名，供侧边栏快速切换。
 * 读不到时 ok 为 false，界面退回内置候选，不弹错误。
 */
export type AiModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; message: string }

/** 一条问答线程：同一本书里互不污染的独立会话（问人物线 / 问这卷剧情 / 问伏笔各一条）。 */
export interface AiChatThread {
  id: string
  /** 空串表示「还没起过标题」：界面显示「新会话」，首次提问后由主进程按问题补上。 */
  title: string
  createdAt: string
  updatedAt: string
  messages: AiEvidenceChatMessage[]
}

/** 每书 ai/chats.json v1：把原先唯一的 chat.json 变成多条线程的容器。 */
export interface AiChatThreadsFile {
  version: 1
  /** 当前会话；一本书还没有线程时为空串。 */
  activeThreadId: string
  threads: AiChatThread[]
}

/** ai.listThreads 的线程摘要：只带列表要用的字段，不搬消息正文。 */
export interface AiChatThreadSummary {
  id: string
  title: string
  messageCount: number
  updatedAt: string
}

export type AiListThreadsResult =
  | {
    ok: true
    threads: AiChatThreadSummary[]
    activeThreadId: string
    /** 历史文件坏掉时的可读提示：仍然返回空列表，侧栏照旧能打开。 */
    message?: string
  }
  | { ok: false; message: string }

export type AiCreateThreadResult =
  | { ok: true; threadId: string }
  | { ok: false; message: string }

export interface AiStorySoFar {
  /** 合成前情的已读截止章节 */
  uptoChapterId: string
  /** 仅根据该截止范围内已保存的本章摘要合成 */
  text: string
  updatedAt: string
}

/** 每书 ai/summaries.json v2；byChapter 只保存单章摘要。 */
export interface AiSummaries {
  version: number
  /** chapterId → 本章摘要；只含已读章，不能存合成前情 */
  byChapter: Record<string, string>
  storySoFar?: AiStorySoFar
  updatedAt: string
}

/**
 * 「一键本章笔记」的落盘条目：正文一改，bodyHash 就对不上，界面提示重新生成，
 * 但绝不悄悄改写读者已经认可的内容（userEdited 为真时更是只提示不覆盖）。
 */
export interface AiChapterNote {
  chapterId: string
  /** 生成时正文的 sha256，用来判断这条笔记是否已经过期 */
  bodyHash: string
  text: string
  updatedAt: string
  /** 读者亲手编辑过：AI 只提示过期，不再覆盖 */
  userEdited?: boolean
}

/**
 * ai.chapterNotes 的响应：notes 按章节顺序返回这本书已有的本章笔记；
 * current 是调用方指定 chapterId 的那条笔记并带 stale 判定，未指定或该章无笔记则为 null。
 * 过期要拿正文重算 hash，因此只对请求的这一章算，其余章节不谎报新鲜度。
 */
export type AiChapterNotesResult =
  | { ok: true; notes: AiChapterNote[]; current: (AiChapterNote & { stale: boolean }) | null }
  | { ok: false; message: string }

/**
 * 异步 AI 任务的启动响应。队列只排队不拒绝，因此成功分支可携带排队信息：
 * `position` 是该任务在等待队列里的位次（从 1 开始），已经在跑则为 0。旧调用方忽略这两个字段即可。
 */
export type AiJobStart =
  | { ok: true; jobId: string; queued?: boolean; position?: number }
  | { ok: false; message: string }

/** 主进程发送的流式文本增量。 */
export interface AiChunkEvent {
  jobId: string
  delta: string
}

/** 主进程发送的流式任务终态；新增字段均为可选，旧监听方可继续只读 text。 */
export type AiDoneEvent =
  | {
      jobId: string
      ok: true
      text: string
      usage?: AiUsage
      truncated?: boolean
      stopped?: boolean
      /** 证据问答终态的白名单引用；保存失败时也必须保留。 */
      citations?: AiCitation[]
      claims?: AiEvidenceClaim[]
      /** 结论的可信度结论（验证/部分/未校验），与 claims 同时下发。 */
      verification?: AiEvidenceVerification
      /** 已删除的结论条数；旧监听方忽略即可。 */
      droppedClaims?: number
      /** 本次回答严格夹紧的已读截止。 */
      uptoChapterId?: string
      /** 回答所属范围：general 表示纯字词/通识百科回答（未引用本书内容）。 */
      scope?: AiChatScope
      /** 记忆更新/重建的结构化结果与处理统计。 */
      memoryUpdate?: AiMemoryUpdateResult
      /** 写盘失败后仅当前主进程有效的重试令牌。 */
      saveToken?: string
      /** 外部 MCP 来源（Craft 等），与 citations 并列。 */
      externalSources?: ExternalSource[]
    }
  | { jobId: string; ok: false; message: string }

/**
 * 旧 ai/chat.json v1；只读兼容，不含来源。
 * 问答分成多条线程后新数据写 `ai/chats.json`，这份文件不再被写入：
 * 留着它，旧版本回退时还能看到最后一份状态。
 */
export interface AiChatFile {
  version: 1
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  updatedAt: string
}

/** 旧 ai/chat.json v2；同样只读兼容，新数据见 `AiChatThreadsFile`。 */
export interface AiChatFileV2 {
  version: 2
  messages: AiEvidenceChatMessage[]
  updatedAt: string
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  theme: 'paper',
  fontFamily: 'serif',
  bookFontFamily: 'wenkai',
  fontSize: 18,
  lineHeight: 1.8,
  realBookFontSize: 22,
  realBookTextOrientation: 'horizontal',
  realBookLineHeight: 1.5,
  contentWidth: 'medium',
  paragraphSpacing: 'normal',
  paragraphIndent: true,
  focusMode: 'off',
  lineGuide: 'off',
  gutterBar: false,
  textOrientation: 'horizontal',
  readingMode: 'screen',
  bookView: 'classic',
  sheetColumns: 'double',
  handwritingFont: 'none',
  showInlineNotes: true,
  autoScrollSpeed: 3,
  autoNextChapter: false,
  dim: 0,
  hideSiteTail: true,
  hideReaderChrome: true,
  highlightColor: '#ffe45c',
  highlightOpacity: 35,
  pageMargin: 'normal',
  letterSpacing: 0,
}

export const DEFAULT_WEB_READING_PREFS: WebReadingPrefs = {
  autoPage: true,
  autoSpeed: 3,
  columns: 1,
  pageMargin: 'normal',
}

/** 缺省直连：不改变任何现存用户的网络行为。 */
export const DEFAULT_PROXY_PREFS: ProxyPrefs = {
  mode: 'off',
  protocol: 'http',
  host: '',
  port: 7890,
  username: '',
  passwordConfigured: false,
  bypass: '',
  subscriptionUrl: '',
  subscriptionCached: false,
  nodeIndex: 0,
}

export const DEFAULT_TTS_PREFS: TtsPrefs = {
  rate: 1,
  autoNextChapter: true,
  source: 'system',
  systemVoiceURI: '',
  onlineEndpoint: '',
  onlineModel: '',
  onlineVoice: '',
  onlineKeyConfigured: false,
}

export const DEFAULT_APPEARANCE_PREFS: AppearancePrefs = {
  skin: 'light',
}

export const AI_PROMPT_KINDS: readonly AiPromptKind[] = [
  'clean',
  'translate',
  'chapterSummary',
  'chapterNote',
  'recap',
  'memory',
  'evidenceQa',
]

export const DEFAULT_TIER_SENSE_PREFS: TierSensePrefs = {
  enabled: false,
  baseUrl: '',
  difficultyEnabled: true,
  compressionEnabled: true,
  memoryDecideEnabled: true,
  compressionMinTokens: 6000,
  difficultyThreshold: 0.6,
}

export const DEFAULT_AI_PREFS: AiPrefs = {
  provider: 'deepseek',
  thinkingEnabled: true,
  // 核验默认开启：多花一次小请求换「结论有没有被原文支持」，这是证据问答可信度的下限。
  verifyEvidenceAnswers: true,
  recapLength: 'standard',
  budgetWarningTokens: 8000,
  trustedCustomOrigins: [],
  autoBookOverview: true,
  autoReadingFollow: false,
  followMaxChaptersPerRun: 12,
  autoMonthlyTokenLimit: 100_000,
  overviewModel: '',
  promptMode: {
    clean: 'builtin',
    translate: 'builtin',
    chapterSummary: 'builtin',
    chapterNote: 'builtin',
    recap: 'builtin',
    memory: 'builtin',
    evidenceQa: 'builtin',
  },
  customPrompts: {},
  tierSense: DEFAULT_TIER_SENSE_PREFS,
}

export const DEFAULT_AI_PLACEHOLDER = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-v4-flash',
}

/** 封面出图尺寸白名单：竖版优先，兼容只支持方图的服务。 */
export const COVER_GEN_SIZES = ['1024x1536', '1024x1024', '768x1024'] as const

export const DEFAULT_COVER_GEN_PREFS: CoverGenPrefs = {
  enabled: true,
  autoOnImport: true,
  baseUrl: '',
  model: 'gpt-image-1',
  size: '1024x1536',
  style: '中式网文封面，竖版构图，主体居中，光影饱满，画面里不要出现任何文字',
}
