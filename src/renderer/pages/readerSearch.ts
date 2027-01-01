import { nextTick, computed, ref, watch, type Ref, type ComputedRef } from 'vue'
import {
  totalMatchCount,
  nextMatchFrom,
  globalMatchOrdinal,
  chapterMatches,
  stepInChapter,
  type SearchMatch,
} from './readerSearchHits'
import { type RealBookAnchor } from './realBookPager'
import { type BookSearchHit, type Book, type ReadingProgress, type ChapterMeta } from '@shared/types'

/**
 * 阅读器的「本书内全文搜索」域：搜索状态、全文检索、命中导航（章内步进/跨章跳转）。
 *
 * 从 Reader.vue 整块搬出来；依赖（当前书/章、段落坐标、跳章与滚动）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderSearchDeps {
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  chapters: Ref<ChapterMeta[]>
  currentChapter: Ref<ChapterMeta | null>
  contentRef: Ref<HTMLElement | null>
  pagedView: ComputedRef<boolean>
  verticalText: ComputedRef<boolean>
  viewportCenterPara: Ref<number>
  paras: ComputedRef<string[]>
  currentRenderGeneration: () => number
  waitForParagraph: (index: number, generation?: number) => Promise<boolean>
  pendingScrollPara: { get: () => number; set: (value: number) => void }
  pendingRealBookAnchor: () => Ref<RealBookAnchor | null>
  openChapter: (
    ch: ChapterMeta,
    scrollRatio?: number,
    progress?: ReadingProgress | undefined,
    continueListening?: boolean,
    continueScrolling?: boolean,
  ) => Promise<void>
}

/** 搜索守卫：发起时的书 + 序号。换书递增序号，迟到结果靠双核识别并丢弃。 */
export interface SearchRunGuard {
  bookId: string
  seq: number
}

