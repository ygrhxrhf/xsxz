import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { BookListItem, WebShelfBook } from '@shared/types'

type LibraryMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
}

type LibraryEmit = {
  (e: 'open-book', bookId: string): void
  (e: 'open-web-book', url: string): void
}

/**
 * 书库页的「网页书架 + 最近在读」域：网页书列表的刷新/移除、网页书进度文案，
 * 以及书库书与网页书合并的最近在读横排（排序、横滚、打开入口）。
 *
 * 从 Library.vue 整块搬出来；书库列表与卡片文案格式化由 Library.vue 注入，
 * 模板沿用同名变量。shelf.onChanged 订阅仍在 Library.vue 的挂载接线里，
 * 回调进这里的 refreshWebShelf。
 */
export interface LibraryWebShelfDeps {
  books: Ref<BookListItem[]>
  message: LibraryMessage
  emit: LibraryEmit
  coverImgSrc: (book: BookListItem) => string | null
  fmtProgress: (book: BookListItem) => string
  fmtProgressTime: (book: BookListItem) => string
}

/** 最近在读：书库书和网页书在同一张卡里按时间比，谁读得晚显示谁。 */
type ContinueItem =
  { kind: 'library'; book: BookListItem; at: number } | { kind: 'web'; book: WebShelfBook; at: number }

export interface RecentView {
  key: string
  kind: 'library' | 'web'
  title: string
  author: string
  kicker: string
  coverSrc: string
  progress: string
  time: string
  bookId?: string
  url?: string
}

