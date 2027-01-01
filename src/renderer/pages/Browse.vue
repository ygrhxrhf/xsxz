<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { createResizeCoalescer, type ResizeCoalescer } from '../resizeCoalesce'
import { NButton, NDrawer, NDrawerContent, NInputNumber, NProgress, NTag, useMessage } from 'naive-ui'
import { DEFAULT_WEB_READING_PREFS } from '@shared/types'
import type { BrowseFindResult, BrowseReadingPage, BrowseState } from '@shared/types'
import { visualPageLabel } from './readerPager'
import { approximateBookRatioFromIndex } from './readerHelpers'
import { ttsBridge } from './ttsBridge'
import WebReadingPanel from './browse/WebReadingPanel.vue'
import { useWebReading } from './browse/useWebReading'
import WebReadingMarksDrawer from './browse/WebReadingMarksDrawer.vue'
import WebReadingCatalog from './browse/WebReadingCatalog.vue'
import WebReadingAiGuide from './browse/WebReadingAiGuide.vue'
import { SEL_ACTION_ICON } from './readerSelection'
import WebReadingSelectionPopup from './browse/WebReadingSelectionPopup.vue'
import WebReadingFindBar from './browse/WebReadingFindBar.vue'
import { useBrowseStartPage } from './browse/useBrowseStartPage'
import { useBrowseDownload } from './browse/useBrowseDownload'
import { useBrowseReadingViewport } from './browse/useBrowseReadingViewport'
import { useBrowseWebMarks } from './browse/useBrowseWebMarks'
import { useBrowseWebAi } from './browse/useBrowseWebAi'
import { useBrowseAutoScroll } from './browse/useBrowseAutoScroll'
import { useBrowseTts } from './browse/useBrowseTts'
import { useBrowseCatalogPrefs } from './browse/useBrowseCatalogPrefs'

const {
  READING_SECTION_LIMIT,
  readingPage, readingBusy, readerPrefs, webReading, readingPanel,
  readingPageIndex, readingPageCount, readingChapterTitle,
  webMarks, webMarkLostIds, marksOpen, markNoteEditingId, markNoteDraft, relocatingMarkId,
  selPopup, noteEditorOpen, noteEditorDraft,
  inBookFindOpen, inBookFindQuery, inBookFindIndex,
  webAiResult, webAiTitle, webAiLoading, webAiPanelOpen,
  webBookDownloadedId, webBookDownloadChecked,
  readingToolsVisible, catalogOpen, catalogChapters, catalogIndex, catalogBusy,
  readingSections, appendingSection, prependingSection, readingAppendError,
  columnsFallback, siteReadingRules, shelfAheadNotified,
  readingStyle, readingParagraphs, readingNormalizedBody, sectionParagraphs,
  readingTailNext, readingHeadPrevious, readingParagraphStarts,
  currentMarkUrl, currentWebHighlights, paragraphHighlightRanges, readingParagraphSegments,
  inBookFindHits, readingPaged, readingColumns, readingChapter,
  siteReadingVars, readingStageStyle, readingChapterLabel, autoScrollSpeed,
  webChapterBookmark, webSortedMarks,
} = useWebReading()

const props = defineProps<{
  active?: boolean
  prefillUrl?: string
  prefillNonce?: number
  /** 网页书架续读：预填地址后直接进阅读模式。 */
  prefillReading?: boolean
}>()

const emit = defineEmits<{
  (e: 'open-book', bookId: string): void
  (e: 'edit-site-rule', host: string): void
  (e: 'open-web-book', url: string): void
}>()
const message = useMessage()

const address = ref('')
const state = ref<BrowseState>({
  url: '',
  title: '',
  canGoBack: false,
  canGoForward: false,
  loading: false,
  zoom: 1,
})
const toolbarCollapsed = ref(false)
const readingStage = ref<HTMLElement | null>(null)

const findOpen = ref(false)
const findQuery = ref('')
const findInput = ref<HTMLInputElement | null>(null)
const findResult = ref<BrowseFindResult>({ matches: 0, activeMatch: 0 })
const hidePicking = ref(false)
const hiddenCount = ref(0)
let resumeAttempted = false
const resumeError = ref('')
let browseUrlForHide = ''
let hideCountTimer: ReturnType<typeof setInterval> | null = null
/** 听书浮层的占位高度：浮层贴底 22px + 自身高度，留够不压住按钮。 */
const TTS_BAR_INSET = 76

// ---------------------------------------------------------------------------
// 按域拆出的 composable 接线：实现都在 browse/useBrowse*.ts，这里只注入依赖。
// 名字保持原样，模板与调用点都不用改；跨域回调里指向后面才接线的，用箭头函数
// 延迟取（调用发生在运行时，那时接线早已完成）。go / changeChapter 等本文件
// 的函数声明会被提升，可以直接传。
// ---------------------------------------------------------------------------

const {
  recentBooks, startInput, loadStartRecent, openRecent,
  browseFavorites, showStartPage, favoriteDraft, startPageVisible,
  hostOf, favoriteColor, favoriteInitial, currentFavorite, ensureFavorites,
  toggleCurrentSiteFavorite, openStartPage, openFavoriteManager, openFavorite,
  startFavoriteDraft, cancelFavoriteDraft, saveFavoriteDraft, removeFavorite,
} = useBrowseStartPage({ message, address, state, readingPage, currentHost, go, emit })

const {
  downloading, retryingFailed, downloadProgress, showProgress, showPreview,
  previewing, downloadPreview, previewFailure,
  showMirror, mirrorProgress, mirrorBusy, mirrorMaxBooks, mirrorMaxPages,
  mirrorError, mirrorRunning, mirrorRecentResults, mirrorStatusText, mirrorCanResume,
  canOpenDownloadedBook, progressEnded, failedChapterRows,
  openThisBook, restoreProgressDrawer, autoDownloadCurrent,
  startDownload, confirmDownload, cancelDownload,
  openMirror, startMirrorJob, cancelMirrorJob, retryFailedChapters,
} = useBrowseDownload({ message, address, state, emit })

const {
  readingViewport, readingRatio, readingCenterParagraph, readingToolsLocked, measureColumnsFit,
  clearReadingHideTimer, scheduleReadingTools, toggleReadingToolsLock,
  readingViewportEl, activeSectionEl, snapColumnPage, currentReadingAnchor,
  scrollToColumnParagraph, appendNextSection, syncReadingPage, restoreReadingPosition,
  saveReadingPosition, turnReadingPage, onReadingWheel, onReadingScroll,
  getReadingParagraphIndex, setReadingParagraphIndex, setReadingRestoring,
  unlockReadingTools, clearReadingSaveTimer, clearReadingPositionTimers,
} = useBrowseReadingViewport({
  READING_SECTION_LIMIT, readingPage, readingPanel, catalogOpen, readingToolsVisible,
  webReading, readingPaged, readingColumns, columnsFallback, readingSections,
  appendingSection, prependingSection, readingAppendError, readingTailNext,
  readingHeadPrevious, readingParagraphs, readingChapterTitle, readingPageIndex,
  readingPageCount, selPopup, webAiTitle, webAiResult,
  closeSelectionTools: (clear) => closeSelectionTools(clear),
  closeInBookFind: () => closeInBookFind(),
  reloadWebMarks: () => reloadWebMarks(),
  resolveWebBookDownloaded: () => resolveWebBookDownloaded(),
  ensureReadingCatalog: () => ensureReadingCatalog(),
  notifyShelfChaptersAhead, prefetchNeighborChapter, changeChapter,
  stopAutoScroll: () => stopAutoScroll(),
})

const {
  webSelActions, runWebSelectionAction,
  reloadWebMarks, onReadingMouseup, closeSelectionTools, saveWebNote, toggleWebBookmark,
  saveMarkNote, removeWebMark, relocateLostMarkToSelection, jumpToWebMark,
  exportAllWebMarks, openInBookFind, closeInBookFind, jumpInBookFind,
} = useBrowseWebMarks({
  message, readingPage, webMarks, webMarkLostIds, marksOpen, markNoteEditingId,
  markNoteDraft, relocatingMarkId, selPopup, noteEditorOpen, noteEditorDraft,
  inBookFindOpen, inBookFindQuery, inBookFindIndex, inBookFindHits, currentMarkUrl,
  currentWebHighlights, readingParagraphs, readingNormalizedBody, readingParagraphStarts,
  activeSectionEl, getReadingParagraphIndex,
  askWebAi: (kind) => askWebAi(kind),
})

const {
  stopWebAi, askWebAi, saveWebAiAsNote, resolveWebBookDownloaded,
  toggleWebAiPanel, downloadFromReadingMode, openDownloadedBook,
  onWebAiChunk, onWebAiDone,
} = useBrowseWebAi({
  message, selPopup, webMarks, currentMarkUrl, webAiResult, webAiTitle,
  webAiLoading, webAiPanelOpen, webBookDownloadedId, webBookDownloadChecked,
  readingChapter, readingPage, readingPanel, downloadProgress, closeSelectionTools, startDownload, emit,
})

const { autoScrolling, autoPageDelay, startAutoScroll, stopAutoScroll, toggleAutoScroll } =
  useBrowseAutoScroll({
    message, readingPage, webReading, readingColumns, readingChapter, autoScrollSpeed,
    readingViewportEl, syncReadingPage, saveReadingPosition, turnReadingPage, changeChapter,
  })

const {
  ttsRate, ttsAutoNext, ttsSource, ttsVoiceURI, scrollToParagraph, tts,
  toggleTts, stopTts, ttsSpeaking, ttsSpokenPara, ttsSleepMinutes, setTtsSleepMinutes,
} = useBrowseTts({
  message, readingPage, readingParagraphs, readingChapter, readingColumns,
  readingViewportEl, activeSectionEl, scrollToColumnParagraph, stopAutoScroll,
  switchReadingChapter, getReadingParagraphIndex,
})

const {
  catalogListEl, shelfSaving, ensureReadingCatalog, openCatalog,
  jumpToCatalogChapter, addCurrentToShelf, setReaderPref, setWebReading,
  setPageLayout, focusedParagraph,
} = useBrowseCatalogPrefs({
  message, readingPage, state, catalogOpen, catalogChapters, catalogIndex,
  catalogBusy, readerPrefs, webReading, readingPaged, readingColumns,
  readingPageIndex, readingCenterParagraph, autoScrolling, ttsSpeaking,
  ttsSpokenPara, clearReadingHideTimer, switchReadingChapter, autoDownloadCurrent,
  currentReadingAnchor, readingViewportEl, scrollToColumnParagraph, syncReadingPage,
  measureColumnsFit, saveReadingPosition, scrollToParagraph, autoPageDelay,
})

/** 上一章 / 下一章：阅读页上下文优先，找不到时退回可见网页识别到的链接。 */
const canPrevChapter = computed(() => Boolean(readingChapter.value?.previous || state.value.previousChapter))
const canNextChapter = computed(() => Boolean(readingChapter.value?.next || state.value.nextChapter))
/**
 * 全书比例（章节等权估算），与本地阅读器同一个公式。
 *
 * 目录没拿到时返回 null：宁可不显示，也不拿「不知道总共几章」猜一个百分比给读者。
 */
const readingBookRatio = computed(() => {
  const chapter = readingChapter.value
  const total = chapter?.total ?? catalogChapters.value.length
  const index = chapter?.index ?? catalogIndex.value
  if (index < 0 || !total) return null
  return approximateBookRatioFromIndex(index, total, readingRatio.value)
})
const readingProgressLabel = computed(() => {
  const chapter = readingChapter.value
  // 章节序号优先用主进程从网页书架快照算出的，拿不到时退回后台目录的定位结果
  const total = chapter?.total ?? catalogChapters.value.length
  const index = chapter?.index ?? catalogIndex.value
  const position = index >= 0 && total ? `第 ${index + 1}/${total} 章` : ''
  const book = readingBookRatio.value === null ? '' : `全书 ${Math.round(readingBookRatio.value * 100)}%`
  if (readingPaged.value) return [position, visualPageLabel(readingPageIndex.value, readingPageCount.value), book].filter(Boolean).join(' · ')
  return [position, `本章 ${Math.round(readingRatio.value * 100)}%`, book].filter(Boolean).join(' · ')
})
watch(findOpen, (open) => { if (open) void nextTick(() => findInput.value?.focus()) })
const slot = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null
let boundsCoalescer: ResizeCoalescer | null = null
const unsubs: Array<() => void> = []

