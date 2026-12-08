/** 内置浏览与网页书架的共享类型：状态推送、阅读模式、书架条目、站点规则。 */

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
