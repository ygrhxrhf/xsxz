<script setup lang="ts">
import { NButton, NEmpty, NInput, NSelect, NSpace, NSpin, NTag, NPopconfirm, NModal, NDropdown, NDrawer, NDrawerContent, NForm, NFormItem, NDynamicTags, useMessage } from 'naive-ui'
import type { DropdownOption, InputInst } from 'naive-ui'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { BookListItem, ChapterMeta, DownloadBlocked, DownloadProgress, FailCode, QualityIssue, QualityReport, ReadingStatsView, TrashItem, WebShelfBook } from '@shared/types'
import { FAIL_CODE_ZH } from '@shared/types'
import { aiSaveRecoveryActive } from '../aiSaveRecoveryLock'
import { userFacingError } from '../userFacingError'
import LibraryImport from '../components/LibraryImport.vue'
import { AUTO_UPDATE_DISMISS_KEY } from '../storageKeys'
import {
  applyAddedChapterCount,
  checkUpdateMessage,
  checkUpdateNeedsBrowse,
  collectLibraryTags,
  createLibraryRefreshTracker,
  filterLibraryBooks,
  findLibraryDuplicateGroups,
  formatChapterOrdinal,
  formatLibraryProgress,
  formatLibraryProgressTime,
  libraryUnlockedNote,
  groupFailedChaptersByCode,
  isLibraryFindShortcut,
  libraryCoverHues,
  libraryCoverSrc,
  libraryCoverText,
  libraryFailureLabel,
  libraryMenuEntries,
  mapLibraryCoverError,
  normalizeEditTags,
  sortLibraryBooks,
  type LibraryMenuKey,
  type LibrarySortKey,
  type LibraryStatusFilter,
} from './libraryCard'

const props = defineProps<{ active?: boolean }>()

/** 页头统计条：在读 = 有阅读进度的书。 */
const readingCount = computed(() => books.value.filter((book) => book.progress).length)

const emit = defineEmits<{
  (e: 'open-book', bookId: string): void
  (e: 'go-browse', url?: string): void
  (e: 'open-web-book', url: string): void
  (e: 'go-settings'): void
}>()

const message = useMessage()
const books = ref<BookListItem[]>([])
/** 当前在弹层里阅读的全书概览所属的书；null 表示弹层关闭。 */
const overviewBookId = ref<string | null>(null)
const overviewBook = computed(() => books.value.find((book) => book.id === overviewBookId.value) || null)
const loading = ref(true)
const retryingIds = ref<string[]>([])
const checkingIds = ref<string[]>([])
const exportingIds = ref<string[]>([])
/** 推送到 Crafty：每本书一次只跑一条。 */
const craftPushingIds = ref<string[]>([])
const activeDownloadIds = ref<string[]>([])
const deleteConfirmId = ref<string | null>(null)
/** AI 生成封面：设置里开启才给入口。 */
const coverGenEnabled = ref(false)
const coverGenIds = ref<string[]>([])
const coverBatchRunning = ref(false)
const coverBatchTotal = ref(0)
const coverBatchDone = ref(0)
const coverBatchFailed = ref(0)
let coverBatchCancelled = false
/** 一次批量最多跑多少本：1048 本书全跑一遍是几百块钱，先给个谨慎的上限。 */
const COVER_BATCH_LIMIT = 200
const checkMsg = ref<Record<string, string>>({})
const checkErr = ref<Record<string, boolean>>({})
/** 启动时自动追更的结果：摘要来自 settings.autoUpdateCheck，书库页负责展示一次。 */
const autoUpdateSummary = ref('')
const autoUpdateAt = ref('')
/** 追更收件箱：按书汇总新增待读、异常与暂停；点书名直接打开该书。 */
const updateInbox = computed(() => {
  const rows = books.value
    .filter((book) => book.importType === 'download')
    .map((book) => ({
      book,
      unread: book.unreadUpdates ?? 0,
      anomaly: Boolean(book.hasUpdateAnomaly),
      paused: Boolean(book.updatePaused),
      ignoredTitles: book.ignoredChapterTitles ?? [],
    }))
    .filter((row) => row.unread > 0 || row.anomaly || row.paused || row.ignoredTitles.length > 0)
  return {
    rows,
    unreadBooks: rows.filter((row) => row.unread > 0).length,
    unreadChapters: rows.reduce((sum, row) => sum + row.unread, 0),
    anomalyBooks: rows.filter((row) => row.anomaly && !row.paused).length,
    pausedBooks: rows.filter((row) => row.paused).length,
  }
})
const dismissedAutoUpdateAt = ref(localStorage.getItem(AUTO_UPDATE_DISMISS_KEY) || '')
const autoUpdateBanner = computed(
  () => Boolean(autoUpdateSummary.value && autoUpdateAt.value && autoUpdateAt.value !== dismissedAutoUpdateAt.value),
)
const autoUpdateAtText = computed(() => {
  const date = new Date(autoUpdateAt.value)
  if (!autoUpdateAt.value || !Number.isFinite(date.getTime())) return ''
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
})
function dismissAutoUpdateBanner(): void {
  dismissedAutoUpdateAt.value = autoUpdateAt.value
  try {
    localStorage.setItem(AUTO_UPDATE_DISMISS_KEY, autoUpdateAt.value)
  } catch {
    /* 隐私模式或配额满：只在本次会话里收起 */
  }
}
const query = ref('')
/** 防抖后的查询词：输入框每敲一下都全量 filter+sort（含 localeCompare('zh')）太贵，慢 150ms 再筛。 */
const debouncedQuery = ref('')
let queryDebounceTimer: ReturnType<typeof setTimeout> | null = null
watch(query, (value) => {
  if (queryDebounceTimer) clearTimeout(queryDebounceTimer)
  // 清空时立即生效：用户点了 × 期望马上看到全部，不该等防抖。
  if (!value.trim()) { debouncedQuery.value = ''; queryDebounceTimer = null; return }
  queryDebounceTimer = setTimeout(() => { debouncedQuery.value = value; queryDebounceTimer = null }, 150)
})
const searchInputRef = ref<InputInst | null>(null)
const statusFilter = ref<LibraryStatusFilter>('all')
/** 多选标签：点多个标签看并集，像按标签分组浏览。空数组表示不筛。 */
const selectedTags = ref<string[]>([])
const tagsExpanded = ref(false)
const sortKey = ref<LibrarySortKey>('updated')
/** 书架密度：宽松两列，紧凑给大书库一屏多放几本。只影响列表排版，不落盘。 */
const shelfDensity = ref<'relaxed' | 'compact'>('relaxed')
const failedOpen = ref(false)
const failedTitle = ref('')
const failedBookId = ref('')
const failedRows = ref<ChapterMeta[]>([])
/** 撞墙暂停的那一章：由用户本人在浏览页处理，软件只负责导航和续跑。 */
const blockedByBook = ref<Record<string, DownloadBlocked>>({})
const unblockingIds = ref<string[]>([])
const failedGroups = computed(() => groupFailedChaptersByCode(failedRows.value))
const recapOpen = ref(false)
const recapBook = ref<BookListItem | null>(null)
const recapText = ref('')
const recapJobId = ref('')
const recapStopping = ref(false)
const editOpen = ref(false)
const editSaving = ref(false)
const editCoverSaving = ref(false)
const editBookId = ref('')
const editTitle = ref('')
const editAuthor = ref('')
const editTags = ref<string[]>([])
const libraryPath = ref('')
/** 书库目录本身能不能读：false 时不能说“还没有书”，那是“书不见了”的观感。 */
const libraryReadable = ref(true)
const qualityOpen = ref(false)
const qualityLoading = ref(false)
const qualityReport = ref<QualityReport | null>(null)
const qualityBookTitle = ref('')
const qualityCounts = ref<Record<string, number>>({})
const repairOpen = ref(false)
const repairIssue = ref<QualityIssue | null>(null)
const repairBody = ref('')
const repairUrl = ref('')
const originalUrl = ref('')
const repairPreview = ref<{ body: string; version: string } | null>(null)
const missingBusy = ref(false)
const repairable = computed(() => (qualityReport.value?.issues || []).filter(i =>
  i.kind === 'missingFile' || i.kind === 'failedDownload'))
const qualityDownload = computed(() => books.value.find(b => b.id === qualityReport.value?.bookId)?.importType === 'download')
const qualityIgnored = computed(() => {
  const book = books.value.find((b) => b.id === qualityReport.value?.bookId)
  return book?.ignoredChapterTitles ?? []
})
watch(repairUrl, () => { repairPreview.value = null })
const repairCanUndo = ref(false)
const repairSaving = ref(false)
const qualityCleanPreview = ref('')
const qualityCleanLoading = ref(false)
const qualityCleanConfirmation = ref('')
let unsubProgress: (() => void) | null = null
let unsubBlocked: (() => void) | null = null
let unsubOverview: (() => void) | null = null
let unsubCheckAll: (() => void) | null = null
let unsubAiChunk: (() => void) | null = null
let unsubAiDone: (() => void) | null = null
let lastErrorToast = ''
const refreshTracker = createLibraryRefreshTracker()

const visibleBooks = computed(() =>
  sortLibraryBooks(
    filterLibraryBooks(books.value, {
      q: debouncedQuery.value,
      status: statusFilter.value,
      selectedTags: selectedTags.value,
    }),
    sortKey.value,
  ),
)

/**
 * 已经排进「最近在读」那一排的书，不在下面网格里再画一遍（同屏出现两次很困惑）；
 * 搜索 / 筛选时以结果为准全画，否则会让人以为搜索结果少了。
 */
const gridBooks = computed(() => {
  if (hasActiveFilter.value) return visibleBooks.value
  const shown = new Set(recentViews.value.filter((v) => v.kind === 'library').map((v) => v.bookId || ''))
  return visibleBooks.value.filter((b) => !shown.has(b.id))
})
const libraryTags = computed(() => collectLibraryTags(books.value))
const duplicateGroups = computed(() => findLibraryDuplicateGroups(books.value))
const duplicateOpen = ref(false)
function shelfProgress(book: BookListItem): number {
  if (!book.chapterCount || !book.progress?.chapterId) return 0
  const match = /^c(\d+)$/.exec(book.progress.chapterId)
  const index = match ? Number(match[1]) : 1
  return Math.max(2, Math.min(100, Math.round((index / book.chapterCount) * 100)))
}

/**
 * 书多时开「跳过屏外卡片渲染」：卡片是响应式网格 + 变高内容（卡墙横幅、展开概览），
 * 不适合固定行高的虚拟列表；用 content-visibility 让浏览器跳过屏外卡片的布局与绘制，
 * 首屏更快、滚动更稳，且不破坏变高卡片。阈值取一屏多一点，小书库不受影响。
 */
const virtualizeBooks = computed(() => visibleBooks.value.length > 60)

/**
 * 首次挂载/筛选变化后先渲染多少张书卡。
 *
 * 取 36 ≈ 一屏（桌面 3 列 × 6 行）再多一两行：首屏一帧内就位，滚一下才继续补，
 * 命中测试与布局的树也只有这么大。
 */
const GRID_PAGE_SIZE = 36
/** 滚动到距底部多少像素时再追加下一批。 */
const GRID_PREFETCH_PX = 900
const pageRef = ref<HTMLElement | null>(null)
/**
 * 只渲染前 N 张书卡，滚到底部再追加。
 *
 * 一次性挂 1000+ 张 n-card 的话，Vue 每次 patch 都要走一遍这棵两万多节点的树：
 * 切页签、下载进度刷新、概览回流都会卡住好几秒。分批渲染后单批只有几十张，
 * 首屏与切页签都回到一帧内；卡片仍是真实 DOM，滚动/锚点/选中都不受影响。
 */
const gridWindow = ref(GRID_PAGE_SIZE)
const renderedGridBooks = computed(() => gridBooks.value.slice(0, gridWindow.value))
const gridRemaining = computed(() => Math.max(0, gridBooks.value.length - renderedGridBooks.value.length))

// 换筛选/换排序等于换了一份列表：把窗口收回第一批，否则会保留上一份列表的深度。
watch([debouncedQuery, statusFilter, selectedTags, sortKey], () => {
  gridWindow.value = GRID_PAGE_SIZE
})

/** 距底部还剩一屏时就追加，别等真滚到底才补，滚动感才连贯。 */
function onGridScroll(): void {
  if (gridWindow.value >= gridBooks.value.length) return
  const el = pageRef.value
  if (!el) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - GRID_PREFETCH_PX) {
    growGridWindow()
  }
}

/** 追加一批，顺手补一次检查：一批填不满视口时继续补到填满或补完。 */
function growGridWindow(): void {
  if (gridWindow.value >= gridBooks.value.length) return
  gridWindow.value = Math.min(gridBooks.value.length, gridWindow.value + GRID_PAGE_SIZE)
  requestAnimationFrame(onGridScroll)
}

/** 最近在读：书库书和网页书在同一张卡里按时间比，谁读得晚显示谁。 */
type ContinueItem =
  | { kind: 'library'; book: BookListItem; at: number }
  | { kind: 'web'; book: WebShelfBook; at: number }

interface RecentView {
  key: string
  kind: 'library' | 'web'
  title: string
  author: string
  kicker: string
  coverSrc: string
  progress: string
  time: string
  bookId?: string
  url?: string
}

// 网页书架：只存书目、目录快照与阅读位置，正文留在站点上。
const webBooks = ref<WebShelfBook[]>([])
const webRefreshing = ref(false)
const webBusyId = ref('')
let unsubShelf: (() => void) | null = null
// 网页书架刷新也要防竞态：shelf.onChanged 与手动刷新交错时，慢的旧结果会覆盖新列表。
let webRefreshSeq = 0

async function refreshWebShelf(): Promise<void> {
  const seq = ++webRefreshSeq
  try {
    const res = await window.api.shelf.list()
    if (seq !== webRefreshSeq) return
    webBooks.value = res.ok ? res.books : []
  } catch {
    if (seq !== webRefreshSeq) return
    webBooks.value = []
  }
}

function continueWebBook(book: WebShelfBook): void {
  emit('open-web-book', book.lastChapter.url || book.catalogUrl)
}

