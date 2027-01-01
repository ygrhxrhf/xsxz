import { computed, ref, watch, type Ref, type ComputedRef } from 'vue'
import { MINDMAP_AUTO_GENERATE_KEY } from '../storageKeys'
import { requestChapterAiMindmap, fetchCachedChapterMindmap } from './readerAssistant'
import { type MindmapAnchor, convertAiMindmapTree, buildMindmapTree, type MindmapNode } from './readerMindmap'
import {
  buildRecapTree,
  createAutoMindmapQueue,
  type RecapChapterEntry,
  RECAP_CHAPTER_LIMIT,
} from './readerMindmapRecap'
import { type RealBookAnchor } from './realBookPager'
import { type AiMindmapResult } from '@shared/mindmap'
import { type ReadingProgress, type Book, type ChapterMeta } from '@shared/types'

/**
 * 阅读器的「章节导图面板」域：本章 AI 导图生成/缓存、前情回顾树、章末自动生成队列、节点跳转。
 *
 * 从 Reader.vue 整块搬出来；依赖（当前书/章、段落、抽屉状态、跳章与定位）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderMindmapPanelDeps {
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  chapters: Ref<ChapterMeta[]>
  currentChapter: Ref<ChapterMeta | null>
  showDrawer: Ref<boolean>
  mindmapFullscreen: Ref<boolean>
  drawerTab: Ref<'catalog' | 'mindmap'>
  pagedView: ComputedRef<boolean>
  chapterReady: ComputedRef<boolean>
  paras: ComputedRef<string[]>
  visibleParaIndexes: ComputedRef<number[]>
  isLargeChapter: ComputedRef<boolean>
  pendingScrollPara: { get: () => number; set: (value: number) => void }
  pendingRealBookAnchor: Ref<RealBookAnchor | null>
  openChapter: (
    ch: ChapterMeta,
    scrollRatio?: number,
    progress?: ReadingProgress | undefined,
    continueListening?: boolean,
    continueScrolling?: boolean,
  ) => Promise<void>
  scrollToParagraphOffset: (index: number, offset: number, fallbackRatio: number) => void
  jumpToTextAnchor: (anchor: MindmapAnchor) => void
}

export function useReaderMindmapPanel(deps: ReaderMindmapPanelDeps) {
  const {
    message,
    book,
    chapters,
    currentChapter,
    showDrawer,
    mindmapFullscreen,
    drawerTab,
    pagedView,
    chapterReady,
    paras,
    visibleParaIndexes,
    isLargeChapter,
    pendingScrollPara,
    pendingRealBookAnchor,
    openChapter,
    scrollToParagraphOffset,
    jumpToTextAnchor,
  } = deps

  /**
   * 章节导图的数据源：与正文同一套原始段落下标，节点跳转不需要任何坐标换算。
   *
   * 超长章只展开到段落层——句组层会让 SVG 一次落下上万节点；经典模式的窗口化
   * 早就按同一个阈值退让，导图沿用同一判据。
   */
  const aiMindmapResult = ref<AiMindmapResult | null>(null)
  const aiMindmapLoading = ref(false)
  const aiMindmapError = ref('')
  const canGenerateAiMindmap = computed(() => Boolean(window.api?.ai?.generateMindmap))

  /**
   * 前情回顾：最近若干章已缓存 AI 导图聚成一棵跨章回顾树。
   * 数据只读缓存磁盘，不主动花模型；占位章由读者单击时才现场生成。
   */
  const mindmapView = ref<'chapter' | 'recap'>('chapter')
  const recapEntries = ref<RecapChapterEntry[]>([])
  const recapListLoading = ref(false)
  const recapGeneratingId = ref('')
  const autoMindmapEnabled = ref(localStorage.getItem(MINDMAP_AUTO_GENERATE_KEY) === '1')
  const autoMindmapQueue = createAutoMindmapQueue()
  watch(autoMindmapEnabled, (on) => {
    localStorage.setItem(MINDMAP_AUTO_GENERATE_KEY, on ? '1' : '0')
  })

  const recapTree = computed(() =>
    recapEntries.value.length ? buildRecapTree(recapEntries.value) : buildRecapTree([]),
  )

  async function generateRecapChapterMindmap(chapterId: string): Promise<void> {
    const bookId = book.value?.id
    if (!bookId || !window.api?.ai?.generateMindmap || recapGeneratingId.value) return
    recapGeneratingId.value = chapterId
    try {
      const res = await window.api.ai.generateMindmap(bookId, chapterId, false)
      if (book.value?.id !== bookId) return
      const index = recapEntries.value.findIndex((entry) => entry.chapterId === chapterId)
      if (res.ok && index >= 0) {
        recapEntries.value[index] = { ...recapEntries.value[index]!, result: res.result }
        message.success('导图已生成，可以点剧情节点跳回原文')
      } else if (!res.ok) {
        message.warning(res.message || '导图生成失败')
      }
    } catch {
      // 静默：回顾里的现场生成失败不打断阅读。
    } finally {
      if (recapGeneratingId.value === chapterId) recapGeneratingId.value = ''
    }
  }

  async function loadRecapEntries(): Promise<void> {
    const bookId = book.value?.id
    if (!bookId || !window.api?.ai?.getMindmap || recapListLoading.value) return
    const currentIndex = chapters.value.findIndex((ch) => ch.id === currentChapter.value?.id)
    if (currentIndex <= 0) {
      recapEntries.value = []
      return
    }
    const start = Math.max(0, currentIndex - RECAP_CHAPTER_LIMIT)
    const slice = chapters.value.slice(start, currentIndex)
    recapListLoading.value = true
    try {
      const loaded = await Promise.all(
        slice.map(async (ch): Promise<RecapChapterEntry> => {
          const res = await fetchCachedChapterMindmap(bookId, ch.id)
          return { chapterId: ch.id, title: ch.title, result: res?.ok ? res.result : null }
        }),
      )
      // 读者在加载途中换章，这份列表属于另一章的前情；丢弃。
      const expectedIndex = chapters.value.findIndex((ch) => ch.id === currentChapter.value?.id)
      if (book.value?.id !== bookId || currentIndex !== expectedIndex) return
      recapEntries.value = loaded
    } catch {
      // 读取失败静默：保持现有列表。
    } finally {
      recapListLoading.value = false
    }
  }

  async function onMindmapSelect(anchor: MindmapAnchor | null, node: MindmapNode): Promise<void> {
    if (!anchor) {
      if (node.chapterId) void generateRecapChapterMindmap(node.chapterId)
      return
    }
    const chapterId = anchor.chapterId
    if (!chapterId || chapterId === currentChapter.value?.id) {
      jumpToTextAnchor(anchor)
      return
    }
    // 跨章跳转：与划线跳转同一套 pending 落点（openChapter 接手等待与对齐），
    // 滚动视图再补一次段内偏移对齐，让落点和章内跳转一致。
    const ch = chapters.value.find((c) => c.id === chapterId)
    if (!ch) return
    const paragraph = Number.isSafeInteger(anchor.paragraphIndex) ? anchor.paragraphIndex : -1
    if (pagedView.value) {
      pendingRealBookAnchor.value = paragraph >= 0 ? { paragraph, offset: anchor.paragraphOffset ?? 0 } : null
      await openChapter(ch, 0)
      return
    }
    pendingScrollPara.set(paragraph)
    await openChapter(ch, 0)
    if (paragraph >= 0) scrollToParagraphOffset(paragraph, anchor.paragraphOffset ?? 0, 0)
  }

  /** 章末自动生成导图：默认关，开关在导图抽屉里；单飞 + 成功过的章不再重复。 */
  async function maybeAutoGenerateMindmap(bookId: string, chapterId: string): Promise<void> {
    if (!autoMindmapEnabled.value) return
    if (!window.api?.ai?.generateMindmap || !window.api?.ai?.getMindmap) return
    if (!autoMindmapQueue.claim(bookId, chapterId)) return
    try {
      const cached = await window.api.ai.getMindmap(bookId, chapterId)
      if (cached.ok && cached.result) {
        autoMindmapQueue.settle(bookId, chapterId, true)
        return
      }
      const res = await window.api.ai.generateMindmap(bookId, chapterId, false)
      autoMindmapQueue.settle(bookId, chapterId, res.ok)
    } catch {
      autoMindmapQueue.settle(bookId, chapterId, false)
    }
  }

  async function loadCachedChapterMindmap(): Promise<void> {
    const bookId = book.value?.id
    const chapterId = currentChapter.value?.id
    aiMindmapResult.value = null
    aiMindmapError.value = ''
    if (!bookId || !chapterId || !window.api?.ai?.getMindmap) return
    try {
      const res = await fetchCachedChapterMindmap(bookId, chapterId)
      if (book.value?.id !== bookId || currentChapter.value?.id !== chapterId) return
      if (res?.ok && res.result) aiMindmapResult.value = res.result
    } catch {
      // 读取缓存失败时静默退回本地切分导图。
    }
  }

  async function generateChapterAiMindmap(force: boolean): Promise<void> {
    const bookId = book.value?.id
    const chapterId = currentChapter.value?.id
    if (!bookId || !chapterId || !window.api?.ai?.generateMindmap || aiMindmapLoading.value) return
    aiMindmapLoading.value = true
    aiMindmapError.value = ''
    try {
      const res = await requestChapterAiMindmap(bookId, chapterId, force)
      if (book.value?.id !== bookId || currentChapter.value?.id !== chapterId) return
      if (res?.ok) {
        aiMindmapResult.value = res.result
      } else {
        aiMindmapError.value = res?.message || 'AI 导图生成失败，已显示本地结构。'
      }
    } catch (e: unknown) {
      if (book.value?.id === bookId && currentChapter.value?.id === chapterId) {
        aiMindmapError.value = e instanceof Error ? e.message : 'AI 导图生成失败，已显示本地结构。'
      }
    } finally {
      if (book.value?.id === bookId && currentChapter.value?.id === chapterId) {
        aiMindmapLoading.value = false
      }
    }
  }

  watch(showDrawer, (open) => {
    if (!open) mindmapFullscreen.value = false
  })

  watch([() => drawerTab.value, () => book.value?.id, () => currentChapter.value?.id], ([tab]) => {
    if (tab === 'mindmap') {
      if (mindmapView.value === 'recap') void loadRecapEntries()
      else void loadCachedChapterMindmap()
    }
  })

  // 进入回顾页签才取缓存；换书/换章后旧视图作废，回默认的本章视图。
  watch([() => drawerTab.value, mindmapView], ([tab, view]) => {
    if (tab === 'mindmap' && view === 'recap') void loadRecapEntries()
  })
  watch(
    () => book.value?.id,
    () => {
      mindmapView.value = 'chapter'
      recapEntries.value = []
      autoMindmapQueue.reset()
    },
  )

  const chapterMindmap = computed(() => {
    if (!chapterReady.value) return null
    if (aiMindmapResult.value) {
      return convertAiMindmapTree(aiMindmapResult.value.tree)
    }
    const indexes = visibleParaIndexes.value
    return buildMindmapTree(
      currentChapter.value?.title ?? '',
      indexes.map((index) => paras.value[index] ?? ''),
      indexes,
      { expandedThroughLevel: isLargeChapter.value ? 1 : 2 },
    )
  })

  return {
    aiMindmapResult,
    aiMindmapLoading,
    aiMindmapError,
    canGenerateAiMindmap,
    mindmapView,
    recapListLoading,
    autoMindmapEnabled,
    recapTree,
    onMindmapSelect,
    maybeAutoGenerateMindmap,
    generateChapterAiMindmap,
    chapterMindmap,
  }
}