export function useReaderSearch(deps: ReaderSearchDeps) {
  const {
    message,
    book,
    chapters,
    currentChapter,
    contentRef,
    pagedView,
    verticalText,
    viewportCenterPara,
    paras,
    currentRenderGeneration,
    waitForParagraph,
    pendingScrollPara,
    pendingRealBookAnchor,
    openChapter,
  } = deps

  // 本书内全文搜索
  const showSearch = ref(false)
  const searchQuery = ref('')
  const searchHighlightCenter = ref(0)
  const searching = ref(false)
  const searchHits = ref<BookSearchHit[]>([])
  /**
   * 命中导航：当前停在第几个命中章（`searchHits` 下标）+ 本章内第几处（`chapterMatchList` 下标）。
   * 关闭搜索或改查询词即失效；真实书籍模式不用（跳转走锚点，无本模块浮层）。
   */
  const hitNav = ref<{ hitIndex: number; matchIndex: number } | null>(null)
  /** 当前章内全部命中（进入导航或换章时按查询就地枚举）。 */
  const chapterMatchList = ref<SearchMatch[]>([])
  function openSearch() {
    searchHighlightCenter.value = Math.max(0, viewportCenterPara.value)
    showSearch.value = true
  }

  let searchRunSeq = 0

  function isSearchRunCurrent(guard: SearchRunGuard): boolean {
    return guard.seq === searchRunSeq && book.value?.id === guard.bookId
  }

  async function runSearch() {
    if (!book.value || !searchQuery.value.trim()) return
    const guard: SearchRunGuard = { bookId: book.value.id, seq: ++searchRunSeq }
    searching.value = true
    try {
      const res = await window.api.library.searchInBook(guard.bookId, searchQuery.value)
      // 迟到结果（已换书或已有更新的搜索）不赋值、不提示、不跳转：
      // 两本书章节 id 同名（c0001），赋值后再跳会把读者拽到另一本书的同名章。
      if (!isSearchRunCurrent(guard)) return
      if (!res.ok) {
        message.error(res.message || '搜索失败')
        return
      }
      searchHits.value = res.hits
      if (!res.hits.length) {
        message.info('本书内没有找到这段文字')
        return
      }
      if (!searchNavEnabled.value) return
      if (!showSearch.value && !hitNav.value) {
        // 搜索还没回来读者就走了：只更新列表，不把位置拽去命中章。
        return
      }
      // 浏览器 Ctrl+F 同款：搜到就落进第一处，后续 Enter/Shift+Enter 逐处步进
      await jumpToHit(res.hits[0]!, guard)
    } finally {
      // 迟到的旧搜索收尾不能清掉新搜索的 loading 态。
      if (guard.seq === searchRunSeq) searching.value = false
    }
  }

  /** 搜索框里的 Enter：有导航态就步进到下一处，否则执行搜索。 */
  async function onSearchEnter() {
    if (!book.value || !searchQuery.value.trim()) return
    if (hitNav.value) {
      await stepSearchMatch(1)
      return
    }
    await runSearch()
  }

  async function jumpToHit(
    hit: BookSearchHit,
    guard: SearchRunGuard = { bookId: book.value?.id ?? '', seq: searchRunSeq },
  ) {
    if (!book.value || !isSearchRunCurrent(guard)) return
    const ch = chapters.value.find((c) => c.id === hit.chapterId)
    if (!ch) return
    const hitIndex = searchHits.value.findIndex((h) => h.chapterId === hit.chapterId)
    pendingScrollPara.set(hit.paraIndex)
    searchHighlightCenter.value = hit.paraIndex
    if (pagedView.value) {
      // 翻页渲染层没有滚动容器：走锚点落位（与划线跳转同一条路）。
      // BookSearchHit 只带段落不带段内偏移，落到该段所在页；精确步进只在滚动视图提供。
      pendingRealBookAnchor().value = { paragraph: hit.paraIndex, offset: 0 }
    }
    await openChapter(ch, 0)
    // 跳转途中换了书：导航态与待滚动段/待落位锚点都不能落进新书（同名章 id 会串）。
    if (!isSearchRunCurrent(guard)) {
      if (pendingScrollPara.get() === hit.paraIndex) pendingScrollPara.set(-1)
      if (pendingRealBookAnchor().value?.paragraph === hit.paraIndex) pendingRealBookAnchor().value = null
      return
    }
    if (pagedView.value) return
    const q = searchQuery.value.trim()
    chapterMatchList.value = chapterMatches(paras.value, q)
    const local = nextMatchFrom(chapterMatchList.value, hit.paraIndex, 1) ?? chapterMatchList.value[0] ?? null
    hitNav.value = { hitIndex: Math.max(0, hitIndex), matchIndex: local ? chapterMatchList.value.indexOf(local) : 0 }
  }

  /** 命中导航只在滚动视图可用：翻页（书页/真实书籍/翻屏）没有 contentRef，浮层与快捷键不启用。 */
  const searchNavEnabled = computed(() => !pagedView.value)
  const searchNavVisible = computed(() =>
    Boolean(searchNavEnabled.value && searchQuery.value.trim() && searchHits.value.length),
  )
  const searchNavLabel = computed(() => {
    if (!searchNavVisible.value) return ''
    const ordinal = globalMatchOrdinal(searchHits.value, hitNav.value)
    if (ordinal == null) return ''
    const total = totalMatchCount(searchHits.value)
    const chapterCount = chapterMatchList.value.length
    if (!hitNav.value || chapterCount <= 0) return `第 ${ordinal} / ${total} 处`
    const m = Math.min(chapterCount, hitNav.value.matchIndex + 1)
    return `第 ${ordinal} / ${total} 处（本章第 ${m} 处）`
  })

  /**
   * 把一处命中滚到视口：先整段居中；段落比视口高时再按「段内第几处」精确定位到
   * 对应的 .search-hit 元素，否则同段多处命中共用同一个落点。
   */
  async function revealSearchMatch(m: SearchMatch) {
    const generation = currentRenderGeneration()
    searchHighlightCenter.value = m.paraIndex
    const ready = await waitForParagraph(m.paraIndex, generation)
    if (!ready) return
    await nextTick()
    const container = contentRef.value
    if (!container) return
    const paraEl = container.querySelector<HTMLElement>(`[data-p="${m.paraIndex}"]`)
    paraEl?.scrollIntoView({ block: 'center', inline: 'center' })
    // 段落沿阅读轴比视口长时才需要段内精确定位（竖排量段宽，不量段高）。
    const paraExtent = verticalText.value ? paraEl?.offsetWidth : paraEl?.offsetHeight
    const paneExtent = verticalText.value ? container.clientWidth : container.clientHeight
    if (!paraEl || (paraExtent ?? 0) <= paneExtent) return
    const navIndex = hitNav.value ? chapterMatchList.value.indexOf(m) : -1
    if (navIndex < 0) return
    const localOrdinal =
      chapterMatchList.value.slice(0, navIndex + 1).filter((x) => x.paraIndex === m.paraIndex).length - 1
    const marks = paraEl.querySelectorAll<HTMLElement>('.search-hit')
    const target = marks[Math.min(localOrdinal, marks.length - 1)]
    target?.scrollIntoView({ block: 'center', inline: 'center' })
  }

  async function jumpToNavHit(hitIndex: number, dir: 1 | -1) {
    const hit = searchHits.value[hitIndex]
    if (!hit || !book.value) return
    const guard: SearchRunGuard = { bookId: book.value.id, seq: searchRunSeq }
    const ch = chapters.value.find((c) => c.id === hit.chapterId)
    if (!ch) return
    pendingScrollPara.set(hit.paraIndex)
    searchHighlightCenter.value = hit.paraIndex
    await openChapter(ch, 0)
    // 步进途中换了书：旧命中列表的导航态不能落进新书同名章。
    if (!isSearchRunCurrent(guard)) {
      if (pendingScrollPara.get() === hit.paraIndex) pendingScrollPara.set(-1)
      return
    }
    chapterMatchList.value = chapterMatches(paras.value, searchQuery.value.trim())
    const local =
      dir === 1
        ? (nextMatchFrom(chapterMatchList.value, hit.paraIndex, 1) ?? chapterMatchList.value[0] ?? null)
        : (chapterMatchList.value[chapterMatchList.value.length - 1] ?? null)
    hitNav.value = { hitIndex, matchIndex: local ? chapterMatchList.value.indexOf(local) : 0 }
    if (local) await revealSearchMatch(local)
  }

  /** 命中导航的下一步/上一步：章内步进，到章边界换命中章；全书到头给提示。 */
  async function stepSearchMatch(dir: 1 | -1) {
    if (!book.value || !searchNavEnabled.value) return
    const q = searchQuery.value.trim()
    if (!q) return
    if (!hitNav.value) {
      chapterMatchList.value = chapterMatches(paras.value, q)
      const hitIndex = searchHits.value.findIndex((h) => h.chapterId === currentChapter.value?.id)
      const local = hitIndex >= 0 ? nextMatchFrom(chapterMatchList.value, viewportCenterPara.value, dir) : null
      if (hitIndex >= 0 && local) {
        hitNav.value = { hitIndex, matchIndex: chapterMatchList.value.indexOf(local) }
        await revealSearchMatch(local)
        return
      }
      if (!searchHits.value.length) return
      await jumpToNavHit(dir === 1 ? 0 : searchHits.value.length - 1, dir)
      return
    }
    const inChapter = stepInChapter(chapterMatchList.value.length, hitNav.value.matchIndex, dir)
    if (inChapter != null) {
      hitNav.value = { ...hitNav.value, matchIndex: inChapter }
      await revealSearchMatch(chapterMatchList.value[inChapter]!)
      return
    }
    const nextHit = hitNav.value.hitIndex + dir
    if (nextHit < 0 || nextHit >= searchHits.value.length) {
      message.info(dir === 1 ? '已经是最后一处' : '已经是第一处')
      return
    }
    await jumpToNavHit(nextHit, dir)
  }

  // 关抽屉不清导航：浮层接管计数与步进（浏览器 Ctrl+F 同款）。
  // 真正清掉的是改查询词，和 Esc 在抽屉已关时的再按一次。
  watch(searchQuery, () => {
    hitNav.value = null
    chapterMatchList.value = []
  })
  // 自定义字体经 spbf-font://u/ 提供的主进程协议加载：换名或清空就撤下旧字体再注册新的。

  /**
   * 换书时作废在途搜索：序号递增后，迟到结果靠守卫双核被丢弃。
   */
  function invalidateSearchRuns(): void {
    searchRunSeq += 1
  }

  return {
    showSearch,
    searchQuery,
    searchHighlightCenter,
    searching,
    searchHits,
    hitNav,
    chapterMatchList,
    openSearch,
    runSearch,
    onSearchEnter,
    jumpToHit,
    searchNavVisible,
    searchNavLabel,
    stepSearchMatch,
    invalidateSearchRuns,
  }
}