async function refreshWebBook(book: WebShelfBook): Promise<void> {
  if (webBusyId.value) return
  webBusyId.value = book.id
  try {
    const res = await window.api.shelf.refresh(book.id)
    if (!res.ok) { message.warning(res.message || '刷新失败'); return }
    message.success(res.added > 0 ? `《${book.title}》更新 ${res.added} 章` : `《${book.title}》暂无更新`)
    await refreshWebShelf()
  } catch { message.error('刷新失败') }
  finally { webBusyId.value = '' }
}

async function refreshAllWebBooks(): Promise<void> {
  if (webRefreshing.value) return
  webRefreshing.value = true
  try {
    const res = await window.api.shelf.refreshAll()
    message.success(`已检查 ${res.checked} 本，${res.updated} 本有更新`)
    await refreshWebShelf()
  } catch { message.error('刷新失败') }
  finally { webRefreshing.value = false }
}

async function removeWebBook(book: WebShelfBook): Promise<void> {
  try {
    await window.api.shelf.remove(book.id)
    await refreshWebShelf()
    message.success(`已从网页书架移除《${book.title}》`)
  } catch { message.error('移除失败') }
}

/** 章节序号优先，没有目录快照时退回滚动比例。 */
function webProgress(book: WebShelfBook): number {
  const total = book.chapters.length
  if (total > 0) {
    const index = book.chapters.findIndex((chapter) => chapter.url === book.lastChapter.url)
    if (index >= 0) return Math.max(2, Math.min(100, Math.round(((index + 1) / total) * 100)))
  }
  if (!book.progress) return 0
  return Math.max(2, Math.min(100, Math.round(book.progress.scrollRatio * 100) || 2))
}

function webTime(raw: string): string {
  const time = Date.parse(raw)
  if (!Number.isFinite(time)) return ''
  const date = new Date(time)
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function webProgressLabel(book: WebShelfBook): string {
  const total = book.chapters.length
  const index = total > 0 ? book.chapters.findIndex((chapter) => chapter.url === book.lastChapter.url) : -1
  const where = index >= 0 ? `读到第 ${index + 1} / ${total} 章` : book.lastChapter.title || '还没读过'
  const stamp = webTime(book.progress?.updatedAt || book.createdAt)
  return stamp ? `${where} · ${stamp}` : where
}

function webChapterCountLabel(book: WebShelfBook): string {
  return book.chapters.length ? `${book.chapters.length} 章` : '目录待识别'
}

/** 最近在读最多排这么多本：够摊一屏横向滑，也不至于把首屏拖慢。 */
const RECENT_LIMIT = 20

const recentItems = computed<ContinueItem[]>(() => {
  const local: ContinueItem[] = books.value
    .filter((book) => book.progress?.chapterId)
    .map((book) => ({ kind: 'library', book, at: Date.parse(book.progress?.updatedAt || '') || 0 }))
  const web: ContinueItem[] = webBooks.value
    .filter((book) => book.progress)
    .map((book) => ({ kind: 'web', book, at: Date.parse(book.progress?.updatedAt || '') || 0 }))
  return [...local, ...web].sort((a, b) => b.at - a.at).slice(0, RECENT_LIMIT)
})

const recentViews = computed<RecentView[]>(() => recentItems.value.map((item) => {
  if (item.kind === 'library') {
    const book = item.book
    return {
      key: `library-${book.id}`,
      kind: 'library',
      title: book.title,
      author: book.author || '未知作者',
      kicker: '最近在读',
      coverSrc: coverImgSrc(book) || '',
      progress: fmtProgress(book),
      time: fmtProgressTime(book),
      bookId: book.id,
    }
  }
  const book = item.book
  return {
    key: `web-${book.id}`,
    kind: 'web',
    title: book.title,
    author: book.author || book.host,
    kicker: '最近在读 · 网页书',
    coverSrc: book.coverUrl || '',
    progress: webProgressLabel(book),
    time: '',
    url: book.lastChapter.url || book.catalogUrl,
  }
}))

/** 横向一排「最近在读」：箭头把这一排左右挪一屏多一点。 */
const recentRow = ref<HTMLElement | null>(null)

function scrollRecent(direction: 1 | -1): void {
  const el = recentRow.value
  if (!el) return
  el.scrollBy({ left: direction * Math.max(280, el.clientWidth * 0.8), behavior: 'smooth' })
}

/** 鼠标滚轮竖着滚时，让这一排横着走；滚到头就还给页面，不把读者困在条里。 */
function onRecentWheel(event: WheelEvent): void {
  const el = recentRow.value
  if (!el) return
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
  if (Math.abs(event.deltaY) < 2) return
  const max = el.scrollWidth - el.clientWidth
  if (max <= 1) return
  if ((event.deltaY < 0 && el.scrollLeft <= 0) || (event.deltaY > 0 && el.scrollLeft >= max - 1)) return
  event.preventDefault()
  el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + event.deltaY))
}

const initialLoading = computed(() => loading.value && books.value.length === 0)
const loadError = ref('')
const hasActiveFilter = computed(
  () => Boolean(query.value.trim()) || statusFilter.value !== 'all' || selectedTags.value.length > 0,
)
const deleteConfirmBook = computed(() => books.value.find((book) => book.id === deleteConfirmId.value) || null)

function openOverview(bookId: string) {
  overviewBookId.value = bookId
}

async function retryOverview(bookId: string) {
  const result = await window.api.bookOverview.retry(bookId)
  if (!result.ok) message.error(result.message)
  await refresh()
}

const statusOptions = [
  { label: '全部状态', value: 'all' },
  { label: '下载中', value: 'downloading' },
  { label: '完整', value: 'ready' },
  { label: '部分', value: 'partial' },
]
const sortOptions = [
  { label: '最近读过', value: 'updated' },
  { label: '书名', value: 'title' },
  { label: '作者', value: 'author' },
]

async function refresh() {
  const requestId = refreshTracker.begin()
  loading.value = refreshTracker.loading
  try {
    const res = await window.api.library.list()
    let nextLibraryPath = libraryPath.value
    try {
      const settings = await window.api.settings.get()
      nextLibraryPath = settings.libraryPath
      autoUpdateSummary.value = settings.autoUpdateCheck?.lastSummary || ''
      autoUpdateAt.value = settings.autoUpdateCheck?.lastCheckedAt || ''
      coverGenEnabled.value = Boolean(settings.coverGen?.enabled)
    } catch {
      /* keep previous libraryPath */
    }
    if (refreshTracker.isLatest(requestId)) {
      books.value = res.books
      libraryPath.value = nextLibraryPath
      libraryReadable.value = res.readable !== false
      loadError.value = ''
    }
  } catch {
    if (refreshTracker.isLatest(requestId)) {
      loadError.value = '书库暂时打不开，请稍后重试。'
    }
  } finally {
    refreshTracker.end()
    loading.value = refreshTracker.loading
  }
}

let qualityEpoch = 0
async function checkQuality(bookId: string, show = true, compareCatalog = false) {
  if (!show && qualityReport.value?.bookId !== bookId) return
  const epoch = ++qualityEpoch
  qualityLoading.value = true
  try {
    const res = await window.api.library.audit(bookId, compareCatalog)
    if (epoch !== qualityEpoch) return
    if (!res.ok) { message.error(res.message); return }
    qualityReport.value = res.report
    qualityBookTitle.value = books.value.find((book) => book.id === bookId)?.title || ''
    qualityCounts.value = { ...qualityCounts.value, [bookId]: res.report.issues.length }
    if (show) qualityOpen.value = true
  } catch { message.error('质量检查失败，请稍后重试') }
  finally { if (epoch === qualityEpoch) qualityLoading.value = false }
}

// 只补空缺；正常正文、疑似短章和改址候选不参与批处理。
async function fillMissing() {
  const bookId = qualityReport.value?.bookId
  if (!bookId || missingBusy.value) return
  const items = [...repairable.value]
  missingBusy.value = true
  try {
    const { book } = await window.api.library.get(bookId)
    const urls = new Map(book?.chapters.map(ch => [ch.id, ch.url]))
    let count = 0
    for (const issue of items) {
      if (!qualityOpen.value || qualityReport.value?.bookId !== bookId) break
      const url = urls.get(issue.chapterId)
      if (!url) continue
      const result = await window.api.download.redownloadChapter(bookId, issue.chapterId, url, { missingOnly: true })
      if (result.ok) count++
    }
    message.info(`已补回 ${count} 章，未补回 ${items.length - count} 章`)
  } catch { message.error('补章中断，请重新检查') }
  finally {
    missingBusy.value = false
    await checkQuality(bookId, false)
    await refresh()
  }
}

async function openRepair(issue: QualityIssue) {
  const bookId = qualityReport.value?.bookId
  if (!bookId) return
  let chapter: Awaited<ReturnType<typeof window.api.library.readChapter>>
  let book: Awaited<ReturnType<typeof window.api.library.get>>
  try {
    [chapter, book] = await Promise.all([
      window.api.library.readChapter(bookId, issue.chapterId),
      window.api.library.get(bookId),
    ])
  } catch {
    // 任一 IPC reject 都要给反馈，否则弹窗永不打开，用户点了「修复」像没反应。
    message.error('打开修复面板失败，请稍后重试')
    return
  }
  repairIssue.value = issue
  repairBody.value = chapter.chapter?.body || ''
  qualityCleanPreview.value = ''
  qualityCleanConfirmation.value = ''
  repairCanUndo.value = Boolean(chapter.chapter?.bodyRaw && chapter.chapter.bodyRaw !== chapter.chapter.body)
  originalUrl.value = book.book?.chapters.find((item) => item.id === issue.chapterId)?.url || ''
  repairUrl.value = issue.suggestedUrl || originalUrl.value
  repairPreview.value = null
  repairOpen.value = true
}

async function previewQualityClean(confirm = false) {
  const bookId = qualityReport.value?.bookId
  const issue = repairIssue.value
  if (!bookId || !issue || issue.kind !== 'suspectedAd' || repairBody.value.replace(/\s+/g, '').length < 500) return
  // 已在跑就别再进：连点「确认生成」会并发两次 AI 调用，白花额度。
  if (qualityCleanLoading.value) return
  qualityCleanLoading.value = true
  try {
    const result = await window.api.ai.clean(bookId, issue.chapterId, confirm)
    if (result.ok) {
      qualityCleanPreview.value = result.result.cleaned
      qualityCleanConfirmation.value = ''
    } else if ('confirmationRequired' in result && result.confirmationRequired) {
      qualityCleanConfirmation.value = `${result.message} 约 ${result.budget.estimatedTokens} tokens（估算）。`
    } else {
      message.error(result.message)
    }
  } catch {
    message.error('生成清理预览失败，请稍后重试')
  } finally { qualityCleanLoading.value = false }
}

async function applyQualityClean() {
  const bookId = qualityReport.value?.bookId
  const issue = repairIssue.value
  if (!bookId || !issue || !qualityCleanPreview.value.trim()) return
  repairSaving.value = true
  try {
    const result = await window.api.library.updateChapterBody(bookId, issue.chapterId, qualityCleanPreview.value)
    if (result?.ok === false) { message.error(result.message || '应用失败'); return }
    repairBody.value = qualityCleanPreview.value
    qualityCleanPreview.value = ''
    repairCanUndo.value = true
    await checkQuality(bookId, false)
    message.success('已应用清理结果；可恢复原始正文')
  } finally { repairSaving.value = false }
}

async function saveRepairBody() {
  const bookId = qualityReport.value?.bookId
  const issue = repairIssue.value
  if (!bookId || !issue || !repairBody.value.trim()) return
  repairSaving.value = true
  try {
    const res = await window.api.library.repairChapterBody(bookId, issue.chapterId, repairBody.value)
    if (!res.ok) { message.error(res.message || '保存失败'); return }
    message.success('正文已保存；原有标记会在打开章节时重新定位')
    repairOpen.value = false
    await checkQuality(bookId, false)
    await refresh()
  } finally { repairSaving.value = false }
}

async function redownloadRepairChapter(apply = false) {
  const bookId = qualityReport.value?.bookId
  const issue = repairIssue.value
  if (!bookId || !issue) return
  repairSaving.value = true
  try {
    const res = await window.api.download.redownloadChapter(bookId, issue.chapterId, repairUrl.value,
      apply && repairPreview.value ? { expectedVersion: repairPreview.value.version } : { previewOnly: true })
    if (res.ok && res.preview) { repairPreview.value = res.preview; return }
    if (!res.ok) { message.error(res.message || '重新提取失败；旧正文已保留'); return }
    const updated = await window.api.library.readChapter(bookId, issue.chapterId)
    repairBody.value = updated.chapter?.body || ''
    repairCanUndo.value = Boolean(updated.chapter?.bodyRaw && updated.chapter.bodyRaw !== repairBody.value)
    originalUrl.value = repairUrl.value
    repairPreview.value = null
    message.success(repairCanUndo.value ? '本章已重新提取，可恢复原有正文' : '本章已重新提取')
    await checkQuality(bookId, false)
    await refresh()
  } catch { message.error('重新提取失败，请重新检查正文') }
  finally { repairSaving.value = false }
}

async function undoRepairBody() {
  const bookId = qualityReport.value?.bookId
  const issue = repairIssue.value
  if (!bookId || !issue || !repairCanUndo.value) return
  repairSaving.value = true
  try {
    const res = await window.api.library.updateChapterBody(bookId, issue.chapterId, '', true)
    if (res?.ok === false) { message.error(res.message || '撤销失败'); return }
    const chapter = await window.api.library.readChapter(bookId, issue.chapterId)
    repairBody.value = chapter.chapter?.body || ''
    repairCanUndo.value = false
    await checkQuality(bookId, false)
    message.success('已恢复原始正文')
  } finally { repairSaving.value = false }
}

async function handleDelete(bookId: string) {
  try {
    const res = await window.api.library.delete(bookId)
    if (res && 'ok' in res && res.ok === false) {
      message.error(res.message || '删除失败')
      return
    }
    message.success('已移入回收站')
    await refresh()
  } catch {
    message.error('删除失败，请稍后重试')
  }
}

// 回收站
const trashOpen = ref(false)
const trashLoading = ref(false)
const trashItems = ref<TrashItem[]>([])


