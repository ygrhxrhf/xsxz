import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import { chapterImageHeight, parseChapterImage } from '@shared/chapterImages'
import { paginateReferenceChapter } from './referencePagination'
import { paginateVerticalRealBook, type VerticalRealBookResult } from './verticalRealBookPagination'
import { createVerticalCanvasMetricsProvider } from './referenceBook/verticalPaperCanvas'
import {
  createRealBookPaginator,
  findPageForInput,
  type RealBookAnchor,
  type RealBookNoteBlock,
  type RealBookPage,
  type RealBookTextItem,
} from './realBookPager'
import { estimateInlineNoteHeight, INLINE_NOTE_GAP_PX, type RealBookNote } from './realBookNotes'
import { measureLines } from './realBookMeasure'
import {
  PAGE_TEXTURE_MARGIN_BOTTOM,
  PAGE_TEXTURE_MARGIN_INNER,
  PAGE_TEXTURE_MARGIN_OUTER,
  PAGE_TEXTURE_MARGIN_TOP,
} from './realBookTexture'
import { localOfMerged, type RealBookWindow } from './realBookWindow'
import type { RealBookStageLayoutBox } from './realBookStageLayout'
import { reducedMotion } from './realBookStageGestures'

/** 竖排页表 + 产出它时的字体口径；纹理层按同一口径绘制。 */
export type RealBookVerticalLayout = VerticalRealBookResult & {
  font: { em: number; columnWidth: number; family: string; fontEpoch: number }
}

/** 惰性分页器的结构口径（realBookPager 未导出其接口类型）。 */
export interface RealBookStagePaginator {
  readonly pages: RealBookPage[]
  ensure(targetPage: number): number
  ensureThroughParagraph(targetParagraph: number): number
}

export interface RealBookStagePaginationProps {
  paragraphs: string[]
  paragraphIndexes: number[]
  notes: RealBookNote[]
  verticalNotes?: readonly (RealBookNote & { chapterId: string })[]
  showNotes: boolean
  chapterTitle: string
  bookTitle: string
  chapterHeading: boolean
  fontFamily: string
  lineHeight: number
  paragraphIndent: boolean
  currentChapterId: string
  startAnchor: RealBookAnchor | null
  startRatio: number
  revealNoteId: string
  revealNoteToken: number
  variant: 'book' | 'sheet'
}

export interface RealBookStagePaginationEmit {
  (event: 'update:anchor', anchor: RealBookAnchor): void
  (event: 'update:page', page: number): void
  (event: 'update:page-count', count: number): void
}

export interface RealBookStagePaginationDeps {
  props: RealBookStagePaginationProps
  emit: RealBookStagePaginationEmit
  layout: Ref<RealBookStageLayoutBox>
  layoutFontSize: ComputedRef<number>
  lineHeightPx: ComputedRef<number>
  paragraphGapPx: ComputedRef<number>
  phone: Ref<boolean>
  pageStep: ComputedRef<number>
  verticalRequested: ComputedRef<boolean>
  effectiveRenderer: ComputedRef<boolean>
  measureRef: Ref<HTMLElement | null>
  noteMeasureRef: Ref<HTMLElement | null>
  continuousWindow: ComputedRef<RealBookWindow | null>
  mergedIndexForOriginal: (paragraph: number, chapterId?: string) => number
  chapterIdOf: (mergedIndex: number) => string | undefined
  localParagraphOf: (mergedIndex: number) => number
  /** WebGL 书体是否正在翻页/开合：竖排重排要等它停稳。 */
  webglBusy: () => boolean
  /** CSS 3D 回退的带动画换页交给舞台翻页引擎；延迟取。 */
  startFlipRun: (direction: 1 | -1, target: number) => void
  stopFlipAnimation: () => void
}