const adFilterEnabled = ref(true)
const adFilterBusy = ref(false)
let lastAdHost = ''

function currentHost(): string {
  try {
    const u = new URL(state.value.url)
    return u.hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

async function refreshAdSetting(host: string): Promise<void> {
  if (!host) {
    adFilterEnabled.value = true
    return
  }
  try {
    const { rules } = await window.api.siteRules.list()
    if (currentHost() !== host) return
    adFilterEnabled.value = rules.find((rule) => rule.host === host)?.adFilterEnabled !== false
  } catch {
    adFilterEnabled.value = true
  }
}

async function toggleAdFilter(): Promise<void> {
  const host = currentHost()
  if (!host || adFilterBusy.value) return
  adFilterBusy.value = true
  try {
    const { rules } = await window.api.siteRules.list()
    const existing = rules.find((rule) => rule.host === host)
    const enabled = !(existing?.adFilterEnabled !== false)
    const result = await window.api.siteRules.upsert({ ...existing, host, adFilterEnabled: enabled })
    if (!result.ok) {
      message.error(result.message || '去广告设置保存失败')
      return
    }
    if (currentHost() === host) {
      adFilterEnabled.value = enabled
      try {
        await window.api.browse.reload()
      } catch {
        message.warning('去广告设置已保存，请手动刷新网页')
      }
    }
  } catch (e: unknown) {
    message.error(e instanceof Error ? e.message : '去广告设置保存失败')
  } finally {
    adFilterBusy.value = false
  }
}

const siteLabel = computed(() => {
  const host = currentHost()
  return host ? `当前站点：${host}` : '尚未打开网页'
})

/** 是否真有网页在原生视图里：about:blank 不算，起始页据此代替空白网页。 */
const browsing = computed(() => Boolean(state.value.url && state.value.url !== 'about:blank'))

// 目录页弹层状态声明要在 syncNativeVisibility 的 watch 之前：
// watch 的源数组在 setup 时立即求值，读到未声明的 ref 会 ReferenceError。
const firstChapterOffer = ref<{ first: string } | null>(null)

/** 原生网页视图盖在 Vue 之上：没有网页、或不在浏览页时收起来，起始页和重绘后的外壳才看得见。 */
function syncNativeVisibility() {
  const visible = Boolean(props.active && browsing.value && !readingPage.value && !startPageVisible.value && !firstChapterOffer.value)
  void window.api.browse.setVisible(visible).catch(() => {})
}

onActivated(syncNativeVisibility)
onDeactivated(() => {
  void window.api.browse.setVisible(false).catch(() => {})
})

watch([browsing, () => props.active, readingPage, startPageVisible, firstChapterOffer], syncNativeVisibility)

function editCurrentSiteRule() {
  const host = currentHost()
  if (!host) {
    message.warning('请先打开一个有效网址')
    return
  }
  emit('edit-site-rule', host)
}

/** 窗口尺寸变化：网页视图重算边界，阅读模式重算页码。 */
function onWindowResize() {
  // 窗口 resize 与 RO 同帧连发：bounds 上报合并到帧，最终尺寸不丢。
  if (boundsCoalescer) boundsCoalescer.schedule()
  else reportBounds()
  if (!readingPage.value) return
  measureColumnsFit()
  syncReadingPage()
  snapColumnPage()
}

// 排版偏好里能改双栏几何的只有版心（--web-col-pad 随它变）与字号（em 版心随它变）：
// 变了就重测，窄窗该回退才回退。
watch([() => readerPrefs.value.contentWidth, () => readerPrefs.value.fontSize], () => {
  if (!readingPage.value) return
  void nextTick(measureColumnsFit)
})

function reportBounds() {
  const el = slot.value
  if (!el) return
  const r = el.getBoundingClientRect()
  // v-show hide (display:none) yields 0×0; do not overwrite lastBounds with 1×1.
  if (r.width < 8 || r.height < 8) return
  const slotHeight = Math.round(r.height)
  // Native persist:novel view sits above Vue; inset by the 240px drawer so
  // 打开这本书 / 取消下载 receive the real pointer. ResizeObserver will not fire.
  // 听书浮层是普通 Vue 元素，压不过原生 WebContentsView：听书时把网页视图让出底部一条，
  // 否则浏览器页签下浮层的按钮点不到。
  const ttsInset = ttsBridge.state.active ? TTS_BAR_INSET : 0
  const inset = (showPreview.value ? 430 : showProgress.value ? 240 : 0) + ttsInset
  const height = Math.max(1, slotHeight - inset)
  void window.api.browse.setBounds({
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.max(1, Math.round(r.width)),
    height,
  })
}

watch(showProgress, reportBounds)
watch(showPreview, reportBounds)
// 听书开始/结束会改变网页视图高度，ResizeObserver 不会因此触发。
watch(() => ttsBridge.state.active, reportBounds)
watch(() => props.active, (active) => {
  if (active) {
    void refreshAdSetting(currentHost())
    void resumeBrowse()
    void loadStartRecent()
  }
})

watch(
  () => props.prefillNonce,
  () => {
    if (!props.prefillUrl) return
    address.value = props.prefillUrl
    void go({ reading: props.prefillReading })
  },
)

async function go(options: { reading?: boolean } = {}) {
  if (readingPage.value) await exitReadingMode()
  // 手动打开新地址就是离开起始页：视图要跟着放出来，否则网页永远盖不住。
  showStartPage.value = false
  const target = address.value
  const res = await window.api.browse.load(target)
  if (!res.ok) {
    message.error(res.message)
    return
  }
  // 网页书架续读：直接用这一章地址进阅读模式，不等可见网页渲染完。
  if (options.reading) await enterReadingMode(target)
}

async function resumeBrowse() {
  if (resumeAttempted || !props.active || props.prefillUrl) return
  resumeAttempted = true
  const res = await window.api.browse.resume()
  if (!res.ok) {
    address.value = ''
    resumeError.value = res.message || '上次网页无法打开，请检查网络或网址'
  }
}

function retryResume() {
  resumeAttempted = false
  resumeError.value = ''
  void resumeBrowse()
}

async function setZoom(delta: number | 'reset') {
  const factor = delta === 'reset' ? 1 : state.value.zoom + delta
  const res = await window.api.browse.zoom(factor)
  if (!res.ok) message.warning(res.message || '缩放失败')
}


// ---------------------------------------------------------------------------
// 进入 / 退出 / 翻章
// ---------------------------------------------------------------------------

function openReadingPage(page: BrowseReadingPage) {
  readingPage.value = page
  readingSections.value = [page]
  readingAppendError.value = ''
  readingChapterTitle.value = page.chapter?.title || page.title
  readingPageIndex.value = 0
  readingRatio.value = 0
  readingCenterParagraph.value = -1
  // 新的阅读会话：末章提示重新只各提示一次
  shelfAheadNotified.value = new Set()
  setReadingParagraphIndex(0)
  // 换章：旧章的选区工具条与搜索状态作废，再拉本章标注
  closeSelectionTools(false)
  closeInBookFind()
  // 归位模式绑定丢失标注所在章：换章就作废，免得把别的章的标注归到当前章
  relocatingMarkId.value = ''
  webAiTitle.value = ''
  webAiResult.value = ''
  webAiPanelOpen.value = false
  void reloadWebMarks()
  void resolveWebBookDownloaded()
  void ensureReadingCatalog()
}

function prefetchNeighborChapter() {
  const next = readingPage.value?.chapter?.next
  if (next?.url) void window.api.browse.prefetchChapter(next.url)
}

/** 读完末章时查书架目录快照：当前章之后还有章就提示一次（每次阅读会话每本书一次）。 */
async function notifyShelfChaptersAhead(chapterUrl: string): Promise<void> {
  try {
    const res = await window.api.shelf.list()
    if (!res.ok) return
    for (const book of res.books) {
      const index = book.chapters.findIndex((chapter) => chapter.url === chapterUrl)
      if (index < 0) continue
      const ahead = book.chapters.length - 1 - index
      if (ahead > 0 && !shelfAheadNotified.value.has(book.id)) {
        shelfAheadNotified.value.add(book.id)
        message.info(`书架目录里还有 ${ahead} 章没读，点「目录」跳过去`)
      }
      return
    }
  } catch { /* 书架读不到就保持安静 */ }
}


/** 目录页进不了阅读模式：取目录快照，弹「从第一章开始读」，不把读者丢回网页找第一章。 */
async function offerFirstChapter() {
  const url = state.value.url
  if (!/^https?:/i.test(url)) return
  const res = await window.api.browse.chapterCatalog({ url })
  if (!res.ok || !res.chapters.length) { message.warning(res.ok ? '没有找到这本书的章节目录' : res.message); return }
  firstChapterOffer.value = { first: res.chapters[0].url }
}

async function startFromFirstChapter() {
  const target = firstChapterOffer.value?.first
  firstChapterOffer.value = null
  if (target) await enterReadingMode(target)
}

/** 进阅读模式；带 url 时直接取该章（续读 / 目录跳章），不带时取当前可见网页。 */
async function enterReadingMode(url?: string) {
  if (readingBusy.value || readingPage.value) return
  readingBusy.value = true
  try {
    const res = url ? await window.api.browse.readingPage(url) : await window.api.browse.readingPage()
    if (!res.ok) {
      // 目录页（书页）：给「从第一章开始读」，不把读者丢回网页自己找第一章。
      if (res.isCatalog) void offerFirstChapter()
      else message.warning(res.message)
      return
    }
    const settings = await window.api.settings.get()
    readerPrefs.value = settings.reader
    webReading.value = settings.webReading ?? DEFAULT_WEB_READING_PREFS
    try { siteReadingRules.value = (await window.api.siteRules.list()).rules } catch { siteReadingRules.value = [] }
    ttsRate.value = settings.tts.rate
    ttsAutoNext.value = settings.tts.autoNextChapter
    ttsSource.value = settings.tts.source
    ttsVoiceURI.value = settings.tts.systemVoiceURI
    readingPanel.value = false
    catalogOpen.value = false
    catalogChapters.value = []
    readingToolsVisible.value = true
    unlockReadingTools()
    openReadingPage(res.page)
    await window.api.browse.setReadingMode(true)
    await nextTick()
    syncReadingPage()
    measureColumnsFit()
    const saved = await window.api.browse.getReadingPos(res.page.url)
    if (saved.ok && saved.position && (saved.position.paragraphIndex > 0 || saved.position.scrollRatio > 0)) {
      restoreReadingPosition(saved.position)
      message.info(`已回到上次读到的地方（第 ${saved.position.paragraphIndex + 1} 段）`)
    } else {
      setReadingRestoring(false)
    }
    scheduleReadingTools()
    prefetchNeighborChapter()
  } catch { message.error('无法开启网页阅读模式') }
  finally { readingBusy.value = false }
}

async function exitReadingMode() {
  stopAutoScroll()
  stopTts()
  saveReadingPosition(true)
  readingPage.value = null
  readingPanel.value = false
  catalogOpen.value = false
  catalogChapters.value = []
  readingPageIndex.value = 0
  readingRatio.value = 0
  readingCenterParagraph.value = -1
  readingChapterTitle.value = ''
  setReadingRestoring(false)
  clearReadingHideTimer()
  clearReadingSaveTimer()
  await window.api.browse.setReadingMode(false)
  await nextTick()
  reportBounds()
}

let readingSeq = 0

/** 阅读模式内换章：走阅读会话，不进原网页；非阅读模式仍驱动可见网页。 */
async function changeChapter(direction: 'previous' | 'next', options: { keepAutoScroll?: boolean } = {}) {
  if (readingPage.value) {
    const link = direction === 'previous' ? readingChapter.value?.previous : readingChapter.value?.next
    const fallback = direction === 'previous' ? state.value.previousChapter?.url : state.value.nextChapter?.url
    const target = link?.url || fallback
    if (!target) {
      if (direction === 'next') void notifyShelfChaptersAhead(readingPage.value?.url ?? '')
      else message.info(direction === 'previous' ? '已经是第一章' : '已经是最后一章')
      return
    }
    await switchReadingChapter(target, { keepAutoScroll: options.keepAutoScroll })
    return
  }
  const res = await window.api.browse.chapter(direction)
  if (!res.ok) message.warning(res.message || '章节打开失败')
}

async function switchReadingChapter(url: string, options: { keepAutoScroll?: boolean } = {}) {
  if (readingBusy.value) return
  const previous = readingPage.value
  if (previous?.url === url) return
  const seq = ++readingSeq
  readingBusy.value = true
  const resumeAuto = options.keepAutoScroll || autoScrolling.value
  stopAutoScroll()
  try {
    saveReadingPosition(true)
    const res = await window.api.browse.readingPage(url)
    if (seq !== readingSeq) return
    if (!res.ok) { message.warning(res.message || '这一章打不开'); return }
    openReadingPage(res.page)
    readingPanel.value = false
    scheduleReadingTools()
    await nextTick()
    const el = readingViewportEl()
    if (el) { el.scrollTop = 0; el.scrollLeft = 0 }
    syncReadingPage()
    setReadingRestoring(false)
    const saved = await window.api.browse.getReadingPos(url)
    if (seq !== readingSeq) return
    if (saved.ok && saved.position && saved.position.paragraphIndex > 0) restoreReadingPosition(saved.position)
    if (resumeAuto) startAutoScroll()
    prefetchNeighborChapter()
  } catch { message.error('章节加载失败') }
  finally {
    if (seq === readingSeq) readingBusy.value = false
  }
}


function runFind(forward = true, findNext = false) {
  const query = findQuery.value.trim()
  if (query && !readingPage.value) void window.api.browse.find(query, forward, findNext)
}

function closeFind() {
  findOpen.value = false
  findQuery.value = ''
  findResult.value = { matches: 0, activeMatch: 0 }
  void window.api.browse.stopFind()
}

async function hideAction(action: 'start' | 'stop' | 'undo') {
  const result = await window.api.browse.hide(action)
  if (!result.ok) { message.warning(result.message || '操作失败'); return }
  hiddenCount.value = result.remaining ?? 0
  hidePicking.value = action === 'start' ? true : action === 'stop' ? false : hidePicking.value
}

function onKeydown(event: KeyboardEvent) {
  // 只在浏览页可见时响应：App 用 v-show 挂载，组件常驻，不加这道门控会在书库/设置页
  // 也把 Ctrl+F、Alt+方向键吃掉，对隐藏的网页发无效 IPC。
  if (!props.active) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (event.ctrlKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    if (!readingPage.value && browsing.value) findOpen.value = true
    return
  }
  if (event.ctrlKey && event.key.toLowerCase() === 'd' && !readingPage.value && !startPageVisible.value) {
    event.preventDefault()
    void toggleCurrentSiteFavorite()
    return
  }
  if (!readingPage.value && !browsing.value && event.key === '/') {
    event.preventDefault()
    startInput.value?.focus()
    return
  }
  if (event.altKey && event.key === 'ArrowUp') {
    event.preventDefault(); scheduleReadingTools(); void changeChapter('previous'); return
  }
  if (event.altKey && event.key === 'ArrowDown') {
    event.preventDefault(); scheduleReadingTools(); void changeChapter('next'); return
  }
  const key = event.key
  if (key === 'Escape') {
    if (catalogOpen.value) { catalogOpen.value = false; return }
    if (readingPanel.value) { readingPanel.value = false; return }
    if (webAiPanelOpen.value) { webAiPanelOpen.value = false; return }
    if (inBookFindOpen.value) { closeInBookFind(); return }
    if (marksOpen.value) { marksOpen.value = false; return }
    if (noteEditorOpen.value || selPopup.value) { closeSelectionTools(); return }
    if (readingPage.value && autoScrolling.value) { stopAutoScroll(); return }
    if (readingPage.value && tts.speaking.value) { stopTts(); return }
    if (readingPage.value) { void exitReadingMode(); return }
    if (findOpen.value) { closeFind(); return }
    if (hidePicking.value) { void hideAction('stop'); return }
    return
  }
  if (!readingPage.value) return
  if (key === 'ArrowLeft' || key === 'PageUp') {
    event.preventDefault(); scheduleReadingTools(); turnReadingPage(-1); return
  }
  if (key === 'ArrowRight' || key === 'PageDown' || key === ' ') {
    event.preventDefault(); scheduleReadingTools(); turnReadingPage(1); return
  }
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    stopAutoScroll()
    scheduleReadingTools()
    return
  }
  if (key === 'm' || key === 'M') { event.preventDefault(); toggleReadingToolsLock(); return }
  if (key === 't' || key === 'T') { event.preventDefault(); void openCatalog(); return }
  if (key === 'a' || key === 'A') { event.preventDefault(); toggleAutoScroll(); return }
  if (key === 'f' || key === 'F') { event.preventDefault(); openInBookFind(); return }
  if (key === 'b' || key === 'B') { event.preventDefault(); void toggleWebBookmark(); return }
}

async function back() {
  if (readingPage.value) await exitReadingMode()
  void window.api.browse.back()
}

async function forward() {
  if (readingPage.value) await exitReadingMode()
  void window.api.browse.forward()
}

async function reload() {
  if (readingPage.value) await exitReadingMode()
  void window.api.browse.reload()
}

function stop() {
  void window.api.browse.stop()
}


function onSubmit(e: Event) {
  e.preventDefault()
  void go()
}

onMounted(async () => {
  await nextTick()
  reportBounds()
  boundsCoalescer = createResizeCoalescer(reportBounds)
  ro = new ResizeObserver(boundsCoalescer.schedule)
  if (slot.value) ro.observe(slot.value)
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('keydown', onKeydown)
  void resumeBrowse()
  void loadStartRecent()
  void ensureFavorites()
  syncNativeVisibility()
  unsubs.push(window.api.browse.onState((s) => {
    state.value = s
    if (s.loading) { hidePicking.value = false; hiddenCount.value = 0 }
    // 阅读模式与可见网页解耦：站内跳转不再把读者踢出阅读模式。
    if (s.url !== browseUrlForHide) {
      browseUrlForHide = s.url
      hidePicking.value = false
      hiddenCount.value = 0
      if (findOpen.value) closeFind()
    }
    if (s.url && s.url !== 'about:blank') address.value = s.url
    const host = currentHost()
    if (host !== lastAdHost) {
      lastAdHost = host
      void refreshAdSetting(host)
    }
  }))
  unsubs.push(window.api.browse.onUrl(({ url }) => {
    if (url && url !== 'about:blank') address.value = url
  }))
  unsubs.push(window.api.browse.onFindResult((result) => { findResult.value = result }))
  unsubs.push(window.api.browse.onReadingChapter((chapter) => {
    if (!readingPage.value) return
    readingChapterTitle.value = chapter.title || readingPage.value.title
    readingPage.value = { ...readingPage.value, chapter }
  }))
  unsubs.push(window.api.browse.onShortcut((shortcut) => {
    if (shortcut.find && !readingPage.value) findOpen.value = true
    if (shortcut.direction) {
      scheduleReadingTools()
      void changeChapter(shortcut.direction)
    }
  }))
  // 网页阅读模式的 AI 流式结果：只认当前 job，避免与书库 AI 串流（判定在 useBrowseWebAi）
  unsubs.push(window.api.ai.onChunk(onWebAiChunk))
  unsubs.push(window.api.ai.onDone(onWebAiDone))
  hideCountTimer = setInterval(() => {
    if (!hidePicking.value) return
    void window.api.browse.hide('count').then((result) => { if (result.ok) hiddenCount.value = result.remaining ?? 0 })
  }, 500)
  unsubs.push(window.api.download.onProgress((p) => {
    downloadProgress.value = p
    if (p.status === 'done' || p.status === 'cancelled' || p.status === 'error') {
      downloading.value = false
      retryingFailed.value = false
      // Closed mid-run must not cancel; surface the terminal tag + open button.
      showProgress.value = true
      if (p.status === 'done') void loadStartRecent()
    }
  }))
  unsubs.push(window.api.mirror.onProgress((progress) => { mirrorProgress.value = progress }))
})

onUnmounted(() => {
  ro?.disconnect()
  boundsCoalescer?.cancel()
  boundsCoalescer = null
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('keydown', onKeydown)
  if (hideCountTimer) clearInterval(hideCountTimer)
  clearReadingHideTimer()
  clearReadingPositionTimers()
  stopAutoScroll()
  stopTts()
  if (readingPage.value) void window.api.browse.setReadingMode(false)
  unsubs.forEach((u) => u())
})
</script>

<template>
  <div class="page browse-page">
    <div v-show="!readingPage" class="browse-body">
      <aside class="browse-side" aria-label="浏览辅助">
        <section class="side-block">
          <p class="side-label">当前站点</p>
          <div class="browser-action-row">
            <div class="site-status" :class="{ inactive: !currentHost() }" :title="siteLabel">
              <span>{{ siteLabel }}</span>
            </div>
            <div class="browser-actions">
              <n-button
                type="primary"
                size="small"
                :disabled="downloading || mirrorRunning || !address"
                :loading="previewing || downloading"
                @click.prevent="startDownload"
              >
                下载本书
              </n-button>
              <n-button
                size="small"
                secondary
                :disabled="mirrorRunning || !state.url"
                @click.prevent="openMirror"
              >
                {{ mirrorRunning ? '镜像中…' : '整站镜像' }}
              </n-button>
              <details class="browser-more">
                <summary>更多工具</summary>
                <div class="browser-more-content">
                  <n-button size="small" secondary :disabled="!currentHost()" @click.prevent="editCurrentSiteRule">
                    配置本站规则
                  </n-button>
                  <n-button size="small" secondary :disabled="!currentHost()" :loading="adFilterBusy" @click.prevent="toggleAdFilter">
                    {{ adFilterEnabled ? '去广告：已开启' : '去广告：已关闭' }}
                  </n-button>
                  <div class="side-inline">
                    <button type="button" aria-label="缩小网页" @click.prevent="setZoom(-0.1)">－</button>
                    <button type="button" title="恢复默认缩放" @click.prevent="setZoom('reset')">{{ Math.round(state.zoom * 100) }}%</button>
                    <button type="button" aria-label="放大网页" @click.prevent="setZoom(0.1)">＋</button>
                  </div>
                  <button type="button" class="side-tool" @click.prevent="findOpen ? closeFind() : findOpen = true">{{ findOpen ? '关闭查找' : '网页查找' }}</button>
                  <button type="button" class="side-tool" @click.prevent="hideAction(hidePicking ? 'stop' : 'start')">{{ hidePicking ? '退出点选' : '点选隐藏' }}</button>
                  <button type="button" class="side-tool" :disabled="hiddenCount === 0" @click.prevent="hideAction('undo')">撤销隐藏{{ hiddenCount ? `（${hiddenCount}）` : '' }}</button>
                  <n-button
                    v-if="downloadProgress && !showProgress"
                    size="small"
                    tertiary
                    @click.prevent="restoreProgressDrawer"
                  >
                    下载进度
                  </n-button>
                </div>
              </details>
            </div>
          </div>
        </section>

        <section class="side-block side-fav" aria-label="常用网站">
          <div class="side-head">
            <span class="side-label">常用网站</span>
            <span class="side-fav-head-actions">
              <span v-if="browseFavorites.length" class="side-count">{{ String(browseFavorites.length).padStart(2, '0') }}</span>
              <button type="button" class="side-fav-add" title="添加常用网站" @click="openFavoriteManager">＋</button>
            </span>
          </div>
          <ul v-if="browseFavorites.length" class="side-fav-list">
            <li v-for="item in browseFavorites" :key="item.url">
              <div class="side-fav-row" :class="{ current: currentFavorite?.url === item.url }">
                <button type="button" class="side-fav-main" :title="item.url" @click="openFavorite(item)">
                  <span class="side-fav-badge" :style="{ '--fav-color': favoriteColor(item.url) }">{{ favoriteInitial(item) }}</span>
                  <span class="side-fav-text">
                    <span class="side-fav-title">{{ item.title }}</span>
                    <span class="side-fav-host">{{ hostOf(item.url) }}</span>
                  </span>
                </button>
                <span class="side-fav-tools">
                  <button type="button" title="改名" @click="openStartPage(); startFavoriteDraft(item)">改名</button>
                  <button type="button" title="移除" @click="removeFavorite(item)">移除</button>
                </span>
              </div>
            </li>
          </ul>
          <button v-else type="button" class="side-fav-empty" @click="openFavoriteManager">
            还没有常用网站<br /><small>点地址栏右侧的星标，或点这里添加</small>
          </button>
        </section>

        <section class="side-block side-recent">
          <div class="side-head">
            <span class="side-label">继续阅读</span>
            <span v-if="recentBooks.length" class="side-count">{{ String(recentBooks.length).padStart(2, '0') }}</span>
          </div>
          <ul v-if="recentBooks.length" class="recent-list">
            <li v-for="(item, index) in recentBooks" :key="item.key">
              <button type="button" class="recent-row" @click="openRecent(item)">
                <span class="recent-index" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
                <span
                  class="recent-thumb"
                  :class="{ 'has-cover': item.cover }"
                  :style="item.cover ? { backgroundImage: `url(${item.cover})` } : undefined"
                ><template v-if="!item.cover">{{ item.title.slice(0, 1) }}</template></span>
                <span class="recent-text">
                  <span class="recent-title">{{ item.title }}</span>
                  <span class="recent-meta">{{ item.meta }}</span>
                </span>
              </button>
            </li>
          </ul>
          <div v-else class="recent-empty">
            <p><strong>书架还是空的</strong>打开一个小说站，点「加书架」收藏并自动下载，或用「下载本书」手动下。</p>
          </div>
        </section>

        <p class="side-note">正文只在本机渲染<br />阅读模式不落盘</p>
      </aside>

      <div class="browse-main">
        <form v-show="!toolbarCollapsed && !readingPage" class="browse-toolbar" @submit="onSubmit">
          <div class="browser-nav-row">
            <div class="nav-group">
              <button
                class="browser-icon-button"
                type="button"
                title="起始页（常用网站）"
                aria-label="回到起始页"
                :disabled="startPageVisible"
                @click="openStartPage"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4z" /></svg>
              </button>
              <button class="browser-icon-button" type="button" title="后退" aria-label="后退" :disabled="!state.canGoBack" @click="back">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
              </button>
              <button class="browser-icon-button" type="button" title="前进" aria-label="前进" :disabled="!state.canGoForward" @click="forward">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
              </button>
              <button
                class="browser-icon-button"
                type="button"
                :title="state.loading ? '停止加载' : '刷新'"
                :aria-label="state.loading ? '停止加载' : '刷新'"
                @click="state.loading ? stop() : reload()"
              >
                <svg v-if="state.loading" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10v10H7z" /></svg>
                <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.34 5.66" /><path d="M20 4v7h-7" /></svg>
              </button>
            </div>
            <label class="address-field">
              <svg class="address-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>
              <input v-model="address" aria-label="网页地址" placeholder="粘贴或输入网址，回车打开" spellcheck="false" />
              <button
                class="address-star"
                type="button"
                :class="{ saved: Boolean(currentFavorite) }"
                :disabled="!currentHost() || startPageVisible"
                :title="currentFavorite ? '已收藏本站，点击取消' : '收藏本站（Ctrl+D）'"
                :aria-label="currentFavorite ? '取消收藏本站' : '收藏本站'"
                :aria-pressed="Boolean(currentFavorite)"
                @click.prevent="toggleCurrentSiteFavorite"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8l2.5 5.1 5.6.8-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.6-.8z" /></svg>
              </button>
              <span class="address-hint" aria-hidden="true">Enter</span>

            </label>
            <button class="browser-open-button" type="submit">打开</button>
          </div>
          <div v-if="state.loading" class="browse-loading" aria-hidden="true"><span /></div>
        </form>

        <div v-if="!readingPage" class="web-reading-controls">
          <button type="button" @click="toolbarCollapsed = !toolbarCollapsed">{{ toolbarCollapsed ? '展开工具栏' : '收起工具栏' }}</button>
          <template v-if="toolbarCollapsed">
            <button type="button" :disabled="!state.canGoBack" @click="back">后退</button>
            <button type="button" :disabled="!state.canGoForward" @click="forward">前进</button>
            <button type="button" @click="state.loading ? stop() : reload()">{{ state.loading ? '停止' : '刷新' }}</button>
            <span class="web-current-site" :title="state.url">{{ currentHost() || '尚未打开网页' }}</span>
          </template>
          <button type="button" :disabled="!state.previousChapter" :title="state.previousChapter?.title || '未识别到上一章'" @click="changeChapter('previous')">上一章</button>
          <button type="button" :disabled="!state.nextChapter" :title="state.nextChapter?.title || '未识别到下一章'" @click="changeChapter('next')">下一章</button>
          <button type="button" :disabled="!state.url || readingBusy" @click="readingPage ? exitReadingMode() : enterReadingMode()">{{ readingPage ? '返回原网页' : '阅读模式' }}</button>
          <span class="web-shortcut-hint">Alt＋↑ / Alt＋↓ 翻章</span>
        </div>

        <div v-if="findOpen && !readingPage" class="web-find-row">
          <input ref="findInput" v-model="findQuery" aria-label="查找网页文字" placeholder="查找当前网页" @input="runFind()" @keydown.enter.prevent="runFind(true, true)" />
          <span>{{ findResult.matches ? `${findResult.activeMatch} / ${findResult.matches}` : '无匹配' }}</span>
          <button type="button" @click="runFind(false, true)">上一处</button>
          <button type="button" @click="runFind(true, true)">下一处</button>
          <button type="button" @click="closeFind">关闭</button>
        </div>

        <div v-if="!readingPage && (resumeError || previewFailure)" class="browse-notice" role="alert">
          <p>{{ resumeError || previewFailure?.message }}</p>
          <button v-if="resumeError" type="button" @click="retryResume">重试</button>
          <button v-else-if="previewFailure?.code === 'BodyGarbled'" type="button" @click="previewFailure = null; reload()">刷新页面</button>
          <button v-else-if="previewFailure?.pageKind === 'chapter'" type="button" @click="editCurrentSiteRule">配置本站规则</button>
          <button type="button" @click="resumeError ? resumeError = '' : previewFailure = null">关闭</button>
        </div>

        <div v-show="!readingPage" class="browse-canvas">
          <section v-if="!readingPage && (!browsing || startPageVisible)" class="start-page" aria-label="起始页">
            <div class="start-grid" aria-hidden="true"><span class="start-glow" /></div>
            <div class="start-stage">
              <div class="start-top">
                <span class="start-kicker"><span class="start-dot" aria-hidden="true" />本地阅读终端</span>
                <span class="start-top-note">离线书库 · 自备 AI</span>
              </div>
              <h1 class="start-title">把想读的故事，<br /><em>都留在本机。</em></h1>
              <p class="start-sub">粘贴小说站地址开始浏览。读到喜欢的书，一键下载进本地书库，没网也能接着读。网页正文只在本机渲染，阅读模式不落盘。</p>
              <form class="start-search" @submit="onSubmit">
                <span class="start-prompt" aria-hidden="true">›</span>
                <input
                  ref="startInput"
                  v-model="address"
                  aria-label="起始页网址"
                  placeholder="粘贴或输入小说站网址，回车开始"
                  spellcheck="false"
                />
                <button type="submit">开始浏览</button>
              </form>
              <ul class="start-meta">
                <li><b>本地书库</b><span>下载后离线可读</span></li>
                <li><b>阅读模式</b><span>去广告 · 可排版</span></li>
                <li><b>AI 助手</b><span>自备 API Key</span></li>
              </ul>
              <p class="start-foot">Alt＋↑↓ 换章 · Ctrl＋F 网页查找</p>
            </div>

            <section class="start-fav" aria-label="常用网站">
              <div class="start-fav-head">
                <span class="start-fav-label">常用网站</span>
                <button type="button" class="start-fav-add" @click="startFavoriteDraft()">＋ 添加</button>
              </div>
              <form v-if="favoriteDraft" class="start-fav-editor" @submit.prevent="saveFavoriteDraft">
                <label>
                  <span>名称</span>
                  <input v-model="favoriteDraft.title" placeholder="站点或书名" maxlength="60" />
                </label>
                <label class="url">
                  <span>网址</span>
                  <input v-model="favoriteDraft.url" placeholder="https://example.com/book/123" spellcheck="false" />
                </label>
                <div class="start-fav-editor-actions">
                  <button type="submit" class="primary" :disabled="!favoriteDraft.url.trim()">保存</button>
                  <button type="button" @click="cancelFavoriteDraft">取消</button>
                </div>
              </form>
              <ul v-if="browseFavorites.length" class="start-fav-grid">
                <li v-for="item in browseFavorites" :key="item.url">
                  <article class="start-fav-card">
                    <button type="button" class="start-fav-main" :title="item.url" @click="openFavorite(item)">
                      <span class="start-fav-badge" :style="{ '--fav-color': favoriteColor(item.url) }">{{ favoriteInitial(item) }}</span>
                      <span class="start-fav-text">
                        <strong>{{ item.title }}</strong>
                        <small>{{ hostOf(item.url) }}</small>
                      </span>
                    </button>
                    <div class="start-fav-tools">
                      <button type="button" @click="startFavoriteDraft(item)">改名</button>
                      <button type="button" @click="removeFavorite(item)">移除</button>
                    </div>
                  </article>
                </li>
              </ul>
              <p v-else-if="!favoriteDraft" class="start-fav-empty">
                还没有常用网站：打开一个小说站，点地址栏右侧的星标就能收进来。
              </p>
            </section>
          </section>

          <div ref="slot" v-show="!readingPage" class="browse-slot" />
        </div>
      </div>
    </div>

    <!-- 目录页直达第一章：目录页上进不了阅读模式，给一条正路。
         必须在阅读覆层之外——目录页时 readingPage 还是 null，弹层独立于它渲染。 -->
    <div v-if="firstChapterOffer" class="web-first-chapter-offer" :style="readingStyle" role="dialog" aria-label="从第一章开始读">
      <strong>这是书页（目录），不是章节</strong>
      <p>要从这本书的第一章开始读吗？</p>
      <div class="web-first-chapter-actions">
        <button type="button" @click="firstChapterOffer = null">取消</button>
        <button type="button" class="primary" @click="startFromFirstChapter">从第一章开始读</button>
      </div>
    </div>

    <div
      v-if="readingPage"
      ref="readingStage"
      class="web-reading-stage"
      :class="{ paged: readingPaged, 'cols-2': readingColumns === 2, 'tools-hidden': !readingToolsVisible, 'catalog-open': catalogOpen }"
      :style="readingStageStyle"
      @mousemove="scheduleReadingTools"
      @click.self="readingToolsVisible = !readingToolsVisible"
    >
      <header
        v-show="readingToolsVisible || readingToolsLocked"
        class="web-reading-chrome top"
        @mouseenter="clearReadingHideTimer"
      >
        <button type="button" title="返回原网页（Esc）" @click="exitReadingMode"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg><span>返回</span></button>
        <span class="web-reading-title" :title="readingChapterLabel">{{ readingChapterLabel }}</span>
        <!-- 图标 + 文字：和书库阅读器的顶栏同一套图形与字号，两个阅读入口看着才是同一个软件。 -->
        <div class="web-chrome-actions">
          <button type="button" @click="openCatalog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg><span>目录</span></button>
          <button type="button" @click="openInBookFind"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg><span>搜索</span></button>
          <button type="button" @click="marksOpen = true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4-6 4z"/></svg><span>标记</span></button>
          <span class="web-chrome-sep" aria-hidden="true"></span>
          <button type="button" class="secondary" :class="{ active: autoScrolling }" @click="toggleAutoScroll">
            <svg v-if="autoScrolling" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>
            <span>{{ autoScrolling ? '暂停' : '自动' }}</span>
          </button>
          <button type="button" class="secondary" :class="{ active: ttsSpeaking }" @click="toggleTts"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10v4h4l5 4V6L9 10z"/><path d="M18 9a5 5 0 0 1 0 6"/></svg><span>{{ ttsSpeaking ? '停止' : '听书' }}</span></button>
          <button type="button" class="secondary" :class="{ active: webAiPanelOpen }" @click="toggleWebAiPanel"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 9.8 8.8 4 11l5.8 2.2L12 19l2.2-5.8L20 11l-5.8-2.2z"/></svg><span>AI</span></button>
          <span class="web-chrome-sep" aria-hidden="true"></span>
          <button type="button" :disabled="shelfSaving" @click="addCurrentToShelf"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H18v18H6.5A2.5 2.5 0 0 1 4 18.5z"/><path d="M11 9v6M8 12h6"/></svg><span>加书架</span></button>
          <button type="button" :class="{ active: readingPanel }" @click="readingPanel = !readingPanel; webAiPanelOpen = false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h9M4 11h16M4 16h12M4 21h8"/></svg><span>排版</span></button>
        </div>
      </header>

      <WebReadingCatalog
        v-if="catalogOpen"
        ref="catalogListEl"
        :title="readingPage.title"
        :busy="catalogBusy"
        :chapters="catalogChapters"
        :current-index="catalogIndex"
        :current-url="readingPage.url"
        @close="catalogOpen = false"
        @jump="jumpToCatalogChapter"
      />

      <WebReadingPanel
        v-if="readingPanel"
        :reader-prefs="readerPrefs"
        :web-reading="webReading"
        :reading-paged="readingPaged"
        :reading-columns="readingColumns"
        :tts-sleep-minutes="ttsSleepMinutes"
        @set-reader-pref="setReaderPref"
        @set-page-layout="setPageLayout"
        @set-web-reading="setWebReading"
        @set-tts-sleep-minutes="setTtsSleepMinutes"
      />

      <!-- AI 面板：说清就地可用什么，跨章 AI 给「下载本书」的入口 -->
      <WebReadingAiGuide
        v-if="webAiPanelOpen"
        :web-book-downloaded-id="webBookDownloadedId"
        :download-progress="downloadProgress"
        :web-book-download-checked="webBookDownloadChecked"
        :previewing="previewing"
        :downloading="downloading"
        :mirror-running="mirrorRunning"
        @open-downloaded="openDownloadedBook"
        @show-progress="showProgress = true"
        @download="downloadFromReadingMode"
      />

      <div
        ref="readingViewport"
        class="web-reading-viewport"
        :class="{ 'reading-columns': readingColumns > 0, 'reading-columns-1': readingColumns === 1, 'reading-columns-2': readingColumns === 2 }"
        @scroll.passive="onReadingScroll"
        @wheel="onReadingWheel"
        @mouseup="onReadingMouseup"
        @touchstart.passive="stopAutoScroll"
      >
        <article class="web-reading-article">
          <section
            v-for="section in readingSections"
            :key="section.url"
            class="web-reading-section"
            :class="{ 'is-active': section.url === readingPage?.url }"
            :data-section="section.url"
          >
            <h1>{{ section.title }}</h1>
            <template v-if="section.url === readingPage?.url">
              <p
                v-for="(paragraph, i) in readingParagraphs"
                :key="i"
                :data-p="i"
                :class="{ focused: focusedParagraph(i), speaking: ttsSpeaking && ttsSpokenPara === i }"
              ><template v-for="(seg, j) in readingParagraphSegments(i)" :key="j"><mark v-if="seg.hit" class="web-hit">{{ seg.text }}</mark><mark v-else-if="seg.hl" class="web-hl">{{ seg.text }}</mark><template v-else>{{ seg.text }}</template></template></p>
            </template>
            <template v-else>
              <p v-for="(paragraph, i) in sectionParagraphs(section)" :key="i">{{ paragraph }}</p>
            </template>
          </section>
          <div class="web-reading-end">
            <template v-if="readingTailNext">
              <span>{{ appendingSection ? '正在接上下一章…' : '继续往下读' }}</span>
              <button type="button" :disabled="appendingSection" @click="appendNextSection">
                {{ readingTailNext.title ? `接上 · ${readingTailNext.title}` : '接上下一章' }}
              </button>
            </template>
            <template v-else>
              <span>{{ autoScrolling ? '自动滚动中…' : '全书读完' }}</span>
            </template>
            <span v-if="readingAppendError" class="web-reading-append-error">{{ readingAppendError }}</span>
          </div>
        </article>
      </div>

      <!-- 选区工具条：与阅读器同款的图标条，动作仍归网页阅读模式（复制/划线/备注/翻译/解释） -->
      <WebReadingSelectionPopup
        v-if="selPopup"
        :x="selPopup.x"
        :y="selPopup.y"
        :relocating="!!relocatingMarkId"
        :web-sel-actions="webSelActions"
        @action="runWebSelectionAction"
        @relocate="relocateLostMarkToSelection"
        @close="closeSelectionTools()"
      />

      <div v-if="noteEditorOpen" class="web-note-editor" :style="{ left: (selPopup?.x ?? 0) + 'px', top: (selPopup?.y ?? 0) + 'px' }">
        <strong>添加备注</strong>
        <div class="web-note-excerpt">{{ selPopup?.excerpt }}</div>
        <textarea v-model="noteEditorDraft" rows="3" placeholder="写下对这段文字的备注…"></textarea>
        <div class="web-note-actions">
          <button type="button" @click="closeSelectionTools()">取消</button>
          <button type="button" class="primary" :disabled="!noteEditorDraft.trim()" @click="saveWebNote">保存</button>
        </div>
      </div>

      <!-- AI 结果（翻译 / 解释）：只在网页阅读模式内使用，不落盘 -->
      <div v-if="webAiTitle" class="web-ai-panel" role="dialog" aria-label="AI 结果">
        <div class="web-ai-head">
          <strong>{{ webAiTitle }}</strong>
          <button type="button" @click="stopWebAi(); webAiTitle = ''; webAiResult = ''">关闭</button>
        </div>
        <div class="web-ai-body">{{ webAiResult || (webAiLoading ? '正在生成…' : '') }}</div>
        <div v-if="webAiResult && !webAiLoading" class="web-ai-actions">
          <button type="button" @click="saveWebAiAsNote">存回备注</button>
        </div>
      </div>

      <!-- 书内搜索：只在当前章正文里找 -->
      <WebReadingFindBar
        v-if="inBookFindOpen"
        v-model:query="inBookFindQuery"
        :hits="inBookFindHits.length"
        :index="inBookFindIndex"
        @jump="jumpInBookFind"
        @close="closeInBookFind"
      />

      <!-- 标记抽屉：划线 / 书签 / 备注 -->
      <WebReadingMarksDrawer
        v-if="marksOpen"
        :marks="webSortedMarks"
        :lost-ids="webMarkLostIds"
        :note-editing-id="markNoteEditingId"
        :note-draft="markNoteDraft"
        @export-all="exportAllWebMarks"
        @close="marksOpen = false"
        @jump="jumpToWebMark"
        @start-edit-note="(item) => { markNoteEditingId = item.id; markNoteDraft = item.note || '' }"
        @relocate="(item) => { relocatingMarkId = item.id; marksOpen = false }"
        @remove="removeWebMark"
        @save-note="saveMarkNote"
        @update:note-draft="markNoteDraft = $event"
      />

      <footer
        v-show="readingToolsVisible || readingToolsLocked"
        class="web-reading-chrome bottom"
        @mouseenter="clearReadingHideTimer"
      >
        <button type="button" :disabled="readingBusy || !canPrevChapter" @click="changeChapter('previous')">上一章</button>
        <button type="button" class="web-reading-progress" :title="readingProgressLabel" @click="openCatalog">{{ readingProgressLabel }}</button>
        <button type="button" :disabled="readingBusy || !canNextChapter" @click="changeChapter('next')">下一章</button>
      </footer>
    </div>

    <n-drawer v-model:show="showPreview" placement="bottom" :height="430">
      <n-drawer-content title="下载前预览" closable>
        <div v-if="downloadPreview" class="dl-progress">
          <strong>{{ downloadPreview.bookTitle || '未识别书名' }}</strong>
          <div>作者：{{ downloadPreview.author || '未识别' }} · 目录 {{ downloadPreview.chapterCount }} 章</div>
          <div>前几章：{{ downloadPreview.chapterTitles.join('、') }}</div>
          <strong>样本：{{ downloadPreview.sampleTitle }}</strong>
          <p v-if="downloadPreview.sampleError" role="alert">样本提取失败：{{ downloadPreview.sampleError }}</p>
          <div v-else class="download-preview-sample">{{ downloadPreview.sampleBody || '没有可预览的正文' }}</div>
          <n-button type="primary" :loading="downloading" @click="confirmDownload">确认下载这本书</n-button>
        </div>
      </n-drawer-content>
    </n-drawer>

    <!-- Download progress drawer -->
    <n-drawer v-model:show="showProgress" placement="bottom" :height="240">
      <n-drawer-content title="下载进度" closable>
        <div v-if="downloadProgress" class="dl-progress">
          <div class="dl-title">{{ downloadProgress.title }}</div>
          <n-progress
            type="line"
            :percentage="downloadProgress.total > 0 ? Math.round((downloadProgress.done + downloadProgress.failed) / downloadProgress.total * 100) : 0"
            :status="downloadProgress.status === 'error' ? 'error' : downloadProgress.status === 'done' ? 'success' : 'default'"
          />
          <div class="dl-stats">
            <span>已下 {{ downloadProgress.done }} / {{ downloadProgress.total }} 章</span>
            <n-tag v-if="downloadProgress.failed > 0" size="small" type="warning">
              {{ downloadProgress.failed }} 失败
            </n-tag>
            <n-tag v-if="downloadProgress.status === 'done'" size="small" type="success">完成</n-tag>
            <n-tag v-if="downloadProgress.status === 'error'" size="small" type="error">有失败</n-tag>
            <n-tag v-if="downloadProgress.status === 'cancelled'" size="small" type="warning">已取消</n-tag>
          </div>
          <div v-if="downloadProgress.currentTitle" class="dl-current">
            正在下载：{{ downloadProgress.currentTitle }}
          </div>
          <div v-if="downloadProgress.lastError" class="dl-error">
            错误：{{ downloadProgress.lastError }}
          </div>
          <div v-if="progressEnded && downloadProgress.qualityIssueCount" class="dl-error">
            质量检查发现 {{ downloadProgress.qualityIssueCount }} 项疑似问题，可到书库核对。
          </div>
          <div v-if="progressEnded" class="dl-failed">
            <div class="dl-failed-title">失败章节</div>
            <ul v-if="failedChapterRows.length > 0" class="dl-failed-list">
              <li v-for="row in failedChapterRows" :key="row.chapterId">
                <span class="dl-failed-index">{{ row.index }}</span>
                <span class="dl-failed-name">{{ row.title }}</span>
                <span class="dl-failed-reason">{{ row.reason }}</span>
              </li>
            </ul>
            <div v-else class="dl-failed-empty">没有失败章节</div>
            <div v-if="failedChapterRows.length > 0" class="dl-retry-sample">
              <n-button
                size="small"
                secondary
                :loading="retryingFailed"
                :disabled="downloading || !downloadProgress?.bookId"
                @click="retryFailedChapters"
              >
                只补失败章
              </n-button>
            </div>
          </div>
          <div class="dl-actions">
            <n-button
              v-if="downloading"
              size="small"
              quaternary
              type="error"
              @click="cancelDownload"
            >
              取消下载
            </n-button>
            <n-button
              v-if="canOpenDownloadedBook"
              type="primary"
              size="small"
              @click="openThisBook"
            >
              打开这本书
            </n-button>
            <n-button size="small" secondary @click="showProgress = false">关闭</n-button>
          </div>
        </div>
        <div v-else class="dl-waiting">等待下载开始…</div>
      </n-drawer-content>
    </n-drawer>

    <!-- 整站镜像：列表页批量入书库 -->
    <n-drawer v-model:show="showMirror" placement="right" :width="440">
      <n-drawer-content title="整站镜像" closable>
        <div class="mirror-panel">
          <p class="mirror-hint">从当前分类 / 作者 / 搜索结果页批量下载同站的书。每本都走「下载本书」同一条通道，按本串行。</p>
          <div class="mirror-options">
            <label>最多本数
              <n-input-number v-model:value="mirrorMaxBooks" size="small" :min="1" :max="50" />
            </label>
            <label>最多页数
              <n-input-number v-model:value="mirrorMaxPages" size="small" :min="1" :max="10" />
            </label>
          </div>
          <div class="mirror-actions">
            <n-button type="primary" size="small" :loading="mirrorBusy" :disabled="mirrorRunning || downloading" @click="startMirrorJob()">开始镜像</n-button>
            <n-button v-if="mirrorCanResume" size="small" secondary :loading="mirrorBusy" :disabled="mirrorRunning || downloading" @click="startMirrorJob(true)">继续上次</n-button>
            <n-button size="small" quaternary type="error" :disabled="!mirrorRunning" @click="cancelMirrorJob">取消镜像</n-button>
          </div>
          <div v-if="mirrorError" class="dl-error" role="alert">{{ mirrorError }}</div>
          <div v-if="mirrorProgress" class="dl-progress">
            <div class="dl-title">{{ mirrorStatusText }} · {{ mirrorProgress.seedUrl }}</div>
            <n-progress
              type="line"
              :percentage="mirrorProgress.total > 0 ? Math.round((mirrorProgress.done + mirrorProgress.failed + mirrorProgress.skipped) / mirrorProgress.total * 100) : 0"
              :status="mirrorProgress.status === 'error' ? 'error' : mirrorProgress.status === 'done' ? 'success' : mirrorProgress.status === 'cancelled' ? 'warning' : 'default'"
            />
            <div class="dl-stats">
              <span>已下 {{ mirrorProgress.done }} / 跳过 {{ mirrorProgress.skipped }} / 失败 {{ mirrorProgress.failed }} / 共 {{ mirrorProgress.total }} 本</span>
              <span>已扫描 {{ mirrorProgress.pagesScanned }} 页</span>
            </div>
            <div v-if="mirrorProgress.currentTitle" class="dl-current">正在下载：{{ mirrorProgress.currentTitle }}</div>
            <div v-if="mirrorProgress.message" class="dl-error">{{ mirrorProgress.message }}</div>
            <ul v-if="mirrorRecentResults.length > 0" class="mirror-results">
              <li v-for="item in mirrorRecentResults" :key="item.url">
                <span class="mirror-name">{{ item.title }}</span>
                <n-tag
                  size="small"
                  :type="item.status === 'downloaded' ? 'success' : item.status === 'skipped' ? 'info' : 'error'"
                >
                  {{ item.status === 'downloaded' ? '已入库' : item.status === 'skipped' ? '已在书库' : '失败' }}
                </n-tag>
                <span v-if="item.message" class="mirror-reason">{{ item.message }}</span>
              </li>
            </ul>
          </div>
        </div>
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<style scoped>
.browse-page {
  color: var(--text-primary);
  background: var(--app-bg);
}

/* 章节工具条：与命令条同一套发丝线语言 */
.web-reading-controls, .web-find-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  margin: 8px 16px 0;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface-1) 82%, transparent);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(18px) saturate(140%);
  z-index: 2;
}