async function openTrash() {
  trashOpen.value = true
  await reloadTrash()
}

// 阅读统计
const statsOpen = ref(false)
const statsLoading = ref(false)
const statsView = ref<ReadingStatsView | null>(null)

async function openStats() {
  statsOpen.value = true
  statsLoading.value = true
  try {
    const res = await window.api.library.getReadingStats(30)
    statsView.value = res.ok ? res.stats : null
    if (!res.ok) message.error(res.message || '读取阅读统计失败')
  } catch {
    statsView.value = null
    message.error('读取阅读统计失败，请稍后重试')
  } finally {
    statsLoading.value = false
  }
}

/** 秒 → 「X 小时 Y 分钟」/「Y 分钟」/「Z 秒」。 */
function fmtDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  if (h > 0) return `${h} 小时 ${m} 分钟`
  if (m > 0) return `${m} 分钟`
  return `${total} 秒`
}

function fmtChars(chars: number): string {
  const n = Math.max(0, Math.round(chars))
  return n >= 10_000 ? `${(n / 10_000).toFixed(1)} 万字` : `${n} 字`
}

/** 最近 30 天里最大的一天时长：热力条按它取相对高度。 */
const statsMaxSeconds = computed(() => {
  const days = statsView.value?.days ?? []
  return Math.max(1, ...days.map((d) => d.seconds))
})

async function reloadTrash() {
  trashLoading.value = true
  try {
    const res = await window.api.library.listTrash()
    if (res.ok) trashItems.value = res.items
    else message.error(res.message || '读取回收站失败')
  } catch {
    message.error('读取回收站失败，请稍后重试')
  } finally {
    trashLoading.value = false
  }
}

function fmtTrashedAt(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN')
}

/** 回收站占用：删掉的书还占着同一块盘，界面得让人看得见。 */
const trashTotalBytes = computed(() => trashItems.value.reduce((sum, item) => sum + (item.sizeBytes || 0), 0))

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

async function handleRestore(name: string) {
  try {
    const res = await window.api.library.restoreTrash(name)
    if (res.ok) {
      message.success('已还原到书库')
      await Promise.all([reloadTrash(), refresh()])
    } else {
      message.error(res.message || '还原失败')
    }
  } catch {
    message.error('还原失败，请稍后重试')
  }
}

async function handlePurge(name?: string) {
  try {
    const res = await window.api.library.purgeTrash(name)
    if (res.ok) {
      message.success(name ? '已彻底清除' : `已清空回收站（${res.purged} 项）`)
      await reloadTrash()
    } else {
      message.error(res.message || '清除失败')
    }
  } catch {
    message.error('清除失败，请稍后重试')
  }
}

// 全部检查更新
const checkAllLoading = ref(false)
const checkAllStatus = ref('')

function checkAllSummary(res: import('@shared/types').CheckAllResult): string {
  const updated = res.results.filter((r) => r.ok && r.added > 0)
  const failed = res.results.filter((r) => !r.ok)
  const parts: string[] = []
  parts.push(`共 ${res.total} 本可更新`)
  if (updated.length) parts.push(`${updated.length} 本有新章 +${updated.reduce((n, r) => n + (r.ok ? r.added : 0), 0)} 章`)
  else parts.push('暂无新章')
  if (failed.length) parts.push(`${failed.length} 本失败`)
  if (res.checked < res.total) parts.push('已中止')
  return parts.join('，')
}

async function handleCheckAll() {
  checkAllLoading.value = true
  try {
    const res = await window.api.download.checkAll()
    checkAllStatus.value = ''
    if (!res.ok) {
      message.warning(res.message || '无法开始批量检查')
      return
    }
    const summary = checkAllSummary(res)
    const hasFail = res.results.some((r) => !r.ok)
    if (hasFail) message.warning(summary)
    else message.success(summary)
    await refresh()
  } finally {
    checkAllLoading.value = false
  }
}

function handleCancelCheckAll() {
  void window.api.download.cancelCheckAll()
}

function failLabel(ch: ChapterMeta): string {
  const message = ch.failMessage?.trim()
  if (message) return message
  if (ch.failCode && FAIL_CODE_ZH[ch.failCode]) return FAIL_CODE_ZH[ch.failCode]
  return '正文为空或过短'
}

async function reloadFailedRows(bookId: string) {
  const res = await window.api.library.get(bookId)
  failedRows.value = (res.book?.chapters || []).filter((c) => c.status === 'failed' || c.status === 'empty')
}

async function openFailedList(bookId: string, title: string) {
  failedBookId.value = bookId
  failedTitle.value = title
  failedOpen.value = true
  await reloadFailedRows(bookId)
}

function hasTask(ids: string[], bookId: string): boolean {
  return ids.includes(bookId)
}

function startTask(
  ids: typeof retryingIds | typeof checkingIds | typeof exportingIds | typeof craftPushingIds | typeof activeDownloadIds | typeof unblockingIds,
  bookId: string,
) {
  if (!ids.value.includes(bookId)) ids.value = [...ids.value, bookId]
}

function endTask(
  ids: typeof retryingIds | typeof checkingIds | typeof exportingIds | typeof craftPushingIds | typeof activeDownloadIds | typeof unblockingIds,
  bookId: string,
) {
  ids.value = ids.value.filter((id) => id !== bookId)
}

function clearBlocked(bookId: string): void {
  if (!blockedByBook.value[bookId]) return
  const next = { ...blockedByBook.value }
  delete next[bookId]
  blockedByBook.value = next
}

/** 只把卡住的那一章打开给用户在浏览页里亲自处理：软件不代登录、不代付费、不代点验证。 */
async function handleOpenUnblock(bookId: string) {
  const blocked = blockedByBook.value[bookId]
  if (!blocked) return
  startTask(unblockingIds, bookId)
  try {
    const res = await window.api.download.openUnblock(bookId, blocked.chapterId)
    if (res.ok) emit('go-browse', res.url)
    else message.error(res.message)
  } finally {
    endTask(unblockingIds, bookId)
  }
}

async function handleResumeUnblock(bookId: string) {
  const res = await window.api.download.resumeUnblock(bookId)
  if (res.ok) message.success('已继续下载')
  else message.error(res.message || '无法继续下载')
}

/** 卡在墙上的任务以前只能等，现在可以直接收工（已下好的章不受影响）。 */
async function handleCancelDownload(bookId: string) {
  await window.api.download.cancel(bookId)
  message.success('已取消本次下载，已下好的章节保留')
}

async function handleRetry(bookId: string) {
  if (hasTask(retryingIds.value, bookId) || hasTask(activeDownloadIds.value, bookId)) return
  startTask(retryingIds, bookId)
  try {
    const res = await window.api.download.retryFailed(bookId)
    if (!res.ok) message.error(res.message || '重试失败')
  } catch {
    message.error('重试失败，请稍后再试')
  } finally {
    // IPC reject 也要收尾，否则 id 永久留在 retryingIds，卡片卡在「正在重试」且菜单永久禁用。
    endTask(retryingIds, bookId)
  }
}

async function handleCheckUpdate(bookId: string) {
  if (hasTask(checkingIds.value, bookId) || hasTask(activeDownloadIds.value, bookId)) return
  startTask(checkingIds, bookId)
  try {
    const res = await window.api.download.checkUpdate(bookId)
    endTask(checkingIds, bookId)
    if (res.ok && (res.added > 0 || (res.changed ?? 0) > 0)) {
      startTask(activeDownloadIds, bookId)
      const i = books.value.findIndex((b) => b.id === bookId)
      if (i >= 0) {
        const cur = books.value[i]
        books.value[i] = {
          ...cur,
          chapterCount: applyAddedChapterCount(cur.chapterCount, res.added),
        }
      }
    }
    checkMsg.value = { ...checkMsg.value, [bookId]: checkUpdateMessage(res) }
    checkErr.value = { ...checkErr.value, [bookId]: !res.ok }
    if (!res.ok && checkUpdateNeedsBrowse((res as { code?: FailCode }).code)) {
      message.warning(res.message)
      const detail = await window.api.library.get(bookId)
      emit('go-browse', detail.book?.sourceUrl)
    }
    if (res.ok && res.added > 0) await refresh()
  } catch (e: unknown) {
    const text = e instanceof Error ? e.message : String(e)
    checkMsg.value = { ...checkMsg.value, [bookId]: text || '检查更新失败' }
    checkErr.value = { ...checkErr.value, [bookId]: true }
  } finally {
    endTask(checkingIds, bookId)
  }
}

function openInboxRow(bookId: string): void {
  emit('open-book', bookId)
}

async function toggleUpdatePaused(bookId: string): Promise<void> {
  const book = books.value.find((item) => item.id === bookId)
  if (!book) return
  const paused = !book.updatePaused
  const res = await window.api.library.setUpdatePaused(bookId, paused)
  if (!res.ok) {
    message.error(res.message || '保存追更状态失败')
    return
  }
  await refresh()
}

async function restoreIgnoredTitles(bookId: string): Promise<void> {
  const book = books.value.find((item) => item.id === bookId)
  if (!book) return
  for (const title of book.ignoredChapterTitles ?? []) {
    const res = await window.api.library.setUpdatePaused(bookId, false, title, false)
    if (!res.ok) {
      message.error(res.message || '恢复番外失败')
      return
    }
  }
  await refresh()
  message.success('已恢复被忽略的番外标题')
}

async function ignoreCatalogTitle(title: string): Promise<void> {
  const bookId = qualityReport.value?.bookId
  if (!bookId) return
  const res = await window.api.library.setUpdatePaused(bookId, false, title, true)
  if (!res.ok) {
    message.error(res.message || '忽略番外失败')
    return
  }
  await refresh()
  message.success(`已忽略《${title}》，后续追更不再提示`)
}

async function handleExport(bookId: string, format: 'txt' | 'epub') {
  if (hasTask(exportingIds.value, bookId)) return
  const { filePaths } = await window.api.dialog.openDirectory('选择导出目录')
  const dest = filePaths?.[0]
  if (!dest) return
  startTask(exportingIds, bookId)
  try {
    const res = await window.api.library.export(bookId, format, dest)
    if (res.ok) message.success(`已导出到 ${res.path}`)
    else message.error(res.message || '导出失败')
  } finally {
    endTask(exportingIds, bookId)
  }
}

/**
 * 把一本书的读书产物推到 Crafty（概览、人物与伏笔、章节笔记、划线批注）。
 * 第二次推同一本会更新上次那篇；正文不出本机，这里也不碰目录选择。
 */
async function handleCraftPush(bookId: string) {
  if (hasTask(craftPushingIds.value, bookId)) return
  startTask(craftPushingIds, bookId)
  try {
    const res = await window.api.craft.push(bookId)
    if (res.ok) {
      message.success(res.result.created ? '已推送到 Crafty（新建一篇）' : '已推送到 Crafty（更新上次那篇）')
    } else {
      message.error(res.message || '推送失败')
    }
  } catch (e) {
    message.error(userFacingError(e, '推送失败，请稍后重试'))
  } finally {
    endTask(craftPushingIds, bookId)
  }
}

function openEdit(book: BookListItem) {
  if (editSaving.value || editCoverSaving.value) return
  editBookId.value = book.id
  editTitle.value = book.title
  editAuthor.value = book.author || ''
  editTags.value = normalizeEditTags(book.tags || [])
  editOpen.value = true
}

function closeEdit() {
  if (editSaving.value || editCoverSaving.value) return
  editOpen.value = false
  editBookId.value = ''
}

function onEditShow(show: boolean) {
  if (show) return
  if (editSaving.value || editCoverSaving.value) {
    editOpen.value = true
    return
  }
  closeEdit()
}

function onEditTagsUpdate(next: string[]) {
  editTags.value = normalizeEditTags(next)
}

function onTagInputKeydown(e: KeyboardEvent) {
  if (e.key !== ',' && e.key !== '，') return
  e.preventDefault()
  const target = e.target as HTMLInputElement | null
  const draft = target?.value || ''
  editTags.value = normalizeEditTags([...editTags.value, draft])
  if (target) target.value = ''
}

async function pickCover() {
  if (editSaving.value || editCoverSaving.value || !editBookId.value) return
  let sourcePath: string | null
  try {
    sourcePath = await window.api.library.pickCoverFile()
  } catch {
    message.error('保存失败，已保留原来的信息')
    return
  }
  if (sourcePath == null) return
  editCoverSaving.value = true
  try {
    const res = await window.api.library.setCover({
      bookId: editBookId.value,
      sourcePath,
    })
    if (res && 'ok' in res && res.ok) {
      message.success('已保存')
      await refresh()
    } else {
      message.error(mapLibraryCoverError(res && 'message' in res ? res.message : ''))
    }
  } catch {
    message.error('保存失败，已保留原来的信息')
  } finally {
    editCoverSaving.value = false
  }
}

async function saveEdit() {
  if (editSaving.value || editCoverSaving.value || !editBookId.value) return
  const title = editTitle.value.trim()
  if (!title) {
    message.error('书名不能为空')
    return
  }
  editSaving.value = true
  try {
    const res = await window.api.library.updateMeta({
      bookId: editBookId.value,
      title,
      author: editAuthor.value.trim(),
      tags: normalizeEditTags(editTags.value),
    })
    if (res && 'ok' in res && res.ok) {
      message.success('已保存')
      editOpen.value = false
      editBookId.value = ''
      await refresh()
    } else {
      message.error('保存失败，已保留原来的信息')
    }
  } catch {
    message.error('保存失败，已保留原来的信息')
  } finally {
    editSaving.value = false
  }
}

function statusLabel(status: BookListItem['status']): string {
  if (status === 'downloading') return '下载中'
  if (status === 'ready') return '完整'
  return '部分'
}

function coverStyle(id: string): Record<string, string> {
  const hues = libraryCoverHues(id)
  return {
    '--cover-hue': String(hues.primary),
    '--cover-hue-secondary': String(hues.secondary),
  }
}

function coverImgSrc(book: BookListItem): string | null {
  // 封面走主进程的 spbf-cover 协议，只给书 id 与文件名；多传书库路径会让参数错位，封面全空。
  return libraryCoverSrc(book.id, book.coverPath)
}

