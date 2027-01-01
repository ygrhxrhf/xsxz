import { nextTick, ref, type ComputedRef, type Ref } from 'vue'
import type { BrowseState, ReaderPrefs, WebReadingPrefs } from '@shared/types'
import { scrollTopForVisualPage } from '../readerPager'
import WebReadingCatalog from './WebReadingCatalog.vue'
import type { useWebReading } from './useWebReading'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}
type WebReading = ReturnType<typeof useWebReading>

/**
 * 网页阅读模式的「目录 / 书架 / 排版偏好」域：后台目录与目录弹层、加入网页书架、
 * 阅读偏好与翻页方式的切换（换排版不丢段落锚点）、聚焦模式判定。
 *
 * 从 Browse.vue 整块搬出来；目录与偏好状态来自 useWebReading，视口动作与换章
 * 由 Browse.vue 注入，模板沿用同名变量。
 */
export interface BrowseCatalogPrefsDeps {
  message: BrowseMessage
  readingPage: WebReading['readingPage']
  state: Ref<BrowseState>
  catalogOpen: WebReading['catalogOpen']
  catalogChapters: WebReading['catalogChapters']
  catalogIndex: WebReading['catalogIndex']
  catalogBusy: WebReading['catalogBusy']
  readerPrefs: WebReading['readerPrefs']
  webReading: WebReading['webReading']
  readingPaged: WebReading['readingPaged']
  readingColumns: WebReading['readingColumns']
  readingPageIndex: WebReading['readingPageIndex']
  readingCenterParagraph: Ref<number>
  autoScrolling: Ref<boolean>
  ttsSpeaking: ComputedRef<boolean>
  ttsSpokenPara: ComputedRef<number>
  clearReadingHideTimer: () => void
  switchReadingChapter: (url: string, options?: { keepAutoScroll?: boolean }) => Promise<void>
  autoDownloadCurrent: () => Promise<void>
  currentReadingAnchor: () => number
  readingViewportEl: () => HTMLElement | null
  scrollToColumnParagraph: (index: number, behavior?: ScrollBehavior) => void
  syncReadingPage: () => void
  measureColumnsFit: () => void
  saveReadingPosition: (force?: boolean) => void
  scrollToParagraph: (index: number) => void
  autoPageDelay: () => number
}