export function useLibraryWebShelf(deps: LibraryWebShelfDeps) {
  const { books, message, emit, coverImgSrc, fmtProgress, fmtProgressTime } = deps

  // 网页书架：只存书目、目录快照与阅读位置，正文留在站点上。
  const webBooks = ref<WebShelfBook[]>([])
  const webRefreshing = ref(false)
  const webBusyId = ref('')

  // 网页书架刷新也要防竞态：shelf.onChanged 与手动刷新交错时，慢的旧结果会覆盖新列表。
  let webRefreshSeq = 0

  async function refreshWebShelf(): Promise<void> {
    const seq = ++webRefreshSeq
    try {
      const res = await window.api.shelf.list()
      if (seq !== webRefreshSeq) return
      webBooks.value = res.ok ? res.books : []
    } catch {
      if (seq !== webRefreshSeq) return
      webBooks.value = []
    }
  }

  function continueWebBook(book: WebShelfBook): void {
    emit('open-web-book', book.lastChapter.url || book.catalogUrl)
  }

  async function refreshWebBook(book: WebShelfBook): Promise<void> {
    if (webBusyId.value) return
    webBusyId.value = book.id
    try {
      const res = await window.api.shelf.refresh(book.id)
      if (!res.ok) {
        message.warning(res.message || '刷新失败')
        return
      }
      message.success(res.added > 0 ? `《${book.title}》更新 ${res.added} 章` : `《${book.title}》暂无更新`)
      await refreshWebShelf()
    } catch {
      message.error('刷新失败')
    } finally {
      webBusyId.value = ''
    }
  }

  async function refreshAllWebBooks(): Promise<void> {
    if (webRefreshing.value) return
    webRefreshing.value = true
    try {
      const res = await window.api.shelf.refreshAll()
      message.success(`已检查 ${res.checked} 本，${res.updated} 本有更新`)
      await refreshWebShelf()
    } catch {
      message.error('刷新失败')
    } finally {
      webRefreshing.value = false
    }
  }

  async function removeWebBook(book: WebShelfBook): Promise<void> {
    try {
      await window.api.shelf.remove(book.id)
      await refreshWebShelf()
      message.success(`已从网页书架移除《${book.title}》`)
    } catch {
      message.error('移除失败')
    }
  }

  /** 章节序号优先，没有目录快照时退回滚动比例。 */
  function webProgress(book: WebShelfBook): number {
    const total = book.chapters.length
    if (total > 0) {
      const index = book.chapters.findIndex((chapter) => chapter.url === book.lastChapter.url)
      if (index >= 0) return Math.max(2, Math.min(100, Math.round(((index + 1) / total) * 100)))
    }
    if (!book.progress) return 0
    return Math.max(2, Math.min(100, Math.round(book.progress.scrollRatio * 100) || 2))
  }

  function webTime(raw: string): string {
    const time = Date.parse(raw)
    if (!Number.isFinite(time)) return ''
    const date = new Date(time)
    return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }

  function webProgressLabel(book: WebShelfBook): string {
    const total = book.chapters.length
    const index = total > 0 ? book.chapters.findIndex((chapter) => chapter.url === book.lastChapter.url) : -1
    const where = index >= 0 ? `读到第 ${index + 1} / ${total} 章` : book.lastChapter.title || '还没读过'
    const stamp = webTime(book.progress?.updatedAt || book.createdAt)
    return stamp ? `${where} · ${stamp}` : where
  }

  function webChapterCountLabel(book: WebShelfBook): string {
    return book.chapters.length ? `${book.chapters.length} 章` : '目录待识别'
  }

  /** 最近在读最多排这么多本：够摊一屏横向滑，也不至于把首屏拖慢。 */
  const RECENT_LIMIT = 20

  const recentItems = computed<ContinueItem[]>(() => {
    const local: ContinueItem[] = books.value
      .filter((book) => book.progress?.chapterId)
      .map((book) => ({ kind: 'library', book, at: Date.parse(book.progress?.updatedAt || '') || 0 }))
    const web: ContinueItem[] = webBooks.value
      .filter((book) => book.progress)
      .map((book) => ({ kind: 'web', book, at: Date.parse(book.progress?.updatedAt || '') || 0 }))
    return [...local, ...web].sort((a, b) => b.at - a.at).slice(0, RECENT_LIMIT)
  })

  const recentViews = computed<RecentView[]>(() =>
    recentItems.value.map((item) => {
      if (item.kind === 'library') {
        const book = item.book
        return {
          key: `library-${book.id}`,
          kind: 'library',
          title: book.title,
          author: book.author || '未知作者',
          kicker: '最近在读',
          coverSrc: coverImgSrc(book) || '',
          progress: fmtProgress(book),
          time: fmtProgressTime(book),
          bookId: book.id,
        }
      }
      const book = item.book
      return {
        key: `web-${book.id}`,
        kind: 'web',
        title: book.title,
        author: book.author || book.host,
        kicker: '最近在读 · 网页书',
        coverSrc: book.coverUrl || '',
        progress: webProgressLabel(book),
        time: '',
        url: book.lastChapter.url || book.catalogUrl,
      }
    }),
  )

  /** 横向一排「最近在读」：箭头把这一排左右挪一屏多一点。 */
  const recentRow = ref<HTMLElement | null>(null)

  function scrollRecent(direction: 1 | -1): void {
    const el = recentRow.value
    if (!el) return
    el.scrollBy({ left: direction * Math.max(280, el.clientWidth * 0.8), behavior: 'smooth' })
  }

  /** 鼠标滚轮竖着滚时，让这一排横着走；滚到头就还给页面，不把读者困在条里。 */
  function onRecentWheel(event: WheelEvent): void {
    const el = recentRow.value
    if (!el) return
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    if (Math.abs(event.deltaY) < 2) return
    const max = el.scrollWidth - el.clientWidth
    if (max <= 1) return
    if ((event.deltaY < 0 && el.scrollLeft <= 0) || (event.deltaY > 0 && el.scrollLeft >= max - 1)) return
    event.preventDefault()
    el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + event.deltaY))
  }

  function openRecentItem(item: RecentView) {
    if (item.kind === 'library') {
      if (item.bookId) emit('open-book', item.bookId)
      return
    }
    if (item.url) emit('open-web-book', item.url)
  }

  function continueReading() {
    const first = recentViews.value[0]
    if (first) openRecentItem(first)
  }

  return {
    webBooks,
    webRefreshing,
    webBusyId,
    refreshWebShelf,
    continueWebBook,
    refreshWebBook,
    refreshAllWebBooks,
    removeWebBook,
    webProgress,
    webProgressLabel,
    webChapterCountLabel,
    recentViews,
    recentRow,
    scrollRecent,
    onRecentWheel,
    openRecentItem,
    continueReading,
  }
}