function isSelectedLibraryTag(tag: string): boolean {
  const key = tag.toLowerCase()
  return selectedTags.value.some((item) => item.toLowerCase() === key)
}

/** 多选标签：点一下加入、再点移除；多个标签按「含任一」取并集。 */
function toggleLibraryTag(tag: string) {
  const key = tag.toLowerCase()
  selectedTags.value = isSelectedLibraryTag(tag)
    ? selectedTags.value.filter((item) => item.toLowerCase() !== key)
    : [...selectedTags.value, tag]
}

function focusLibrarySearch() {
  searchInputRef.value?.focus()
}

function onLibraryKeydown(e: KeyboardEvent) {
  if (!props.active) return
  if (!isLibraryFindShortcut(e)) return
  e.preventDefault()
  focusLibrarySearch()
}

/** 没有封面的书：批量补齐只跑这些，已有的书不重复花额度。 */
const missingCoverBooks = computed(() => books.value.filter((book) => !book.coverPath))

async function generateCoverFor(book: BookListItem, opts: { silent?: boolean } = {}): Promise<boolean> {
  if (hasTask(coverGenIds.value, book.id)) return false
  coverGenIds.value = [...coverGenIds.value, book.id]
  try {
    const res = await window.api.library.generateCover(book.id)
    if ('ok' in res && res.ok) {
      const target = books.value.find((item) => item.id === book.id)
      if (target) target.coverPath = res.coverPath
      return true
    }
    if (!opts.silent) message.error(('message' in res && res.message) || '生成封面失败')
    return false
  } catch {
    if (!opts.silent) message.error('生成封面失败')
    return false
  } finally {
    coverGenIds.value = coverGenIds.value.filter((id) => id !== book.id)
  }
}

/** 批量补齐：渲染层自己排队（并发 2），随时可停；不加主进程任务队列，关页即结束。 */
async function startCoverBatch(): Promise<void> {
  if (coverBatchRunning.value) {
    coverBatchCancelled = true
    return
  }
  const targets = missingCoverBooks.value
    .filter((book) => book.status !== 'downloading')
    .slice(0, COVER_BATCH_LIMIT)
  if (!targets.length) return
  coverBatchRunning.value = true
  coverBatchCancelled = false
  coverBatchTotal.value = targets.length
  coverBatchDone.value = 0
  coverBatchFailed.value = 0
  let cursor = 0
  const worker = async () => {
    while (!coverBatchCancelled && cursor < targets.length) {
      const book = targets[cursor]
      cursor += 1
      const ok = await generateCoverFor(book, { silent: true })
      if (ok) coverBatchDone.value += 1
      else coverBatchFailed.value += 1
    }
  }
  try {
    await Promise.all([worker(), worker()])
  } finally {
    const cancelled = coverBatchCancelled
    coverBatchRunning.value = false
    const done = coverBatchDone.value
    const failed = coverBatchFailed.value
    if (cancelled) message.info(`已停止：生成 ${done} 张，失败 ${failed} 张`)
    else if (failed) message.warning(`已生成 ${done} 张封面，${failed} 张失败（多为模型不支持或额度问题）`)
    else message.success(`已生成 ${done} 张封面`)
  }
}
function cardTaskLabel(book: BookListItem): string {
  if (hasTask(checkingIds.value, book.id)) return '正在检查更新…'
  if (hasTask(retryingIds.value, book.id)) return '正在重试失败章…'
  if (hasTask(exportingIds.value, book.id)) return '正在导出…'
  if (hasTask(craftPushingIds.value, book.id)) return '正在推送到 Crafty…'
  if (hasTask(activeDownloadIds.value, book.id)) return '正在下载新章节…'
  return checkMsg.value[book.id] || libraryFailureLabel(book)
}

function cardMenuOptions(book: BookListItem): DropdownOption[] {
  return libraryMenuEntries(book)
    .filter((entry) => entry !== 'gen-cover' || coverGenEnabled.value)
    .map((entry) => {
    if (entry.startsWith('divider-')) return { type: 'divider', key: entry }
    if (entry === 'gen-cover') {
      const running = hasTask(coverGenIds.value, book.id)
      return { label: running ? '正在生成封面…' : '生成 AI 封面', key: entry, disabled: running }
    }
    if (entry === 'edit') return { label: '编辑信息', key: entry }
    if (entry === 'recap') return { label: '前情提要', key: entry }
    if (entry === 'quality') return {
      label: `检查质量${qualityCounts.value[book.id] ? `（${qualityCounts.value[book.id]}）` : ''}`,
      key: entry,
      disabled: qualityLoading.value && qualityReport.value?.bookId === book.id,
    }
    if (entry === 'check-update') {
      const running = hasTask(checkingIds.value, book.id) || hasTask(activeDownloadIds.value, book.id)
      return { label: running ? '正在检查更新…' : '检查更新', key: entry, disabled: running }
    }
    if (entry === 'retry-failed') {
      const running = hasTask(retryingIds.value, book.id) || hasTask(activeDownloadIds.value, book.id)
      return { label: running ? '正在重试失败章…' : '重试失败章', key: entry, disabled: running }
    }
    if (entry === 'view-failed') return { label: '查看失败章', key: entry }
    if (entry === 'craft-push') {
      const running = hasTask(craftPushingIds.value, book.id)
      return { label: running ? '正在推送到 Crafty…' : '推送到 Crafty', key: entry, disabled: running }
    }
    if (entry === 'export-txt' || entry === 'export-epub') {
      const running = hasTask(exportingIds.value, book.id)
      const format = entry === 'export-txt' ? 'txt' : 'epub'
      return { label: running ? `正在导出 ${format}…` : `导出 ${format}`, key: entry, disabled: running }
    }
    return { label: '移入回收站', key: entry }
  })
}

function handleCardMenu(book: BookListItem, key: string | number) {
  const action = String(key) as LibraryMenuKey
  if (action === 'edit') openEdit(book)
  else if (action === 'gen-cover') void generateCoverFor(book)
  else if (action === 'recap') void openRecap(book)
  else if (action === 'quality') void checkQuality(book.id)
  else if (action === 'check-update') void handleCheckUpdate(book.id)
  else if (action === 'retry-failed') void handleRetry(book.id)
  else if (action === 'view-failed') void openFailedList(book.id, book.title)
  else if (action === 'export-txt') void handleExport(book.id, 'txt')
  else if (action === 'export-epub') void handleExport(book.id, 'epub')
  else if (action === 'craft-push') void handleCraftPush(book.id)
  else if (action === 'trash') deleteConfirmId.value = book.id
}

async function confirmDelete(bookId: string) {
  deleteConfirmId.value = null
  await handleDelete(bookId)
}

function fmtProgress(b: BookListItem): string {
  return formatLibraryProgress(b)
}

function fmtProgressTime(b: BookListItem): string {
  return formatLibraryProgressTime(b)
}

watch(
  () => props.active,
  (active) => {
    if (active) {
      void refresh()
      void refreshWebShelf()
    }
  },
)

/** 前情提要弹窗的取数序号：await 期间又开了另一本时，旧结果不能覆盖新弹窗。 */
let recapSeq = 0

async function openRecap(item: BookListItem) {
  recapBook.value = item
  recapOpen.value = true
  if (!item.progress?.chapterId) {
    recapText.value = '还没有阅读进度，打开阅读器读几章再来。'
    return
  }
  const seq = ++recapSeq
  try {
    const res = await window.api.ai.getSummaries(item.id)
    if (seq !== recapSeq) return
    recapText.value = res.ok ? (res.summaries.storySoFar?.text || '还没有前情提要。请先「生成本章摘要」，再点「刷新看到这里」。') : res.message
  } catch {
    if (seq !== recapSeq) return
    recapText.value = '读取前情提要失败，请稍后重试'
  }
}

function stopRecap() {
  if (!recapJobId.value) return
  recapStopping.value = true
  void window.api.ai.cancel(recapJobId.value)
}

function openRecapBook() {
  if (recapBook.value) emit('open-book', recapBook.value.id)
}

function openDuplicateBook(bookId: string) {
  emit('open-book', bookId)
}

function openRecentItem(item: RecentView) {
  if (item.kind === 'library') {
    if (item.bookId) emit('open-book', item.bookId)
    return
  }
  if (item.url) emit('open-web-book', item.url)
}

function continueReading() {
  const first = recentViews.value[0]
  if (first) openRecentItem(first)
}

async function refreshRecap() {
  const item = recapBook.value
  if (!item?.progress?.chapterId || aiSaveRecoveryActive.value) return
  const res = await window.api.ai.storySoFar(item.id, item.progress.chapterId)
  if (!res.ok) return message.error(res.message)
  recapStopping.value = false
  recapJobId.value = res.jobId
  recapText.value = ''
}

onMounted(() => {
  unsubOverview = window.api.bookOverview.onChanged(() => { void refresh() })
  unsubShelf = window.api.shelf.onChanged(() => { void refreshWebShelf() })
  void refreshWebShelf()
  window.addEventListener('keydown', onLibraryKeydown)
  pageRef.value?.addEventListener('scroll', onGridScroll, { passive: true })
  unsubAiChunk = window.api.ai.onChunk(({ jobId, delta }) => { if (jobId === recapJobId.value) recapText.value += delta })
  unsubAiDone = window.api.ai.onDone((event) => {
    if (event.jobId !== recapJobId.value) return
    recapJobId.value = ''
    if (recapStopping.value) {
      recapStopping.value = false
      if (recapBook.value) void openRecap(recapBook.value)
      return
    }
    recapText.value = event.ok ? event.text : `错误：${event.message}`
  })
  refresh()
  unsubProgress = window.api.download.onProgress((p: DownloadProgress) => {
    if (p.status === 'running' || p.status === 'awaitingHuman') {
      if (p.status === 'running' && p.bookId) clearBlocked(p.bookId)
      startTask(activeDownloadIds, p.bookId)
      const i = books.value.findIndex((b) => b.id === p.bookId)
      if (i < 0) {
        void refresh()
      } else {
        const cur = books.value[i]
        books.value[i] = {
          ...cur,
          status: 'downloading',
          chapterCount: p.total > 0 ? p.total : cur.chapterCount,
          readyCount: p.done,
        }
      }
    }
    if (p.status === 'error') {
      const text = p.lastError || '下载有失败章，可在书库重试'
      if (text !== lastErrorToast) {
        lastErrorToast = text
        message.warning(text)
      }
    }
    if (p.status === 'done' || p.status === 'cancelled' || p.status === 'error') {
      if (p.bookId) {
        clearBlocked(p.bookId)
        endTask(retryingIds, p.bookId)
        endTask(checkingIds, p.bookId)
        endTask(activeDownloadIds, p.bookId)
        if (failedOpen.value && failedBookId.value === p.bookId) void reloadFailedRows(p.bookId)
      }
      void refresh()
      if (p.bookId && p.qualityIssueCount !== undefined) {
        qualityCounts.value = { ...qualityCounts.value, [p.bookId]: p.qualityIssueCount }
      }
      if (qualityOpen.value && !missingBusy.value && !repairSaving.value && p.status !== 'cancelled') void checkQuality(p.bookId, false)
    }
  })
  unsubBlocked = window.api.download.onBlocked((payload) => {
    blockedByBook.value = { ...blockedByBook.value, [payload.bookId]: payload }
    message.warning(payload.message)
  })
  unsubCheckAll = window.api.download.onCheckAllProgress((p) => {
    checkAllStatus.value = `正在检查 ${p.current}/${p.total}：《${p.title}》`
  })
})

onUnmounted(() => {
  if (queryDebounceTimer) { clearTimeout(queryDebounceTimer); queryDebounceTimer = null }
  unsubOverview?.()
  unsubShelf?.()
  window.removeEventListener('keydown', onLibraryKeydown)
  pageRef.value?.removeEventListener('scroll', onGridScroll)
  unsubProgress?.()
  unsubBlocked?.()
  unsubCheckAll?.()
  unsubAiChunk?.()
  unsubAiDone?.()
})
</script>

