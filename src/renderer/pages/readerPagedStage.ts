import type { createReaderProgressWriter } from './readerProgressWriter'
import { watchEffect, ref, nextTick, computed, watch, type Ref, type ComputedRef } from 'vue'
import { REALBOOK_CONT_KEY } from '../storageKeys'
import { visibleIndexesInRange } from './readerPager'
import { isSiteTailParagraph } from './readerTail'
import { realBookBatchFollow, REALBOOK_BATCH_SIZE, realBookBatchWindow, realBookBatchBack } from './realBookBatchWindow'
import { writeRealBookLook, type RealBookLook } from './realBookLook'
import {
  type RealBookNote,
  decorateTextWithNotes,
  deriveRealBookNotes,
  type NoteTextPart,
  type NoteTextMark,
} from './realBookNotes'
import { type RealBookAnchor } from './realBookPager'
import { DEFAULT_TILT_DEG, DEFAULT_PITCH_DEG } from './realBookPitch'
import { writeRealBookRenderer, type RealBookRenderer } from './realBookRenderer'
import { DEFAULT_ZOOM } from './realBookWebGLModel'
import {
  buildRealBookWindow,
  preloadWithinByteBudget,
  realBookPreloadGroups,
  REALBOOK_WINDOW_MAX_BODY_BYTES,
  utf8ByteLength,
  type RealBookWindowChapter,
  type RealBookWindow,
  mergedWindowParagraphs,
} from './realBookWindow'
import { splitIntoParagraphs } from './useTts'
import { decorateText } from '@shared/paragraphSearch'
import { chapterImageSrc, parseChapterImage } from '@shared/chapterImages'
import {
  type ChapterMeta,
  type ReadingProgress,
  type Annotation,
  type Book,
  type ReaderTextOrientation,
  type ReaderBookView,
} from '@shared/types'

/**
 * 阅读器的「分页舞台」域：当前章渲染切片（搜索命中/划线/批注叠加）、真实书籍舞台状态、
 * 超长章分批窗口、连排多章窗口、划线落位与渲染层切换时的锚点恢复。
 *
 * 从 Reader.vue 整块搬出来；依赖（当前书/章、段落、标记、滚动锚点操作）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
import type { RealBookAnchor as RealBookAnchorType } from './realBookPager'

/** 真实书籍舞台对外暴露的操作（由 defineExpose 决定）。 */
export type RealBookStageHandle = {
  nextPage: () => void
  prevPage: () => void
  /** 纸面元素：分区（左右翻页 / 中区显隐工具）按它的横向位置算。 */
  paperEl?: HTMLElement | null
  isVertical?: boolean
  goToAnchor: (anchor: RealBookAnchorType | null) => void
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  /** 适应屏幕：整本书收进视口（参考站底栏的 fit-book / 0 键）。 */
  fitBook?: () => void
  resetPitch: () => void
  toggleOpen?: () => void
  currentPage: number
  pageCount: number
  readEnd: () => { paragraphIndex: number; characterOffset: number } | null
}

export interface ReaderPagedStageDeps {
  book: Ref<Book | null>
  /** chapterBody 所属书 id 快照（换书过渡期与 book 不一致，图片 src 按它拼）。 */
  chapterBookId: Ref<string>
  chapters: Ref<ChapterMeta[]>
  currentChapter: Ref<ChapterMeta | null>
  chapterBody: Ref<string>
  contentRef: Ref<HTMLElement | null>
  realBookTextOrientation: Ref<ReaderTextOrientation>
  bookView: Ref<ReaderBookView>
  isRealBook: ComputedRef<boolean>
  realBookRenderer: Ref<RealBookRenderer>
  realBookWebglFailed: Ref<boolean>
  realBookLook: Ref<RealBookLook>
  realBookOpen: Ref<boolean>
  realBookZoom: Ref<number>
  pagedView: ComputedRef<boolean>
  scrollRatioView: Ref<number>
  paras: ComputedRef<string[]>
  renderedCount: Ref<number>
  visibleParaIndexes: ComputedRef<number[]>
  renderWindowStart: Ref<number>
  showSearch: Ref<boolean>
  searchQuery: Ref<string>
  searchHighlightCenter: Ref<number>
  hitNav: Ref<{ hitIndex: number; matchIndex: number } | null>
  lostHighlightIds: Ref<Set<string>>
  currentHighlightRanges: ComputedRef<Annotation[]>
  resolveCurrentAnnotations: () => void
  annotations: Ref<Annotation[]>
  paraNormStarts: ComputedRef<number[]>
  inlineNoteMarks: ComputedRef<Map<number, NoteTextMark[]>>
  realBookInlineNotes: ComputedRef<RealBookNote[]>
  stopAutoScroll: () => void
  readerProgress: () => ReturnType<typeof createReaderProgressWriter>
  paragraphAnchor: () => { paragraphIndex: number; paragraphOffset: number } | null
  scrollToParagraphAnchor: (
    progress: Pick<ReadingProgress, 'scrollRatio' | 'paragraphIndex' | 'paragraphOffset' | 'bodyHash'>,
  ) => boolean
  scrollToRatio: (ratio: number) => void
}

