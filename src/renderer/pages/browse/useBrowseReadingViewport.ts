import { nextTick, ref } from 'vue'
import type { BrowseReadingPage } from '@shared/types'
import { adjacentVisualPage, scrollTopForVisualPage, visualPageCount, visualPageIndex } from '../readerPager'
import { columnPageCount, columnPageForOffset, columnPageIndex, columnScrollLeft } from '../readingColumns'
import {
  clampRatio,
  paragraphIndexAtViewportCenter,
  readerScrollBehavior,
  shouldAutoHideReaderTools,
  wheelPageDirection,
} from '../readerHelpers'
import type { useWebReading } from './useWebReading'

type WebReading = ReturnType<typeof useWebReading>

/**
 * 网页阅读模式的「视口与滚动」域：工具条自动隐藏、双栏窄窗回退、真实滚动容器上的
 * 页码/比例、连读接章与当前章判定、段落锚点与位置保存、翻页与滚轮。
 *
 * 从 Browse.vue 整块搬出来；阅读状态来自 useWebReading，标注/AI/目录/换章等
 * 跨域动作由 Browse.vue 注入，模板沿用同名变量，所以搬动不改变任何界面行为。
 * 原 Browse.vue 顶层的可变状态（段落下标、恢复中标记、各定时器）归这里所有，
 * 外部经 get/set 与 clear* 小函数读写。
 */
export interface BrowseReadingViewportDeps {
  READING_SECTION_LIMIT: number
  readingPage: WebReading['readingPage']
  readingPanel: WebReading['readingPanel']
  catalogOpen: WebReading['catalogOpen']
  readingToolsVisible: WebReading['readingToolsVisible']
  webReading: WebReading['webReading']
  readingPaged: WebReading['readingPaged']
  readingColumns: WebReading['readingColumns']
  columnsFallback: WebReading['columnsFallback']
  readingSections: WebReading['readingSections']
  appendingSection: WebReading['appendingSection']
  prependingSection: WebReading['prependingSection']
  readingAppendError: WebReading['readingAppendError']
  readingTailNext: WebReading['readingTailNext']
  readingHeadPrevious: WebReading['readingHeadPrevious']
  readingParagraphs: WebReading['readingParagraphs']
  readingChapterTitle: WebReading['readingChapterTitle']
  readingPageIndex: WebReading['readingPageIndex']
  readingPageCount: WebReading['readingPageCount']
  selPopup: WebReading['selPopup']
  webAiTitle: WebReading['webAiTitle']
  webAiResult: WebReading['webAiResult']
  closeSelectionTools: (clear?: boolean) => void
  closeInBookFind: () => void
  reloadWebMarks: () => Promise<void>
  resolveWebBookDownloaded: () => Promise<void>
  ensureReadingCatalog: () => Promise<void>
  notifyShelfChaptersAhead: (chapterUrl: string) => Promise<void>
  prefetchNeighborChapter: () => void
  changeChapter: (direction: 'previous' | 'next', options?: { keepAutoScroll?: boolean }) => Promise<void>
  stopAutoScroll: () => void
}