.web-reading-controls button, .web-find-row button {
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  padding: 6px 10px;
  font: 12px/1 var(--font-ui);
  cursor: pointer;
  transition: background var(--motion-duration) var(--motion-easing), color var(--motion-duration) var(--motion-easing);
}

.web-reading-controls button:hover:not(:disabled), .web-find-row button:hover:not(:disabled) { background: color-mix(in srgb, var(--focus) 10%, transparent); color: var(--text-primary); }
.web-current-site {
  min-width: 0;
  max-width: 32ch;
  overflow: hidden;
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--surface-2);
  color: var(--text-secondary);
  font: 11px/1.3 var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.web-more { min-width: 0; margin-left: auto; }
.web-more[open] { flex: 1 0 100%; }
.web-more-content { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--space-2); padding-top: var(--space-2); }
.web-shortcut-hint { margin-left: auto; padding-right: 6px; }
.web-more summary, .browser-more summary { list-style: none; border: 1px solid var(--border); border-radius: 8px; padding: 5px 10px; color: var(--text-secondary); background: var(--surface-1); font: 11px/1.4 var(--font-mono); cursor: pointer; transition: border-color var(--motion-duration) var(--motion-easing), color var(--motion-duration) var(--motion-easing), background var(--motion-duration) var(--motion-easing); }
.web-more summary::-webkit-details-marker, .browser-more summary::-webkit-details-marker { display: none; }
.web-more summary:hover, .browser-more summary:hover { border-color: color-mix(in srgb, var(--focus) 40%, transparent); background: color-mix(in srgb, var(--focus) 8%, transparent); color: var(--focus); }
.web-more summary:focus-visible, .browser-more summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