/**
 * 连排锚点路由守卫：区分「舞台回报的陈旧锚点」与「合法连排跨章翻页」。
 *
 * 外部换章（openChapter：批尾换章、目录、搜索跳转）后、舞台回报新章锚点
 * 落位之前，舞台重排途中可能回报上一章旧页的锚点。此时连排可能刚激活
 * （如分批超长章换到短章），旧锚点 chapterId !== currentChapter 会被误判
 * 成「读者翻回上一章」，把 currentChapter 路由回去、批次重置到第一批。
 * 守卫在这段窗口内抑制异章路由；舞台一旦回报当前章锚点（落位完成）
 * 即解除，往前/往回跨章恢复正常。锚点路由自身触发的换章不进入抑制
 * （读者已经翻进新章），快速连跨两章不受影响。
 */
/** 外部换章后抑制异章锚点路由的落位窗口上限（毫秒）。 */
export const REALBOOK_ANCHOR_ROUTE_SUPPRESS_MS = 30000

export function createRealBookAnchorRouteGuard(now: () => number = Date.now) {
  /** 外部换章后等待舞台落位的章 id；null 表示已落位、可路由。 */
  let pendingLandingId: string | null = null
  let pendingSince = 0
  /** 最近一次由锚点路由触发的换章目标（与外部换章区分）。 */
  let anchorRoutedId: string | null = null
  return {
    /** currentChapter 变化时调用（同步 watch，保证陈旧锚点到达前已设防）。 */
    noteChapterChange(id: string | null | undefined): void {
      if (id && id === anchorRoutedId) {
        anchorRoutedId = null
        pendingLandingId = null
        return
      }
      // 外部换章使旧路由令牌失效，避免日后换到同 id 章被误判为锚点路由。
      anchorRoutedId = null
      pendingLandingId = id ?? null
      pendingSince = now()
    },
    /** 锚点路由即将把 currentChapter 切到 id 时调用。 */
    noteAnchorRoute(id: string): void {
      anchorRoutedId = id
    },
    /** 舞台回报锚点时调用：回报当前章即落位完成，解除抑制。 */
    observeAnchor(anchorChapterId: string | undefined, currentChapterId: string | null | undefined): void {
      if (anchorChapterId && currentChapterId && anchorChapterId === currentChapterId) {
        pendingLandingId = null
      }
    },
    /**
     * 异章锚点现在能否把 currentChapter 路由过去。
     * 抑制只覆盖落位窗口：舞台迟迟不回报当前章锚点（空章/未下载章/
     * 用户已翻走）时超时放行，避免 currentChapter 被永久冻结；
     * 状态失同步（pending 与当前章不一致）同样 fail-safe 抑制到超时。
     */
    canRoute(currentChapterId: string | null | undefined): boolean {
      void currentChapterId
      if (pendingLandingId === null) return true
      return now() - pendingSince > REALBOOK_ANCHOR_ROUTE_SUPPRESS_MS
    },
  }
}