export function useBrowseReadingViewport(deps: BrowseReadingViewportDeps) {
  const {
    READING_SECTION_LIMIT,
    readingPage,
    readingPanel,
    catalogOpen,
    readingToolsVisible,
    webReading,
    readingPaged,
    readingColumns,
    columnsFallback,
    readingSections,
    appendingSection,
    prependingSection,
    readingAppendError,
    readingTailNext,
    readingHeadPrevious,
    readingParagraphs,
    readingChapterTitle,
    readingPageIndex,
    readingPageCount,
    selPopup,
    webAiTitle,
    webAiResult,
    closeSelectionTools,
    closeInBookFind,
    reloadWebMarks,
    resolveWebBookDownloaded,
    ensureReadingCatalog,
    notifyShelfChaptersAhead,
    prefetchNeighborChapter,
    changeChapter,
    stopAutoScroll,
  } = deps

  const readingViewport = ref<HTMLElement | null>(null)
  const readingRatio = ref(0)
  const readingCenterParagraph = ref(-1)
  let readingHideTimer: ReturnType<typeof setTimeout> | null = null
  // 模板要读它（工具条 v-show），所以是 ref 而不是原 Browse.vue 里的裸 let：
  // 锁定状态变化本身就能触发重绘，不再靠 readingToolsVisible 顺带刷新。
  const readingToolsLocked = ref(false)
  let lastToolActivityAt = Date.now()
  let readingSaveTimer: ReturnType<typeof setTimeout> | null = null
  let readingRestoreTimer: ReturnType<typeof setTimeout> | null = null
  /** 分栏滚动停下后吸回整页的短定时器。 */
  let columnSnapTimer: ReturnType<typeof setTimeout> | null = null
  let readingParagraphIndex = 0
  /** 位置恢复期间不写回，避免把恢复动作当成用户滚动。 */
  let readingRestoring = false

  /**
   * 翻页模式下的栏数：1 单栏、2 双栏；滚动模式不分栏。
   * 窗口窄到每栏可读宽度低于下限时双栏临时回单栏（不改偏好），恢复宽了自动回双栏。
   */
  const MIN_COLUMN_WIDTH = 300

  function measureColumnsFit(): void {
    if (!readingPaged.value || webReading.value.columns !== 2) {
      columnsFallback.value = false
      return
    }
    const article = readingArticleEl()
    if (!article) return
    const cs = getComputedStyle(article)
    const pad = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0)
    const gap = Number.parseFloat(cs.columnGap) || 0
    const width = (article.clientWidth - pad - gap) / 2
    const next = width < MIN_COLUMN_WIDTH
    columnsFallback.value = next
    if (next) {
      // 栏数变了，同一 scrollLeft 落到不同段落：翻回布局落地后按段落锚点还原，
      // 不然 resize 跨阈值会把读者弹到别的段落。
      const anchorIndex = resolveParagraphAnchor()
      void nextTick(() => {
        syncReadingPage()
        snapColumnPage()
        if (anchorIndex >= 0) scrollToColumnParagraph(anchorIndex)
      })
    }
  }

  function clearReadingHideTimer() {
    if (readingHideTimer) {
      clearTimeout(readingHideTimer)
      readingHideTimer = null
    }
  }

  /** 工具条自动隐藏：锁常显或有浮层时不藏。 */
  function revealReadingTools(locked = readingToolsLocked.value) {
    readingToolsVisible.value = true
    lastToolActivityAt = Date.now()
    clearReadingHideTimer()
    if (locked || readingPanel.value || catalogOpen.value) return
    readingHideTimer = setTimeout(
      () => {
        readingHideTimer = null
        const idleMs = Date.now() - lastToolActivityAt
        if (
          shouldAutoHideReaderTools({
            idleMs,
            overlayOpen: readingPanel.value || catalogOpen.value,
            selectionOpen: false,
            pointerInToolbar: false,
          })
        ) {
          readingToolsVisible.value = false
        } else {
          revealReadingTools()
        }
      },
      Math.max(0, 2600 - (Date.now() - lastToolActivityAt)),
    )
  }

  function scheduleReadingTools() {
    if (readingToolsLocked.value) {
      readingToolsVisible.value = true
      return
    }
    revealReadingTools()
  }

  function toggleReadingToolsLock() {
    readingToolsLocked.value = !readingToolsLocked.value
    readingToolsVisible.value = true
    lastToolActivityAt = Date.now()
    if (readingToolsLocked.value) clearReadingHideTimer()
    else scheduleReadingTools()
  }

  function readingViewportEl(): HTMLElement | null {
    return readingViewport.value
  }

  /** 页码、滚动比例都从真实滚动容器读，不用位移模拟。 */
  function readingArticleEl(): HTMLElement | null {
    return readingViewportEl()?.querySelector('.web-reading-article') ?? null
  }

  /** 当前章的那一段 DOM：正文、标注、搜索都只在它里面找，不会串到下一章。 */
  function activeSectionEl(): HTMLElement | null {
    const article = readingArticleEl()
    if (!article) return null
    return (
      article.querySelector<HTMLElement>('.web-reading-section.is-active') ??
      article.querySelector<HTMLElement>('.web-reading-section')
    )
  }

  /** 分栏模式下的总页数：横向内容有几个视口宽。 */
  function readingColumnPageCount(el: HTMLElement): number {
    return columnPageCount(el.scrollWidth, Math.max(1, el.clientWidth))
  }

  /** 把横向滚动吸到整页：分栏排版停在两栏之间会露出半栏文字。 */
  function snapColumnPage(): void {
    const el = readingViewportEl()
    if (!el || !readingColumns.value) return
    const width = Math.max(1, el.clientWidth)
    const target = columnScrollLeft(columnPageIndex(el.scrollLeft, width), width)
    if (Math.abs(el.scrollLeft - target) > 1) el.scrollLeft = target
  }

  /** 当前屏里阅读顺序最靠前的段落：先左栏，再从上到下。 */
  function columnParagraphIndex(): number {
    const el = readingViewportEl()
    const article = activeSectionEl()
    if (!el || !article) return -1
    const viewport = el.getBoundingClientRect()
    const secondColumnFrom = viewport.left + viewport.width / 2
    let best: { band: number; top: number; index: number } | null = null
    const paragraphs = [...article.querySelectorAll('p')] as HTMLElement[]
    for (const [index, node] of paragraphs.entries()) {
      const rect = node.getBoundingClientRect()
      if (rect.bottom <= viewport.top + 1 || rect.top >= viewport.bottom - 1) continue
      if (rect.right <= viewport.left + 1 || rect.left >= viewport.right - 1) continue
      const band = readingColumns.value === 2 && rect.left >= secondColumnFrom ? 1 : 0
      const top = Math.max(0, rect.top - viewport.top)
      if (!best || band < best.band || (band === best.band && top < best.top)) best = { band, top, index }
    }
    const index = best?.index ?? -1
    readingCenterParagraph.value = index
    return index
  }

  /** 当前读到第几段：分栏按屏取，滚动按视口中心取。 */
  function currentReadingAnchor(): number {
    if (!readingPage.value) return -1
    if (readingColumns.value) return columnParagraphIndex()
    if (readingCenterParagraph.value >= 0) return readingCenterParagraph.value
    return resolveParagraphAnchor()
  }

  /** 分栏模式：滚到某一段所在的那一屏。 */
  function scrollToColumnParagraph(index: number, behavior: ScrollBehavior = 'auto'): void {
    const el = readingViewportEl()
    if (!el) return
    const width = Math.max(1, el.clientWidth)
    const article = activeSectionEl()
    const target = index >= 0 ? article?.querySelectorAll<HTMLElement>('p')[index] : undefined
    const articleEl = readingArticleEl()
    if (!target || !articleEl) {
      el.scrollTo({ left: 0, behavior })
      return
    }
    const pad = Number.parseFloat(getComputedStyle(articleEl).paddingLeft) || 0
    const offset = target.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - pad
    el.scrollTo({ left: columnScrollLeft(columnPageForOffset(offset, width), width), behavior })
  }

  /** 当前屏起点附近是哪一章：连排时章界由滚动位置决定，而不是进场时那一章。 */
  function sectionAtViewport(): BrowseReadingPage | null {
    const el = readingViewportEl()
    const article = readingArticleEl()
    if (!el || !article || readingSections.value.length < 1) return readingPage.value
    const rect = el.getBoundingClientRect()
    const sections = article.querySelectorAll<HTMLElement>('.web-reading-section')
    let current: HTMLElement | null = sections[0] ?? null
    if (readingColumns.value) {
      // 分栏后章是横向铺开的：看当前屏左侧落在哪一节的横向范围里。
      const probe = rect.left + Math.min(rect.width * 0.25, 160)
      for (const node of sections) {
        if (node.getBoundingClientRect().left <= probe) current = node
        else break
      }
    } else {
      const probe = rect.top + Math.min(el.clientHeight * 0.35, 260)
      for (const node of sections) {
        if (node.getBoundingClientRect().top <= probe) current = node
        else break
      }
    }
    const url = current?.dataset.section
    return readingSections.value.find((section) => section.url === url) ?? readingPage.value
  }

  /** 视口跨过章界：把「当前章」换成新的一章，界面与写盘都跟着走，滚动位置不动。 */
  function activateSection(section: BrowseReadingPage | null): void {
    if (!section || readingPage.value?.url === section.url) return
    readingPage.value = section
    readingChapterTitle.value = section.chapter?.title || section.title
    readingParagraphIndex = 0
    readingCenterParagraph.value = -1
    webAiTitle.value = ''
    webAiResult.value = ''
    closeSelectionTools(false)
    closeInBookFind()
    void reloadWebMarks()
    void resolveWebBookDownloaded()
    void ensureReadingCatalog()
    // 连读到末章且没有下一章：查书架目录快照，当前章之后还有章就提示一次
    if (!section.chapter?.next) void notifyShelfChaptersAhead(section.url)
  }

  async function appendNextSection(): Promise<void> {
    const next = readingTailNext.value
    if (appendingSection.value || prependingSection.value || !next?.url) return
    if (readingSections.value.some((section) => section.url === next.url)) return
    appendingSection.value = true
    readingAppendError.value = ''
    try {
      const res = await window.api.browse.readingPage(next.url)
      if (!res.ok) {
        readingAppendError.value = res.message || '下一章没取到'
        return
      }
      readingSections.value = [...readingSections.value, res.page].slice(-READING_SECTION_LIMIT)
      prefetchNeighborChapter()
    } catch (e: unknown) {
      readingAppendError.value = e instanceof Error ? e.message : '下一章没取到'
    } finally {
      appendingSection.value = false
    }
  }

  /**
   * 连读向前续排：视口探到顶部就把上一章接上，不再「向上就到顶」。
   * 插进前面的章会把屏内所有内容推走，按当前章锚点把滚动位置原样补回来；
   * 章数窗口与向后一致（保留靠阅读方向那一头），锚点丢不到——接近顶部时当前章必是第一章。
   */
  async function prependPreviousSection(): Promise<void> {
    const prev = readingHeadPrevious.value
    const article = readingArticleEl()
    if (prependingSection.value || appendingSection.value || !prev?.url || !article) return
    if (readingSections.value.some((section) => section.url === prev.url)) return
    prependingSection.value = true
    try {
      const headBefore = readingSections.value[0]?.url
      const anchorUrl = readingPage.value?.url
      const anchor = anchorUrl
        ? article.querySelector<HTMLElement>(`.web-reading-section[data-section="${CSS.escape(anchorUrl)}"]`)
        : null
      const columns = readingColumns.value > 0
      // 锚点的排版坐标（offsetTop/offsetLeft 不随滚动变）：插入新章把它往后推了多少，
      // 就把滚动位置补回多少。读者在加载期间自己滚动的部分不受影响。
      const anchorBefore = anchor ? (columns ? anchor.offsetLeft : anchor.offsetTop) : null
      const res = await window.api.browse.readingPage(prev.url)
      if (!res.ok) return
      // 等待期间读者换了章或重开阅读页：屏内列表已被重置，这份响应接不上，直接丢弃
      if (readingSections.value[0]?.url !== headBefore) return
      readingSections.value = [res.page, ...readingSections.value].slice(0, READING_SECTION_LIMIT)
      await nextTick()
      const el = readingViewportEl()
      if (!el) return
      if (anchor && anchorBefore !== null) {
        const delta = (columns ? anchor.offsetLeft : anchor.offsetTop) - anchorBefore
        if (columns) el.scrollLeft += delta
        else el.scrollTop += delta
      } else if (columns) {
        el.scrollTo({ left: 0 })
      } else {
        el.scrollTo({ top: 0 })
      }
      syncReadingPage()
    } finally {
      prependingSection.value = false
    }
  }

  /** 滚到章首附近就把上一章接上来，让连读可以往回翻；分栏连读是横向的，认横向位置。 */
  function maybePrependPreviousSection(): void {
    const el = readingViewportEl()
    if (!el || prependingSection.value || appendingSection.value) return
    const atStart = readingColumns.value > 0 ? el.scrollLeft <= 260 : el.scrollTop <= 260
    if (!atStart) return
    if (!readingHeadPrevious.value) return
    void prependPreviousSection()
  }

  function syncReadingPage() {
    const el = readingViewportEl()
    if (!el) {
      readingPageIndex.value = 0
      readingPageCount.value = 1
      readingRatio.value = 0
      return
    }
    if (readingColumns.value) {
      const width = Math.max(1, el.clientWidth)
      const count = readingColumnPageCount(el)
      readingPageCount.value = count
      readingPageIndex.value = Math.min(count - 1, columnPageIndex(el.scrollLeft, width))
      readingRatio.value = count > 1 ? readingPageIndex.value / (count - 1) : 0
      return
    }
    readingPageCount.value = visualPageCount(el.scrollHeight, el.clientHeight)
    readingPageIndex.value = visualPageIndex(el.scrollTop, el.scrollHeight, el.clientHeight)
    readingRatio.value = clampRatio(
      el.scrollHeight > el.clientHeight ? el.scrollTop / (el.scrollHeight - el.clientHeight) : 0,
    )
  }

  /** 视口中心最近的段落下标，作为位置记忆的锚点；分栏时取当前屏最靠前的段落。 */
  function resolveParagraphAnchor(): number {
    if (readingColumns.value) {
      const index = columnParagraphIndex()
      return index >= 0 ? index : 0
    }
    const el = readingViewportEl()
    const total = readingParagraphs.value.length
    if (!el || total === 0) return 0
    const article = activeSectionEl()
    if (!article) return Math.round(readingRatio.value * Math.max(0, total - 1))
    const containerTop = el.getBoundingClientRect().top
    const centers = [...article.querySelectorAll('p')].map((node) => {
      const rect = (node as HTMLElement).getBoundingClientRect()
      return rect.top + rect.height / 2 - containerTop
    })
    const index = paragraphIndexAtViewportCenter({ viewportCenter: el.clientHeight / 2, paragraphCenters: centers })
    readingCenterParagraph.value = index
    return index >= 0 ? index : Math.round(readingRatio.value * Math.max(0, total - 1))
  }

  /** 恢复上次读到的段落；没有段落锚点时按滚动比例粗略还原。 */
  function restoreReadingPosition(position: { paragraphIndex: number; scrollRatio: number }) {
    const el = readingViewportEl()
    if (!el) {
      readingRestoring = false
      return
    }
    readingRestoring = true
    if (readingColumns.value) {
      if (position.paragraphIndex >= 0) scrollToColumnParagraph(position.paragraphIndex)
      else {
        const count = readingColumnPageCount(el)
        const page = clampRatio(position.scrollRatio) * Math.max(0, count - 1)
        el.scrollLeft = columnScrollLeft(Math.round(page), Math.max(1, el.clientWidth))
      }
      readingCenterParagraph.value = position.paragraphIndex
      readingParagraphIndex = position.paragraphIndex
      syncReadingPage()
      if (readingRestoreTimer) clearTimeout(readingRestoreTimer)
      readingRestoreTimer = setTimeout(() => {
        readingRestoreTimer = null
        readingRestoring = false
      }, 400)
      return
    }
    const article = activeSectionEl()
    const paragraphs = article ? [...article.querySelectorAll('p')] : []
    const target = paragraphs[position.paragraphIndex] as HTMLElement | undefined
    if (target) {
      const top =
        target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - el.clientHeight * 0.28
      el.scrollTop = Math.max(0, top)
    } else if (position.scrollRatio > 0) {
      el.scrollTop = position.scrollRatio * Math.max(0, el.scrollHeight - el.clientHeight)
    }
    readingCenterParagraph.value = position.paragraphIndex
    readingParagraphIndex = position.paragraphIndex
    syncReadingPage()
    if (readingRestoreTimer) clearTimeout(readingRestoreTimer)
    readingRestoreTimer = setTimeout(() => {
      readingRestoreTimer = null
      readingRestoring = false
    }, 400)
  }

  /** 位置保存节流 800ms；退出、翻章时立即写一次。 */
  function saveReadingPosition(force = false) {
    const page = readingPage.value
    if (!page || readingRestoring) return
    if (readingSaveTimer) {
      clearTimeout(readingSaveTimer)
      readingSaveTimer = null
    }
    const write = () => {
      readingSaveTimer = null
      if (!readingPage.value || readingPage.value.url !== page.url) return
      try {
        void window.api.browse
          .saveReadingPos({
            url: page.url,
            title: readingChapterTitle.value || page.title,
            paragraphIndex: resolveParagraphAnchor(),
            scrollRatio: readingRatio.value,
          })
          .catch(() => {
            /* 位置保存失败不打断阅读 */
          })
      } catch {
        /* 同上 */
      }
    }
    if (force) write()
    else readingSaveTimer = setTimeout(write, 800)
  }

  function pageByScreen(direction: 1 | -1) {
    const el = readingViewportEl()
    if (!el) return
    const behavior = readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true)
    if (readingColumns.value) {
      const width = Math.max(1, el.clientWidth)
      const count = readingColumnPageCount(el)
      const current = columnPageIndex(el.scrollLeft, width)
      const next = Math.max(0, Math.min(count - 1, current + direction))
      el.scrollTo({ left: columnScrollLeft(next, width), behavior })
      readingPageIndex.value = next
      return
    }
    if (readingPaged.value) {
      const count = visualPageCount(el.scrollHeight, el.clientHeight)
      const current = visualPageIndex(el.scrollTop, el.scrollHeight, el.clientHeight)
      const next = adjacentVisualPage(current, direction, count)
      el.scrollTo({ top: scrollTopForVisualPage(next, el.scrollHeight, el.clientHeight), behavior })
      readingPageIndex.value = next
      return
    }
    el.scrollBy({ top: direction * el.clientHeight * 0.9, behavior })
  }

  /** 翻页；到本章头尾接着翻章。滚动模式与翻页模式都走真实滚动容器。 */
  function turnReadingPage(delta: number, options: { keepAuto?: boolean } = {}) {
    const el = readingViewportEl()
    if (!el) return
    if (!options.keepAuto) stopAutoScroll()
    if (readingColumns.value) {
      const width = Math.max(1, el.clientWidth)
      const count = readingColumnPageCount(el)
      const next = columnPageIndex(el.scrollLeft, width) + delta
      if (next < 0) {
        void changeChapter('previous')
        return
      }
      if (next > count - 1) {
        void changeChapter('next')
        return
      }
      pageByScreen(delta > 0 ? 1 : -1)
      return
    }
    if (readingPaged.value) {
      const count = visualPageCount(el.scrollHeight, el.clientHeight)
      const current = visualPageIndex(el.scrollTop, el.scrollHeight, el.clientHeight)
      const next = current + delta
      if (next < 0) {
        void changeChapter('previous')
        return
      }
      if (next > count - 1) {
        void changeChapter('next')
        return
      }
    } else {
      const atTop = el.scrollTop <= 2
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      if (delta < 0 && atTop) {
        void changeChapter('previous')
        return
      }
      if (delta > 0 && atBottom) {
        void changeChapter('next')
        return
      }
    }
    pageByScreen(delta > 0 ? 1 : -1)
  }

  function onReadingWheel(event: WheelEvent) {
    if (!readingPaged.value || event.ctrlKey || event.metaKey) return
    // 分栏是横向的：触控板横扫也当翻页，不再只认纵向滚轮。
    if (readingColumns.value && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      if (Math.abs(event.deltaX) < 8) return
      event.preventDefault()
      stopAutoScroll()
      turnReadingPage(event.deltaX > 0 ? 1 : -1)
      return
    }
    const direction = wheelPageDirection(event.deltaY)
    if (!direction) return
    event.preventDefault()
    stopAutoScroll()
    turnReadingPage(direction)
  }

  function onReadingScroll() {
    activateSection(sectionAtViewport())
    syncReadingPage()
    saveReadingPosition()
    if (selPopup.value) closeSelectionTools()
    maybeAppendNextSection()
    maybePrependPreviousSection()
    // 手势/触控板把分栏滚到两栏之间时，停下来后吸回整页。
    if (readingColumns.value) {
      if (columnSnapTimer) clearTimeout(columnSnapTimer)
      columnSnapTimer = setTimeout(() => {
        columnSnapTimer = null
        snapColumnPage()
      }, 180)
    }
  }

  /** 滚到章末附近就把下一章接上来；超过窗口上限时 appendNextSection 自己丢最旧的一章。 */
  function maybeAppendNextSection(): void {
    const el = readingViewportEl()
    if (!el || appendingSection.value || prependingSection.value) return
    if (readingColumns.value) {
      if (el.scrollWidth - el.scrollLeft - el.clientWidth > 260) return
    } else if (el.scrollHeight - el.scrollTop - el.clientHeight > 260) return
    if (!readingTailNext.value) return
    void appendNextSection()
  }
  /** 当前段落下标的读写口：书签/听书取它，换章时清零。 */
  function getReadingParagraphIndex(): number {
    return readingParagraphIndex
  }

  function setReadingParagraphIndex(index: number): void {
    readingParagraphIndex = index
  }

  /** 位置恢复标记的写口：进/退/换章时由 Browse.vue 复位。 */
  function setReadingRestoring(restoring: boolean): void {
    readingRestoring = restoring
  }

  /** 进阅读模式时解除工具条锁定并停掉隐藏定时器（与原地两行赋值等价）。 */
  function unlockReadingTools(): void {
    readingToolsLocked.value = false
    clearReadingHideTimer()
  }

  function clearReadingSaveTimer(): void {
    if (readingSaveTimer) {
      clearTimeout(readingSaveTimer)
      readingSaveTimer = null
    }
  }

  /** 卸载时清掉位置保存/恢复定时器。 */
  function clearReadingPositionTimers(): void {
    if (readingSaveTimer) clearTimeout(readingSaveTimer)
    if (readingRestoreTimer) {
      clearTimeout(readingRestoreTimer)
      readingRestoreTimer = null
    }
  }

  return {
    readingViewport,
    readingRatio,
    readingCenterParagraph,
    readingToolsLocked,
    measureColumnsFit,
    clearReadingHideTimer,
    revealReadingTools,
    scheduleReadingTools,
    toggleReadingToolsLock,
    readingViewportEl,
    readingArticleEl,
    activeSectionEl,
    snapColumnPage,
    currentReadingAnchor,
    scrollToColumnParagraph,
    appendNextSection,
    syncReadingPage,
    resolveParagraphAnchor,
    restoreReadingPosition,
    saveReadingPosition,
    turnReadingPage,
    onReadingWheel,
    onReadingScroll,
    getReadingParagraphIndex,
    setReadingParagraphIndex,
    setReadingRestoring,
    unlockReadingTools,
    clearReadingSaveTimer,
    clearReadingPositionTimers,
  }
}