.web-reading-controls button:disabled { opacity: 0.45; cursor: default; }
.web-shortcut-hint { color: var(--text-muted); font-size: 12px; }
.web-find-row input { min-width: 160px; flex: 1; padding: 6px 10px; border: 1px solid color-mix(in srgb, var(--border) 85%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--surface-2) 80%, transparent); color: var(--text-primary); font: inherit; font-size: 13px; }
.web-find-row span { min-width: 70px; text-align: center; }
/* 阅读模式是沉浸层：正文自己滚，工具条浮在上面，不占正文高度。 */
.web-reading-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; background: var(--web-outer); color: var(--web-ink); }
.web-reading-viewport {
  position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden;
  background: var(--web-outer); scrollbar-width: none; overscroll-behavior: contain;
}
.web-reading-viewport::-webkit-scrollbar { width: 0; height: 0; }
/* 与书库阅读器的 .reader-toolbar 同一把尺子：56px 高、24px 内边距、13px 字。
   两个阅读入口长得像同一家做的，比各写一套更容易维护。 */
.web-reading-chrome {
  position: absolute; z-index: 4;
  display: flex; align-items: center; gap: 4px; min-height: 56px; padding: 6px 24px;
  color: var(--web-ink); background: color-mix(in srgb, var(--web-paper) 94%, transparent);
  backdrop-filter: blur(6px); transition: opacity 160ms ease, transform 160ms ease;
}
.web-reading-chrome.top { top: 0; left: 0; right: 0; border-bottom: 1px solid color-mix(in srgb, var(--web-ink) 12%, transparent); }
/* 底栏改成和书库阅读器一样的深色浮层胶囊：同样是「阅读时浮在纸上的控制条」。
   原来是一条通栏白条，跟另一个阅读器完全不是一套语言。 */
