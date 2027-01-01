import { watch, ref, nextTick, computed, type Ref, type ComputedRef } from 'vue'
import { readerSpanOfRect, type ReaderAxis } from './readerAxis'
import { chapterScrollRatio } from './readerHelpers'
import {
  placeholderHeight,
  paragraphIndexForRatio,
  estimateParagraphHeight,
  windowBoundsFor,
  type ReaderParagraphSpan,
} from './readerPager'
import { isSiteTailParagraph } from './readerTail'

/**
 * 阅读器的「经典正文窗口化渲染」域：可见段落过滤、大章节渲染窗口迁移、首尾占位与等段进 DOM。
 *
 * 从 Reader.vue 整块搬出来；依赖（正文段落、滚动容器、阅读轴操作）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。渲染代次等裸变量只经下面三个存取函数对外。
 */
export interface ReaderRenderWindowDeps {
  chapterBody: Ref<string>
  contentRef: Ref<HTMLElement | null>
  fontSize: Ref<number>
  lineHeight: Ref<number>
  verticalText: ComputedRef<boolean>
  hideSiteTail: Ref<boolean>
  showRawThisChapter: Ref<boolean>
  paras: ComputedRef<string[]>
  syncVisualPage: () => void
  collectParagraphSpans: (el: HTMLElement) => ReaderParagraphSpan[]
  contentAxis: (pane?: HTMLElement | null) => ReaderAxis | null
  scrollContentTo: (position: number, behavior?: ScrollBehavior) => void
}