/**
 * 连排换章落位锚点：比例 0/1 是「当前章首/末」，不是合并书首/末页。
 *
 * 合并段落含窗口内全部章，applyRestore 按比例落到合并书第 0 页会停在
 * 窗口第一章章首，回报的锚点 chapterId 还是上一章——父层会误判成读者
 * 翻回上一章。比例恰为两端时改按当前章首/末段锚点落位；中间比例
 * （进度恢复等）不接管，沿用页表比例。
 */
export function continuousRestoreAnchor(
  win: RealBookWindow | null,
  currentChapterId: string,
  ratio: number,
): RealBookAnchor | null {
  if (!win || !Number.isFinite(ratio) || (ratio > 0 && ratio < 1)) return null
  const chapter = win.chapters.find((c) => c.meta.id === currentChapterId)
  if (!chapter || chapter.total <= 0) return null
  if (ratio <= 0) {
    return { paragraph: chapter.paragraphIndexes[0] ?? 0, offset: 0, chapterId: currentChapterId }
  }
  const last = chapter.total - 1
  return {
    paragraph: chapter.paragraphIndexes[last] ?? last,
    offset: chapter.paragraphs[last]?.length ?? 0,
    chapterId: currentChapterId,
  }
}

/**
 * 分页域：三条排版路径（参考站横排 / 竖排 / CSS 惰性分页器）、落位与锚点。
 *
 * 从 RealBookStage.vue 整块搬出来；版面、量测容器与连排换算由舞台注入，
 * 模板沿用同名变量。待落位/异步分页状态归这里，舞台经小函数读写。
 */