.web-reading-chrome.bottom {
  left: 50%; right: auto; transform: translateX(-50%);
  bottom: 18px; width: max-content; max-width: calc(100% - 32px);
  min-height: 0; padding: 7px 10px; border: 1px solid rgba(233, 220, 188, 0.16); border-radius: 18px;
  background: rgba(24, 28, 25, 0.88); color: rgba(244, 235, 211, 0.82);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 245, 216, 0.08);
  backdrop-filter: blur(14px) saturate(0.82);
}
.web-reading-stage.tools-hidden .web-reading-chrome { opacity: 0; pointer-events: none; }
.web-reading-stage.tools-hidden .web-reading-chrome.top { transform: translateY(-100%); }
.web-reading-stage.tools-hidden .web-reading-chrome.bottom { transform: translate(-50%, 100%); }
.web-reading-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.web-chrome-actions { margin-left: auto; display: flex; align-items: center; gap: 2px; }
.web-reading-chrome button, .web-reading-panel button {
  border: 0; border-radius: 8px; background: transparent; color: inherit;
  padding: 6px 10px; font-size: 13px; line-height: 1.4; cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.web-reading-chrome button:hover { background: color-mix(in srgb, var(--web-ink) 8%, transparent); }
.web-reading-chrome.bottom button { color: rgba(244, 235, 211, 0.86); }
.web-reading-chrome.bottom button:hover { background: rgba(244, 235, 211, 0.12); }
.web-reading-chrome.bottom button:disabled { color: rgba(244, 235, 211, 0.34); }
/* 图标 + 文字：尺寸与书库阅读器顶栏一致（16px 图标、4px 间距、13px 字）。 */
.web-reading-chrome.top button {
  display: inline-flex; align-items: center; gap: 4px;
}
.web-reading-chrome.top button svg {
  width: 16px; height: 16px; flex: 0 0 auto;
  fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round;
}

/* 顶栏里的次要动作（自动 / 听书 / 加书架）压一档，别和「目录 / 搜索 / 标记」抢注意力。 */
.web-reading-chrome.top .web-chrome-actions button.secondary { color: color-mix(in srgb, var(--web-ink) 58%, transparent); }
.web-reading-chrome.top .web-chrome-actions button.secondary:hover { color: var(--web-ink); }
/* 分组竖线：导航动作 | 朗读 / 自动 / AI | 书架 / 排版 */
.web-chrome-sep { width: 1px; height: 16px; margin: 0 6px; background: color-mix(in srgb, var(--web-ink) 14%, transparent); }
.web-reading-chrome button:hover:not(:disabled), .web-reading-panel button:hover { background: color-mix(in srgb, var(--web-ink) 10%, transparent); }
.web-reading-chrome button.active, .web-reading-panel button.active { background: color-mix(in srgb, var(--web-ink) 18%, transparent); font-weight: 600; }
.web-reading-chrome button:disabled { opacity: 0.4; cursor: default; }
.web-reading-progress { font-variant-numeric: tabular-nums; }
.web-reading-panel {
  position: absolute; z-index: 5; top: 52px; right: 14px; display: grid; gap: 8px;
  width: min(460px, calc(100% - 28px)); padding: 14px;
  border-radius: 14px; background: var(--web-paper); color: var(--web-ink); box-shadow: var(--shadow-card);
}
.web-panel-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.web-panel-row span { width: 36px; font-size: 12px; opacity: 0.7; }
.web-panel-hint { margin: 0; font-size: 12px; opacity: 0.6; }
/* 排版面板已拆成 browse/WebReadingPanel.vue（自带同一份浮层样式与按钮规则）。
   下面这些 .web-reading-panel 系样式现在只服务 AI 面板，M4.4 拆它时一并搬走。 */
/* AI 面板：文字说明 + 一个主行动，排版沿用 .web-reading-panel 的浮层样式 */
.web-panel-row button.primary { background: color-mix(in srgb, var(--web-ink) 26%, transparent); font-weight: 600; }
.web-panel-row button:disabled { opacity: 0.45; cursor: default; }

.web-reading-article {
  box-sizing: border-box; width: min(100%, var(--web-width)); margin: 0 auto;
  min-height: 100%; padding: 56px var(--web-pad) 96px;
  background: var(--web-paper); color: var(--web-ink);
  font: var(--web-size)/var(--web-line) var(--web-font); white-space: pre-wrap; overflow-wrap: anywhere;
}
/* 单栏 / 双栏：正文按栏横向铺开，一屏就是一页。
   栏距取两倍左右留白，于是每栏步长恰好是「一屏宽 ÷ 栏数」，翻页按屏对齐。 */
.web-reading-viewport.reading-columns { overflow-x: auto; overflow-y: hidden; }
.web-reading-viewport.reading-columns .web-reading-article {
  width: 100%; min-height: 0; height: 100%; margin: 0;
  padding: 56px var(--web-col-pad) 64px;
  column-gap: calc(var(--web-col-pad) * 2);
  column-fill: auto;
}
.web-reading-viewport.reading-columns-1 .web-reading-article { column-count: 1; }
/* 一屏一页时也得守版心：原先 width:100% 把行宽拉到整个窗口（18px 下一行 59 字，远超中文舒服的 30~40 字）。
   左右内边距按「(窗口宽 - 版心宽) / 2」算，翻页步长仍是一屏宽，所以页对齐不受影响。 */
.web-reading-viewport.reading-columns-1 .web-reading-article {
  padding-left: max(24px, calc((100% - var(--web-width)) / 2));
  padding-right: max(24px, calc((100% - var(--web-width)) / 2));
}
.web-reading-viewport.reading-columns-2 .web-reading-article { column-count: 2; }
.web-reading-section + .web-reading-section {
  margin-top: 3em;
  padding-top: 2.4em;
  border-top: 1px solid color-mix(in srgb, var(--web-ink) 12%, transparent);
}

.web-reading-append-error { color: var(--negative, #d64545); }

.web-reading-article h1 { font-size: 1.35em; font-weight: 600; line-height: 1.5; text-align: center; margin: 0.6em 0 1.6em; }
.web-reading-article p { margin: 0 0 var(--web-spacing); text-indent: var(--web-indent); }
.web-reading-article p.focused { background: color-mix(in srgb, var(--web-ink) 7%, transparent); border-radius: 4px; }
.web-reading-article p.speaking { background: color-mix(in srgb, var(--web-ink) 13%, transparent); border-radius: 4px; }
.web-reading-end { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 32px; padding-top: 18px; font-size: 13px; opacity: 0.8; border-top: 1px solid color-mix(in srgb, var(--web-ink) 14%, transparent); }
.web-reading-end button { border: 0; border-radius: 999px; padding: 6px 14px; background: color-mix(in srgb, var(--web-ink) 12%, transparent); color: inherit; font-size: 13px; cursor: pointer; }

/* 书内搜索命中与划线：与本地阅读器同观感 */
.web-reading-article mark.web-hit { background: color-mix(in srgb, #ffb300 55%, transparent); color: inherit; border-radius: 3px; padding: 0 1px; }
.web-reading-article mark.web-hl { background: color-mix(in srgb, #ffd078 60%, transparent); color: inherit; border-radius: 3px; padding: 0 1px; }

/* 选区工具条：贴选区浮出，工具条本体在正文层之上 */
.web-note-actions button, .web-ai-actions button, .web-ai-head button {
  border: 0; border-radius: 8px; padding: 5px 10px; background: color-mix(in srgb, var(--web-ink) 10%, transparent);
  color: inherit; font: inherit; font-size: 13px; cursor: pointer;
}
.web-note-actions button:hover, .web-ai-actions button:hover, .web-ai-head button:hover { background: color-mix(in srgb, var(--web-ink) 18%, transparent); }
.web-note-actions button.primary { background: color-mix(in srgb, var(--web-ink) 26%, transparent); font-weight: 600; }
.web-note-actions button:disabled { opacity: 0.45; cursor: default; }

.web-first-chapter-offer {
  position: fixed; z-index: 24; left: 50%; top: 40%; transform: translate(-50%, -50%);
  width: min(340px, calc(100vw - 16px));
  display: flex; flex-direction: column; gap: 8px; padding: 16px;
  border: 1px solid color-mix(in srgb, var(--web-ink) 18%, transparent);
  border-radius: 12px; background: var(--web-paper); color: var(--web-ink);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.22);
}
.web-first-chapter-offer p { margin: 0; font-size: 13px; color: color-mix(in srgb, var(--web-ink) 78%, transparent); }
.web-first-chapter-actions { display: flex; justify-content: flex-end; gap: 8px; }
.web-first-chapter-actions button {
  padding: 6px 14px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--web-ink) 20%, transparent);
  background: transparent; color: inherit; font: inherit; cursor: pointer;
}
.web-first-chapter-actions button.primary {
  background: color-mix(in srgb, var(--web-ink) 88%, transparent); color: var(--web-paper); border-color: transparent;
}
.web-note-editor {
  position: fixed; z-index: 21; width: min(340px, calc(100vw - 16px));
  display: flex; flex-direction: column; gap: 8px; padding: 14px;
  border: 1px solid color-mix(in srgb, var(--web-ink) 18%, transparent);
  border-radius: 12px; background: var(--web-paper); color: var(--web-ink);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.22);
}
.web-note-editor textarea { width: 100%; resize: vertical; padding: 8px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--web-ink) 20%, transparent); background: color-mix(in srgb, var(--web-ink) 4%, transparent); color: inherit; font: inherit; font-size: 13px; }
.web-note-excerpt { max-height: 72px; overflow: auto; padding: 8px; border-radius: 8px; background: color-mix(in srgb, var(--web-ink) 7%, transparent); font-size: 12px; line-height: 1.5; opacity: 0.85; }
.web-note-actions { display: flex; justify-content: flex-end; gap: 6px; }

.web-ai-panel {
  position: absolute; z-index: 22; right: 14px; bottom: 64px; width: min(420px, calc(100% - 28px));
  max-height: 50vh; display: flex; flex-direction: column; gap: 8px; padding: 14px;
  border: 1px solid color-mix(in srgb, var(--web-ink) 18%, transparent);
  border-radius: 14px; background: var(--web-paper); color: var(--web-ink);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.22);
}
.web-ai-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.web-ai-body { overflow: auto; white-space: pre-wrap; font-size: 14px; line-height: 1.7; }
.web-ai-actions { display: flex; justify-content: flex-end; }

