import { ref } from 'vue'
import { autoPageIntervalMs } from '../readingColumns'
import { createAutoScroll } from '../readingAutoScroll'
import type { useWebReading } from './useWebReading'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}
type WebReading = ReturnType<typeof useWebReading>

/**
 * 网页阅读模式的「自动滚动 / 自动翻页」域：滚动模式的 rAF 推进与分栏模式的节拍翻页。
 *
 * 从 Browse.vue 整块搬出来；视口读写与换章由 Browse.vue 注入，模板沿用同名变量。
 */
export interface BrowseAutoScrollDeps {
  message: BrowseMessage
  readingPage: WebReading['readingPage']
  webReading: WebReading['webReading']
  readingColumns: WebReading['readingColumns']
  readingChapter: WebReading['readingChapter']
  autoScrollSpeed: WebReading['autoScrollSpeed']
  readingViewportEl: () => HTMLElement | null
  syncReadingPage: () => void
  saveReadingPosition: (force?: boolean) => void
  turnReadingPage: (delta: number, options?: { keepAuto?: boolean }) => void
  changeChapter: (direction: 'previous' | 'next', options?: { keepAutoScroll?: boolean }) => Promise<void>
}

export function useBrowseAutoScroll(deps: BrowseAutoScrollDeps) {
  const {
    message,
    readingPage,
    webReading,
    readingColumns,
    readingChapter,
    autoScrollSpeed,
    readingViewportEl,
    syncReadingPage,
    saveReadingPosition,
    turnReadingPage,
    changeChapter,
  } = deps

  const autoScrolling = ref(false)
  /** 分栏自动翻页的节拍器。 */
  let autoPageTimer: ReturnType<typeof setTimeout> | null = null
  let autoScrollRaf: number | null = null
  let lastAutoTickAt = 0

  // ---------------------------------------------------------------------------
  // 自动滚动
  // ---------------------------------------------------------------------------

  const autoScroll = createAutoScroll(
    {
      scrollTop: () => readingViewportEl()?.scrollTop ?? 0,
      scrollHeight: () => readingViewportEl()?.scrollHeight ?? 0,
      viewportHeight: () => readingViewportEl()?.clientHeight ?? 0,
      setScrollTop: (value) => {
        const el = readingViewportEl()
        if (el) el.scrollTop = value
      },
      onTick: () => syncReadingPage(),
      onReachEnd: () => {
        // 到底：开了自动翻页且还有下一章就续章，否则停下
        if (!webReading.value.autoPage || !readingChapter.value?.next) return false
        void changeChapter('next', { keepAutoScroll: true })
        return true
      },
    },
    { speedPx: () => autoScrollSpeed.value },
  )

  function autoScrollStep(timestamp: number) {
    if (!autoScrolling.value) return
    const elapsed = lastAutoTickAt ? timestamp - lastAutoTickAt : 16
    lastAutoTickAt = timestamp
    if (!autoScroll.tick(elapsed)) {
      autoScrolling.value = false
      lastAutoTickAt = 0
      return
    }
    saveReadingPosition()
    autoScrollRaf = requestAnimationFrame(autoScrollStep)
  }

  function clearAutoPageTimer() {
    if (autoPageTimer) {
      clearTimeout(autoPageTimer)
      autoPageTimer = null
    }
  }

  function autoPageDelay(): number {
    return autoPageIntervalMs(webReading.value.autoSpeed)
  }

  /** 分栏模式没有纵向滚动：按节拍翻一页，章末照旧自动续章。 */
  function startColumnAutoPage() {
    if (!readingPage.value) return
    autoScrolling.value = true
    const tick = (): void => {
      autoPageTimer = null
      if (!autoScrolling.value) return
      turnReadingPage(1, { keepAuto: true })
      saveReadingPosition()
      if (autoScrolling.value) autoPageTimer = setTimeout(tick, autoPageDelay())
    }
    autoPageTimer = setTimeout(tick, autoPageDelay())
  }

  function startAutoScroll() {
    if (!readingPage.value || autoScrolling.value) return
    if (readingColumns.value) {
      startColumnAutoPage()
      return
    }
    autoScrolling.value = true
    lastAutoTickAt = 0
    autoScroll.start()
    autoScrollRaf = requestAnimationFrame(autoScrollStep)
  }

  function stopAutoScroll() {
    clearAutoPageTimer()
    if (!autoScrolling.value && autoScrollRaf == null) return
    autoScrolling.value = false
    autoScroll.stop()
    if (autoScrollRaf != null) {
      cancelAnimationFrame(autoScrollRaf)
      autoScrollRaf = null
    }
    lastAutoTickAt = 0
  }

  function toggleAutoScroll() {
    if (autoScrolling.value) {
      stopAutoScroll()
      message.info(readingColumns.value ? '已暂停自动翻页' : '已暂停自动滚动')
      return
    }
    startAutoScroll()
    if (!autoScrolling.value) return
    if (readingColumns.value) {
      message.info(`自动翻页中（每 ${Math.round(autoPageDelay() / 1000)} 秒一页，速度 ${webReading.value.autoSpeed}）`)
      return
    }
    message.info(`自动滚动中（${autoScrollSpeed.value} px/秒，速度 ${webReading.value.autoSpeed}）`)
  }
  return { autoScrolling, autoPageDelay, startAutoScroll, stopAutoScroll, toggleAutoScroll }
}