<template>
  <div ref="pageRef" class="page library-page">
    <header class="library-header">
      <div class="library-head-copy">
        <span class="page-head-kicker">书斋 · 藏书</span>
        <div class="library-head-title">
          <h2 class="library-head-title-text">书架</h2>
          <span class="library-head-ornament" aria-hidden="true">❖</span>
        </div>
        <p class="library-subtitle">最近在读放在最前，其余按最近读过排开。</p>
      </div>
      <div class="library-header-actions">
        <span v-if="loading && books.length" class="library-refresh-status" role="status" aria-label="正在加载书库">
          <n-spin size="small" />
          正在刷新
        </span>
        <span v-if="checkAllStatus" class="checkall-status">{{ checkAllStatus }}</span>
        <n-button
          v-if="recentViews.length"
          class="shelf-action"
          type="primary"
          :title="`继续读《${recentViews[0].title}》`"
          @click="continueReading"
        >
          继续读
        </n-button>
        <n-button v-if="checkAllLoading" class="shelf-action" size="small" @click="handleCancelCheckAll">停止</n-button>
        <n-button
          v-else
          class="shelf-action"
          :disabled="!books.length"
          :title="books.length ? '逐本检查有没有新章节' : '书架还是空的，先下载或导入一本再检查更新'"
          @click="handleCheckAll"
        >
          全部检查更新
        </n-button>
        <n-button
          v-if="coverBatchRunning"
          class="shelf-action"
          size="small"
          @click="startCoverBatch"
        >
          停止生成封面（{{ coverBatchDone }}/{{ coverBatchTotal }}）
        </n-button>
        <n-popconfirm
          v-else-if="coverGenEnabled && missingCoverBooks.length"
          @positive-click="startCoverBatch"
        >
          <template #trigger>
            <n-button class="shelf-action" size="small">
              补齐 AI 封面（{{ Math.min(missingCoverBooks.length, COVER_BATCH_LIMIT) }}）
            </n-button>
          </template>
          将依次为 {{ Math.min(missingCoverBooks.length, COVER_BATCH_LIMIT) }} 本没有封面的书生成封面，
          会按张消耗 AI 额度，可随时停止。继续？
        </n-popconfirm>
        <n-button v-if="duplicateGroups.length" class="shelf-action" @click="duplicateOpen = true">可能重复 {{ duplicateGroups.length }} 组</n-button>
        <n-button class="shelf-action" @click="openStats">阅读统计</n-button>
        <n-button class="shelf-action" @click="openTrash">回收站</n-button>
        <LibraryImport @refresh="refresh" @open="id => emit('open-book', id)" />
      </div>
    </header>
    <div class="page-metrics" role="list" aria-label="书库概况">
      <div class="page-metric" role="listitem">
        <span class="page-metric-value">{{ books.length }}</span>
        <span class="page-metric-label">藏书</span>
      </div>
      <div class="page-metric" role="listitem">
        <span class="page-metric-value">{{ readingCount }}</span>
        <span class="page-metric-label">在读</span>
      </div>
      <div class="page-metric" role="listitem">
        <span class="page-metric-value">{{ webBooks.length }}</span>
        <span class="page-metric-label">网页书</span>
      </div>
      <div class="page-metric" role="listitem">
        <span class="page-metric-value">{{ libraryTags.length }}</span>
        <span class="page-metric-label">标签</span>
      </div>
    </div>
    <!-- 自动追更的结果多数时候是「暂无新章」：不值得占一张两行高的告示牌，压成一行细条。 -->
    <div v-if="autoUpdateBanner" class="auto-update-note" role="status">
      <span class="auto-update-note__tag">自动追更</span>
      <span v-if="autoUpdateAtText" class="auto-update-note__time">{{ autoUpdateAtText }}</span>
      <span class="auto-update-note__text" :title="autoUpdateSummary">{{ autoUpdateSummary }}</span>
      <button type="button" class="auto-update-note__close" aria-label="关闭这条提示" @click="dismissAutoUpdateBanner">×</button>
    </div>
    <!-- 追更收件箱：按书汇总新增、待读、异常与暂停状态。 -->
    <section v-if="updateInbox.rows.length" class="update-inbox" aria-label="追更收件箱">
      <div class="update-inbox__head">
        <span class="update-inbox__title">追更收件箱</span>
        <span v-if="updateInbox.unreadChapters" class="update-inbox__summary">
          {{ updateInbox.unreadBooks }} 本有新章，共 {{ updateInbox.unreadChapters }} 章待读
        </span>
        <span v-if="updateInbox.anomalyBooks" class="update-inbox__summary">{{ updateInbox.anomalyBooks }} 本有异常</span>
        <span v-if="updateInbox.pausedBooks" class="update-inbox__summary">
          {{ updateInbox.pausedBooks }} 本已暂停追更
        </span>
      </div>
      <div class="update-inbox__rows">
        <div v-for="row in updateInbox.rows" :key="row.book.id" class="update-inbox__row">
          <button type="button" class="update-inbox__open" @click="openInboxRow(row.book.id)">
            <span class="update-inbox__name">{{ row.book.title }}</span>
            <span v-if="row.unread" class="update-inbox__badge">＋{{ row.unread }} 章待读</span>
            <span v-if="row.anomaly" class="update-inbox__badge is-error">有异常章节</span>
            <span v-if="row.paused" class="update-inbox__badge is-muted">追更已暂停</span>
          </button>
          <n-button size="tiny" quaternary @click="toggleUpdatePaused(row.book.id)">
            {{ row.paused ? '恢复追更' : '暂停追更' }}
          </n-button>
          <n-button
            v-if="row.ignoredTitles.length"
            size="tiny"
            quaternary
            @click="restoreIgnoredTitles(row.book.id)"
          >
            恢复忽略的番外（{{ row.ignoredTitles.length }}）
          </n-button>
        </div>
      </div>
      <p class="update-inbox__hint">
        点书名继续读；暂停追更后自动与手动检查更新都会跳过该书。可在书库质检里忽略指定番外标题。
      </p>
    </section>
    <div v-if="books.length" class="lib-toolbar">
      <div class="lib-toolbar-row">
        <n-input
          ref="searchInputRef"
          v-model:value="query"
          clearable
          class="lib-search"
          placeholder="按书名、作者或标签筛选"
        />
        <n-select v-model:value="statusFilter" :options="statusOptions" style="width:120px" />
        <n-select v-model:value="sortKey" :options="sortOptions" style="width:132px" />
        <div class="lib-density" role="group" aria-label="列表密度">
          <button
            type="button"
            :class="{ active: shelfDensity === 'relaxed' }"
            :aria-pressed="shelfDensity === 'relaxed'"
            @click="shelfDensity = 'relaxed'"
          >宽松</button>
          <button
            type="button"
            :class="{ active: shelfDensity === 'compact' }"
            :aria-pressed="shelfDensity === 'compact'"
            @click="shelfDensity = 'compact'"
          >紧凑</button>
        </div>
      </div>
      <div v-if="libraryTags.length" class="lib-tag-chips" :class="{ expanded: tagsExpanded }">
        <!-- 标签一多，「更多标签」原来排在最后一个 flex 项，跟着一起被 max-height 裁掉了。
             现在标签自己滚/折，开关常驻右侧。 -->
        <div class="lib-tag-list" role="list" aria-label="按标签筛选">
        <n-tag
          v-for="tag in libraryTags"
          :key="tag"
          role="listitem"
          checkable
          size="small"
          :checked="isSelectedLibraryTag(tag)"
          :aria-pressed="isSelectedLibraryTag(tag)"
          @update:checked="toggleLibraryTag(tag)"
        >
          {{ tag }}
        </n-tag>
        </div>
        <button type="button" class="lib-tag-toggle" @click="tagsExpanded = !tagsExpanded">
          {{ tagsExpanded ? '收起标签' : '更多标签' }}
        </button>
        <button
          v-if="selectedTags.length"
          type="button"
          class="lib-tag-toggle"
          @click="selectedTags = []"
        >取消标签筛选（{{ selectedTags.length }}）</button>
      </div>
    </div>

    <div v-if="initialLoading" class="book-grid library-skeletons" role="status" aria-label="正在加载书库">
      <div v-for="index in 6" :key="index" class="book-card skeleton-card" aria-hidden="true">
        <div class="skeleton-block skeleton-cover" />
        <div class="skeleton-copy">
          <div class="skeleton-block skeleton-title" />
          <div class="skeleton-block skeleton-line" />
          <div class="skeleton-block skeleton-line short" />
        </div>
      </div>
    </div>

    <section v-else-if="loadError && !books.length" class="library-empty empty-state library-error" role="alert">
      <h3>书库暂时打不开</h3>
      <p>{{ loadError }}</p>
      <div class="empty-actions">
        <n-button type="primary" @click="refresh">重试</n-button>
      </div>
    </section>

    <section v-else-if="!libraryReadable" class="library-empty empty-state">
      <h3>书库目录读不到</h3>
      <p>书库设在这里：<code class="library-path">{{ libraryPath || '（未设置）' }}</code></p>
      <p>目录被删了、盘符掉线，或路径写错时就会这样。书不会因此消失，把路径改回去、或把盘接回来再重试即可。</p>
      <div class="empty-actions">
        <n-button type="primary" @click="refresh">重新读取</n-button>
        <n-button @click="emit('go-settings')">去设置里改路径</n-button>
      </div>
    </section>

    <section v-else-if="!books.length && !webBooks.length && !hasActiveFilter" class="library-empty empty-state">
      <svg class="empty-art" viewBox="0 0 168 96" aria-hidden="true">
        <line x1="6" y1="82" x2="162" y2="82" />
        <rect x="22" y="30" width="13" height="52" rx="2" />
        <rect x="39" y="24" width="13" height="58" rx="2" />
        <rect x="56" y="36" width="11" height="46" rx="2" transform="rotate(9 61.5 36)" />
        <rect x="88" y="28" width="13" height="54" rx="2" />
        <rect x="105" y="22" width="13" height="60" rx="2" />
        <rect x="122" y="38" width="11" height="44" rx="2" />
      </svg>
      <h3>还没有书</h3>
      <p>选择 TXT、EPUB 或文件夹，核对目录后导入书架；网页书在浏览页点「加书架」，识别出目录后会自动把整本下载进来。</p>
      <div class="empty-actions">
        <n-button type="primary" @click="emit('go-browse')">去浏览</n-button>
      </div>
    </section>

    <section v-else-if="!visibleBooks.length && !webBooks.length" class="library-empty empty-state">
      <svg class="empty-art" viewBox="0 0 168 96" aria-hidden="true">
        <line x1="6" y1="82" x2="162" y2="82" />
        <rect x="30" y="34" width="13" height="48" rx="2" />
        <rect x="47" y="28" width="13" height="54" rx="2" />
        <rect x="98" y="28" width="13" height="54" rx="2" />
        <rect x="115" y="34" width="13" height="48" rx="2" />
        <path d="M78 32l14 14M92 32l-14 14" />
      </svg>
      <h3>没有匹配的书</h3>
    </section>

    <template v-else>
      <p v-if="loadError" class="library-inline-error" role="alert">{{ loadError }}</p>
      <section v-if="recentViews.length && !hasActiveFilter" class="shelf-recent">
        <div class="shelf-recent-head">
          <span class="shelf-kicker">最近在读</span>
          <span class="shelf-recent-count">{{ recentViews.length }} 本</span>
          <div class="shelf-recent-arrows">
            <button type="button" aria-label="向左滚动最近在读" title="向左" @click="scrollRecent(-1)">‹</button>
            <button type="button" aria-label="向右滚动最近在读" title="向右" @click="scrollRecent(1)">›</button>
          </div>
        </div>
        <div ref="recentRow" class="shelf-recent-row" role="list" aria-label="最近在读" @wheel="onRecentWheel">
          <button
            v-for="(item, index) in recentViews"
            :key="item.key"
            type="button"
            role="listitem"
            class="shelf-recent-card"
            :class="{ 'is-latest': index === 0 }"
            :style="coverStyle(item.key)"
            :title="`继续读《${item.title}》`"
            @click="openRecentItem(item)"
          >
            <div class="book-cover" :style="coverStyle(item.key)" aria-hidden="true">
              <img v-if="item.coverSrc" class="book-cover-img" :src="item.coverSrc" alt="" />
              <span v-else class="book-cover-fallback">{{ libraryCoverText(item.title) }}</span>
            </div>
            <div class="shelf-recent-copy">
              <div class="shelf-kicker">{{ item.kicker }}</div>
              <div class="book-title" :title="item.title">{{ item.title }}</div>
              <div class="book-author" :title="item.author">{{ item.author }}</div>
              <div class="book-progress">{{ item.progress }}</div>
              <div v-if="item.time" class="book-progress-time">{{ item.time }}</div>
            </div>
          </button>
        </div>
      </section>
      <div v-if="gridBooks.length" class="lib-list-head">
        <span class="lib-count">
          {{ recentViews.length && !hasActiveFilter ? `其余 ${gridBooks.length} 本` : `${gridBooks.length} 本书` }}
        </span>
      </div>
      <div
        v-if="gridBooks.length"
        class="book-grid"
        :class="{ 'book-grid-large': virtualizeBooks, 'book-grid-compact': shelfDensity === 'compact' }"
      >
      <article
        v-for="b in renderedGridBooks"
        :key="b.id"
        class="book-card"
        :class="{ 'is-reading': Boolean(shelfProgress(b)) }"
      >
        <button class="book-open-area" type="button" :aria-label="`打开《${b.title}》`" @click="emit('open-book', b.id)">
          <div class="book-cover" :style="coverStyle(b.id)" aria-hidden="true">
            <!-- 大书库里封面不少：屏外延迟加载，解码放到主线程外，滚动时少卡顿。 -->
            <img
              v-if="b.coverPath"
              class="book-cover-img"
              :src="coverImgSrc(b) || undefined"
              loading="lazy"
              decoding="async"
              alt=""
            />
            <span v-else class="book-cover-fallback">{{ libraryCoverText(b.title) }}</span>
            <i v-if="shelfProgress(b)" class="cover-progress" :style="{ width: `${shelfProgress(b)}%` }" />
            <span class="cover-status" :class="`is-${b.status}`">{{ statusLabel(b.status) }}</span>
            <span class="cover-hint" aria-hidden="true">{{ shelfProgress(b) ? '继续阅读' : '开始阅读' }}<i>›</i></span>
          </div>
          <div class="book-copy">
            <div class="book-title" :title="b.title">{{ b.title }}</div>
            <div v-if="b.author" class="book-author" :title="b.author">{{ b.author }}</div>
            <div class="book-meta">
              <span class="seal" :class="b.importType === 'download' ? '' : 'tone-muted'">
                {{ b.importType === 'download' ? '下载' : b.importType === 'txt' ? 'TXT' : 'EPUB' }}
              </span>
              <span class="book-progress" :title="fmtProgress(b)">{{ fmtProgress(b) }}</span>
            </div>
            <div
              v-if="libraryUnlockedNote(b)"
              class="book-progress book-note"
              :title="libraryUnlockedNote(b)"
            >
              {{ libraryUnlockedNote(b) }}
            </div>
            <!-- 读过的书给一条细进度条：把「第几章」这件主信息变成一眼看得见的长度。 -->
            <div
              v-if="shelfProgress(b)"
              class="book-progress-bar"
              role="img"
              :aria-label="`阅读进度 ${shelfProgress(b)}%`"
            >
              <i :style="{ width: `${shelfProgress(b)}%` }" />
            </div>
            <!-- 没读过时 fmtProgress 已经说了「还没开始读」，不再补一行「未读」。 -->
            <div v-if="b.progress" class="book-progress-time" :title="fmtProgressTime(b)">{{ fmtProgressTime(b) }}</div>
            <div
              v-if="cardTaskLabel(b)"
              class="check-msg"
              :class="{ error: checkErr[b.id] }"
              :title="cardTaskLabel(b)"
            >
              {{ cardTaskLabel(b) }}
            </div>
          </div>
        </button>
        <!-- 书库发起的下载（检查更新/重试失败章）以前在书库页没有取消入口，
             只能靠侧栏那个「取消全部」。这里按书给一个。卡在墙上时走下面的横幅，不重复。 -->
        <n-button
          v-if="hasTask(activeDownloadIds, b.id) && !blockedByBook[b.id]"
          size="tiny"
          quaternary
          type="error"
          class="book-cancel-download"
          @click="handleCancelDownload(b.id)"
        >取消下载</n-button>
        <div v-if="blockedByBook[b.id]" class="book-blocked" role="alert">
          <p class="book-blocked-reason">{{ blockedByBook[b.id].message }}</p>
          <p class="book-blocked-chapter">卡住的那一章：{{ blockedByBook[b.id].chapterTitle }}</p>
          <n-space size="small">
            <n-button size="tiny" :loading="hasTask(unblockingIds, b.id)" @click="handleOpenUnblock(b.id)">
              去浏览这一章
            </n-button>
            <n-button size="tiny" type="primary" @click="handleResumeUnblock(b.id)">我已处理好，继续下载</n-button>
            <n-button size="tiny" quaternary type="error" @click="handleCancelDownload(b.id)">取消这次下载</n-button>
          </n-space>
        </div>
        <div v-if="b.overview?.text || b.overview?.message" class="book-overview">
          <button
            v-if="b.overview?.text"
            class="book-overview-toggle"
            type="button"
            aria-haspopup="dialog"
            @click="openOverview(b.id)"
          >查看全书概览 <span>含剧透</span></button>
          <div v-else class="book-overview-heading">全书概览 <span>含剧透</span></div>
          <p v-if="b.overview?.message" class="book-overview-status" role="status">{{ b.overview.message }}</p>
          <n-button v-if="b.overview?.status === 'failed'" size="tiny" @click="retryOverview(b.id)">重试概览</n-button>
        </div>
        <n-dropdown
          trigger="click"
          :options="cardMenuOptions(b)"
          @select="(key: string | number) => handleCardMenu(b, key)"
        >
          <n-button class="card-more" size="small" quaternary :aria-label="`更多操作：《${b.title}》`">
            ⋯
          </n-button>
        </n-dropdown>
      </article>
        <button
          v-if="gridRemaining"
          type="button"
          class="book-grid-more"
          @click="growGridWindow"
        >
          继续下滑，还有 {{ gridRemaining }} 本
        </button>
      </div>
      <section v-if="webBooks.length" class="web-shelf">
        <div class="web-shelf-head">
          <h3>
            网页书架
            <span class="web-shelf-count">{{ webBooks.length }}</span>
          </h3>
          <div class="web-shelf-actions">
            <n-button size="small" :loading="webRefreshing" @click="refreshAllWebBooks">全部刷新目录</n-button>
            <n-button size="small" tertiary @click="emit('go-browse')">继续添加</n-button>
          </div>
        </div>
        <p class="web-shelf-hint">网页书不占本机空间，读的是站点上的正文；进度与目录存在本机，随时接着读。</p>
        <div class="web-shelf-grid">
          <div
            v-for="book in webBooks"
            :key="book.id"
            class="web-shelf-card"
          >
            <button class="web-shelf-open" type="button" :title="`继续读《${book.title}》`" @click="continueWebBook(book)">
              <div class="book-cover" :style="coverStyle(book.id)" aria-hidden="true">
                <img v-if="book.coverUrl" class="book-cover-img" :src="book.coverUrl" loading="lazy" decoding="async" alt="" />
                <span v-else class="book-cover-fallback">{{ libraryCoverText(book.title) }}</span>
                <i v-if="webProgress(book)" class="cover-progress" :style="{ width: `${webProgress(book)}%` }" />
                <em v-if="book.addedChapters > 0" class="web-update-badge">＋{{ book.addedChapters }} 章</em>
                <span class="cover-hint" aria-hidden="true">继续阅读<i>›</i></span>
              </div>
              <div class="book-title" :title="book.title">{{ book.title }}</div>
              <div class="book-author" :title="book.host">{{ book.author || book.host }}</div>
              <div v-if="book.description" class="book-intro" :title="book.description">{{ book.description }}</div>
              <div class="book-progress" :title="webProgressLabel(book)">{{ webProgressLabel(book) }}</div>
              <div class="book-progress-time">{{ webChapterCountLabel(book) }}</div>
            </button>
            <div class="web-shelf-tools">
              <n-button
                size="tiny"
                quaternary
                :loading="webBusyId === book.id"
                @click="refreshWebBook(book)"
              >
                刷新目录
              </n-button>
              <n-popconfirm @positive-click="removeWebBook(book)">
                <template #trigger>
                  <n-button size="tiny" quaternary type="error">移除</n-button>
                </template>
                把《{{ book.title }}》从网页书架移除？不会删除任何本地文件。
              </n-popconfirm>
            </div>
          </div>
        </div>
      </section>
    </template>
    <n-modal
      :show="editOpen"
      preset="card"
      title="编辑信息"
      style="width:440px"
      :mask-closable="!editSaving && !editCoverSaving"
      :closable="!editSaving && !editCoverSaving"
      @update:show="onEditShow"
    >
      <n-form label-placement="top">
        <n-form-item label="书名">
          <n-input v-model:value="editTitle" :disabled="editSaving || editCoverSaving" />
        </n-form-item>
        <n-form-item label="作者">
          <n-input v-model:value="editAuthor" :disabled="editSaving || editCoverSaving" />
        </n-form-item>
        <n-form-item label="标签">
          <n-dynamic-tags
            :value="editTags"
            :disabled="editSaving || editCoverSaving"
            :input-props="{ onKeydown: onTagInputKeydown }"
            @update:value="onEditTagsUpdate"
          />
        </n-form-item>
        <n-form-item>
          <n-button :disabled="editSaving || editCoverSaving" :loading="editCoverSaving" @click="pickCover">选择封面</n-button>
        </n-form-item>
      </n-form>
      <template #footer>
        <n-space justify="end">
          <n-button :disabled="editSaving || editCoverSaving" @click="closeEdit">取消</n-button>
          <n-button type="primary" :loading="editSaving" :disabled="editCoverSaving" @click="saveEdit">保存</n-button>
        </n-space>
      </template>
    </n-modal>

    <n-modal v-model:show="qualityOpen" preset="card" :title="`质量检查 · ${qualityBookTitle}`" style="width:min(720px, 92vw)">
      <n-space v-if="qualityReport && qualityDownload" align="center">
        <n-button :loading="qualityLoading" :disabled="missingBusy" @click="checkQuality(qualityReport.bookId, true, true)">核对在线目录</n-button>
        <n-button v-if="repairable.length" :disabled="qualityLoading" :loading="missingBusy" @click="fillMissing">只补缺失和失败章（{{ repairable.length }}）</n-button>
        <span v-if="missingBusy">关闭面板后停止补后续章节</span>
      </n-space>
      <section v-if="qualityReport?.catalog" class="quality-catalog">
        <p>在线 {{ qualityReport.catalog.total }} 章 · 待补 {{ qualityReport.catalog.missing.length }} 章 · 仅本地 {{ qualityReport.catalog.localOnly.length }} 章</p>
        <details v-if="qualityReport.catalog.missing.length">
          <summary>查看待补目录</summary>
          <div v-for="row in qualityReport.catalog.missing" :key="row.url">第 {{ row.index }} 章 · {{ row.title }}</div>
        </details>
        <details v-if="qualityReport.catalog.localOnly.length">
          <summary>查看仅本地章节（会保留）</summary>
          <div v-for="(title,i) in qualityReport.catalog.localOnly" :key="i">{{ title }}</div>
        </details>
        <n-button v-if="qualityReport.catalog.missing.length" type="primary" :disabled="missingBusy || qualityLoading" @click="handleCheckUpdate(qualityReport.bookId)">检查更新并补章</n-button>
      </section>
      <section v-if="qualityDownload && qualityReport?.catalog?.localOnly?.length" class="quality-catalog">
        <p>仅本地章节（在线目录已没有，可标记为忽略番外，后续追更不再提示）：</p>
        <div v-for="title in qualityReport.catalog.localOnly" :key="title" class="fail-row">
          <span>{{ title }}</span>
          <n-button
            size="tiny"
            :disabled="qualityIgnored.includes(title)"
            @click="ignoreCatalogTitle(title)"
          >{{ qualityIgnored.includes(title) ? '已忽略' : '忽略此章' }}</n-button>
        </div>
      </section>
      <p>本地已检查 {{ qualityReport?.checked || 0 }} 章正文。请核对以下问题后再修复。</p>
      <n-empty v-if="!qualityReport?.issues.length" description="没有发现疑似问题" />
      <div v-else class="fail-list" style="max-height:55vh;overflow:auto">
        <div v-for="(issue, index) in qualityReport.issues" :key="`${issue.chapterId}-${issue.kind}-${index}`" class="fail-row">
          <div><div class="fail-title">第 {{ issue.chapterIndex }} 章 · {{ issue.chapterTitle }}</div><div class="fail-reason">{{ issue.reason }}</div></div>
          <n-button size="small" :disabled="missingBusy || qualityLoading" @click="openRepair(issue)">{{ issue.kind === 'changedUrl' ? '对比' : '修复' }}</n-button>
        </div>
      </div>
    </n-modal>
    <n-modal v-model:show="repairOpen" preset="card" :title="`修复章节 · ${repairIssue?.chapterTitle || ''}`" style="width:min(760px, 92vw)">
      <n-space vertical>
        <template v-if="qualityDownload">
          <p v-if="originalUrl && repairUrl !== originalUrl" style="overflow-wrap:anywhere">本地原链接 · {{ originalUrl }}</p>
          <label>候选章节链接</label>
          <n-input v-model:value="repairUrl" :disabled="repairSaving" placeholder="https://…" />
          <n-button :disabled="repairSaving || !repairUrl" :loading="repairSaving" @click="redownloadRepairChapter()">预览链接正文</n-button>
          <template v-if="repairPreview">
            <label>在线正文 · 核对下方本地原文后再替换</label>
            <n-input :value="repairPreview.body" type="textarea" :rows="7" readonly />
            <n-space>
              <n-button :disabled="repairSaving" @click="repairPreview = null">保留本地正文</n-button>
              <n-button type="warning" :loading="repairSaving" @click="redownloadRepairChapter(true)">确认替换本章</n-button>
            </n-space>
          </template>
        </template>
        <label>纯文本正文</label>
        <n-input v-model:value="repairBody" type="textarea" :readonly="!!repairPreview" :rows="repairPreview ? 7 : 12" />
        <template v-if="repairIssue?.kind === 'suspectedAd' && repairBody.replace(/\s+/g, '').length >= 500">
          <n-button :loading="qualityCleanLoading" @click="previewQualityClean(false)">AI 清正文预览</n-button>
          <p v-if="qualityCleanConfirmation">{{ qualityCleanConfirmation }} <n-button size="tiny" @click="previewQualityClean(true)">确认生成</n-button></p>
          <template v-if="qualityCleanPreview">
            <label>清理结果预览 · 请逐段对比原文，确认没有删掉剧情</label>
            <n-input :value="qualityCleanPreview" type="textarea" :rows="12" readonly />
            <n-button type="primary" :disabled="repairSaving" @click="applyQualityClean">应用预览结果</n-button>
          </template>
        </template>
        <p v-else-if="repairIssue && ['suspectedWall', 'unlockedBody', 'duplicateBody', 'duplicateUrl', 'truncated', 'short'].includes(repairIssue.kind)">此类问题请核对、重新提取或手动修复；AI 不补写缺失剧情。</p>
        <n-space justify="end">
          <n-button v-if="repairCanUndo" :disabled="repairSaving" @click="undoRepairBody">恢复原始正文</n-button>
          <n-button v-if="!repairPreview" type="primary" :disabled="!repairBody.trim()" :loading="repairSaving" @click="saveRepairBody">保存正文</n-button>
        </n-space>
      </n-space>
    </n-modal>
    <n-modal
      :show="Boolean(overviewBook?.overview?.text)"
      preset="card"
      :title="`全书概览 · ${overviewBook?.title || ''}`"
      style="width:min(640px, 92vw)"
      @update:show="(open: boolean) => { if (!open) overviewBookId = null }"
    >
      <p class="book-overview-heading">全书概览 <span>含剧透</span></p>
      <p class="book-overview-dialog-text">{{ overviewBook?.overview?.text }}</p>
    </n-modal>
    <n-modal
      :show="Boolean(deleteConfirmBook)"
      preset="dialog"
      type="warning"
      title="移入回收站"
      positive-text="移入回收站"
      negative-text="取消"
      @update:show="(show: boolean) => { if (!show) deleteConfirmId = null }"
      @positive-click="deleteConfirmId && confirmDelete(deleteConfirmId)"
    >
      把《{{ deleteConfirmBook?.title }}》移入回收站？之后可在回收站还原。
    </n-modal>
    <n-drawer v-model:show="recapOpen" placement="right" :width="420">
      <n-drawer-content title="前情提要" closable>
        <div class="ai-result">{{ recapText }}</div>
        <template #footer>
          <n-space>
            <n-button v-if="recapJobId" type="warning" @click="stopRecap">停止</n-button>
            <n-button v-else :disabled="!recapBook?.progress?.chapterId || aiSaveRecoveryActive" type="primary" @click="refreshRecap">刷新看到这里</n-button>
            <n-button v-if="!recapBook?.progress?.chapterId" @click="openRecapBook">打开该书</n-button>
          </n-space>
        </template>
      </n-drawer-content>
    </n-drawer>
    <n-modal v-model:show="failedOpen" preset="card" :title="`失败章 · ${failedTitle}`" style="width:480px">
      <n-empty v-if="!failedRows.length" description="没有失败章节" />
      <p v-if="failedGroups.length > 1" class="fail-summary">
        <span v-for="group in failedGroups" :key="group.code || 'none'">{{ group.label }} {{ group.count }} 章</span>
      </p>
      <div v-if="failedRows.length" class="fail-list">
        <div v-for="ch in failedRows" :key="ch.id" class="fail-row">
          <div>
            <div class="fail-title">{{ formatChapterOrdinal(ch.id, ch.index) }} {{ ch.title }}</div>
            <div class="fail-reason">{{ failLabel(ch) }}</div>
          </div>
          <n-button v-if="ch.url" size="tiny" @click="emit('go-browse', ch.url)">打开这一章</n-button>
        </div>
      </div>
      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="emit('go-browse')">去浏览页</n-button>
          <n-button
            size="small"
            type="warning"
            :loading="hasTask(retryingIds, failedBookId)"
            :disabled="hasTask(activeDownloadIds, failedBookId)"
            @click="handleRetry(failedBookId)"
          >
            只补失败章
          </n-button>
        </n-space>
      </template>
    </n-modal>

    <n-modal v-model:show="duplicateOpen" preset="card" title="可能重复的书" style="width:520px">
      <div class="fail-list">
        <div v-for="group in duplicateGroups" :key="group.key" class="dup-group">
          <div class="fail-title">{{ group.title }}{{ group.author ? ` · ${group.author}` : '' }}</div>
          <div v-for="book in group.books" :key="book.id" class="fail-row dup-row">
            <div>
              <div class="fail-title">{{ book.title }}{{ book.author ? ` · ${book.author}` : '' }}</div>
            </div>
            <n-button size="tiny" @click="openDuplicateBook(book.id)">打开</n-button>
          </div>
        </div>
      </div>
      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="duplicateOpen = false">关闭</n-button>
        </n-space>
      </template>
    </n-modal>

    <n-modal v-model:show="trashOpen" preset="card" title="回收站" style="width:520px">
      <n-empty v-if="!trashItems.length && !trashLoading" description="回收站是空的" />
      <div v-else class="fail-list">
        <div v-for="t in trashItems" :key="t.name" class="fail-row">
          <div>
            <div class="fail-title">《{{ t.title }}》{{ t.author ? ` · ${t.author}` : '' }}（{{ t.chapterCount }} 章）</div>
            <div class="fail-reason">
              删除于 {{ fmtTrashedAt(t.trashedAt) }}<template v-if="t.sizeBytes"> · 占用 {{ fmtBytes(t.sizeBytes) }}</template>
            </div>
          </div>
          <n-space>
            <n-button size="tiny" @click="handleRestore(t.name)">还原</n-button>
            <n-popconfirm @positive-click="handlePurge(t.name)">
              <template #trigger>
                <n-button size="tiny" type="error" quaternary>彻底清除</n-button>
              </template>
              彻底删除《{{ t.title }}》？此操作不可撤销。
            </n-popconfirm>
          </n-space>
        </div>
      </div>
      <template #footer>
        <div class="trash-footer">
          <span v-if="trashItems.length" class="fail-reason">
            共占用 {{ fmtBytes(trashTotalBytes) }}；超过 30 天的条目会在下次启动时自动清理
          </span>
          <n-space justify="end">
            <n-popconfirm v-if="trashItems.length" @positive-click="handlePurge()">
              <template #trigger>
                <n-button size="small" type="error">清空回收站</n-button>
              </template>
              彻底删除回收站里的全部 {{ trashItems.length }} 本？此操作不可撤销。
            </n-popconfirm>
            <n-button size="small" @click="trashOpen = false">关闭</n-button>
          </n-space>
        </div>
      </template>
    </n-modal>

    <n-modal v-model:show="statsOpen" preset="card" title="阅读统计" style="width:560px">
      <div v-if="statsLoading" class="stats-loading">正在统计…</div>
      <template v-else-if="statsView">
        <div class="stats-summary">
          <div class="stats-metric">
            <strong>{{ statsView.streak }}</strong>
            <span>连续阅读天数</span>
          </div>
          <div class="stats-metric">
            <strong>{{ fmtDuration(statsView.totalSeconds) }}</strong>
            <span>累计阅读时长</span>
          </div>
          <div class="stats-metric">
            <strong>{{ fmtChars(statsView.totalChars) }}</strong>
            <span>累计阅读字数</span>
          </div>
        </div>
        <n-empty v-if="!statsView.days.length" description="还没有阅读记录，去读几章吧" />
        <template v-else>
          <div class="stats-chart" role="img" aria-label="最近 30 天每日阅读时长">
            <div
              v-for="day in statsView.days"
              :key="day.date"
              class="stats-bar"
              :title="`${day.date}：${fmtDuration(day.seconds)}，${fmtChars(day.chars)}`"
            >
              <i :style="{ height: `${Math.round((day.seconds / statsMaxSeconds) * 100)}%` }" />
            </div>
          </div>
          <div class="stats-hint">最近 {{ statsView.days.length }} 天每日阅读时长（悬停看当天详情）</div>
        </template>
      </template>
      <n-empty v-else description="读取阅读统计失败" />
      <template #footer>
        <n-space justify="end">
          <n-button size="small" @click="statsOpen = false">关闭</n-button>
        </n-space>
      </template>
    </n-modal>
  </div>
