import { nextTick, ref, computed, type Ref, type ComputedRef } from 'vue'
import {
  readerAxisOf,
  type ReaderAxis,
  setReaderScroll,
  readerSpanOfRect,
  readerSpanOfElement,
  scrollReaderBy,
  readerContentCoordinate,
} from './readerAxis'
import {
  progressScrubLabel,
  chapterScrollRatio,
  progressScrubTarget,
  progressAnchorBodyMatches,
  scrollTopFromRatio,
  clampRatio,
  type ReaderImmersiveMode,
} from './readerHelpers'
import { type MindmapAnchor } from './readerMindmap'
import { paragraphIndexForRatio, visualPageIndex, scrollTopForVisualPage, lastIndexStartingBefore } from './readerPager'
import { type CapturedProgressWrite, createReaderProgressWriter } from './readerProgressWriter'
import { type RealBookAnchor } from './realBookPager'
import {
  type ReadingProgress,
  type ReaderReadingMode,
  type ReaderTextOrientation,
  type ChapterMeta,
  type Book,
} from '@shared/types'
import type { RealBookStageHandle } from './readerPagedStage'

/**
 * 阅读器的「滚动锚点与进度」域：竖排/横排阅读头锚点、段落定位滚动、进度捕获与快照、
 * 滚动事件与翻页吸附、章末续读、进度条拖拽（经典与真实书籍两条）。
 *
 * 从 Reader.vue 整块搬出来；依赖（当前书/章、段落、舞台状态、进度写入器）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderScrollProgressDeps {
  emit: { (e: 'back'): void; (e: 'go-browse', url?: string | undefined): void; (e: 'go-settings'): void }
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  chapters: Ref<ChapterMeta[]>
  currentChapter: Ref<ChapterMeta | null>
  chapterBody: Ref<string>
  chapterLoading: Ref<boolean>
  navEpoch: () => number
  contentRef: Ref<HTMLElement | null>
  legacyReadProposal: Ref<ReadingProgress | null>
  showDrawer: Ref<boolean>
  showMap: Ref<boolean>
  catalogItemRefs: Map<string, HTMLElement>
  CATALOG_ROW_HEIGHT: number
  catalogScrollRef: Ref<HTMLElement | null>
  catalogScrollTop: Ref<number>
  syncCatalogViewport: () => void
  textOrientation: Ref<ReaderTextOrientation>
  readingMode: Ref<ReaderReadingMode>
  isClassic: ComputedRef<boolean>
  pagedView: ComputedRef<boolean>
  verticalText: ComputedRef<boolean>
  autoNextChapter: Ref<boolean>
  viewportCenterPara: Ref<number>
  scrollRatioView: Ref<number>
  retryingChapter: Ref<boolean>
  immersiveMode: Ref<ReaderImmersiveMode>
  currentChapterIndex: ComputedRef<number>
  followingChapter: ComputedRef<ChapterMeta | null>
  chapterReady: ComputedRef<boolean>
  paras: ComputedRef<string[]>
  waitForParagraph: (index: number, generation?: number) => Promise<boolean>
  currentRenderGeneration: () => number
  followRenderWindow: () => void
  renderedCount: Ref<number>
  refreshAvgParaHeight: () => void
  isLargeChapter: ComputedRef<boolean>
  chapterBodyHash: (body: string) => string
  showSearch: Ref<boolean>
  searchHighlightCenter: Ref<number>
  paraNormStarts: ComputedRef<number[]>
  presentSelectionRange: (
    range: { start: number; end: number },
    anchor?: { x: number; y: number } | undefined,
  ) => boolean
  onContentMouseup: (_e: MouseEvent) => void
  closeSelectionTools: (clearBrowserSelection?: boolean) => void
  realBookPage: Ref<number>
  realBookVisibleParas: ComputedRef<number[]>
  gotoRealBookAnchor: (anchor: RealBookAnchor) => void
  realBookRatio: () => number
  realBookAnchor: Ref<RealBookAnchor | null>
  onRealBookAnchorUpdate: (anchor: RealBookAnchor | null) => void
  realBookStageRef: Ref<RealBookStageHandle | null>
  realBookContinuousActive: ComputedRef<boolean>
  selectionOpen: () => boolean
  revealTools: (temporary?: boolean) => void
  syncVisualPage: () => void
  snapToVisualPage: () => void
  autoScrolling: Ref<boolean>
  readerProgress: ReturnType<typeof createReaderProgressWriter>
  filteredCatalog: ComputedRef<ChapterMeta[]>
  bookProgressRatio: ComputedRef<number>
  bookProgressDetail: ComputedRef<string>
  openChapter: (
    ch: ChapterMeta,
    scrollRatio?: number,
    progress?: ReadingProgress | undefined,
    continueListening?: boolean,
    continueScrolling?: boolean,
  ) => Promise<void>
}

export function useReaderScrollProgress(deps: ReaderScrollProgressDeps) {
  const {
    emit,
    message,
    book,
    chapters,
    currentChapter,
    chapterBody,
    chapterLoading,
    navEpoch,
    contentRef,
    legacyReadProposal,
    showDrawer,
    showMap,
    catalogItemRefs,
    CATALOG_ROW_HEIGHT,
    catalogScrollRef,
    catalogScrollTop,
    syncCatalogViewport,
    textOrientation,
    readingMode,
    isClassic,
    pagedView,
    verticalText,
    autoNextChapter,
    viewportCenterPara,
    scrollRatioView,
    retryingChapter,
    immersiveMode,
    currentChapterIndex,
    followingChapter,
    chapterReady,
    paras,
    waitForParagraph,
    currentRenderGeneration,
    followRenderWindow,
    renderedCount,
    refreshAvgParaHeight,
    isLargeChapter,
    chapterBodyHash,
    showSearch,
    searchHighlightCenter,
    paraNormStarts,
    presentSelectionRange,
    onContentMouseup,
    closeSelectionTools,
    realBookPage,
    realBookVisibleParas,
    gotoRealBookAnchor,
    realBookRatio,
    realBookAnchor,
    onRealBookAnchorUpdate,
    realBookStageRef,
    realBookContinuousActive,
    selectionOpen,
    revealTools,
    syncVisualPage,
    snapToVisualPage,
    autoScrolling,
    readerProgress,
    filteredCatalog,
    bookProgressRatio,
    bookProgressDetail,
    openChapter,
  } = deps

  function paragraphTextNodes(paragraph: Element): Text[] {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // 按钮文案与图片段的图注/占位都不在正文坐标上，段内偏移只数正文文本。
      if (!node.parentElement?.closest('button, .classic-chapter-image')) nodes.push(node as Text)
    }
    return nodes
  }

  function textPoint(nodes: Text[], offset: number): { node: Text; offset: number } | null {
    let left = offset
    for (const node of nodes) {
      // 空文本节点（元素间空白 / 按钮前后缩进）没有可视字符：不能当锚点，
      // 否则建出空 range，getBoundingClientRect() 返回全零矩形，恢复会把 scrollTop 钳回章首。
      if (node.length === 0) continue
      if (left <= node.length) return { node, offset: left }
      left -= node.length
    }
    const last = nodes.filter((n) => n.length > 0).at(-1)
    return last ? { node: last, offset: last.length } : null
  }

  // ---------------------------------------------------------------------------
  // 竖排（writing-mode: vertical-rl）
  //
  // 竖排把阅读流从「自上而下」换成「自右向左」：滚动容器读横向轴（Chrome 里 scrollLeft
  // 取负值），段落首列右沿随段落顺序单调左移。下面几个函数只回答「阅读头 / 阅读尾落在
  // 哪一段、哪一个字」，其余滚动判断统一走阅读轴上的三个标量。
  // ---------------------------------------------------------------------------
  function contentAxis(pane: HTMLElement | null = contentRef.value): ReaderAxis | null {
    return readerAxisOf(pane, verticalText.value)
  }

  /** 把阅读轴位置写回正文容器；竖排写负 scrollLeft。 */
  function scrollContentTo(position: number, behavior: ScrollBehavior = 'auto'): void {
    setReaderScroll(contentRef.value, verticalText.value, position, behavior)
  }

  /** 二分「首列已经进入视口」的第一段：竖排下段落右沿单调左移。 */
  function verticalParagraphAtHead(paragraphs: NodeListOf<HTMLElement>, headRight: number): HTMLElement | null {
    let low = 0
    let high = paragraphs.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (paragraphs[middle]!.getBoundingClientRect().right > headRight) low = middle + 1
      else high = middle
    }
    return paragraphs[Math.min(low, paragraphs.length - 1)] ?? null
  }

  /** 段内第一个「还没读到」的字：在阅读头那一列的核心列内，且底沿低于阅读头。 */
  function verticalCharOffsetAtHead(paragraph: HTMLElement, headRight: number, headTop: number): number {
    const nodes = paragraphTextNodes(paragraph)
    const total = nodes.reduce((sum, node) => sum + node.length, 0)
    if (!total) return 0
    const range = document.createRange()
    let low = 0
    let high = total
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      const point = textPoint(nodes, middle)
      if (!point) break
      range.setStart(point.node, Math.min(point.offset, point.node.length))
      range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
      const rect = range.getBoundingClientRect()
      if (rect.right > headRight + 0.5 || rect.bottom <= headTop) low = middle + 1
      else high = middle
    }
    return Math.min(low, total)
  }

  /** 竖排下的进度锚点：视口右上角那一个字。 */
  function verticalParagraphAnchor(pane: HTMLElement): { paragraphIndex: number; paragraphOffset: number } | null {
    const paragraphs = pane.querySelectorAll<HTMLElement>('[data-p]')
    if (!paragraphs.length) return null
    const paneRect = pane.getBoundingClientRect()
    const visible = verticalParagraphAtHead(paragraphs, paneRect.right - 4)
    if (!visible) return null
    const index = Number(visible.dataset.p)
    if (!Number.isInteger(index)) return null
    const offset = verticalCharOffsetAtHead(visible, paneRect.right - 4, paneRect.top + 4)
    return { paragraphIndex: index, paragraphOffset: offset }
  }

  /** 竖排下的已读末尾：视口左沿之前的那一个字。 */
  function verticalReadEnd(pane: HTMLElement): { paragraphIndex: number; characterOffset: number } | null {
    const paragraphs = pane.querySelectorAll<HTMLElement>('[data-p]')
    if (!paragraphs.length) return null
    const axis = contentAxis(pane)
    if (axis && renderedCount.value === paras.value.length && axis.position + axis.viewport >= axis.extent - 2) {
      const finalIndex = paras.value.length - 1
      if (finalIndex >= 0) return { paragraphIndex: finalIndex, characterOffset: paras.value[finalIndex]!.length }
    }
    const tailLeft = pane.getBoundingClientRect().left + 4
    // 段落左沿单调左移：第一个越过视口左沿的段落，就是已读边界所在的那一段。
    let low = 0
    let high = paragraphs.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (paragraphs[middle]!.getBoundingClientRect().left < tailLeft) high = middle
      else low = middle + 1
    }
    const boundary = paragraphs[Math.min(low, paragraphs.length - 1)]
    if (!boundary) return null
    const index = Number(boundary.dataset.p)
    if (!Number.isSafeInteger(index) || index < 0 || index >= paras.value.length) return null
    const nodes = paragraphTextNodes(boundary)
    const total = nodes.reduce((sum, node) => sum + node.length, 0)
    // 图片段无正文文本节点：整段越过已读尾按读完计，还压着尾边按段首计，不丢进度。
    if (!total) {
      const done = boundary.getBoundingClientRect().right <= tailLeft
      return { paragraphIndex: index, characterOffset: done ? paras.value[index]!.length : 0 }
    }
    const range = document.createRange()
    let lo = 0
    let hi = total
    while (lo < hi) {
      const middle = Math.floor((lo + hi) / 2)
      const point = textPoint(nodes, middle)
      if (!point) break
      range.setStart(point.node, Math.min(point.offset, point.node.length))
      range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
      if (range.getBoundingClientRect().right < tailLeft) hi = middle
      else lo = middle + 1
    }
    return { paragraphIndex: index, characterOffset: Math.min(lo, paras.value[index]!.length) }
  }

  function paragraphAnchor(): { paragraphIndex: number; paragraphOffset: number } | null {
    const pane = contentRef.value
    if (!pane) return null
    if (verticalText.value) return verticalParagraphAnchor(pane)
    const top = pane.getBoundingClientRect().top + 4
    const paragraphs = pane.querySelectorAll<HTMLElement>('[data-p]')
    let low = 0
    let high = paragraphs.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (paragraphs[middle]!.getBoundingClientRect().bottom > top) high = middle
      else low = middle + 1
    }
    const visible = paragraphs[low]
    if (!visible) return null
    const index = Number(visible.dataset.p)
    if (!Number.isInteger(index)) return null
    const nodes = paragraphTextNodes(visible)
    const total = nodes.reduce((sum, node) => sum + node.length, 0)
    if (!total || visible.getBoundingClientRect().top >= top) return { paragraphIndex: index, paragraphOffset: 0 }
    low = 0
    high = total - 1
    const range = document.createRange()
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      const point = textPoint(nodes, middle)
      if (!point) break
      range.setStart(point.node, Math.min(point.offset, point.node.length - 1))
      range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
      if (range.getBoundingClientRect().bottom > top) high = middle
      else low = middle + 1
    }
    return { paragraphIndex: index, paragraphOffset: low }
  }

  /** 已读上界取视窗底部；排期时固定坐标，不能在换章后重读 DOM。 */
  function visibleReadEnd(): { paragraphIndex: number; characterOffset: number } | null {
    const pane = contentRef.value
    if (!pane || !chapterReady.value) return null
    if (verticalText.value) return verticalReadEnd(pane)
    const paragraphs = pane.querySelectorAll<HTMLElement>('[data-p]')
    if (!paragraphs.length) return null
    if (renderedCount.value === paras.value.length && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) {
      const finalIndex = paras.value.length - 1
      if (finalIndex >= 0) return { paragraphIndex: finalIndex, characterOffset: paras.value[finalIndex]!.length }
    }
    const bottom = pane.getBoundingClientRect().bottom - 4
    // 段顶单调不减（双栏同行相等）：二分找视口底之前最后一段，不线性扫全部已渲染段。
    const visibleIndex = lastIndexStartingBefore(
      paragraphs.length,
      (index) => paragraphs[index]!.getBoundingClientRect().top,
      bottom,
    )
    const visible = visibleIndex >= 0 ? paragraphs[visibleIndex]! : null
    if (!visible) return null
    const index = Number(visible.dataset.p)
    if (!Number.isSafeInteger(index) || index < 0 || index >= paras.value.length) return null
    const nodes = paragraphTextNodes(visible)
    const total = nodes.reduce((sum, node) => sum + node.length, 0)
    // 图片段无正文文本节点：整段在视口内按读完计，还露着下半截按段首计，不丢进度。
    if (!total) {
      const done = visible.getBoundingClientRect().bottom <= bottom
      return { paragraphIndex: index, characterOffset: done ? paras.value[index]!.length : 0 }
    }
    if (visible.getBoundingClientRect().bottom <= bottom)
      return { paragraphIndex: index, characterOffset: Math.min(total, paras.value[index]!.length) }
    let low = 0
    let high = total
    const range = document.createRange()
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      const point = textPoint(nodes, middle - 1)
      if (!point) break
      range.setStart(point.node, point.offset)
      range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
      if (range.getBoundingClientRect().bottom <= bottom) low = middle
      else high = middle - 1
    }
    return { paragraphIndex: index, characterOffset: Math.min(low, paras.value[index]!.length) }
  }

  /**
   * 把「段落下标 + 段内偏移」对准视口顶部。
   *
   * 导图跳转与进度恢复共用这一条落点路径：先等目标段进 DOM（大章节会先迁渲染窗口），
   * 再用 Range 找到段内字符的精确位置；目标段落不到时退回比例落点。
   */
  function scrollToParagraphOffset(index: number, offset: number, fallbackRatio: number): void {
    const pane = contentRef.value
    if (!pane) return
    const generation = currentRenderGeneration()
    void waitForParagraph(index, generation).then((ready) => {
      if (!ready) return
      requestAnimationFrame(() => {
        const paragraph = pane.querySelector<HTMLElement>(`[data-p="${index}"]`)
        if (!paragraph) {
          scrollToRatio(fallbackRatio)
          return
        }
        const nodes = paragraphTextNodes(paragraph)
        const point = textPoint(nodes, offset)
        const axis = contentAxis(pane)
        if (!axis) return
        const paneRect = pane.getBoundingClientRect()
        // 图片段没有正文文本节点可建 Range：按段元素本身的阅读头边对齐，
        // 锚点落到图片段（进度恢复/导图跳转）不退回比例估算。
        let rect: DOMRect
        if (!point) {
          rect = paragraph.getBoundingClientRect()
        } else {
          const range = document.createRange()
          range.setStart(point.node, point.offset)
          range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
          rect = range.getBoundingClientRect()
        }
        // 横排对准段首上沿，竖排对准首列右沿：都是「阅读头」那一条边。
        const paneStart = verticalText.value ? paneRect.right : paneRect.top
        const edge = verticalText.value ? rect.right : rect.top
        scrollContentTo(Math.max(0, readerContentCoordinate(paneStart, edge, axis.position, verticalText.value) - 4))
        syncVisualPage()
      })
    })
  }

  function scrollToParagraphAnchor(
    progress: Pick<ReadingProgress, 'paragraphIndex' | 'paragraphOffset' | 'scrollRatio' | 'bodyHash'>,
  ): boolean {
    const pane = contentRef.value
    const index = progress.paragraphIndex
    const offset = progress.paragraphOffset
    if (!pane || !Number.isInteger(index) || !Number.isInteger(offset) || index! < 0 || offset! < 0) return false
    if (index! >= paras.value.length || offset! > (paras.value[index!]?.length ?? 0)) return false
    // 正文指纹校验：这一章正文被清理 / 重新下载过，旧锚点段是另一段内容，不能按它恢复。
    // 旧书没有 bodyHash 字段（null）跳过校验，保持锚点恢复兼容（回退 scrollRatio 会丢段内精度）。
    if (!progressAnchorBodyMatches(progress.bodyHash, chapterBody.value)) return false
    scrollToParagraphOffset(index!, offset!, progress.scrollRatio)
    return true
  }

  /**
   * 文本锚点跳转：经典模式滚到节点锚点，真实书籍落到同一锚点所在的真实页。
   * 导图节点与 AI 抽取的地名共用这条路径——两者都只带原始段落下标与段内偏移。
   */
  function jumpToTextAnchor(anchor: MindmapAnchor): void {
    showDrawer.value = false
    showMap.value = false
    if (pagedView.value) {
      const paragraph = realBookContinuousActive.value
        ? realBookVisibleParas.value.indexOf(anchor.paragraphIndex)
        : anchor.paragraphIndex
      if (paragraph < 0) return
      const target: RealBookAnchor = {
        paragraph,
        offset: anchor.paragraphOffset,
        chapterId: currentChapter.value?.id,
      }
      // 书台已挂载就翻到那一页；切模式途中还没挂载时登记恢复请求，页表就绪后再落位。
      gotoRealBookAnchor(target)
      return
    }
    scrollToParagraphOffset(anchor.paragraphIndex, anchor.paragraphOffset, 0)
  }

  function scrollToRatio(ratio: number) {
    const el = contentRef.value
    if (!el) return
    const generation = currentRenderGeneration()
    // 大章节：占位让 scrollHeight ≈ 整章高，比例直接映射到目标段，迁窗后真实落点。
    if (isLargeChapter.value) {
      const total = paras.value.length
      if (total <= 0) return
      const target = paragraphIndexForRatio(ratio, total)
      void waitForParagraph(target, generation).then((ready) => {
        if (!ready) return
        const pane = contentRef.value
        if (!pane) return
        const node = pane.querySelector<HTMLElement>(`.para[data-p="${target}"]`)
        if (node) {
          // 精确落点：目标段贴近阅读头（横排视口顶 / 竖排视口右，留一点留白），
          // 滚动量在两端自然钳制。竖排 offsetTop 是纵向坐标，必须走阅读轴区间。
          if (verticalText.value) {
            const axis = contentAxis(pane)
            const span = axis
              ? readerSpanOfRect(node.getBoundingClientRect(), pane.getBoundingClientRect(), true, axis.position)
              : null
            if (span) scrollContentTo(Math.max(0, span.top - 8))
          } else {
            pane.scrollTop = Math.max(0, node.offsetTop - 8)
          }
          syncVisualPage()
          refreshAvgParaHeight()
          return
        }
        const paneAxis = contentAxis(pane)
        if (!paneAxis) return
        scrollContentTo(scrollTopFromRatio(ratio, paneAxis.extent, paneAxis.viewport))
        syncVisualPage()
      })
      return
    }
    void waitForParagraph(paras.value.length - 1, generation).then((ready) => {
      if (!ready) return
      requestAnimationFrame(() => {
        const axis = contentAxis()
        if (!axis) return
        let top = scrollTopFromRatio(ratio, axis.extent, axis.viewport)
        if (readingMode.value === 'screen') {
          top = scrollTopForVisualPage(
            visualPageIndex(top, el.scrollHeight, el.clientHeight),
            el.scrollHeight,
            el.clientHeight,
          )
        }
        scrollContentTo(top)
        syncVisualPage()
      })
    })
  }

  /** 真实书籍下的选区：书台不是滚动容器，但段落仍带 data-p，选区坐标照旧能算。 */
  function onRealBookMouseup(e: MouseEvent) {
    onContentMouseup(e)
  }

  /**
   * WebGL 跨页选择：翻页后原生选区已经不在了，书台给的是
   * 「段落原始下标 + 段内偏移」，这里换算成规范化正文坐标再抬工具条。
   */
  function onRealBookSelectRange(range: {
    startParagraph: number
    startOffset: number
    endParagraph: number
    endOffset: number
    startChapterId?: string
    endChapterId?: string
    x: number
    y: number
  }): void {
    if (range.startChapterId && range.endChapterId && range.startChapterId !== range.endChapterId) {
      message.info('请选择同一章内的文字')
      return
    }
    const chapterId = range.startChapterId || range.endChapterId
    if (chapterId && chapterId !== currentChapter.value?.id && realBookContinuousActive.value) {
      onRealBookAnchorUpdate({ chapterId, paragraph: range.startParagraph, offset: range.startOffset })
      if (currentChapter.value?.id !== chapterId) return
    }
    const starts = paraNormStarts.value
    const start = (starts[range.startParagraph] ?? 0) + range.startOffset
    const end = (starts[range.endParagraph] ?? 0) + range.endOffset
    if (end <= start) return
    presentSelectionRange({ start, end }, { x: range.x, y: range.y })
  }

  /** 真实书籍翻页落定：更新页码并排期写进度（滚动进度在经典模式由 onScroll 排期）。 */
  function onRealBookPage(page: number) {
    realBookPage.value = page
    readerProgress.schedule()
  }

  /** 排期那一刻就把书、章、位置锁死，写盘排队到什么时候都不会串到别的章。 */
  function captureProgressWrite(): CapturedProgressWrite | null {
    const target = book.value
    const chapter = currentChapter.value
    if (!target || !chapter) return null
    // 章节还在 loading 时 DOM/页表是上一章或空壳，抓到的位置不属于当前章。
    if (chapterLoading.value) return null
    // 两种渲染层给位置的方式不同，但落盘只有这一条路径。
    const snapshot = pagedView.value ? realBookProgressSnapshot() : classicProgressSnapshot()
    if (!snapshot) return null
    const { progress, readEnd } = snapshot
    return async () => {
      target.progress = progress
      const res = await window.api.library.setProgress(target.id, progress)
      if (res && res.ok === false) throw new Error(res.message || '阅读进度写入失败')
      if (readEnd) {
        const marked = await window.api.library.markReadFrontier?.(
          target.id,
          chapter.id,
          readEnd.paragraphIndex,
          readEnd.characterOffset,
        )
        if (marked && !marked.ok) throw new Error(marked.message)
      }
    }
  }

  interface ProgressSnapshot {
    progress: ReadingProgress
    readEnd: { paragraphIndex: number; characterOffset: number } | null
  }

  /** 经典模式的位置：滚动比例 + 视口顶锚点。 */
  function classicProgressSnapshot(): ProgressSnapshot | null {
    const el = contentRef.value
    const chapter = currentChapter.value
    if (!el || !chapter) return null
    // 正文容器已隐藏（切页 display:none）时几何全零，抓到的只会是假的章首：
    // 返回 null 让状态机保留脏标记，回到本页再补抓，绝不覆盖已有进度。
    if ((verticalText.value ? el.clientWidth : el.clientHeight) <= 0) return null
    const scrollRatio = currentChapterRatio(el)
    const anchor = paragraphAnchor()
    const readEnd = visibleReadEnd()
    return {
      progress: {
        chapterId: chapter.id,
        scrollRatio,
        ...(anchor && scrollRatio < 0.999 ? anchor : {}),
        // 正文指纹：恢复端靠它判断这一章正文有没有被清理 / 重新下载过（与 TTS 位置同源）。
        bodyHash: chapterBodyHash(chapterBody.value),
        updatedAt: new Date().toISOString(),
      },
      readEnd,
    }
  }

  /**
   * 真实书籍的位置：位置真源仍是段落锚点，只是坐标来自页表而不是滚动容器。
   * 页码只换算成比例（给旧进度/全书百分比用），锚点才是恢复精度的依据。
   */
  function realBookProgressSnapshot(): ProgressSnapshot | null {
    const chapter = currentChapter.value
    if (!chapter) return null
    const stage = realBookStageRef.value
    // 页表还没落位（首次渲染、窗口还没量出尺寸）时舞台不会报锚点：此时首屏就是章首，
    // 写 (0,0) 比让进度退化成只剩比例更可靠；非首屏则不猜，宁可只写比例。
    const anchor = realBookAnchor.value ?? (realBookPage.value <= 0 ? { paragraph: 0, offset: 0 } : null)
    const readEnd = stage?.readEnd() ?? null
    const scrollRatio = realBookRatio()
    return {
      progress: {
        chapterId: chapter.id,
        scrollRatio,
        ...(anchor && (stage?.isVertical || scrollRatio < 0.999)
          ? { paragraphIndex: anchor.paragraph, paragraphOffset: anchor.offset }
          : {}),
        bodyHash: chapterBodyHash(chapterBody.value),
        updatedAt: new Date().toISOString(),
      },
      readEnd,
    }
  }

  async function confirmLegacyFrontier() {
    if (!book.value) return
    const result = await window.api.library.confirmLegacyReadRange(book.value.id)
    if (result.ok) {
      legacyReadProposal.value = null
      message.success('旧进度已纳入已读范围')
    } else message.error(result.message)
  }

  function currentChapterRatio(el: HTMLElement): number {
    const axis = contentAxis(el)
    if (!axis) return 0
    const visibleRatio = chapterScrollRatio(axis.position, axis.extent, axis.viewport)
    // 大章节占位把 scrollHeight 撑成整章高，直接按可视比例；小章节照旧换算。
    if (isLargeChapter.value) return visibleRatio
    return renderedCount.value < paras.value.length && paras.value.length > 0
      ? (visibleRatio * renderedCount.value) / paras.value.length
      : visibleRatio
  }

  function updateViewportFocusAnchor() {
    const el = contentRef.value
    if (!el) {
      viewportCenterPara.value = -1
      return
    }
    const axis = contentAxis(el)
    const nodes = el.querySelectorAll<HTMLElement>('[data-p]')
    if (!axis || !nodes.length) {
      viewportCenterPara.value = -1
      return
    }
    const center = axis.position + axis.viewport / 2
    let low = 0
    let high = nodes.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      const span = readerSpanOfElement(nodes[middle]!, el, verticalText.value, axis.position)
      const nodeCenter = span ? (span.top + span.bottom) / 2 : 0
      if (nodeCenter < center) low = middle + 1
      else high = middle
    }
    // 净化后 DOM 序号不等于段落下标：一律回读 data-p，保持「原始段落坐标」。
    const node = nodes[Math.min(low, nodes.length - 1)]
    const index = node ? Number(node.dataset.p) : Number.NaN
    viewportCenterPara.value = Number.isSafeInteger(index) && index >= 0 ? index : -1
  }

  /**
   * 选竖排时如果正处在屏幕翻页，自动切回连续滚动：竖排只在那条滚动路径上排版，
   * 否则用户点了没任何变化，还会以为开关坏了。
   */
  function setTextOrientation(value: ReaderTextOrientation): void {
    if (value === textOrientation.value) return
    // 换方向会把阅读轴从纵向换成横向：scrollTop / scrollLeft 互不相干，直接留着旧值
    // 会让人「一切竖排就跳回章首」。所以在旧方向里先记下原文锚点，排好新版面再落回去。
    const anchor = !pagedView.value && chapterReady.value ? paragraphAnchor() : null
    // 换方向前 flush 待捕获进度，免得防抖 capture 落到新方向未落位的几何上。
    void readerProgress.writeNow()
    textOrientation.value = value
    if (value === 'vertical' && isClassic.value && readingMode.value === 'screen') {
      readingMode.value = 'scroll'
      message.info('竖排已开启，阅读方式切到连续滚动')
    }
    if (anchor) void nextTick(() => scrollToParagraphOffset(anchor.paragraphIndex, anchor.paragraphOffset, 0))
  }

  /** 屏幕翻页是横排书页：竖排偏好会留着，但这一页只能按横排显示，先说明白。 */
  function setReadingMode(value: ReaderReadingMode): void {
    if (value === readingMode.value) return
    void readerProgress.writeNow()
    readingMode.value = value
    if (value === 'screen' && isClassic.value && textOrientation.value === 'vertical') {
      message.info('竖排只在连续滚动里排版；屏幕翻页按横排显示。')
    }
  }

  /** 竖排的滚动轴是横向的：纵向滚轮（以及触控板上下滑）要手动换算成向左推进，
   * 否则浏览器只会去滚那个几乎不存在的纵轴。
   */
  function onContentWheel(e: WheelEvent) {
    if (!verticalText.value || e.ctrlKey || e.metaKey) return
    const el = contentRef.value
    if (!el) return
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
    if (!delta) return
    e.preventDefault()
    scrollReaderBy(el, true, delta)
  }

  function onScroll() {
    if (selectionOpen()) closeSelectionTools()
    const el = contentRef.value
    // 轻活：每次 scroll 都跟，成本低（只读 scrollTop/Height）。
    if (el) scrollRatioView.value = currentChapterRatio(el)
    readerProgress.schedule()
    syncVisualPage()
    schedulePageSnap()
    maybeContinueToNextChapter(el)
    // 重活（querySelectorAll + 强制布局二分）合并到每帧一次，别在每个 scroll 事件里同步跑。
    scheduleScrollHeavyWork()
  }

  let scrollHeavyRaf: number | null = null
  function scheduleScrollHeavyWork() {
    if (scrollHeavyRaf != null) return
    scrollHeavyRaf = requestAnimationFrame(() => {
      scrollHeavyRaf = null
      updateViewportFocusAnchor()
      // 大章节：视口快出窗（或落进占位间隙）就迁窗，保证滚动到任何位置都有内容。
      followRenderWindow()
      if (
        showSearch.value &&
        paras.value.length > 2000 &&
        Math.abs(viewportCenterPara.value - searchHighlightCenter.value) > 100
      ) {
        searchHighlightCenter.value = viewportCenterPara.value
      }
    })
  }

  // 屏幕翻页模式：拖动滚动条 / 触控板惯性会让正文停在半页。滚动停下后回吸到最近整页。
  // 用 rAF 检测"滚动是否已停"（帧对齐，比定时器更准），并用程序化滚动抑制避免互相打架。
  let pageSnapRaf: number | null = null
  let pageSnapLastScrollAt = 0
  let suppressSnapUntil = 0
  function schedulePageSnap() {
    if (readingMode.value !== 'screen') return
    if (Date.now() < suppressSnapUntil) return
    pageSnapLastScrollAt = performance.now()
    if (pageSnapRaf != null) return
    const settle = () => {
      pageSnapRaf = null
      if (readingMode.value !== 'screen' || Date.now() < suppressSnapUntil) return
      // 距最后一次滚动不足 ~140ms 说明还在滑，下一帧再看
      if (performance.now() - pageSnapLastScrollAt < 140) {
        pageSnapRaf = requestAnimationFrame(settle)
        return
      }
      snapToVisualPage()
    }
    pageSnapRaf = requestAnimationFrame(settle)
  }

  // 「滚到章末自动接下一章」：只在连续滚动模式下、开关打开、本章已排完、且确实贴底时触发。
  // 屏幕翻页模式有自己的翻页与章末卡片，不在这里自动跳，避免和翻页手势打架。
  // 用 continueGuard 防止加载期间滚动事件反复触发；用 epoch 判断这一章是否已被换掉。
  let continueGuard = false
  function maybeContinueToNextChapter(el: HTMLElement | null) {
    if (!el || readingMode.value !== 'scroll') return
    if (!autoNextChapter.value || autoScrolling.value || continueGuard) return
    if (!followingChapter.value) return
    if (renderedCount.value < paras.value.length) return
    // 贴底判定留 2px 容差（缩放/取整会让滚动量差一点点到不了 max）；竖排读的是横轴。
    const axis = contentAxis(el)
    if (!axis) return
    if (axis.extent - axis.viewport - axis.position > 2) return
    continueGuard = true
    const epoch = navEpoch()
    void nextTick()
      .then(() => {
        if (epoch !== navEpoch() || !followingChapter.value) return
        return openChapter(followingChapter.value, 0, undefined, false, true)
      })
      .finally(() => {
        continueGuard = false
      })
  }

  function goBrowseForChapter() {
    const url = currentChapter.value?.url || book.value?.sourceUrl
    emit('go-browse', url)
  }

  async function retryThisChapter() {
    if (!book.value) return
    retryingChapter.value = true
    try {
      const res = await window.api.download.retryFailed(book.value.id)
      if (!res.ok) {
        message.error(res.message || '重试失败')
        return
      }
      message.info('已开始重试失败章')
    } finally {
      retryingChapter.value = false
    }
  }

  function prevChapter() {
    if (!currentChapter.value) return
    const i = chapters.value.findIndex((c) => c.id === currentChapter.value!.id)
    if (i > 0) openChapter(chapters.value[i - 1], 1)
  }

  function nextChapter() {
    if (!currentChapter.value) return
    const i = chapters.value.findIndex((c) => c.id === currentChapter.value!.id)
    if (i < chapters.value.length - 1) openChapter(chapters.value[i + 1], 0)
  }

  function goToChapterId(chId: string) {
    const ch = chapters.value.find((c) => c.id === chId)
    if (ch) openChapter(ch, 0)
  }

  /**
   * 底部进度条按章拖动。
   *
   * 拖动（pointerdown → pointermove）只更新浮标上的目标章名，不打开章节——中途每动一下就 openChapter
   * 会把正文刷成幻灯片，也把写盘状态机打乱。松手才 openChapter(ch, 0) 落在章首。
   */
  const scrubRatio = ref<number | null>(null)
  const scrubTarget = computed(() => {
    if (scrubRatio.value === null) return null
    return progressScrubTarget(chapters.value, scrubRatio.value)
  })
  const scrubLabel = computed(() => {
    const target = scrubTarget.value
    return target ? progressScrubLabel(target.chapter, target.index) : ''
  })
  const scrubOrdinal = computed(() =>
    scrubTarget.value ? progressScrubLabel({ ...scrubTarget.value.chapter, title: '' }, scrubTarget.value.index) : '',
  )
  const scrubTitle = computed(() => scrubTarget.value?.chapter.title?.trim() || '')
  const scrubbing = computed(() => scrubRatio.value !== null)
  const scrubPercent = computed(() => Math.round((scrubRatio.value ?? 0) * 100))
  const progressTrackRef = ref<HTMLElement | null>(null)
  let scrubPointerId: number | null = null

  function ratioFromPointer(clientX: number): number {
    const el = progressTrackRef.value
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (!(rect.width > 0)) return 0
    return clampRatio((clientX - rect.left) / rect.width)
  }

  /** 只有按在进度条本身上才算拖；点在浮标文字上也按进度条算。 */
  function startProgressScrub(e: PointerEvent) {
    if (e.button !== 0) return
    if (!chapters.value.length) return
    revealTools(immersiveMode.value === 'locked')
    scrubPointerId = e.pointerId
    scrubRatio.value = ratioFromPointer(e.clientX)
    // 捕获指针：拖出进度条（甚至拖到窗口边缘）也要收到 pointermove / pointerup，
    // 不然松手事件落在正文上，会变成一次静默取消。
    try {
      ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
    } catch {
      /* 合成事件没有捕获 */
    }
    e.preventDefault()
  }

  function moveProgressScrub(e: PointerEvent) {
    if (scrubRatio.value === null) return
    scrubRatio.value = ratioFromPointer(e.clientX)
    e.preventDefault()
  }

  function endProgressScrub(e: PointerEvent) {
    if (scrubRatio.value === null) return
    const target = scrubTarget.value
    scrubRatio.value = null
    const pointerId = scrubPointerId
    scrubPointerId = null
    if (pointerId !== null) {
      try {
        ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(pointerId)
      } catch {
        /* 已释放 */
      }
    }
    if (e.type === 'pointercancel') {
      e.preventDefault()
      return
    }
    // 松手才真正换章：落点是章首（scrollRatio = 0），不是拖到的那个比例。
    // 失败/空/未下章照样打开，正文区的失败说明、重试、去浏览页入口由既有分支渲染。
    if (target) void openChapter(target.chapter, 0)
    e.preventDefault()
  }

  function cancelProgressScrub() {
    scrubRatio.value = null
    scrubPointerId = null
  }

  /**
   * 真实书籍底栏的进度滑条：与经典模式共用「按章跳转」的落点算法，
   * 但滑条更窄、只在真实书籍底栏里出现。拖动时只更新浮标百分比，
   * 松手才换章——中途每动一下就 openChapter 会把书台刷成幻灯片。
   */
  const rbProgressRef = ref<HTMLElement | null>(null)
  const rbScrub = ref<number | null>(null)
  const rbPercent = computed(() => Math.round((rbScrub.value ?? bookProgressRatio.value) * 100))
  const rbScrubLabel = computed(() => {
    const target = rbScrub.value === null ? null : progressScrubTarget(chapters.value, rbScrub.value)
    return target ? progressScrubLabel(target.chapter, target.index) : bookProgressDetail.value
  })
  let rbPointerId: number | null = null

  function rbRatioFrom(clientX: number): number {
    const el = rbProgressRef.value
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (!(rect.width > 0)) return 0
    return clampRatio((clientX - rect.left) / rect.width)
  }

  function startRbScrub(e: PointerEvent) {
    if (e.button !== 0) return
    if (!chapters.value.length) return
    rbPointerId = e.pointerId
    rbScrub.value = rbRatioFrom(e.clientX)
    try {
      ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
    } catch {
      /* 合成事件没有捕获 */
    }
    e.preventDefault()
  }

  function moveRbScrub(e: PointerEvent) {
    if (rbScrub.value === null) return
    rbScrub.value = rbRatioFrom(e.clientX)
    e.preventDefault()
  }

  function endRbScrub(e: PointerEvent) {
    if (rbScrub.value === null) return
    const ratio = rbScrub.value
    rbScrub.value = null
    const pointerId = rbPointerId
    rbPointerId = null
    if (pointerId !== null) {
      try {
        ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(pointerId)
      } catch {
        /* 已释放 */
      }
    }
    if (e.type === 'pointercancel') {
      e.preventDefault()
      return
    }
    const target = progressScrubTarget(chapters.value, ratio)
    if (target) void openChapter(target.chapter, 0)
    e.preventDefault()
  }

  /** 键盘把焦点放在进度条上也能跳章：左右箭头按章移，Home/End 到首末章。 */
  function onProgressTrackKeydown(e: KeyboardEvent) {
    if (!chapters.value.length) return
    const total = chapters.value.length
    const currentIndex = currentChapterIndex.value
    const base = currentIndex >= 0 ? currentIndex : 0
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(total - 1, base + 1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(0, base - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = total - 1
    if (next < 0) return
    const ch = chapters.value[next]
    if (!ch) return
    e.preventDefault()
    e.stopPropagation()
    revealTools(immersiveMode.value === 'locked')
    void openChapter(ch, 0)
  }

  function setCatalogItemRef(chapterId: string, element: unknown) {
    if (element instanceof HTMLElement) catalogItemRefs.set(chapterId, element)
    else catalogItemRefs.delete(chapterId)
  }

  async function scrollCatalogToCurrent() {
    await nextTick()
    const rows = filteredCatalog.value
    const index = currentChapter.value ? rows.findIndex((chapter) => chapter.id === currentChapter.value!.id) : -1
    const scroller = catalogScrollRef.value
    // 虚拟滚动下当前章那一行可能还没渲染，scrollIntoView 找不到元素：直接按行高定位。
    if (index >= 0 && scroller) {
      syncCatalogViewport()
      scroller.scrollTop = Math.max(0, index * CATALOG_ROW_HEIGHT - scroller.clientHeight / 2 + CATALOG_ROW_HEIGHT / 2)
      catalogScrollTop.value = scroller.scrollTop
      await nextTick()
    }
    const id = currentChapter.value?.id
    if (id) catalogItemRefs.get(id)?.scrollIntoView({ block: 'center' })
  }

  /**
   * 程序化滚动（翻屏/对齐）期间抑制自动回吸：smooth 滚动的中间帧别被当成「用户停在半页」。
   */
  function suppressPageSnapFor(ms: number): void {
    suppressSnapUntil = Date.now() + ms
  }

  /** 卸载时取消待执行的滚动重活与翻页吸附帧。 */
  function disposeScrollProgress(): void {
    if (pageSnapRaf != null) {
      cancelAnimationFrame(pageSnapRaf)
      pageSnapRaf = null
    }
    if (scrollHeavyRaf != null) {
      cancelAnimationFrame(scrollHeavyRaf)
      scrollHeavyRaf = null
    }
  }

  return {
    contentAxis,
    scrollContentTo,
    paragraphAnchor,
    scrollToParagraphOffset,
    scrollToParagraphAnchor,
    jumpToTextAnchor,
    scrollToRatio,
    onRealBookMouseup,
    onRealBookSelectRange,
    onRealBookPage,
    captureProgressWrite,
    confirmLegacyFrontier,
    currentChapterRatio,
    updateViewportFocusAnchor,
    setTextOrientation,
    setReadingMode,
    onContentWheel,
    onScroll,
    goBrowseForChapter,
    retryThisChapter,
    prevChapter,
    nextChapter,
    goToChapterId,
    scrubLabel,
    scrubOrdinal,
    scrubTitle,
    scrubbing,
    scrubPercent,
    progressTrackRef,
    startProgressScrub,
    moveProgressScrub,
    endProgressScrub,
    cancelProgressScrub,
    rbProgressRef,
    rbScrub,
    rbPercent,
    rbScrubLabel,
    startRbScrub,
    moveRbScrub,
    endRbScrub,
    onProgressTrackKeydown,
    setCatalogItemRef,
    scrollCatalogToCurrent,
    suppressPageSnapFor,
    disposeScrollProgress,
  }
}