export function useReaderRenderWindow(deps: ReaderRenderWindowDeps) {
  const {
    chapterBody,
    contentRef,
    fontSize,
    lineHeight,
    verticalText,
    hideSiteTail,
    showRawThisChapter,
    paras,
    syncVisualPage,
    collectParagraphSpans,
    contentAxis,
    scrollContentTo,
  } = deps

  /**
   * 本章是否正在显示原文：只有「本章显示原文」打开、且总开关开着时才算。
   * 这是内存态，换章 / 重开书都不会带过去。
   */
  const tailPurgeOffForChapter = computed(() => !hideSiteTail.value || showRawThisChapter.value)
  /** 净化判断只跟正文与两个开关有关，按段缓存，滚动时不重复跑规则。 */
  const tailHiddenFlags = computed(() => {
    const list = paras.value
    if (tailPurgeOffForChapter.value) return list.map(() => false)
    return list.map((text) => isSiteTailParagraph(text))
  })
  /** 要渲染的段落「原始下标」：过滤只减元素，下标仍是原文下标。 */
  const visibleParaIndexes = computed(() => {
    const flags = tailHiddenFlags.value
    const out: number[] = []
    for (let i = 0; i < flags.length; i += 1) if (!flags[i]) out.push(i)
    return out
  })
  const renderedCount = ref(120)
  /** 窗口化渲染的下界（含）。小章节恒为 0，行为与窗口化之前完全一致。 */
  const renderWindowStart = ref(0)
  /**
   * 大章节判定：超过这个段数就不再一次性全量排版，改用窗口 + 首尾占位。
   * 横排竖排共用同一套窗口：竖排只是把阅读轴换成横轴（占位撑宽、迁窗补偿
   * scrollLeft），段落下标 / 锚点 / 批注 / 搜索坐标都不变。
   */
  const LARGE_CHAPTER_PARAS = 2000
  const isLargeChapter = computed(() => paras.value.length > LARGE_CHAPTER_PARAS)
  /** 一次渲染的窗口段数：约 30 屏，够正常阅读期间不抖动，又不会一次塞进上千节点。 */
  const WINDOW_SIZE = 240
  /** 视口中心离窗口边缘不足这么多段就先迁移窗口：余量约 3 屏，光标爬行追不上。 */
  const WINDOW_MARGIN = 30
  /** 已渲染段沿阅读轴的平均段长（px，横排是段高、竖排是段宽）；0 表示还没测到，占位先用字号估算。 */
  const avgParaHeight = ref(0)
  /** 没测到实测段长时的估算：字号 × 行高 × 2.5 行/列（中文正文常见 2~3 行，竖排同理约 2~3 列）。 */
  const fallbackParaHeight = computed(() => {
    const size = Number(fontSize.value) || 18
    const height = Number(lineHeight.value) || 1.8
    return Math.max(24, size * height * 2.5)
  })
  const effectiveParaHeight = computed(() => (avgParaHeight.value > 0 ? avgParaHeight.value : fallbackParaHeight.value))
  let renderGeneration = 0
  let renderTimer: ReturnType<typeof setTimeout> | null = null
  /** 上一次量段高时的窗口签名，避免同一窗口重复强制布局。 */
  let measuredWindowKey = ''

  /** visibleParaIndexes 里严格小于 index 的条数（列表升序，二分）。 */
  function visibleCountBefore(index: number): number {
    const list = visibleParaIndexes.value
    let low = 0
    let high = list.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (list[middle]! < index) low = middle + 1
      else high = middle
    }
    return low
  }

  /** 章标题与首段之间的占位：窗口已离开章首时撑出被跳过的段高。 */
  const topGapHeight = computed(() => {
    if (!isLargeChapter.value || renderWindowStart.value <= 0) return 0
    return placeholderHeight(visibleCountBefore(renderWindowStart.value), effectiveParaHeight.value)
  })

  /** 末尾占位：窗口还没到章末时撑出剩余段高，滚动条长度始终按整章算。 */
  const bottomGapHeight = computed(() => {
    if (!isLargeChapter.value) return 0
    const total = paras.value.length
    if (total <= 0 || renderedCount.value >= total) return 0
    const shown = visibleParaIndexes.value.length - visibleCountBefore(renderedCount.value)
    return placeholderHeight(shown, effectiveParaHeight.value)
  })

  /**
   * 占位尺寸挂在阅读轴上：横排撑高，竖排（块方向向左）撑宽。
   * 竖排里给占位设 height 只会拉长列高、占不住横向滚动长度，窗口外段落
   * 就会被压到视口边上，滚动比例与迁窗估算全错。
   */
  function gapStyle(size: number): { height?: string; width?: string } {
    return verticalText.value ? { width: `${size}px` } : { height: `${size}px` }
  }
  const topGapStyle = computed(() => gapStyle(topGapHeight.value))
  const bottomGapStyle = computed(() => gapStyle(bottomGapHeight.value))

  function scheduleParagraphChunks(generation: number) {
    if (renderTimer) clearTimeout(renderTimer)
    // 大章节走窗口化：整章节点永不落地，后台爬升只会白烧一次全量重排。
    if (isLargeChapter.value) return
    if (renderedCount.value >= paras.value.length) return
    renderTimer = setTimeout(() => {
      if (generation !== renderGeneration) return
      renderedCount.value = Math.min(paras.value.length, renderedCount.value + 120)
      scheduleParagraphChunks(generation)
    }, 16)
  }

  watch(
    chapterBody,
    () => {
      renderGeneration++
      renderWindowStart.value = 0
      avgParaHeight.value = 0
      measuredWindowKey = ''
      renderedCount.value = Math.min(120, paras.value.length)
      scheduleParagraphChunks(renderGeneration)
    },
    { flush: 'sync' },
  )

  /** 从已渲染段量出沿阅读轴的平均段长，给首尾占位一个贴合当前字号的估计。 */
  function refreshAvgParaHeight() {
    const el = contentRef.value
    if (!isLargeChapter.value || !el) return
    const key = `${renderWindowStart.value}:${renderedCount.value}:${verticalText.value ? 'v' : 'h'}`
    if (key === measuredWindowKey) return
    const spans = collectParagraphSpans(el)
    measuredWindowKey = key
    if (spans.length < 8) return
    const avg = estimateParagraphHeight(spans, fallbackParaHeight.value)
    if (avg > 0 && Math.abs(avg - avgParaHeight.value) >= 0.5) avgParaHeight.value = avg
  }

  /**
   * 视口中心落在哪一段、段内偏移多少（沿阅读轴量，横竖排同一套坐标）；
   * 中心落在占位间隙里返回 null。段落区间沿阅读轴单调，二分找第一段
   * 末端越过中心的段，不线性扫窗口内全部段落。
   */
  function paragraphSpotAtViewportCenter(el: HTMLElement): { index: number; offset: number } | null {
    const axis = contentAxis(el)
    if (!axis || axis.viewport <= 0) return null
    const center = axis.position + axis.viewport / 2
    const paneRect = el.getBoundingClientRect()
    const nodes = el.querySelectorAll<HTMLElement>('.para[data-p]')
    const spanAt = (i: number) =>
      readerSpanOfRect(nodes[i]!.getBoundingClientRect(), paneRect, verticalText.value, axis.position)
    let low = 0
    let high = nodes.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (spanAt(middle).bottom > center) high = middle
      else low = middle + 1
    }
    const node = nodes[low]
    if (!node) return null
    const span = spanAt(low)
    if (span.top > center) return null
    const index = Number(node.dataset.p)
    if (!Number.isSafeInteger(index) || index < 0) return null
    return { index, offset: center - span.top }
  }

  /**
   * 把渲染窗口挪到 target 附近，并把原来视口中心那一段钉回视口中心。
   * 占位高度是估算值，不做这一步的话每次迁窗都会让正文向上/向下漂一截。
   *
   * 落进占位间隙（spot=null）时同样不能放弃：迁窗后目标段真实 DOM 已就位，
   * 必须按它的真实几何补偿，否则视口中心会停在两段之间的空白里（滚动后段空白）。
   */
  function recenterWindowTo(target: number) {
    const pane = contentRef.value
    const total = paras.value.length
    if (!pane || !isLargeChapter.value || total <= 0) return
    const bounds = windowBoundsFor(target, total, WINDOW_SIZE)
    if (bounds.start === renderWindowStart.value && bounds.end === renderedCount.value) return
    // 先用当前窗口实测刷新 avg（含段间距），占位尺寸贴合后再量中心段，
    // 免得拿过期 avg 的占位几何算补偿、迁完又漂。
    refreshAvgParaHeight()
    // 迁窗前先记下「视口中心段」与「目标段」：前者钉回中心，后者用于 spot=null 时兜底补偿。
    const spot = paragraphSpotAtViewportCenter(pane)
    const anchorIndex = spot ? spot.index : target
    renderWindowStart.value = bounds.start
    renderedCount.value = bounds.end
    void nextTick(() => {
      const el = contentRef.value
      if (!el) return
      // 新窗口先刷新 avg 让占位落到实测尺寸，再量锚点做补偿。
      refreshAvgParaHeight()
      const axis = contentAxis(el)
      if (!axis) return
      const anchor = el.querySelector<HTMLElement>(`.para[data-p="${anchorIndex}"]`)
      if (!anchor) return
      const span = readerSpanOfRect(
        anchor.getBoundingClientRect(),
        el.getBoundingClientRect(),
        verticalText.value,
        axis.position,
      )
      // 视口中心原来在那段内的段内偏移；中心落进占位间隙时把它视为段中点（对齐到真实段）。
      const anchorOffset = spot ? spot.offset : (span.bottom - span.top) / 2
      // 沿阅读轴补偿（横排写 scrollTop、竖排写负 scrollLeft）：把锚点段内
      // 那一点钉回视口中心，占位估算误差就不会让正文漂移。
      const shift = span.top + anchorOffset - (axis.position + axis.viewport / 2)
      // 迁窗本身就是一次大位移（target 到 bounds 中心的差通常 <= WINDOW_SIZE/2 段），
      // 但极端情况下（比例估算偏差大）补偿量可能到几千 px：超过 1800px（约一整窗）说明
      // 估算与真实几何严重脱节，再补偿只会触发「迁窗→scroll→再迁窗」的风暴，直接放弃。
      if (!Number.isFinite(shift) || Math.abs(shift) >= 1800) return
      scrollContentTo(axis.position + shift)
      syncVisualPage()
    })
  }

  /** 滚动跟窗：视口中心快撞到窗口边缘（或落进占位间隙）时迁窗。 */
  function followRenderWindow() {
    if (!isLargeChapter.value) return
    const el = contentRef.value
    if (!el) return
    const total = paras.value.length
    if (total <= 0) return
    if (renderedCount.value - renderWindowStart.value >= total) return
    const spot = paragraphSpotAtViewportCenter(el)
    const axis = contentAxis(el)
    if (!spot && axis) {
      // 中心落在已渲染区间内的段间空隙（批注卡/段间距）不是跳到了未渲染区：
      // 比例估算会把窗口误迁走，这里直接等下一次滚动中心落回段内。
      const spans = collectParagraphSpans(el)
      const centerPos = axis.position + axis.viewport / 2
      if (spans.length && centerPos >= spans[0]!.top && centerPos <= spans[spans.length - 1]!.bottom) return
    }
    // 落进占位间隙（拖滚动条跳到未渲染区）：按滚动比例估算目标段，一次跳到位。
    const center = spot
      ? spot.index
      : paragraphIndexForRatio(axis ? chapterScrollRatio(axis.position, axis.extent, axis.viewport) : 0, total)
    if (spot && center >= renderWindowStart.value + WINDOW_MARGIN && center < renderedCount.value - WINDOW_MARGIN)
      return
    recenterWindowTo(center)
  }

  /**
   * 等到第 index 段真的进了 DOM。
   * 大章节直接把窗口迁到这段再 flush（毫秒级），小章节照旧等后台分批爬到这里。
   */
  async function waitForParagraph(index: number, generation = renderGeneration): Promise<boolean> {
    if (generation !== renderGeneration) return false
    const total = paras.value.length
    if (index < 0 || index >= total) return true
    if (isLargeChapter.value) {
      const start = renderWindowStart.value
      const end = renderedCount.value
      if (index < start || index >= end) {
        const bounds = windowBoundsFor(index, total, WINDOW_SIZE)
        renderWindowStart.value = bounds.start
        renderedCount.value = bounds.end
      }
      await nextTick()
      return generation === renderGeneration
    }
    while (generation === renderGeneration && renderedCount.value <= index && index < total) {
      await new Promise<void>((resolve) => setTimeout(resolve, 20))
    }
    await nextTick()
    return generation === renderGeneration
  }

  /** 当前渲染代次：异步等段/跳转用它判断自己是否已被换章作废。 */
  function currentRenderGeneration(): number {
    return renderGeneration
  }

  /** 排版偏好变了：段高测量缓存作废，下次 refreshAvgParaHeight 重新量。 */
  function invalidateMeasuredWindow(): void {
    measuredWindowKey = ''
  }

  /** 卸载时停掉分批渲染并作废所有在等的代次。 */
  function disposeRenderWindow(): void {
    if (renderTimer) clearTimeout(renderTimer)
    renderGeneration++
  }

  return {
    visibleParaIndexes,
    renderedCount,
    renderWindowStart,
    isLargeChapter,
    avgParaHeight,
    topGapHeight,
    bottomGapHeight,
    topGapStyle,
    bottomGapStyle,
    refreshAvgParaHeight,
    followRenderWindow,
    waitForParagraph,
    currentRenderGeneration,
    invalidateMeasuredWindow,
    disposeRenderWindow,
  }
}