</template>

<style scoped>
.update-inbox {
  margin: 12px 0 4px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
}

.update-inbox__head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 10px;
}

.update-inbox__title {
  font-weight: 600;
}

.update-inbox__summary {
  color: var(--text-secondary);
  font-size: 12px;
}

.update-inbox__rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.update-inbox__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.update-inbox__open {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
}

.update-inbox__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-inbox__badge {
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--focus) 12%, transparent);
  color: var(--focus);
  font-size: 11px;
  white-space: nowrap;
}

.update-inbox__badge.is-error {
  background: color-mix(in srgb, var(--error) 12%, transparent);
  color: var(--error);
}

.update-inbox__badge.is-muted {
  background: var(--surface-2);
  color: var(--text-muted);
}

.update-inbox__hint {
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.quality-catalog {
  max-height: 25vh;
  overflow: auto;
  margin-top: 12px;
  padding: 12px 16px;
  background: var(--panel-soft);
  border-radius: 8px;
}
.quality-catalog summary { cursor: pointer; }
.quality-catalog details { margin: 8px 0; }
.quality-catalog p { margin: 0 0 8px; }

/* ============================================================
   书库 · 设计语言（竖排书封 · 书斋）
   —— 纸面画布、发丝线、衬线书名、橄榄绿印章、装帧感封面。
   共享骨架类（page-head / page-metrics / seal / empty-state /
   skeleton-block）在 styles.css；这里只写书库自己的形状。
   ============================================================ */

/* ---- 画布：纸面 + 顶部氛围光 + 背景水印 ---- */
.library-page {
  position: relative;
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
  overflow: auto;
  padding: var(--space-8) clamp(24px, 3vw, 48px) 72px;
  color: var(--text-primary);
  background:
    radial-gradient(1100px 420px at 88% -8%, color-mix(in srgb, var(--focus) 5%, transparent), transparent 68%),
    var(--app-bg);
}

/* 水印垫在最底，其余内容整体抬到它上面 */
.library-page > :not(.library-watermark) {
  position: relative;
  z-index: 1;
}

/* 「藏」字水印：书斋气，淡到只当纹理 */
.library-watermark {
  position: absolute;
  z-index: 0;
  top: 6px;
  right: clamp(16px, 4vw, 56px);
  color: color-mix(in srgb, var(--focus) 6%, transparent);
  font-family: var(--font-serif);
  font-size: clamp(160px, 18vw, 260px);
  font-weight: 700;
  line-height: 1;
  pointer-events: none;
  user-select: none;
}

/* ---- 页头（masthead）：kicker 小签 + 衬线大标题 + 双细线收底 ---- */
.library-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-6);
  margin-bottom: var(--space-5);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--border);
}