export function useRealBookStagePagination(deps: RealBookStagePaginationDeps) {
  const {
    props,
    emit,
    layout,
    layoutFontSize,
    lineHeightPx,
    paragraphGapPx,
    phone,
    pageStep,
    verticalRequested,
    effectiveRenderer,
    measureRef,
    noteMeasureRef,
    continuousWindow,
    mergedIndexForOriginal,
    chapterIdOf,
    localParagraphOf,
    webglBusy,
    startFlipRun,
    stopFlipAnimation,
  } = deps

  const verticalLayout = shallowRef<RealBookVerticalLayout | null>(null)
  let fontEpoch = 0
  const verticalBook = computed(() => verticalLayout.value !== null)
  const verticalLayoutError = ref('')
  let rebuildAfterTurn: ReturnType<typeof setTimeout> | undefined
  let positionAnchor: RealBookAnchor | null = null

  const currentPage = ref(0)

  const pages = shallowRef<RealBookPage[]>([])
  let lastRevealToken = 0

  /**
   * 章首标题块：每个章的第一个输入段落前插一条 h1。
   *
   * 参考站的章首页是「大留白 + 居中大字」，靠的是 `chapterHeading`/`h1` 块，
   * 而 spbf 的章节正文只有段落、标题存在章元信息里。不注入这一块，章首页
   * 就只剩顶格正文——参考图里最像「书」的那一页反而没有了。
   * 单章一本时只有第 0 段；整本连排时每章各一个（窗口章的 start）。
   */
  const chapterOpenings = computed<Array<{ paragraph: number; title: string }>>(() => {
    if (!props.chapterHeading) return []
    const win = continuousWindow.value
    if (!win) {
      return props.chapterTitle.trim() ? [{ paragraph: 0, title: props.chapterTitle }] : []
    }
    return win.chapters
      .filter((chapter) => chapter.total > 0 && chapter.meta.title.trim().length > 0)
      .map((chapter) => ({ paragraph: chapter.start, title: chapter.meta.title }))
  })

  /** 排版签名：字号、行距、版面、段落集合任一变化就整表重算。 */
  const paginator = shallowRef<RealBookStagePaginator | null>(null)
  /** 字体是否已经等过一次：没有 WebFont 的环境（jsdom）视为已就绪。 */
  const fontsPrimed = ref(typeof document === 'undefined' || !document.fonts?.load)

  /** 待落位：换章后要回到旧位置，等页表重排完再执行。 */
  let pendingRestore = false
  /** 落位锚点不在当前页表时允许再等一次重排（换批的段落 props 晚一拍到达）；0 表示还没等过。 */
  let restoreWaitRebuilds = 0

  /**
   * 锚点这一段是否已经在当前页表里（连排窗口按合并下标算）。
   *
   * 分批窗口换批时父层先换段落、再抬 restoreToken，两侧谁先落地不确定：
   * token 先到时舞台手里还是上一批的段落，此时按锚点落位必然找不到这一段。
   */
  function anchorInPageTable(anchor: RealBookAnchor): boolean {
    if (continuousWindow.value) return mergedIndexForOriginal(anchor.paragraph, anchor.chapterId) >= 0
    return inputIndexOf(anchor.paragraph) >= 0
  }

  function applyRestore(): void {
    if (!pendingRestore) return
    // 目标段还不在页表里：含它的那一批还没到，先别清标记、也别退回页首——
    // 清掉标记会让下一次重排走「沿用旧页锚点」，旧页锚点（换批后常是第 0 段）
    // 会被父层当成「读者回到章首」而把窗口滑回去。
    if (props.startAnchor && !anchorInPageTable(props.startAnchor) && restoreWaitRebuilds < 3) {
      // 含这一段的那一批还没到（父层先换批、再抬 restoreToken，同帧落地时顺序不定）。
      // 先别清标记、也别退回页首：清掉标记会让下一次重排走「沿用旧页锚点」，
      // 而旧页锚点（换批后常常是第 0 段）会被父层当成「读者回到章首」把窗口滑回去。
      // 等有限次重排，等不到就按现有页表落位，别把舞台卡在「待落位」上。
      restoreWaitRebuilds += 1
      return
    }
    restoreWaitRebuilds = 0
    pendingRestore = false
    if (props.startAnchor) {
      goToAnchor(props.startAnchor)
      return
    }
    const continuousAnchor = continuousRestoreAnchor(continuousWindow.value, props.currentChapterId, props.startRatio)
    if (continuousAnchor) {
      goToAnchor(continuousAnchor)
      return
    }
    if (props.startRatio > 0) {
      const step = pageStep.value
      const sheetCount = Math.max(1, Math.ceil(pages.value.length / step))
      const target = Math.round(props.startRatio * Math.max(0, sheetCount - 1)) * step
      goToPage(target, false)
      return
    }
    // 清空旧章锚点且比例为 0 表示从新章章首开始；不能沿用舞台上一次的页码。
    goToPage(0, false)
  }

  /**
   * 把 Reader 的原始段落下标映射成排版器输入下标，并量出每张卡的真实高度。
   * 无布局环境（jsdom）或卡还没挂载时退回估算，保证页表仍可计算。
   */
  function measuredNoteBlocks(): RealBookNoteBlock[] {
    if (!props.showNotes || !props.notes.length) return []
    const root = noteMeasureRef.value
    if (root) root.style.width = `${layout.value.contentWidth}px`
    const measured = new Map<string, number>()
    if (root) {
      for (const el of root.querySelectorAll<HTMLElement>('[data-measure-note-id]')) {
        const id = el.dataset.measureNoteId
        const height = el.getBoundingClientRect().height
        if (id && Number.isFinite(height) && height > 0) measured.set(id, height)
      }
    }
    const out: RealBookNoteBlock[] = []
    for (const note of props.notes) {
      const paragraph = inputIndexOf(note.paragraph)
      if (paragraph < 0) continue
      const height =
        measured.get(note.id) ??
        estimateInlineNoteHeight(note.text, layout.value.contentWidth, layoutFontSize.value, note.tags?.length ?? 0)
      out.push({
        id: note.id,
        paragraph,
        anchorOffset: note.offset,
        height: height + INLINE_NOTE_GAP_PX,
      })
    }
    return out
  }

  /** 参考站分页是异步的：字体分片、图片尺寸和笔记排版都可能等待。 */
  let referencePageToken = 0
  /** 参考分页进行中时旧页表仍在屏上：跨批事件与批注 reveal 都要等新页表落定。 */
  let referenceRebuildPending = false

  async function rebuildReferencePages(): Promise<void> {
    if (!fontsPrimed.value) {
      return
    }
    const token = ++referencePageToken
    referenceRebuildPending = true
    const previousAnchor = pendingRestore ? null : (positionAnchor ?? anchorOf(pages.value[currentPage.value]))
    try {
      const { pages: nextPages } = await paginateReferenceChapter({
        chapterTitle: continuousWindow.value ? props.bookTitle || props.chapterTitle : props.chapterTitle,
        chapterOpenings: chapterOpenings.value,
        // 超长章非首批只是同一章的续排：不再重复书名页、空白页与章题。
        frontMatter: props.chapterHeading,
        paragraphs: props.paragraphs,
        paragraphIndexes: props.paragraphIndexes,
        notes: props.showNotes ? props.notes : [],
        showNotes: props.showNotes,
        layout: {
          pageWidth: layout.value.pageWidth,
          pageHeight: layout.value.pageHeight,
          marginTop: phone.value ? 44 : 78,
          marginBottom: phone.value ? 44 : 100,
          marginInner: phone.value ? 24 : 80,
          marginOuter: phone.value ? 24 : 58,
          fontSize: layoutFontSize.value,
          lineHeight: props.lineHeight,
          family: props.fontFamily,
          singlePage: phone.value,
        },
      })
      if (token !== referencePageToken) return
      paginator.value = null
      verticalLayout.value = null
      pages.value = nextPages
      ;(window as unknown as Record<string, unknown>).__rbRefPages = nextPages.map((page) => ({
        special: page.special ?? '',
        label: page.label ?? '',
        items: page.items.length,
        textItems: page.items.filter((item) => item.kind === 'text').map((item) => item.lines?.length ?? 0),
        images: page.items.filter((item) => item.kind === 'image').length,
        notes: page.items.filter((item) => item.kind === 'note').length,
      }))
      if (pendingRestore) {
        applyRestore()
      } else {
        // 分页是异步的：等待期间读者可能已经翻页，落位要用最新锚点，不能回到起排时那一页。
        const latestAnchor = positionAnchor ?? previousAnchor
        if (latestAnchor && (continuousWindow.value || inputIndexOf(latestAnchor.paragraph) >= 0)) {
          goToAnchor(latestAnchor)
        } else if (currentPage.value >= pages.value.length) {
          currentPage.value = Math.max(0, pages.value.length - 1)
        }
      }
      referenceRebuildPending = false
      applyReveal()
      emit('update:page-count', pages.value.length)
      emit('update:page', currentPage.value)
    } catch (error) {
      console.error('[realbook] reference pagination failed', error)
    } finally {
      if (token === referencePageToken) referenceRebuildPending = false
    }
  }

  function rebuildVerticalPages(): void {
    if (!fontsPrimed.value) {
      return
    }
    ++referencePageToken
    referenceRebuildPending = false
    const oldAnchor = pendingRestore ? null : (positionAnchor ?? anchorOf(pages.value[currentPage.value]))
    try {
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) throw new Error('无法创建竖排字体度量画布')
      const { pageWidth: width, pageHeight: height } = layout.value
      const em = layoutFontSize.value
      const columnWidth = em
      const family = props.fontFamily
      const marginX = phone.value ? Math.min(24, width * 0.12) : PAGE_TEXTURE_MARGIN_OUTER
      const marginY = phone.value ? Math.min(44, height * 0.15) : PAGE_TEXTURE_MARGIN_TOP
      const chapters = continuousWindow.value?.chapters.map((chapter) => ({
        chapterId: chapter.meta.id,
        title: chapter.meta.title,
        paragraphs: chapter.paragraphs.map((text, index) => ({
          text,
          paragraph: chapter.paragraphIndexes[index] ?? index,
          inputIndex: chapter.start + index,
        })),
      })) ?? [
        {
          chapterId: props.currentChapterId || 'chapter',
          // 分批窗口只有第一批带章题：每换一批都重排一张章名大标题页会很跳。
          title: props.chapterHeading ? props.chapterTitle : '',
          paragraphs: props.paragraphs.map((text, index) => ({
            text,
            paragraph: props.paragraphIndexes[index] ?? index,
            inputIndex: index,
          })),
        },
      ]
      const notes = !props.showNotes
        ? []
        : (props.verticalNotes ??
          props.notes.map((note) => ({ ...note, chapterId: props.currentChapterId || 'chapter' })))
      const result = paginateVerticalRealBook({
        chapters,
        notes,
        em,
        measureHorizontal(text, size) {
          ctx.font = `400 ${size}px ${family}`
          return ctx.measureText(text).width
        },
        provider: createVerticalCanvasMetricsProvider(ctx, { family, columnWidth, fontEpoch }),
        config: {
          columnWidth,
          columnGap: em * (Math.max(1.2, props.lineHeight) - 1),
          indent: props.paragraphIndent ? em * 2 : 0,
          hangLimit: Math.min(marginY, em * 0.45),
          squeezeLimit: 0.18,
        },
        paper: {
          width,
          height,
          firstPageSide: 'left',
          margins: {
            inner: phone.value ? marginX : PAGE_TEXTURE_MARGIN_INNER,
            outer: marginX,
            top: marginY,
            bottom: phone.value ? marginY : PAGE_TEXTURE_MARGIN_BOTTOM,
          },
        },
      })
      stopFlipAnimation()
      paginator.value = null
      verticalLayoutError.value = ''
      verticalLayout.value = { ...result, font: { em, columnWidth, family, fontEpoch } }
      pages.value = result.pages
      // e2e 探针：分批窗口只能靠「这一批覆盖哪些原始段」判断，页面文字层读不出段落边界。
      ;(window as unknown as Record<string, unknown>).__rbVertProbe = {
        pages: result.pages.length,
        paragraphs: props.paragraphIndexes.length,
        first: props.paragraphIndexes[0] ?? -1,
        last: props.paragraphIndexes[props.paragraphIndexes.length - 1] ?? -1,
      }
      if (pendingRestore) applyRestore()
      else if (oldAnchor) goToAnchor(oldAnchor)
      else currentPage.value = alignPageIndex(currentPage.value)
      applyReveal()
      emit('update:page-count', pages.value.length)
      emit('update:page', currentPage.value)
    } catch (error) {
      console.error('[realbook] vertical pagination failed', error)
      verticalLayoutError.value = error instanceof Error ? error.message : '未知错误'
      verticalLayout.value = null
      void rebuildReferencePages()
    }
  }

  function rebuildPages(): void {
    const measure = measureRef.value
    if (!measure) return
    if ((verticalRequested.value || verticalBook.value) && !pendingRestore && webglBusy()) {
      if (rebuildAfterTurn === undefined)
        rebuildAfterTurn = setTimeout(() => {
          rebuildAfterTurn = undefined
          rebuildPages()
        }, 80)
      return
    }
    // 同一套竖排页表供 WebGL 与平面降级使用，显卡状态不参与断列。
    if (verticalRequested.value) {
      rebuildVerticalPages()
      return
    }
    verticalLayoutError.value = ''
    // WebGL 真实书籍：横排交给参考站的 layout.paginate；CSS 横排仍用惰性分页器。
    if (effectiveRenderer.value && props.variant === 'book') {
      void rebuildReferencePages()
      return
    }
    // 首屏量断行必须等正文分片就位：字体没落下来时量出的是回退字体的页表，
    // 页数和断行都会在分片载入后跳一次——翻页翻到一半页数变了就是这么来的。
    if (!fontsPrimed.value) {
      return
    }
    ++referencePageToken
    referenceRebuildPending = false
    const previousAnchor = pendingRestore ? null : (positionAnchor ?? anchorOf(pages.value[currentPage.value]))
    verticalLayout.value = null
    const { contentHeight } = layout.value
    // 「注」标记会占一个全角字符的宽度；量断行必须带上它，否则页表会少算一行。
    const noteOffsetsByInput = new Map<number, number[]>()
    if (props.showNotes) {
      for (const note of props.notes) {
        const paragraph = inputIndexOf(note.paragraph)
        if (paragraph < 0) continue
        const list = noteOffsetsByInput.get(paragraph)
        if (list) list.push(note.offset)
        else noteOffsetsByInput.set(paragraph, [note.offset])
      }
    }
    const created = createRealBookPaginator(
      props.paragraphs,
      (text, index) => {
        // 图片段落按「占多少行」参与分页：显示高度按版心宽度换算，图注再占一行。
        const image = parseChapterImage(text)
        if (image) {
          const displayHeight = chapterImageHeight(image, layout.value.contentWidth, layout.value.contentHeight * 0.7)
          const count = Math.max(
            1,
            Math.ceil(displayHeight / Math.max(1, lineHeightPx.value)) + (image.caption ? 1 : 0),
          )
          return Array.from({ length: count }, () => ({ start: 0, end: 0 }))
        }
        return measureLines(text, measure, noteOffsetsByInput.get(index) ?? [])
      },
      { pageHeight: contentHeight, lineHeight: lineHeightPx.value, paragraphGap: paragraphGapPx.value },
      measuredNoteBlocks(),
    )
    paginator.value = created
    created.ensure(Math.max(0, currentPage.value))
    pages.value = created.pages
    if (pendingRestore) applyRestore()
    else if (previousAnchor) goToAnchor(previousAnchor)
    applyReveal()
    emit('update:page-count', pages.value.length)
    emit('update:page', currentPage.value)
  }

  /** 原始段落下标 → 输入数组下标（排版器只认输入下标）。 */
  function inputIndexOf(paragraph: number): number {
    return props.paragraphIndexes.indexOf(paragraph)
  }

  function anchorOf(page: RealBookPage | undefined): RealBookAnchor | null {
    if (page && verticalLayout.value) return verticalLayout.value.sourceAnchor(verticalLayout.value.pages.indexOf(page))
    if (!page || !page.items.length) return null
    const win = continuousWindow.value
    if (win) {
      // 连排：page.paragraph 是合并下标 → 回落到所属章的局部段落 + chapterId。
      const { win: w, local } = localOfMerged(win, page.paragraph)
      const chapter = win.chapters[w]
      return { paragraph: chapter?.paragraphIndexes[local] ?? local, offset: page.offset, chapterId: chapter?.meta.id }
    }
    const original = props.paragraphIndexes[page.paragraph]
    if (original === undefined) return null
    return { paragraph: original, offset: page.offset }
  }

  function syncAnchor(): void {
    // 落位未落地时当前页还是旧页表的页：此时报出的锚点是旧位置（换批后常常是「新批第 0 段」），
    // 父层会把它当成「读者回到章首」而把批次迁回去。等 applyRestore 落位后再报。
    if (pendingRestore) return
    const index =
      verticalBook.value && !phone.value && currentPage.value > 0 ? currentPage.value - 1 : currentPage.value
    const anchor = anchorOf(pages.value[index])
    if (anchor) {
      positionAnchor = anchor
      emit('update:anchor', anchor)
    }
  }

  /**
   * 把页下标对齐到整页并对齐页表：书页按整页翻，目标页永远落在这一页的第一栏。
   *
   * 页表是惰性排的，`ensure` 会顺手把目标页排出来并更新 `pages`。
   */
  function alignPageIndex(index: number): number {
    const created = paginator.value
    if (!created) {
      const step = pageStep.value
      let aligned = step > 1 ? Math.floor(Math.max(0, index) / step) * step : Math.max(0, index)
      // 左订、右订都用偶数逻辑页作开页槽；右订只反转物理方向。
      if (verticalBook.value && !phone.value)
        return Math.ceil(Math.min(aligned, Math.max(0, pages.value.length - 1)) / 2) * 2
      if (!phone.value && aligned % 2 === 1) aligned = Math.min(aligned + 1, Math.max(0, pages.value.length - 1))
      return Math.max(0, Math.min(aligned, Math.max(0, pages.value.length - 1)))
    }
    const step = pageStep.value
    const aligned = step > 1 ? Math.floor(Math.max(0, index) / step) * step : Math.max(0, index)
    const count = created.ensure(aligned + step)
    pages.value = created.pages
    return Math.max(0, Math.min(aligned, count - 1))
  }

  function goToPage(index: number, animate: boolean): void {
    const created = paginator.value
    if (!created && !pages.value.length) return
    const target = alignPageIndex(index)
    if (target === currentPage.value) {
      syncAnchor()
      emit('update:page-count', pages.value.length)
      emit('update:page', target)
      return
    }
    if (effectiveRenderer.value || verticalBook.value || !animate || reducedMotion() || props.variant === 'sheet') {
      currentPage.value = target
      if (created) pages.value = created.pages
      syncAnchor()
      emit('update:page-count', pages.value.length)
      emit('update:page', target)
      return
    }
    // 翻页中态：那页纸卷起来，落定后才换页内容。
    startFlipRun(target > currentPage.value ? 1 : -1, target)
  }

  function pageForOriginalOffset(inputIndex: number, offset: number): number {
    let lastMatchingPage: number | undefined
    for (const [index, page] of pages.value.entries())
      for (const item of page.items) {
        if (item.paragraph !== inputIndex) continue
        if (item.kind === 'image') return index
        if (item.kind !== 'text') continue
        lastMatchingPage = index
        if ((offset >= item.start && offset < item.end) || (offset === item.start && item.start === item.end))
          return index
      }
    return lastMatchingPage ?? findPageForInput(pages.value, inputIndex, offset)
  }

  /** 按锚点跳页：真实书籍与经典模式互转位置的唯一接口。 */
  function goToAnchor(anchor: RealBookAnchor | null): void {
    if (!anchor) return
    // 连排：anchor.paragraph 是所属章的局部段落 + chapterId；单章：原始段落下标。
    const win = continuousWindow.value
    const chapterId = anchor.chapterId || props.currentChapterId
    const inputIndex = win ? mergedIndexForOriginal(anchor.paragraph, chapterId) : inputIndexOf(anchor.paragraph)
    if (inputIndex < 0) return
    const created = paginator.value
    if (created) {
      // 先排到目标段所在位置，再查页——页表是惰性排的，没排到的段还不在页表里。
      created.ensureThroughParagraph(inputIndex)
      pages.value = created.pages
    }
    const offset = Math.max(0, Math.min(anchor.offset, props.paragraphs[inputIndex]?.length ?? 0))
    const target =
      verticalLayout.value?.pageForInput({ paragraph: inputIndex, offset }) ?? pageForOriginalOffset(inputIndex, offset)
    if (props.variant !== 'book') {
      goToPage(target, false)
      return
    }
    if (!pages.value.length) return
    currentPage.value = alignPageIndex(target)
    positionAnchor = { ...anchor, offset, chapterId: chapterId || anchor.chapterId }
    emit('update:anchor', positionAnchor)
    emit('update:page-count', pages.value.length)
    emit('update:page', currentPage.value)
  }

  /**
   * 新写/编辑批注后：找到批注卡片实际所在的页。锚点落在段落末尾时，
   * `findPageForInput` 可能仍指向正文最后一页，而卡片已被挤到下一页，
   * 所以这里优先按 noteId 查页。
   */
  function applyReveal(): void {
    const token = props.revealNoteToken
    if (token <= 0 || token === lastRevealToken) return
    if (!props.showNotes) return
    const note = (verticalBook.value ? (props.verticalNotes ?? props.notes) : props.notes).find(
      (item) => item.id === props.revealNoteId,
    )
    // 跨批时新批注 props / 页表可能晚一拍：先不消费 token，等重排完成后 applyReveal 再定位卡片页。
    if (!note || referenceRebuildPending) return
    const inputIndex = continuousWindow.value
      ? mergedIndexForOriginal(note.paragraph, props.currentChapterId)
      : inputIndexOf(note.paragraph)
    if (inputIndex < 0) return
    lastRevealToken = token
    const created = paginator.value
    if (created) {
      created.ensureThroughParagraph(inputIndex)
      pages.value = created.pages
    }
    const notePage =
      verticalLayout.value?.pagesForObject(note.id)[0] ??
      pages.value.findIndex((page) => page.items.some((item) => item.kind === 'note' && item.noteId === note.id))
    if (notePage >= 0) {
      goToPage(notePage, false)
      return
    }
    goToAnchor({ paragraph: note.paragraph, offset: note.offset })
  }

  /** 已读上界：右页最后一段的末尾（段落下标 + 段内偏移），与经典模式同构。 */
  function readEnd(): { paragraphIndex: number; characterOffset: number } | null {
    // 书页一页折几栏：已读上界要取这张纸最后一栏的末尾。
    const step = pageStep.value
    const page =
      pages.value[currentPage.value + step - 1] ?? pages.value[currentPage.value] ?? pages.value[currentPage.value - 1]
    if (!page) return null
    const prior =
      verticalBook.value && !phone.value && currentPage.value > 0 ? pages.value[currentPage.value - 1] : undefined
    const last = [...(prior === page ? [] : (prior?.items ?? [])), ...page.items]
      .reverse()
      .find(
        (item): item is RealBookTextItem =>
          item.kind === 'text' &&
          (!verticalBook.value || !continuousWindow.value || chapterIdOf(item.paragraph) === props.currentChapterId),
      )
    if (!last) return null
    if (continuousWindow.value) {
      // 连排：last.paragraph 是合并下标 → 回落到所属章的局部段落，进度据此写到正确章。
      if (verticalBook.value && (chapterIdOf(last.paragraph) ?? props.currentChapterId) !== props.currentChapterId)
        return null
      return {
        paragraphIndex: props.paragraphIndexes[last.paragraph] ?? localParagraphOf(last.paragraph),
        characterOffset: last.end,
      }
    }
    const original = props.paragraphIndexes[last.paragraph]
    if (original === undefined) return null
    return { paragraphIndex: original, characterOffset: last.end }
  }

  /** 待落位状态只读口：翻到头事件在落位前必须按住（见 forwardPastLastPage）。 */
  function isPendingRestore(): boolean {
    return pendingRestore
  }

  /** 参考分页进行中只读口：旧页表还在屏上，跨批事件不能放行。 */
  function isReferenceRebuildPending(): boolean {
    return referenceRebuildPending
  }

  /** 标记待落位；换章/换批时同时清等待计数与旧锚点。 */
  function markPendingRestore(resetWaitAndAnchor = false): void {
    pendingRestore = true
    if (resetWaitAndAnchor) {
      restoreWaitRebuilds = 0
      positionAnchor = null
    }
  }

  /** 字体分片晚到：竖排度量缓存按 epoch 失效。 */
  function bumpFontEpoch(): void {
    fontEpoch++
  }

  /** 卸载：停掉延迟重排并作废在飞的参考分页。 */
  function disposePagination(): void {
    if (rebuildAfterTurn !== undefined) clearTimeout(rebuildAfterTurn)
    ++referencePageToken
    referenceRebuildPending = false
  }

  return {
    verticalLayout,
    verticalBook,
    verticalLayoutError,
    currentPage,
    pages,
    paginator,
    fontsPrimed,
    syncAnchor,
    alignPageIndex,
    goToPage,
    goToAnchor,
    applyReveal,
    rebuildPages,
    readEnd,
    isPendingRestore,
    isReferenceRebuildPending,
    markPendingRestore,
    bumpFontEpoch,
    disposePagination,
  }
}
