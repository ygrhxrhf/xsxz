import { computed, ref, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import type { InputInst } from 'naive-ui'
import type { BookListItem } from '@shared/types'
import {
  collectLibraryTags,
  filterLibraryBooks,
  findLibraryDuplicateGroups,
  sortLibraryBooks,
  type LibrarySortKey,
  type LibraryStatusFilter,
} from '../libraryCard'
import type { RecentView } from './useLibraryWebShelf'

/**
 * 书库页的「筛选 + 网格窗口」域：搜索防抖、状态/标签/排序筛选、可见书单与
 * 重复组、以及大书库的分批渲染窗口（滚动追加、换筛选收回首屏）。
 *
 * 从 Library.vue 整块搬出来；书库列表与最近在读视图由 Library.vue 注入
 * （网格要剔除已排进最近在读的书），模板沿用同名变量。Ctrl/Meta+F 的
 * 键盘接线仍在 Library.vue，这里只持有 searchInputRef 供它聚焦。
 */
export interface LibraryFilterGridDeps {
  books: Ref<BookListItem[]>
  recentViews: ComputedRef<RecentView[]>
}

export function useLibraryFilterGrid(deps: LibraryFilterGridDeps) {
  const { books, recentViews } = deps

  const query = ref('')
  /** 防抖后的查询词：输入框每敲一下都全量 filter+sort（含 localeCompare('zh')）太贵，慢 150ms 再筛。 */
  const debouncedQuery = ref('')
  let queryDebounceTimer: ReturnType<typeof setTimeout> | null = null
  watch(query, (value) => {
    if (queryDebounceTimer) clearTimeout(queryDebounceTimer)
    // 清空时立即生效：用户点了 × 期望马上看到全部，不该等防抖。
    if (!value.trim()) {
      debouncedQuery.value = ''
      queryDebounceTimer = null
      return
    }
    queryDebounceTimer = setTimeout(() => {
      debouncedQuery.value = value
      queryDebounceTimer = null
    }, 150)
  })
  const searchInputRef = ref<InputInst | null>(null)
  const statusFilter = ref<LibraryStatusFilter>('all')
  /** 多选标签：点多个标签看并集，像按标签分组浏览。空数组表示不筛。 */
  const selectedTags = ref<string[]>([])
  const tagsExpanded = ref(false)
  const sortKey = ref<LibrarySortKey>('updated')
  /** 书架密度：宽松两列，紧凑给大书库一屏多放几本。只影响列表排版，不落盘。 */
  const shelfDensity = ref<'relaxed' | 'compact'>('relaxed')

  const hasActiveFilter = computed(
    () => Boolean(query.value.trim()) || statusFilter.value !== 'all' || selectedTags.value.length > 0,
  )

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

  function disposeQueryDebounce(): void {
    if (queryDebounceTimer) {
      clearTimeout(queryDebounceTimer)
      queryDebounceTimer = null
    }
  }

  return {
    query,
    searchInputRef,
    statusFilter,
    selectedTags,
    tagsExpanded,
    sortKey,
    shelfDensity,
    hasActiveFilter,
    visibleBooks,
    gridBooks,
    libraryTags,
    duplicateGroups,
    duplicateOpen,
    shelfProgress,
    virtualizeBooks,
    pageRef,
    gridWindow,
    renderedGridBooks,
    gridRemaining,
    onGridScroll,
    growGridWindow,
    statusOptions,
    sortOptions,
    isSelectedLibraryTag,
    toggleLibraryTag,
    disposeQueryDebounce,
  }
}