/* 书籍版式里的双细线：粗细两条线收住页头 */
.library-header::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -4px;
  height: 1px;
  background: color-mix(in srgb, var(--border) 55%, transparent);
}

.library-head-copy {
  min-width: 0;
}

.library-head-copy .page-head-kicker {
  color: var(--focus);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.22em;
}

.library-head-copy .page-head-kicker::before {
  content: '';
  display: inline-block;
  width: 22px;
  height: 1px;
  margin-right: 8px;
  vertical-align: 3px;
  background: color-mix(in srgb, var(--focus) 55%, transparent);
}

.library-head-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-top: 6px;
}

.library-head-title-text {
  margin: 0;
  color: var(--text-primary);
  font-family: var(--font-serif);
  font-size: 32px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.1em;
}

.library-head-ornament {
  color: var(--focus);
  font-size: 15px;
  letter-spacing: 0.3em;
  transform: translateY(-2px);
}

.library-subtitle {
  margin: 6px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.library-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}

.library-refresh-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
}

.checkall-status {
  max-width: 320px;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 页头一排按钮都是同一种描边样式 = 没有主次。只留「继续读」实心，其余退成低调描边。 */
.shelf-action:not(.n-button--primary-type) {
  --n-text-color: var(--text-secondary);
  --n-text-color-hover: var(--text);
  --n-border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  --n-border-hover: 1px solid color-mix(in srgb, currentColor 32%, transparent);
  --n-color: transparent;
  --n-color-hover: color-mix(in srgb, currentColor 6%, transparent);
}

/* ---- 页头下的统计条：一排发丝线分隔的小数字 ---- */
.library-page .page-metrics {
  margin-bottom: var(--space-6);
  padding: var(--space-3) var(--space-4);
  border-block: 1px solid var(--border);
  background: transparent;
}

.library-page .page-metric-value {
  font-family: var(--font-display);
  font-size: 20px;
}

.library-page .page-metric-label {
  letter-spacing: 0.14em;
}

/* ---- 自动追更：一行细条，不再往下推整页内容 ---- */
.auto-update-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 var(--space-4);
  padding: 5px 2px;
  border-bottom: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 12px;
}

.auto-update-note__tag {
  flex: 0 0 auto;
  padding: 0 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--focus) 12%, transparent);
  color: var(--focus);
  font-size: 11px;
  font-weight: 650;
}

.auto-update-note__time {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}

.auto-update-note__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auto-update-note__close {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.auto-update-note__close:hover {
  color: var(--text);
  background: var(--surface-2);
}

/* ---- 工具栏：纸面面板，搜索 + 状态 + 排序 + 密度 + 标签 ---- */
.lib-toolbar {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-bottom: var(--space-6);
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
  box-shadow: var(--shadow-card);
}

.lib-toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.lib-search {
  flex: 1 1 260px;
  max-width: 420px;
}

/* 密度切换：一条轻量的分段控件 */
.lib-density {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
}

.lib-density button {
  min-width: 52px;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background var(--motion-duration) var(--motion-easing), color var(--motion-duration) var(--motion-easing);
}

.lib-density button.active {
  background: var(--surface-1);
  color: var(--text-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(13, 15, 12, 0.08);
}

.lib-density button:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

/* 标签是筛选器不是内容：浅色容器 + 默认只露一行 */
.lib-tag-chips {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: 8px 0 0;
  border-top: 1px solid var(--border);
}

.lib-tag-list {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 30px;
  overflow: hidden;
}

.lib-tag-chips.expanded .lib-tag-list {
  max-height: none;
}

.lib-tag-toggle {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--focus);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.lib-tag-toggle:hover {
  background: color-mix(in srgb, var(--focus) 10%, transparent);
}

.lib-tag-toggle:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

/* ---- 最近在读：横向书立排 ---- */
.shelf-recent {
  margin-bottom: var(--space-6);
}

.shelf-recent-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}

.shelf-kicker {
  color: var(--focus);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.18em;
}

.shelf-recent-count,
.web-shelf-count {
  min-width: 22px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.shelf-recent-arrows {
  display: flex;
  gap: 6px;
  margin-left: auto;
}

.shelf-recent-arrows button {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  transition: color var(--motion-duration) var(--motion-easing), border-color var(--motion-duration) var(--motion-easing), background var(--motion-duration) var(--motion-easing);
}

.shelf-recent-arrows button:hover {
  color: var(--text-primary);
  border-color: var(--hover-line);
  background: var(--surface-2);
}

.shelf-recent-row {
  display: flex;
  gap: 12px;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 2px 2px 8px;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
}

.shelf-recent-row::-webkit-scrollbar {
  display: none;
}

.shelf-recent-card {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 300px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
  box-shadow: var(--shadow-card);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  scroll-snap-align: start;
  transition: border-color var(--motion-duration) var(--motion-easing), box-shadow var(--motion-duration) var(--motion-easing), transform var(--motion-duration) var(--motion-easing);
}

.shelf-recent-card:hover {
  border-color: var(--card-hover-border);
  box-shadow: var(--card-hover-shadow);
  transform: translateY(-2px);
}

/* 最新读的那本给一条橄榄绿竖线：一眼看出「从这里接着读」 */
.shelf-recent-card.is-latest::before {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 3px;
  border-radius: var(--radius-card) 0 0 var(--radius-card);
  background: linear-gradient(to bottom, var(--focus), color-mix(in srgb, var(--focus) 55%, transparent));
}

.shelf-recent-card .book-cover {
  width: 72px;
  height: 100px;
  flex: 0 0 auto;
  font-size: 16px;
}

.shelf-recent-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.shelf-recent-copy .book-title {
  font-size: 14.5px;
}

.shelf-recent-copy .book-author {
  font-size: 12px;
}

.shelf-recent-copy .book-progress {
  margin-top: 2px;
}

.shelf-recent-copy .book-progress-time {
  font-size: 11.5px;
}

/* ---- 列表头：还剩多少本 ---- */
.lib-list-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: var(--space-5) 0 12px;
}

.lib-count {
  color: var(--text-muted);
  font-size: 12.5px;
  letter-spacing: 0.04em;
}

/* ---- 书架网格：竖排书封，封面朝前 ---- */
.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 18px;
  margin-bottom: var(--space-4);
}

/* 紧凑档：窄卡、小间距，一屏多放几本 */
.book-grid-compact {
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 12px;
}

/* 书多时跳过屏外卡片的布局与绘制 */
.book-grid-more {
  grid-column: 1 / -1;
  width: 100%;
  padding: var(--space-3) var(--space-4);
  border: 1px dashed var(--border);
  border-radius: var(--radius-card);
  color: var(--text-secondary);
  background: transparent;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.book-grid-more:hover {
  border-color: var(--card-hover-border);
  color: var(--text-primary);
}

.book-grid-large .book-card {
  content-visibility: auto;
  contain-intrinsic-size: auto 300px;
}

/* ---- 书卡：竖排装帧卡，封面在上、信息在下 ---- */
.book-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 10px 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
  box-shadow: var(--shadow-card);
  transition: transform var(--motion-duration) var(--motion-easing), border-color var(--motion-duration) var(--motion-easing), box-shadow var(--motion-duration) var(--motion-easing);
}

