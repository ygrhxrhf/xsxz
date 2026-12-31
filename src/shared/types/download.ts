/** 下载与整站镜像的共享类型：进度、暂停原因、更新检查、质量体检。 */
import type { CatalogChapter, FailCode, PageKind } from './library'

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
  /** 本轮因超限跳过的章节图片数（按 URL 去重累计）。 */
  droppedImages?: number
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
  suggestedUrl?: string
  kind:
    | 'missingFile'
    | 'invalidFile'
    | 'failedDownload'
    | 'changedUrl'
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
  catalog?: { total: number; missing: CatalogChapter[]; localOnly: string[] }
}

export interface RepairOptions {
  previewOnly?: boolean
  expectedVersion?: string
  missingOnly?: boolean
}
export type RepairResult =
  | { ok: true; preview?: { body: string; version: string } }
  | { ok: false; message: string }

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
  | { ok: true; bookId: string; title: string; added: number; /** 唯一同名且旧地址不在目录中的章数。已就绪的章节等待用户确认。 */ changed?: number }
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

/** 下载章与章之间的固定间隔档位。 */
export type DownloadPace = 'slow' | 'standard' | 'fast'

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