export function useReaderPagedStage(deps: ReaderPagedStageDeps) {
  const {
    book,
    chapterBookId,
    chapters,
    currentChapter,
    chapterBody,
    contentRef,
    realBookTextOrientation,
    bookView,
    isRealBook,
    realBookRenderer,
    realBookWebglFailed,
    realBookLook,
    realBookOpen,
    realBookZoom,
    pagedView,
    scrollRatioView,
    paras,
    renderedCount,
    visibleParaIndexes,
    renderWindowStart,
    showSearch,
    searchQuery,
    searchHighlightCenter,
    hitNav,
    lostHighlightIds,
    currentHighlightRanges,
    resolveCurrentAnnotations,
    annotations,
    paraNormStarts,
    inlineNoteMarks,
    realBookInlineNotes,
    stopAutoScroll,
    readerProgress,
    paragraphAnchor,
    scrollToParagraphAnchor,
    scrollToRatio,
  } = deps

  /**
   * 经典模式图片段的视图模型：整段是 `[图]…` 标记时给图，模板渲染 <img> 而非字面标记。
   * 与真实书籍共用 parseChapterImage + spbf-image 协议；src 过白名单才拼，
   * 不合规为空串走占位。段落下标/segs 不变，窗口化、批注、进度锚点坐标都不动。
   */
  const classicImageOf = (text: string) => {
    const image = parseChapterImage(text)
    if (!image) return null
    return {
      src: chapterImageSrc(chapterBookId.value, image.file),
      width: image.width,
      height: image.height,
      caption: image.caption,
    }
  }

  /** 当前章各段的渲染切片：叠加搜索命中与划线 */
  // 只算「已渲染」的那一段窗口：分批渲染下可见段最多 renderedCount 段，
  // 对整章（可能上万段）预先生成装饰片段会在打开章节时白算大半个章节。
  // 可见下标本身升序，用二分边界切片；下标保持原文坐标。
  const renderedParas = computed<
    Array<{ index: number; segs: NoteTextPart[]; image: ReturnType<typeof classicImageOf> }>
  >(() => {
    const count = Math.min(renderedCount.value, paras.value.length)
    const start = renderWindowStart.value
    const q = searchQuery.value.trim()
    const searchingNow = !!q && (showSearch.value || hitNav.value != null)
    const highlights = currentHighlightRanges.value
    const noteMarks = inlineNoteMarks.value
    const indexes = visibleIndexesInRange(visibleParaIndexes.value, start, count)
    if (!searchingNow && highlights.length === 0 && noteMarks.size === 0) {
      return indexes.map((index) => {
        const text = paras.value[index] ?? ''
        return { index, segs: decorateText(text, '', []), image: classicImageOf(text) }
      })
    }
    const starts = paraNormStarts.value
    const large = paras.value.length > 2000
    const out: Array<{ index: number; segs: NoteTextPart[]; image: ReturnType<typeof classicImageOf> }> = []
    for (const i of indexes) {
      const text = paras.value[i]!
      if (searchingNow && large && Math.abs(i - searchHighlightCenter.value) > 80) {
        out.push({ index: i, segs: decorateText(text, '', []), image: classicImageOf(text) })
        continue
      }
      const base = starts[i] ?? 0
      const localHl =
        searchingNow && q ? [] : highlights.map((a) => ({ start: a.start - base, end: a.end - base, color: a.color }))
      out.push({
        index: i,
        segs: decorateTextWithNotes(text, searchingNow ? q : '', localHl, noteMarks.get(i) ?? []),
        image: classicImageOf(text),
      })
    }
    return out
  })
  const visibleParas = computed(() => renderedParas.value)

  // 真实书籍渲染层（bookView === 'realbook'）：与经典模式共用数据，渲染层完全分开。
  const realBookStageRef = ref<RealBookStageHandle | null>(null)
  /** 书页 / 真实书籍的宿主容器：舞台还没挂上时，纸面分区退回按它算。 */
  const realBookHostRef = ref<HTMLElement | null>(null)
  /** 真实书籍的当前位置：段落锚点，与经典模式同一套坐标。 */
  const realBookAnchor = ref<RealBookAnchor | null>(null)
  /**
   * 待落位的锚点（恢复请求）。
   *
   * 与 realBookAnchor 分开是必须的：舞台翻页后会把当前锚点回报上来，若把它当恢复请求
   * 回传给舞台，就会形成「回报 → 落位 → 回报」的递归更新。恢复请求只在换章/切换模式时产生。
   */
  const realBookRestoreAnchor = ref<RealBookAnchor | null>(null)
  /** 真实书籍的当前页码（0-based）；换算成比例用于旧进度回退。 */
  const realBookPage = ref(0)
  const realBookPageCount = ref(1)
  /**
   * M3.3 俯仰角：会话内视觉状态，不进入 ReaderPrefs、不写进度。
   * 初值是默认俯仰角而不是平放：书台一进来就要看得出纸垛厚度和落地投影。
   */
  // WebGL 复刻使用参考站的默认 25°；CSS 3D 回退保持原来的 18°。
  const realBookPitch = ref(realBookRenderer.value === 'webgl' ? DEFAULT_TILT_DEG : DEFAULT_PITCH_DEG)
  /** 换章/重进递增：页表重排后据此重新落位。 */
  const realBookRestoreToken = ref(0)
  /** 经典 → 真实书籍切换时待恢复的位置（段落锚点）。 */
  const classicAnchorSnapshot = ref<RealBookAnchor | null>(null)
  /** 从标记抽屉跳转到某条划线时，真实书籍要落的锚点。 */
  const pendingRealBookAnchor = ref<RealBookAnchor | null>(null)

  const realBookVisibleParas = computed(() => visibleParaIndexes.value)
  const realBookParagraphTexts = computed(() => realBookVisibleParas.value.map((index) => paras.value[index] ?? ''))

  // —— 真实书籍超长章分批窗口 ——
  // 竖排页表是整章同步排的；横排 WebGL 也会把整章交给参考站分页器。超长章（几百上千段）
  // 一次性交给舞台会拖长打开时间、页表常驻内存也线性涨。超过一批段数时只把当前批
  // （约 REALBOOK_BATCH_SIZE 段）喂给舞台；读到批尾按锚点自动前移、往回翻到批首自动后移，
  // 位置靠原段落锚点回位（与进度、划线、批注同一套坐标）。
  // CSS 横排已有惰性分页器，不分批，避免无谓改变它的页表与总页数口径。
  const realBookBatchedChapter = computed(
    () =>
      isRealBook.value &&
      (realBookTextOrientation.value === 'vertical' ||
        (realBookRenderer.value === 'webgl' && !realBookWebglFailed.value)) &&
      realBookParagraphTexts.value.length > REALBOOK_BATCH_SIZE,
  )
  /** 当前批起点（可见段落列表下标，不是原段落号）。 */
  const realBookBatchStart = ref(0)

  /** 原段落号在可见段落列表（升序）里的下标；找不到返回 -1。 */
  function realBookVisibleIndexFor(paragraph: number): number {
    const list = realBookVisibleParas.value
    let low = 0
    let high = list.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (list[middle]! < paragraph) low = middle + 1
      else high = middle
    }
    return low < list.length && list[low] === paragraph ? low : -1
  }

  /** 锚点跟随：踩到批尾阈值或跳出当前批时把批次迁到锚点附近（同步按原段落号定位）。 */
  function followRealBookBatch(paragraph: number, allowBackward = true): void {
    if (!realBookBatchedChapter.value) return
    const visible = realBookVisibleIndexFor(paragraph)
    if (visible < 0) return
    // 舞台报上来的锚点永远取自当前页表，只可能落在窗内或（重排途中）落在旧页的位置。
    // 后一种不能当成「读者往回翻」——否则换批瞬间会被旧页锚点一路滑回第一批。
    if (
      !allowBackward &&
      visible < realBookBatchWindow(realBookParagraphTexts.value.length, realBookBatchStart.value).start
    )
      return
    const next = realBookBatchFollow(realBookBatchStart.value, realBookParagraphTexts.value.length, visible)
    if (next !== null) realBookBatchStart.value = next
  }

  const realBookBatch = computed(() => {
    if (!realBookBatchedChapter.value) return null
    const win = realBookBatchWindow(realBookParagraphTexts.value.length, realBookBatchStart.value)
    if (win.end <= win.start) return null
    return {
      start: win.start,
      end: win.end,
      paragraphs: realBookParagraphTexts.value.slice(win.start, win.end),
      paragraphIndexes: realBookVisibleParas.value.slice(win.start, win.end),
    }
  })
  /** 批首之前还有正文：舞台在首页往回翻时要换上一批，而不是什么都不做。 */
  const realBookBatchHead = computed(() => !!realBookBatch.value && realBookBatch.value.start > 0)
  /** 批尾之后还有正文：舞台在末页往后翻时要换下一批，而不是换章。 */
  const realBookBatchTail = computed(
    () => !!realBookBatch.value && realBookBatch.value.end < realBookVisibleParas.value.length,
  )

  /**
   * 真实书籍落位：分批窗口里先把批次迁到锚点附近，再让舞台带新段落重排后按锚点落位。
   *
   * 批次没动就直接交给舞台翻页——重排整批比翻一页贵得多。
   */
  function gotoRealBookAnchor(anchor: RealBookAnchor): void {
    const stage = realBookStageRef.value
    if (!stage) {
      realBookRestoreAnchor.value = anchor
      return
    }
    if (!realBookBatchedChapter.value) {
      stage.goToAnchor(anchor)
      return
    }
    const before = realBookBatchStart.value
    followRealBookBatch(anchor.paragraph)
    if (realBookBatchStart.value === before) {
      stage.goToAnchor(anchor)
      return
    }
    // 批次刚迁：舞台手里的旧页表没有这一段，等新批次重排完再落位。
    realBookRestoreAnchor.value = anchor
    realBookRestoreToken.value += 1
  }

  /**
   * 渲染器/方向切换可能刚开启分批：当前锚点若不在旧批次窗口里，先迁批再恢复，
   * 否则舞台只能夹取旧页码，读者会从深处被送回首批附近。
   */
  function restoreRealBookAnchorAfterModeSwitch(): void {
    const anchor = realBookAnchor.value
    if (!anchor || !realBookBatchedChapter.value) return
    const before = realBookBatchStart.value
    followRealBookBatch(anchor.paragraph)
    if (realBookBatchStart.value === before) return
    realBookRestoreAnchor.value = anchor
    realBookRestoreToken.value += 1
  }

  /** 舞台在批末继续往后翻：窗口整体前移一窗，落到旧批之后的第一段。 */
  function onRealBookBatchForward(): void {
    const batch = realBookBatch.value
    if (!batch || batch.end >= realBookVisibleParas.value.length) return
    const next = realBookBatchFollow(realBookBatchStart.value, realBookVisibleParas.value.length, batch.end)
    if (next === null) return
    realBookBatchStart.value = next
    const paragraph = realBookVisibleParas.value[batch.end]
    if (paragraph === undefined) return
    realBookRestoreAnchor.value = { paragraph, offset: 0 }
    realBookRestoreToken.value += 1
  }

  /** 舞台在批首继续往回翻：窗口后移一窗，落到旧批首之前那一段的段末。 */
  function onRealBookBatchBackward(): void {
    const batch = realBookBatch.value
    if (!batch || batch.start <= 0) return
    const next = realBookBatchBack(realBookBatchStart.value, realBookVisibleParas.value.length)
    if (next === null) return
    const paragraph = realBookVisibleParas.value[batch.start - 1]
    if (paragraph === undefined) return
    realBookBatchStart.value = next
    realBookRestoreAnchor.value = { paragraph, offset: (paras.value[paragraph] ?? '').length }
    realBookRestoreToken.value += 1
  }

  /** 舞台只拿当前批的批注：批外批注没有对应段落，竖排分页会因找不到锚点整章失败。 */
  const realBookStageNotes = computed(() => {
    const batch = realBookBatch.value
    if (!batch) return realBookInlineNotes.value
    const inBatch = new Set(batch.paragraphIndexes)
    return realBookInlineNotes.value.filter((note) => inBatch.has(note.paragraph))
  })

  /** 顶栏页码：分批窗口的「总页数」只是这一批的页数，读成全书页数会误导，只报当前页。 */
  const realBookPageLabel = computed(() =>
    realBookBatchedChapter.value
      ? `第 ${realBookPage.value + 1} 页`
      : `第 ${realBookPage.value + 1} / ${Math.max(1, realBookPageCount.value)} 页`,
  )

  /** 换书/换章把批次收回章首（进度/跳转恢复会再按锚点迁批）。 */
  watch([() => book.value?.id, () => currentChapter.value?.id], () => {
    realBookBatchStart.value = 0
  })

  // e2e 探针：分批窗口的边界只有 Reader 知道——舞台只看到「一批段落」，
  // 看不出这一批在整章里的位置，页数也只是一个批的页数。
  watchEffect(() => {
    ;(window as unknown as Record<string, unknown>).__rbBatchProbe = {
      batched: realBookBatchedChapter.value,
      start: realBookBatch.value?.start ?? -1,
      end: realBookBatch.value?.end ?? -1,
      total: realBookVisibleParas.value.length,
      anchor: realBookAnchor.value?.paragraph ?? -1,
      page: realBookPage.value,
    }
  })

  // —— 真实书籍「整本连排」：把包含当前章的一段连续已下载章合成一本物理书，翻页跨章不停顿 ——
  const realBookContinuous = ref(localStorage.getItem(REALBOOK_CONT_KEY) !== '0')
  function setRealBookContinuous(on: boolean): void {
    realBookContinuous.value = on
    try {
      localStorage.setItem(REALBOOK_CONT_KEY, on ? '1' : '0')
    } catch {
      /* 忽略存储失败 */
    }
  }

  /** 窗口内各章的段落输入：正文 + 过滤站点尾巴后的可见段落（段落号相对该章自身正文）。 */
  interface ChapterParaInput {
    body: string
    /** 整章正文 UTF-8 字节：连排预载/窗口的字节预算按它算。 */
    bodyBytes: number
    paragraphs: string[]
    paragraphIndexes: number[]
  }
  const realBookWindowInputs = ref<Map<string, ChapterParaInput>>(new Map())
  /** 连排窗口：含当前章的最大连续 ready 段（页数封顶、前向优先）。组成不变则不换引用，避免书页重排。 */
  const realBookWindow = ref<RealBookWindow | null>(null)
  let realBookWindowKey = ''
  let realBookWindowBookId = ''
  let realBookWindowEpoch = 0

  /** 与单章路径同源：切段 + 过滤尾巴，段落号相对该章正文。 */
  function paraInputForBody(body: string): ChapterParaInput {
    const list = splitIntoParagraphs(body)
    const visible: number[] = []
    for (let i = 0; i < list.length; i += 1) {
      if (!isSiteTailParagraph(list[i])) visible.push(i)
    }
    return {
      body,
      bodyBytes: utf8ByteLength(body),
      paragraphs: visible.map((i) => list[i] ?? ''),
      paragraphIndexes: visible,
    }
  }

  const supportsRealBookWindow = computed(
    () => isRealBook.value && (realBookRenderer.value === 'webgl' || realBookTextOrientation.value === 'vertical'),
  )
  /** 连排生效：WebGL 真实书籍 + 开关开 + 窗口 ≥2 章（单章窗口等价旧路径，不动）。 */
  const realBookContinuousActive = computed(
    () =>
      supportsRealBookWindow.value &&
      realBookContinuous.value &&
      !realBookBatchedChapter.value &&
      !!realBookWindow.value &&
      realBookWindow.value.length > 1,
  )
  const mergedRealBook = computed(() =>
    realBookContinuousActive.value && realBookWindow.value ? mergedWindowParagraphs(realBookWindow.value) : null,
  )
  const effectiveRealBookParagraphs = computed<string[]>(() =>
    mergedRealBook.value
      ? mergedRealBook.value.paragraphs
      : realBookBatch.value
        ? realBookBatch.value.paragraphs
        : realBookParagraphTexts.value,
  )
  const effectiveRealBookParagraphIndexes = computed<number[]>(() =>
    mergedRealBook.value
      ? mergedRealBook.value.paragraphIndexes
      : realBookBatch.value
        ? realBookBatch.value.paragraphIndexes
        : realBookVisibleParas.value,
  )
  const effectiveRealBookWindowChapters = computed<RealBookWindowChapter[]>(() =>
    realBookContinuousActive.value && realBookWindow.value ? realBookWindow.value.chapters : [],
  )
  const realBookVerticalAnnotations = computed(() => {
    const notes: (RealBookNote & { chapterId: string })[] = []
    const highlights: { chapterId: string; index: number; start: number; end: number; color?: string }[] = []
    if (realBookTextOrientation.value !== 'vertical' || !realBookContinuousActive.value) return undefined
    for (const chapter of effectiveRealBookWindowChapters.value) {
      const chapterId = chapter.meta.id
      const input = realBookWindowInputs.value.get(chapterId)
      if (!input) continue
      const texts = splitIntoParagraphs(input.body)
      const starts: number[] = []
      let offset = 0
      for (const text of texts) {
        starts.push(offset)
        offset += text.length + 2
      }
      notes.push(
        ...deriveRealBookNotes(annotations.value, chapterId, lostHighlightIds.value, starts).map((note) => ({
          ...note,
          chapterId,
        })),
      )
      for (const mark of annotations.value) {
        if (mark.kind !== 'highlight' || mark.chapterId !== chapterId || lostHighlightIds.value.has(mark.id)) continue
        for (let index = 0; index < starts.length && starts[index]! < mark.end; index++) {
          const base = starts[index]!
          const end = Math.min(texts[index]!.length, mark.end - base)
          const start = Math.max(0, mark.start - base)
          if (start < end) highlights.push({ chapterId, index, start, end, color: mark.color })
        }
      }
    }
    return { notes, highlights }
  })

  /** 取齐窗口候选章正文（已下载，readChapter 快）并装配连排窗口。 */
  async function loadRealBookWindow(): Promise<void> {
    const epoch = ++realBookWindowEpoch
    if (!supportsRealBookWindow.value || !realBookContinuous.value || !book.value || !currentChapter.value) {
      if (!supportsRealBookWindow.value || !realBookContinuous.value) {
        realBookWindow.value = null
        realBookWindowInputs.value = new Map()
        realBookWindowKey = ''
      }
      return
    }
    // 超长章走章内分批窗口：不再预读相邻章拼连排窗口（整章本来就要切成批，连排没有意义）。
    if (realBookBatchedChapter.value) {
      realBookWindow.value = null
      realBookWindowInputs.value = new Map()
      realBookWindowKey = ''
      return
    }
    const bookId = book.value.id
    if (bookId !== realBookWindowBookId) {
      realBookWindowBookId = bookId
      realBookWindowInputs.value = new Map()
      realBookWindow.value = null
      realBookWindowKey = ''
    }
    const catalog = chapters.value
    const current = currentChapter.value
    // 每次请求使用独立缓存；过期请求不得写入当前书的缓存。
    const inputs = new Map(realBookWindowInputs.value)
    const currentBody = chapterBody.value
    const bodyChanged = inputs.get(current.id)?.body !== currentBody
    inputs.set(current.id, paraInputForBody(currentBody))
    // 只预读紧邻的连续 ready 章（前后各 30 章封顶），并按正文字节预算收住：
    // 前向近→远、再后向近→远小批读，超预算的远章不发 readChapter，
    // 已缓存的远章超预算立即淘汰；当前章永远保留。翻页/锚点只看装配好的
    // 窗口，预算只决定窗口能伸多远，不改变窗口内的落位。
    const { evictIds } = await preloadWithinByteBudget(realBookPreloadGroups(catalog, current.id), {
      budgetBytes: REALBOOK_WINDOW_MAX_BODY_BYTES,
      reservedBytes: inputs.get(current.id)?.bodyBytes ?? 0,
      cachedBytes: (meta) => inputs.get(meta.id)?.bodyBytes,
      load: async (meta) => {
        try {
          const { chapter } = await window.api.library.readChapter(bookId, meta.id)
          if (!chapter || chapter.status !== 'ready' || !chapter.body) return undefined
          const input = paraInputForBody(chapter.body)
          inputs.set(meta.id, input)
          return input.bodyBytes
        } catch {
          // 正文读取失败时在该章收住窗口。
          return undefined
        }
      },
      shouldStop: () => epoch !== realBookWindowEpoch,
    })
    for (const id of evictIds) inputs.delete(id)
    if (
      epoch !== realBookWindowEpoch ||
      !supportsRealBookWindow.value ||
      !realBookContinuous.value ||
      book.value?.id !== bookId ||
      currentChapter.value?.id !== current.id ||
      chapterBody.value !== currentBody
    )
      return
    const window_ = buildRealBookWindow(
      catalog,
      current,
      (meta) => {
        const input = inputs.get(meta.id)
        return input
          ? { paragraphs: input.paragraphs, paragraphIndexes: input.paragraphIndexes, bodyBytes: input.bodyBytes }
          : { paragraphs: [], paragraphIndexes: [] }
      },
      {
        maxParagraphs: 2600,
        maxBodyBytes: REALBOOK_WINDOW_MAX_BODY_BYTES,
        bodyAvailable: (meta) => meta.id === current.id || inputs.has(meta.id),
      },
    )
    const keep = new Set(window_?.chapters.map((chapter) => chapter.meta.id) ?? [current.id])
    realBookWindowInputs.value = new Map([...inputs].filter(([id]) => keep.has(id)))
    const key = bookId + '|' + (window_ ? window_.chapters.map((c) => c.meta.id).join(',') : '')
    if (key !== realBookWindowKey || bodyChanged) {
      realBookWindow.value = window_
      realBookWindowKey = key
    }
  }

  const anchorRouteGuard = createRealBookAnchorRouteGuard()
  // 同步 watch：外部换章瞬间就设防，陈旧锚点可能在同一帧回报。
  watch(
    () => currentChapter.value?.id,
    (id) => anchorRouteGuard.noteChapterChange(id),
    { flush: 'sync' },
  )

  /** 连排：当前摊开页所属章变了就路由 currentChapter/chapterBody（进度/TTS/划线/批注都跟它走）。 */
  function onRealBookAnchorUpdate(anchor: RealBookAnchor | null): void {
    realBookAnchor.value = anchor
    anchorRouteGuard.observeAnchor(anchor?.chapterId, currentChapter.value?.id)
    // 竖排同步分页可提前迁窗；横排 WebGL 分页异步，提前换批会让旧页表与新窗口并存，
    // 连翻时可能重复触发跨批。横排只在真正翻到批尾/批首时换批并走恢复落位。
    if (anchor && realBookBatchedChapter.value && realBookTextOrientation.value === 'vertical') {
      followRealBookBatch(anchor.paragraph, false)
    }
    if (!anchor || !realBookContinuousActive.value) return
    const targetId = anchor.chapterId
    if (!targetId || targetId === currentChapter.value?.id) return
    const target = chapters.value.find((c) => c.id === targetId)
    if (!target) return
    // 外部换章后舞台尚未落位：异章锚点是重排途中的陈旧回报，不是读者翻页。
    if (!anchorRouteGuard.canRoute(currentChapter.value?.id)) return
    anchorRouteGuard.noteAnchorRoute(target.id)
    currentChapter.value = target
    const input = realBookWindowInputs.value.get(target.id)
    if (input) {
      chapterBody.value = input.body
      // 连排跨章不走 openChapter：新章划线也要按本章正文重定位（正文没切过来时不做，
      // 否则会拿上一章正文把本章划线误标丢失）。
      resolveCurrentAnnotations()
    }
  }

  watch(
    () => [
      supportsRealBookWindow.value,
      book.value?.id,
      currentChapter.value?.id,
      chapters.value,
      realBookBatchedChapter.value,
    ],
    () => {
      void loadRealBookWindow()
    },
  )
  // 恢复/跳转锚点落到批外时先迁批，再让舞台带新段落重排落位（同步 flush 保证与 restoreToken 同帧生效）。
  watch(
    realBookRestoreAnchor,
    (anchor) => {
      if (anchor) followRealBookBatch(anchor.paragraph)
    },
    { flush: 'sync' },
  )
  watch(realBookContinuous, (on) => {
    if (on) void loadRealBookWindow()
    else {
      ++realBookWindowEpoch
      realBookWindow.value = null
      realBookWindowInputs.value = new Map()
      realBookWindowKey = ''
    }
  })
  /** 划线在真实书籍里的落位：段落下标 + 段内局部偏移（与经典模式同一坐标系换算而来）。 */
  const realBookHighlightSpans = computed(() => {
    const starts = paraNormStarts.value
    return currentHighlightRanges.value.map((a) => {
      const index = paragraphIndexOf(a.start)
      const base = starts[index] ?? 0
      return {
        index,
        start: Math.max(0, a.start - base),
        end: Math.max(0, a.end - base),
        color: a.color,
      }
    })
  })

  /** 规范化正文偏移 → 段落下标。 */
  function paragraphIndexOf(offset: number): number {
    const starts = paraNormStarts.value
    for (let i = starts.length - 1; i >= 0; i -= 1) {
      if (starts[i]! <= offset) return i
    }
    return 0
  }

  /** 经典模式当前视口顶的锚点（切到真实书籍时用作落位）。 */
  function classicViewportAnchor(): RealBookAnchor | null {
    const anchor = paragraphAnchor()
    if (!anchor) return null
    return { paragraph: anchor.paragraphIndex, offset: anchor.paragraphOffset }
  }

  /**
   * 真实书籍当前页在全书比例里的位置（0..1）。
   *
   * 不能拿「当前页 / 已排出的页数」：页表是惰性排的，刚打开一本书时只排到当前位置
   * 附近，读到第 4 页就报 4/6 = 67%，书厚会整摞翻到左边、进度条也一上来就过半。
   * 按当前锚点在正文里的段落下标折算，比例与已排出多少页无关，翻页时才连续推进。
   */
  function realBookRatio(): number {
    const lists = realBookVisibleParas.value
    const total = lists.length
    if (total <= 1) return realBookPage.value > 0 ? 1 : 0
    const paragraph = realBookAnchor.value?.paragraph ?? 0
    const index = lists.indexOf(paragraph)
    if (index < 0) return 0
    return Math.min(1, Math.max(0, index / (total - 1)))
  }

  /**
   * 分页渲染层没有滚动事件，进度面板与百分比只能跟着页码走。
   *
   * 用 computed 而不在翻页事件里回写 scrollRatioView：翻页途中改这个响应式值会让舞台
   * 提前重渲染，把锚点的上报打断，进度就会写成一个没有段落的空位置。
   */
  const positionRatio = computed(() => (pagedView.value ? realBookRatio() : scrollRatioView.value))

  watch([bookView, pagedView], ([, paged], [, wasPaged]) => {
    // 换渲染层前先把旧层待捕获进度 flush 出去：新层锚点还没落位时 capture
    // 只会抓到章首。watch 在 DOM 切换前跑，旧容器几何仍可量。
    void readerProgress().writeNow()
    if (paged) {
      // 在旧正文卸载前记住段落位置；平面分页与真实书籍之间沿用舞台锚点。
      realBookRestoreAnchor.value = wasPaged ? realBookAnchor.value : classicViewportAnchor()
      classicAnchorSnapshot.value = realBookRestoreAnchor.value
      realBookRestoreToken.value += 1
      stopAutoScroll()
      return
    }
    if (!wasPaged) return
    const anchor = realBookAnchor.value
    const ratio = realBookRatio()
    void nextTick(() => {
      if (!contentRef.value) return
      if (
        anchor &&
        currentChapter.value &&
        scrollToParagraphAnchor({
          scrollRatio: ratio,
          paragraphIndex: anchor.paragraph,
          paragraphOffset: anchor.offset,
        })
      )
        return
      scrollToRatio(ratio)
    })
  })

  watch(realBookRenderer, (value) => {
    writeRealBookRenderer(value)
    realBookWebglFailed.value = false
    realBookOpen.value = true
    realBookZoom.value = value === 'webgl' ? DEFAULT_ZOOM : 1
    if (value === 'webgl' && Math.abs(realBookPitch.value - DEFAULT_PITCH_DEG) < 0.5) {
      realBookPitch.value = DEFAULT_TILT_DEG
    }
    restoreRealBookAnchorAfterModeSwitch()
  })

  watch(realBookTextOrientation, () => {
    restoreRealBookAnchorAfterModeSwitch()
  })

  watch(
    realBookLook,
    (value) => {
      writeRealBookLook(value)
    },
    { deep: true },
  )

  return {
    renderedParas,
    visibleParas,
    realBookStageRef,
    realBookHostRef,
    realBookAnchor,
    realBookRestoreAnchor,
    realBookPage,
    realBookPageCount,
    realBookPitch,
    realBookRestoreToken,
    pendingRealBookAnchor,
    realBookVisibleParas,
    realBookParagraphTexts,
    realBookBatchedChapter,
    realBookBatchStart,
    realBookBatch,
    realBookBatchHead,
    realBookBatchTail,
    gotoRealBookAnchor,
    onRealBookBatchForward,
    onRealBookBatchBackward,
    realBookStageNotes,
    realBookPageLabel,
    realBookContinuous,
    setRealBookContinuous,
    realBookWindow,
    realBookContinuousActive,
    effectiveRealBookParagraphs,
    effectiveRealBookParagraphIndexes,
    effectiveRealBookWindowChapters,
    realBookVerticalAnnotations,
    onRealBookAnchorUpdate,
    realBookHighlightSpans,
    realBookRatio,
    positionRatio,
  }
}