export function useBrowseCatalogPrefs(deps: BrowseCatalogPrefsDeps) {
  const {
    message,
    readingPage,
    state,
    catalogOpen,
    catalogChapters,
    catalogIndex,
    catalogBusy,
    readerPrefs,
    webReading,
    readingPaged,
    readingColumns,
    readingPageIndex,
    readingCenterParagraph,
    autoScrolling,
    ttsSpeaking,
    ttsSpokenPara,
    clearReadingHideTimer,
    switchReadingChapter,
    autoDownloadCurrent,
    currentReadingAnchor,
    readingViewportEl,
    scrollToColumnParagraph,
    syncReadingPage,
    measureColumnsFit,
    saveReadingPosition,
    scrollToParagraph,
    autoPageDelay,
  } = deps

  const catalogListEl = ref<InstanceType<typeof WebReadingCatalog> | null>(null)
  const shelfSaving = ref(false)

  // ---------------------------------------------------------------------------
  // 目录 / 书架 / 排版
  // ---------------------------------------------------------------------------

  /**
   * 后台取一次目录：底栏的「第 X/Y 章」和全书比例都要靠章节序号。
   *
   * 不能拿它挡住进阅读模式——所以只在后台跑，失败就安静留着，底栏退回只显示本章比例。
   * 主进程对目录有内存缓存，逐章调用命中缓存，不会每翻一章打站点。
   */
  async function ensureReadingCatalog() {
    const url = readingPage.value?.url
    if (!url) return
    try {
      const res = await window.api.browse.chapterCatalog({ catalogUrl: '', url })
      if (!res.ok) return
      catalogChapters.value = res.chapters
      catalogIndex.value = res.currentIndex
    } catch {
      /* 拿不到目录就不显示全书比例 */
    }
  }

  async function openCatalog() {
    if (catalogOpen.value) {
      catalogOpen.value = false
      return
    }
    catalogOpen.value = true
    catalogBusy.value = true
    clearReadingHideTimer()
    try {
      const res = await window.api.browse.chapterCatalog({ catalogUrl: '', url: readingPage.value?.url })
      if (!res.ok) {
        catalogChapters.value = []
        catalogIndex.value = -1
        message.warning(res.message || '没有识别到目录，可用上一章 / 下一章')
        return
      }
      catalogChapters.value = res.chapters
      catalogIndex.value = res.currentIndex
      await nextTick()
      catalogListEl.value?.scrollToCurrent()
    } catch {
      message.warning('目录加载失败')
    } finally {
      catalogBusy.value = false
    }
  }

  async function jumpToCatalogChapter(index: number) {
    const chapter = catalogChapters.value[index]
    if (!chapter) return
    catalogOpen.value = false
    await switchReadingChapter(chapter.url)
  }

  async function addCurrentToShelf() {
    const url = readingPage.value?.url || state.value.url
    if (!url || shelfSaving.value) return
    shelfSaving.value = true
    try {
      const res = await window.api.shelf.add(url)
      if (!res.ok) {
        message.warning(res.message || '加入书架失败')
        return
      }
      const count = res.book.chapters.length
      if (count > 0) {
        message.success(`已加入书架：${res.book.title}（${count} 章），正在自动下载…`)
        void autoDownloadCurrent()
      } else {
        message.success(`已加入书架：${res.book.title}（目录待识别），可点「下载本书」手动下载`)
      }
    } catch {
      message.error('加入书架失败')
    } finally {
      shelfSaving.value = false
    }
  }

  function setReaderPref<K extends keyof ReaderPrefs>(key: K, value: ReaderPrefs[K]) {
    const anchor = currentReadingAnchor()
    readerPrefs.value = { ...readerPrefs.value, [key]: value }
    void window.api.settings.set({ reader: { [key]: value } })
    void nextTick(() => {
      const el = readingViewportEl()
      if (!el) return
      if (readingColumns.value) {
        // 字号 / 行距变了，栏宽跟着变：按段落锚点重新算在第几页。
        el.scrollTop = 0
        scrollToColumnParagraph(anchor)
        syncReadingPage()
        return
      }
      el.scrollLeft = 0
      syncReadingPage()
      if (readingPaged.value)
        el.scrollTop = scrollTopForVisualPage(readingPageIndex.value, el.scrollHeight, el.clientHeight)
    })
    saveReadingPosition()
  }

  function setWebReading<K extends keyof WebReadingPrefs>(key: K, value: WebReadingPrefs[K]) {
    webReading.value = { ...webReading.value, [key]: value }
    void window.api.settings.set({ webReading: { [key]: value } })
    if (key === 'autoSpeed' && autoScrolling.value)
      message.info(
        readingColumns.value
          ? `自动翻页间隔已调（${Math.round(autoPageDelay() / 1000)} 秒一页）`
          : `自动滚动速度 ${value}`,
      )
  }

  /**
   * 翻页方式：滚动 / 单栏 / 双栏。
   * 换栏数时先把当前段落记下来，重排后回到同一段，不让读者丢位置。
   */
  function setPageLayout(mode: 'scroll' | 'single' | 'double') {
    if (!readingPage.value) return
    if (mode === 'scroll') {
      if (!readingPaged.value) return
      const anchor = currentReadingAnchor()
      setReaderPref('readingMode', 'scroll')
      void nextTick(() => scrollToParagraph(anchor))
      return
    }
    const columns: 1 | 2 = mode === 'double' ? 2 : 1
    if (readingPaged.value && webReading.value.columns === columns) return
    const anchor = currentReadingAnchor()
    if (webReading.value.columns !== columns) setWebReading('columns', columns)
    if (!readingPaged.value) setReaderPref('readingMode', 'screen')
    // 翻页判定翻转、DOM 落地之后再量：readingPaged 还是 false 时测量直接短路，
    // 从滚动切双栏就会漏掉窄窗回退；切栏前后 padding 也可能变，量新布局。
    void nextTick(() => {
      measureColumnsFit()
      // 回退（双栏→单栏）会再渲染一帧，锚点还原等它落地后再做，不然按双栏几何还原又挪一次
      void nextTick(() => {
        if (readingPaged.value) scrollToColumnParagraph(anchor)
      })
    })
  }

  /** 聚焦模式：朗读中跟朗读段，否则跟视口中心段。 */
  function focusedParagraph(index: number): boolean {
    if (readerPrefs.value.focusMode === 'off') return false
    if (ttsSpeaking.value && ttsSpokenPara.value >= 0) return index === ttsSpokenPara.value
    if (readingCenterParagraph.value < 0) return false
    const span = readerPrefs.value.focusMode === 'one' ? 0 : readerPrefs.value.focusMode === 'three' ? 1 : 2
    return Math.abs(index - readingCenterParagraph.value) <= span
  }
  return {
    catalogListEl,
    shelfSaving,
    ensureReadingCatalog,
    openCatalog,
    jumpToCatalogChapter,
    addCurrentToShelf,
    setReaderPref,
    setWebReading,
    setPageLayout,
    focusedParagraph,
  }
}