/* 两栏：左侧常驻上下文栏，右侧命令条 + 网页 / 起始页 */
.browse-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.browse-side {
  display: flex;
  flex: 0 0 264px;
  flex-direction: column;
  gap: 10px;
  width: 264px;
  padding: 12px;
  overflow-y: auto;
  border-right: 1px solid var(--border);
  background: color-mix(in srgb, var(--surface-1) 42%, transparent);
}

.browse-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.side-block {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface-1);
  box-shadow: var(--shadow-card);
}

.side-label {
  margin: 0 0 6px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
  color: var(--focus);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.16em;
}

.side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.side-count {
  color: var(--focus);
  font: 10px/1 var(--font-mono);
}

/* 侧栏常用网站：起始页是完整的管理面，这里只保证「收藏完随时能点回去」。 */
.side-fav {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  max-height: 38%;
  min-height: 0;
}

.side-fav-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.side-fav-add {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: transparent;
  color: var(--text-muted);
  font: 12px/1 var(--font-mono);
  cursor: pointer;
}

.side-fav-add:hover {
  border-color: var(--hover-line);
  color: var(--text-primary);
  background: var(--hover);
}

.side-fav-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.side-fav-row {
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: 7px;
  transition: background var(--motion-duration) var(--motion-easing);
}

.side-fav-row:hover { background: var(--hover); }
.side-fav-row.current { background: color-mix(in srgb, var(--focus) 10%, transparent); }