.book-card:hover {
  border-color: var(--card-hover-border);
  box-shadow: var(--card-hover-shadow);
  transform: translateY(-3px);
}

/* 在读的书给一层极淡的橄榄绿晕：和「继续读」呼应 */
.book-card.is-reading {
  background: linear-gradient(180deg, color-mix(in srgb, var(--focus) 4%, var(--surface-1)), var(--surface-1) 42%);
}

.book-open-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.book-open-area:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
  border-radius: var(--radius-card);
}

.book-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 0 2px 2px;
}

/* ---- 封面：三层叠出布面书封，书脊一道高光 ---- */
.book-cover {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 5 / 7;
  overflow: hidden;
  border-radius: 4px 10px 10px 4px;
  color: #f7f3e8;
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-shadow: 0 1px 2px rgba(47, 42, 36, 0.35);
  /* 书脊一道高光、左上角一点织物反光、底下才是色相渐变 */
  background:
    linear-gradient(90deg, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0) 9%, rgba(0, 0, 0, 0) 91%, rgba(0, 0, 0, 0.14)),
    radial-gradient(130% 140% at 18% 0%, rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0) 58%),
    linear-gradient(
      160deg,
      hsl(calc(var(--cover-hue) * 1deg) 28% 32%),
      hsl(calc(var(--cover-hue-secondary) * 1deg) 24% 22%)
    );
  box-shadow: 0 1px 2px rgba(13, 15, 12, 0.18), 0 10px 24px -14px rgba(13, 15, 12, 0.45);
}

.book-cover-img {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 有真封面时不再画布纹和书脊 */
.book-cover:has(.book-cover-img)::before,
.book-cover:has(.book-cover-img)::after {
  display: none;
}

/* 书脊：左缘一道窄条，像精装书的订口 */
.book-cover::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 7px;
  border-right: 1px solid rgba(247, 243, 232, 0.28);
  z-index: 2;
  pointer-events: none;
}

/* 内框：一圈 1px 的装帧细线，让色块封面不再像纯色块 */
.book-cover::after {
  content: '';
  position: absolute;
  inset: 5px;
  border: 1px solid rgba(247, 243, 232, 0.22);
  border-radius: 4px;
  z-index: 2;
  pointer-events: none;
}

/* 没有封面图：书名首字做「题签」 */
.book-cover-fallback {
  position: relative;
  z-index: 1;
  display: -webkit-box;
  overflow: hidden;
  max-width: 76%;
  text-align: center;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

:global(body[data-skin='light']) .book-cover {
  color: hsl(calc(var(--cover-hue) * 1deg) 22% 20%);
  text-shadow: none;
  background:
    linear-gradient(90deg, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0) 9%, rgba(0, 0, 0, 0) 91%, rgba(0, 0, 0, 0.06)),
    radial-gradient(130% 140% at 18% 0%, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0) 58%),
    linear-gradient(
      160deg,
      hsl(calc(var(--cover-hue) * 1deg) 24% 88%),
      hsl(calc(var(--cover-hue-secondary) * 1deg) 22% 78%)
    );
}

/* 封面底缘的阅读进度：3px 细线，橄榄绿 */
.cover-progress {
  position: absolute;
  z-index: 3;
  left: 0;
  bottom: 0;
  height: 3px;
  background: var(--focus);
}

/* 状态签：盖在封面左上角的小印章 */
.cover-status {
  position: absolute;
  z-index: 3;
  top: 7px;
  left: 7px;
  padding: 1px 7px;
  border: 1px solid rgba(247, 243, 232, 0.4);
  border-radius: 4px;
  background: rgba(24, 28, 22, 0.62);
  color: #f0ece0;
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.12em;
  backdrop-filter: blur(2px);
}

.cover-status.is-downloading {
  color: #ffd98a;
  border-color: rgba(255, 217, 138, 0.45);
}

.cover-status.is-partial {
  color: #e8c9a0;
}

:global(body[data-skin='light']) .cover-status {
  background: rgba(250, 247, 238, 0.82);
  border-color: color-mix(in srgb, var(--text-muted) 45%, transparent);
  color: var(--text-secondary);
}

:global(body[data-skin='light']) .cover-status.is-downloading {
  color: #8a6a14;
  border-color: rgba(138, 106, 20, 0.45);
}

/* 悬停提示：封面底部浮出「继续阅读 ›」 */
.cover-hint {
  position: absolute;
  z-index: 3;
  left: 50%;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(18, 22, 17, 0.78);
  color: #f0ece0;
  font-family: var(--font);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  white-space: nowrap;
  opacity: 0;
  transform: translate(-50%, 4px);
  transition: opacity var(--motion-duration) var(--motion-easing), transform var(--motion-duration) var(--motion-easing);
}

.cover-hint i {
  font-style: normal;
  font-size: 12px;
  line-height: 1;
  transform: translateY(-1px);
}

.book-card:hover .cover-hint,
.web-shelf-open:hover .cover-hint,
.shelf-recent-card:hover .cover-hint {
  opacity: 1;
  transform: translate(-50%, 0);
}

/* ---- 书名与进度：衬线书名、两行封顶 ---- */
.book-title {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-primary);
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.01em;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.book-grid-compact .book-title {
  font-size: 14px;
}

.book-author,
.book-progress,
.book-progress-time,
.check-msg {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-author {
  color: var(--text-secondary);
  font-size: 12.5px;
}

.book-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 3px;
}

.book-progress,
.book-progress-time {
  margin-top: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.book-progress-time {
  margin-top: 0;
  font-size: 11.5px;
  color: var(--text-muted);
}

.book-note {
  color: var(--text-secondary);
}

/* 阅读进度条：2px 细线 */
.book-progress-bar {
  overflow: hidden;
  width: 100%;
  height: 3px;
  margin-top: 4px;
  border-radius: var(--radius-pill);
  background: var(--surface-3);
}

.book-progress-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--focus), color-mix(in srgb, var(--focus) 55%, #e0b36a));
}

.check-msg {
  margin-top: 3px;
  color: var(--success);
  font-size: 12px;
  line-height: 1.4;
}

.check-msg.error {
  color: var(--error);
}

/* 右上角「⋯」：更多操作 */
.card-more {
  position: absolute;
  z-index: 3;
  top: 8px;
  right: 8px;
  width: 26px;
  min-height: 26px;
  padding: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 15px;
  line-height: 1;
  opacity: 0;
  transition: opacity var(--motion-duration) var(--motion-easing);
}

.book-card:hover .card-more,
.card-more:focus-visible {
  opacity: 1;
  color: var(--text-primary);
  background: color-mix(in srgb, var(--surface-1) 88%, transparent);
}

.book-cancel-download {
  margin-top: var(--space-2);
  align-self: flex-start;
}

/* 卡在墙上：警示框用 warning 纸面 */
.book-blocked {
  margin-top: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--warning);
  border-radius: var(--radius-control);
  background: var(--warning-surface);
}

.book-blocked-reason {
  margin: 0;
  color: var(--warning-text);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
}

.book-blocked-chapter {
  margin: 2px 0 var(--space-2);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

/* 全书概览：卡片底部的一行小入口 */
.book-overview {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin-top: auto;
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}

.book-overview-toggle {
  padding: 0;
  border: 0;
  background: none;
  color: var(--focus);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.book-overview-toggle:hover {
  text-decoration: underline;
}

.book-overview-toggle span,
.book-overview-heading span {
  margin-left: 4px;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  color: var(--warning-text);
  font-size: 10px;
  font-weight: 600;
}

.book-overview-heading {
  margin: 0 0 var(--space-2);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 600;
}

.book-overview-status {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.book-overview-dialog-text {
  margin: 0;
  max-height: 56vh;
  overflow: auto;
  color: var(--text-secondary);
  font-size: 13.5px;
  line-height: 1.8;
  white-space: pre-wrap;
}

/* ---- 空态 / 错误态：纸面面板 + 书架线稿 ---- */
.library-empty {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: var(--space-3);
  min-height: 320px;
  padding: var(--space-8) var(--space-4);
  border: 1px dashed var(--border);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--surface-1) 70%, transparent);
  text-align: center;
}

.library-empty h3,
.library-empty p {
  margin: 0;
}

.library-empty h3 {
  color: var(--text-primary);
  font-family: var(--font-serif);
  font-size: 24px;
  font-weight: 600;
  letter-spacing: 0.06em;
}

.library-empty p {
  max-width: 42ch;
  color: var(--text-secondary);
  font-size: 13.5px;
  line-height: 1.7;
}

.library-error {
  border-color: var(--error);
}

.library-inline-error {
  margin: 0 0 var(--space-3);
  color: var(--error);
  font-size: 13px;
  line-height: 1.6;
}

.library-path {
  display: inline-block;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--text-muted) 10%, transparent);
  color: var(--text-secondary);
  font: 12px/1.7 var(--font-mono);
  word-break: break-all;
}

/* 书架线稿：几本立着的书 + 一条搁板 */
.empty-art {
  width: 168px;
  height: 96px;
}

.empty-art rect {
  fill: color-mix(in srgb, var(--focus) 8%, transparent);
  stroke: color-mix(in srgb, var(--focus) 40%, transparent);
  stroke-width: 1;
}

.empty-art line,
.empty-art path {
  stroke: color-mix(in srgb, var(--focus) 45%, transparent);
  stroke-width: 1.5;
  stroke-linecap: round;
}

.empty-art line {
  stroke-width: 2;
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2);
}

/* ---- 骨架屏：竖排封面形状 ---- */
.library-skeletons {
  pointer-events: none;
}

.skeleton-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
}

.library-page :deep(.skeleton-block) {
  background: var(--surface-3);
}

.skeleton-cover {
  width: 100%;
  aspect-ratio: 5 / 7;
  border-radius: 4px 10px 10px 4px;
}

.skeleton-copy {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.skeleton-title {
  width: 82%;
  height: 14px;
}

.skeleton-line {
  width: 92%;
  height: 11px;
}

.skeleton-line.short {
  width: 48%;
}

/* ---- 网页书架 ---- */
.web-shelf {
  margin-top: var(--space-6);
}

.web-shelf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}

.web-shelf-head h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text-primary);
  font-family: var(--font-serif);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.web-shelf-head h3::before {
  content: '';
  width: 3px;
  height: 14px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--focus) 55%, transparent);
}

.web-shelf-actions {
  display: flex;
  gap: 8px;
}

.web-shelf-hint {
  margin: 0 0 14px;
  color: var(--text-muted);
  font-size: 12px;
}

.web-shelf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 18px;
}

.web-shelf-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.web-shelf-open {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 10px 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
  box-shadow: var(--shadow-card);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--motion-duration) var(--motion-easing), transform var(--motion-duration) var(--motion-easing), box-shadow var(--motion-duration) var(--motion-easing);
}

.web-shelf-open:hover {
  border-color: var(--card-hover-border);
  box-shadow: var(--card-hover-shadow);
  transform: translateY(-3px);
}

.web-shelf-open .book-title {
  font-size: 14px;
}

.web-shelf-open .book-author {
  font-size: 12px;
}

/* 简介两行封顶 */
.web-shelf-open .book-intro {
  display: -webkit-box;
  margin-top: 2px;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.web-shelf-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.web-update-badge {
  position: absolute;
  right: 8px;
  top: 8px;
  z-index: 3;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--success);
  color: #fff;
  font-size: 11px;
  font-style: normal;
}

/* ---- 弹层里的共用件 ---- */
.ai-result {
  max-height: 52vh;
  overflow: auto;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--surface-2);
  color: var(--text-primary);
  font-size: 13.5px;
  line-height: 1.9;
  white-space: pre-wrap;
}

.stats-loading {
  padding: var(--space-4) 0;
  color: var(--text-secondary);
  text-align: center;
}

.stats-summary {
  display: flex;
  gap: var(--space-4);
  margin-bottom: var(--space-4);
}

.stats-metric {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--surface-2);
  text-align: center;
}

.stats-metric strong {
  color: var(--text-primary);
  font-family: var(--font-display);
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}

.stats-metric span {
  color: var(--text-muted);
  font-size: 12px;
}

.stats-chart {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 120px;
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}

.stats-bar {
  flex: 1;
  display: flex;
  align-items: flex-end;
  height: 100%;
  min-width: 0;
}

.stats-bar i {
  width: 100%;
  min-height: 2px;
  border-radius: 2px 2px 0 0;
  background: color-mix(in srgb, var(--focus) 75%, transparent);
}

.stats-hint {
  margin-top: var(--space-2);
  color: var(--text-muted);
  font-size: 12px;
}

.fail-summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0 0 var(--space-3);
  color: var(--text-secondary);
  font-size: 12px;
}

.fail-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 360px;
  overflow: auto;
}

.fail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}

.fail-title {
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 550;
}

.fail-reason {
  margin-top: 2px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.dup-group {
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}

.dup-row {
  align-items: center;
}

.trash-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

/* ---- 响应式 ---- */
@media (max-width: 1180px) {
  .library-header {
    flex-direction: column;
    align-items: flex-start;
  }

  .library-header-actions {
    justify-content: flex-start;
  }
}

@media (max-width: 720px) {
  .library-page {
    padding: var(--space-4) var(--space-4) 48px;
  }

  .library-head-title-text {
    font-size: 24px;
  }

  .library-page .page-metrics {
    gap: var(--space-4);
    padding: var(--space-3);
  }

  .library-page .page-metric {
    padding-right: var(--space-4);
  }

  .book-grid {
    grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
    gap: 12px;
  }

  .web-shelf-grid {
    grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
    gap: 12px;
  }

  .shelf-recent-card {
    width: 264px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .book-card,
  .shelf-recent-card,
  .web-shelf-open,
  .cover-hint,
  .card-more,
  .library-page :deep(.n-button) {
    transition: none;
  }

  .book-card:hover,
  .shelf-recent-card:hover,
  .web-shelf-open:hover {
    transform: none;
  }
}
</style>