.side-fav-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 4px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.side-fav-badge {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border-radius: 4px;
  background: color-mix(in srgb, var(--fav-color, var(--focus)) 18%, transparent);
  color: var(--fav-color, var(--focus));
  font: 600 11px/1 var(--font-mono);
}

.side-fav-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.side-fav-title,
.side-fav-host {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side-fav-title { color: var(--text-primary); font-size: 12px; font-weight: 600; }
.side-fav-host { color: var(--text-muted); font: 10px/1.3 var(--font-mono); }

.side-fav-tools {
  display: flex;
  flex: 0 0 auto;
  gap: 1px;
  padding-right: 3px;
  opacity: 0;
  transition: opacity var(--motion-duration) var(--motion-easing);
}

.side-fav-row:hover .side-fav-tools,
.side-fav-row:focus-within .side-fav-tools { opacity: 1; }

.side-fav-tools button {
  padding: 2px 5px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.side-fav-tools button:hover { background: var(--hover); color: var(--text-primary); }

.side-fav-empty {
  width: 100%;
  padding: 10px 8px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
  cursor: pointer;
}

.side-fav-empty small { font-size: 11px; opacity: 0.8; }
.side-fav-empty:hover { border-color: var(--hover-line); color: var(--text-secondary); }

.side-recent {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 180px;
  padding-bottom: 4px;
}

.side-note {
  margin: 0 2px;
  color: var(--text-muted);
  font: 10px/1.7 var(--font-mono);
  letter-spacing: 0.06em;
}

.browse-side .browser-action-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  min-height: 0;
  margin: 8px 0 0;
  padding: 0;
  border-top: 0;
}

.browse-side .site-status {
  font-size: 11px;
}

.browse-side .browser-actions {
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
}

.browse-side .browser-actions :deep(.n-button) {
  width: 100%;
  justify-content: flex-start;
}

.browse-side .browser-more {
  width: 100%;
}

.browse-side .browser-more summary {
  width: 100%;
  /* 它和上面两颗 secondary 按钮同一列，但原来是 11px 等宽字 + 白底描边，
     看着就像一个输入框。这里拉回按钮的字形字号並补一个展开箭头。 */
  display: flex; align-items: center; justify-content: center; gap: 6px;
  padding: 6px 10px;
  font: inherit; font-size: 13px;
  color: var(--text-secondary);
}
.browse-side .browser-more summary::after {
  content: '▾'; font-size: 10px; line-height: 1; opacity: 0.7;
}
.browse-side .browser-more[open] summary::after { content: '▴'; }

.browse-side .browser-more-content {
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 6px;
  padding-top: 8px;
}

.side-inline {
  display: flex;
  gap: 4px;
}

.side-inline button,
.side-tool {
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-1);
  color: var(--text-secondary);
  font: 11px/1 var(--font-mono);
  cursor: pointer;
}

.side-inline button {
  flex: 1;
  padding: 6px 4px;
}

.side-tool {
  width: 100%;
  text-align: left;
}

.side-inline button:hover,
.side-tool:hover:not(:disabled) {
  border-color: var(--hover-line);
  color: var(--text-primary);
  background: var(--surface-2);
}

.side-tool:disabled {
  color: var(--disabled);
  cursor: default;
}

.browse-canvas {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.browse-slot {
  position: absolute;
  inset: 0;
}

/* 命令条：只有导航与地址，操作搬到左栏 */
.browse-toolbar {
  position: relative;
  z-index: 3;
  display: block;
  height: auto;
  margin: 12px 14px 0;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface-1) 86%, transparent);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(20px) saturate(140%);
}

.browser-nav-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 2px;
}

.nav-group {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-1);
}

.nav-group .browser-icon-button + .browser-icon-button {
  border-left: 1px solid var(--border);
}

.address-field {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 120px;
}

.address-icon {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--text-muted);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
  transition: color var(--motion-duration) var(--motion-easing);
}

.address-field:focus-within .address-icon {
  color: var(--focus);
}

.address-hint {
  position: absolute;
  right: 8px;
  padding: 3px 5px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-muted);
  font: 10px/1 var(--font-mono);
  letter-spacing: 0.12em;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--motion-duration) var(--motion-easing);
}

.address-field:focus-within .address-hint {
  opacity: 1;
}

.browser-nav-row input {
  width: 100%;
  min-width: 0;
  height: 34px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0 54px 0 32px;
  color: var(--text-primary);
  background: var(--surface-2);
  font: 13px/1 var(--font-mono);
  letter-spacing: 0.01em;
  transition: border-color var(--motion-duration) var(--motion-easing), background var(--motion-duration) var(--motion-easing), box-shadow var(--motion-duration) var(--motion-easing);
}

.browser-nav-row input::placeholder {
  color: var(--text-muted);
  font-family: var(--font-ui);
  letter-spacing: 0;
}

.browser-nav-row input:hover {
  border-color: var(--hover-line);
}

.browser-nav-row input:focus {
  border-color: var(--focus);
  background: var(--surface-1);
  box-shadow: var(--input-ring);
}

.browser-nav-row input:focus:not(:focus-visible) {
  outline: none;
}

.browser-icon-button {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 0;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
  transition: background var(--motion-duration) var(--motion-easing), color var(--motion-duration) var(--motion-easing);
}

.browser-icon-button:hover:not(:disabled) {
  background: var(--surface-2);
  color: var(--text-primary);
}

.browser-icon-button:active:not(:disabled) {
  background: var(--surface-3);
}

.browser-icon-button:focus-visible,
.browser-open-button:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.browser-icon-button:disabled {
  color: var(--disabled);
  cursor: default;
}

.browser-icon-button svg,
.site-status svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.browser-open-button {
  height: 34px;
  flex: 0 0 auto;
  border: 0;
  border-radius: 999px;
  padding: 0 18px;
  color: var(--on-accent);
  background: var(--focus);
  font: 600 13px/1 var(--font-ui);
  letter-spacing: 0.01em;
  cursor: pointer;
  transition: filter var(--motion-duration) var(--motion-easing), transform var(--motion-duration) var(--motion-easing);
}

.browser-open-button:hover:not(:disabled) {
  filter: brightness(1.06);
}

.browser-open-button:active:not(:disabled) {
  transform: translateY(1px);
}

.browser-open-button:disabled {
  background: var(--disabled);
  cursor: default;
}

.site-status {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--text-secondary);
  font: 11px/1.4 var(--font-mono);
  letter-spacing: 0.04em;
}

.site-status::before {
  content: '';
  width: 6px;
  height: 6px;
  flex: 0 0 6px;
  border-radius: 1px;
  background: var(--disabled);
}

.site-status:not(.inactive)::before {
  background: var(--focus);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 14%, transparent);
}

.site-status span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-status.inactive {
  color: var(--text-muted);
}

.browser-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  justify-content: flex-end;
}

.browser-more {
  min-width: 0;
}

.browser-more[open] {
  flex: 1 0 100%;
}

.browser-more-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  padding-top: var(--space-2);
}

/* 加载指示：一条贴着命令条底边的细扫描线 */
.browse-loading {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 2px;
  height: 1px;
  overflow: hidden;
  pointer-events: none;
}

.browse-loading span {
  display: block;
  width: 30%;
  height: 100%;
  background: linear-gradient(90deg, transparent, var(--focus), transparent);
  animation: browse-loading-slide 1.1s linear infinite;
}

@keyframes browse-loading-slide {
  from { transform: translateX(-110%); }
  to { transform: translateX(380%); }
}

/* ---------- 起始页：网格 + 左侧强调竖线的编辑版式 ---------- */
.start-page {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  padding: clamp(20px, 3vw, 44px);
}

.start-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(to right, var(--grid-line) 1px, transparent 1px),
    linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px);
  background-size: 64px 64px;
  -webkit-mask-image: radial-gradient(110% 100% at 20% 20%, #000 30%, transparent 82%);
  mask-image: radial-gradient(110% 100% at 20% 20%, #000 30%, transparent 82%);
}

.start-glow {
  position: absolute;
  left: 32%;
  top: -240px;
  width: 820px;
  height: 440px;
  transform: translateX(-50%);
  background: radial-gradient(50% 50% at 50% 50%, color-mix(in srgb, var(--focus) 14%, transparent), transparent 72%);
}

.start-stage {
  position: relative;
  z-index: 1;
  width: min(760px, 100%);
  margin: auto;
  padding-left: clamp(16px, 2.4vw, 26px);
  border-left: 2px solid var(--focus);
}

.start-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 22px;
}

.start-kicker {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text-muted);
  font: 10px/1 var(--font-mono);
  letter-spacing: 0.14em;
}

.start-dot {
  width: 6px;
  height: 6px;
  border-radius: 1px;
  background: var(--focus);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 14%, transparent);
}

.start-top-note {
  color: var(--text-muted);
  font: 10px/1 var(--font-mono);
  letter-spacing: 0.12em;
}

.start-title {
  margin: 0;
  color: var(--text-primary);
  font-size: clamp(34px, 4vw, 54px);
  font-weight: 650;
  line-height: 1.1;
  letter-spacing: -0.02em;
}

.start-title em {
  font-style: normal;
  color: var(--focus);
}

.start-sub {
  max-width: 32em;
  margin: 16px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.9;
}

.start-search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 26px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-1);
  box-shadow: var(--shadow-card);
  transition: border-color var(--motion-duration) var(--motion-easing), box-shadow var(--motion-duration) var(--motion-easing);
}

.start-search:focus-within {
  border-color: var(--focus);
  box-shadow: var(--input-ring), var(--shadow-card);
}

.start-prompt {
  margin-left: 8px;
  color: var(--focus);
  font: 14px/1 var(--font-mono);
}

.start-search input {
  flex: 1;
  min-width: 0;
  height: 38px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: 13px/1 var(--font-mono);
  outline: none;
}

.start-search input::placeholder {
  color: var(--text-muted);
  font-family: var(--font-ui);
}

.start-search button {
  flex: 0 0 auto;
  height: 38px;
  padding: 0 20px;
  border: 0;
  border-radius: 999px;
  color: var(--on-accent);
  background: var(--focus);
  font: 600 13px/1 var(--font-ui);
  cursor: pointer;
  transition: filter var(--motion-duration) var(--motion-easing);
}

.start-search button:hover {
  filter: brightness(1.07);
}

/* 三条规格：只用两类发丝线，不用卡片 */
.start-meta {
  display: flex;
  flex-wrap: wrap;
  margin: 26px 0 0;
  padding: 0;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  list-style: none;
}

.start-meta li {
  flex: 1 1 150px;
  min-width: 0;
  padding: 12px 16px 12px 0;
}

.start-meta li + li {
  padding-left: 16px;
  border-left: 1px solid var(--border);
}

.start-meta b {
  display: block;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
}

.start-meta span {
  display: block;
  margin-top: 4px;
  color: var(--text-muted);
  font: 11px/1.5 var(--font-mono);
  letter-spacing: 0.02em;
}

.start-foot {
  margin: 22px 0 0;
  color: var(--text-muted);
  font: 10px/1.6 var(--font-mono);
  letter-spacing: 0.1em;
}

/* ---------- 左栏里的继续阅读 ---------- */
.recent-list {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.recent-row {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 2px;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--motion-duration) var(--motion-easing);
}

.recent-list li:last-child .recent-row {
  border-bottom: 0;
}

.recent-row:hover {
  background: var(--hover);
}

.recent-index {
  flex: 0 0 16px;
  color: var(--text-muted);
  font: 10px/1 var(--font-mono);
  letter-spacing: 0.06em;
}

.recent-thumb {
  flex: 0 0 26px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 36px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background-image: linear-gradient(150deg, color-mix(in srgb, var(--focus) 18%, var(--surface-2)), var(--surface-3));
  background-size: cover;
  background-position: center;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}

.recent-thumb.has-cover {
  color: transparent;
}

.recent-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.recent-title {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-meta {
  overflow: hidden;
  color: var(--text-muted);
  font: 10px/1.3 var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-empty p {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.7;
}

.recent-empty strong {
  display: block;
  margin-bottom: 4px;
  color: var(--text-primary);
  font-weight: 600;
}

@media (max-width: 1180px) {
  .browse-side {
    flex-basis: 232px;
    width: 232px;
  }
}

@media (max-height: 720px) {
  .start-title {
    font-size: clamp(28px, 3vw, 40px);
  }

  .start-top {
    margin-bottom: 14px;
  }

  .start-sub {
    margin-top: 10px;
  }

  .start-search {
    margin-top: 18px;
  }

  .start-meta {
    margin-top: 18px;
  }
}

.dl-progress {
  padding: var(--space-2) 0;
  color: var(--text-primary);
}

.dl-waiting {
  color: var(--text-secondary);
  text-align: center;
  padding: var(--space-6);
}

.dl-title {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: var(--space-2);
}

.mirror-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.mirror-hint {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
}

.mirror-options {
  display: flex;
  gap: var(--space-4);
  flex-wrap: wrap;
}

.mirror-options label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 13px;
  color: var(--text-secondary);
}

.mirror-actions {
  display: flex;
  gap: var(--space-2);
}

.mirror-results {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow: auto;
}

.mirror-results li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 13px;
}

.mirror-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mirror-reason {
  color: var(--text-secondary);
  font-size: 12px;
}

.dl-stats {
  font-size: 13px;
  color: var(--text-secondary);
  margin-top: var(--space-2);
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.dl-current {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: var(--space-1);
}

.dl-error {
  font-size: 12px;
  color: var(--error);
  margin-top: var(--space-1);
}

.dl-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.dl-failed {
  margin-top: var(--space-2);
  color: var(--text-primary);
  font-size: 12px;
}

.dl-failed-title {
  font-weight: 600;
  margin-bottom: var(--space-1);
}

.dl-failed-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 72px;
  overflow: auto;
}

.dl-failed-list li {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
  padding: 2px 0;
}

.dl-failed-index {
  flex: 0 0 auto;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.dl-failed-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dl-failed-reason {
  flex: 0 1 auto;
  margin-left: auto;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dl-failed-empty {
  color: var(--text-muted);
}
.download-preview-sample {
  white-space: pre-wrap;
  max-height: 120px;
  overflow: auto;
  padding: 8px;
  border: 1px solid var(--line);
}

.dl-retry-sample {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
  color: var(--text-muted);
}

@media (max-width: 900px) {
  .browser-action-row {
    align-items: flex-start;
    flex-direction: column;
  }

  .browser-actions {
    justify-content: flex-start;
  }
}

@media (max-width: 560px) {
  .browser-nav-row,
  .browser-action-row {
    padding: var(--space-2);
  }

  .browser-nav-row {
    flex-wrap: wrap;
  }

  .browser-nav-row input {
    order: 1;
    flex-basis: calc(100% - 72px);
  }

  .browser-open-button {
    order: 2;
  }
}

@media (prefers-reduced-motion: reduce) {
  .browser-icon-button,
  .browser-open-button,
  .browser-nav-row input,
  .browse-page :deep(.n-button) {
    transition: none;
  }
}
/* 地址栏右侧的收藏星标：同域名算同一站，已收藏时实心。 */
.address-star {
  position: absolute;
  right: 44px;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: color var(--motion-duration) var(--motion-easing), background var(--motion-duration) var(--motion-easing);
}

.address-star svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linejoin: round;
}

.address-star:hover:not(:disabled) { background: var(--hover); color: var(--text-primary); }
.address-star.saved { color: var(--focus); }
.address-star.saved svg { fill: currentColor; }
.address-star:disabled { opacity: 0.35; cursor: default; }
.address-star:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }

/* 起始页底部的常用网站：与左侧栏同一套卡片语言，只用一条细分隔线起头。 */
.start-fav {
  position: relative;
  z-index: 1;
  width: min(760px, 100%);
  margin: 0 auto clamp(12px, 2vw, 24px);
  padding: clamp(14px, 1.6vw, 20px) 0 0;
  border-top: 1px solid var(--border);
}

.start-fav-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.start-fav-label {
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--text-muted);
  text-transform: uppercase;
}

.start-fav-add {
  padding: 3px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: color var(--motion-duration) var(--motion-easing), border-color var(--motion-duration) var(--motion-easing);
}

.start-fav-add:hover { color: var(--text-primary); border-color: var(--hover-line); }

.start-fav-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
  margin-bottom: 10px;
}

.start-fav-editor label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  color: var(--text-muted);
}

.start-fav-editor label.url { flex: 1 1 320px; }

.start-fav-editor input {
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface-1);
  color: var(--text-primary);
  font: inherit;
  font-size: 13px;
}

.start-fav-editor input:focus { outline: none; border-color: var(--focus); }

.start-fav-editor-actions { display: flex; gap: 6px; }

.start-fav-editor-actions button {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.start-fav-editor-actions button.primary {
  border-color: transparent;
  background: var(--focus);
  color: #fff;
}

.start-fav-editor-actions button:disabled { opacity: 0.5; cursor: default; }

.start-fav-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.start-fav-card {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-1);
  transition: border-color var(--motion-duration) var(--motion-easing), transform var(--motion-duration) var(--motion-easing);
}

.start-fav-card:hover,
.start-fav-card:focus-within { border-color: var(--hover-line); transform: translateY(-1px); }

.start-fav-main {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.start-fav-badge {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: 5px;
  background: color-mix(in srgb, var(--fav-color, var(--focus)) 18%, transparent);
  color: var(--fav-color, var(--focus));
  font: 600 13px/1 var(--font-mono);
}

.start-fav-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }

.start-fav-text strong,
.start-fav-text small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.start-fav-text strong { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.start-fav-text small { font-size: 11px; color: var(--text-muted); }

.start-fav-tools {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  padding: 0 8px 6px;
  opacity: 0;
  transition: opacity var(--motion-duration) var(--motion-easing);
}

.start-fav-card:hover .start-fav-tools,
.start-fav-card:focus-within .start-fav-tools { opacity: 1; }

.start-fav-tools button {
  padding: 2px 7px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.start-fav-tools button:hover { background: var(--hover); color: var(--text-primary); }

.start-fav-empty {
  margin: 0;
  padding: 12px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}
</style>
