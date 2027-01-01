import { computed, ref, type Ref } from 'vue'
import type { BookListItem, BrowseFavorite, BrowseState, WebShelfBook } from '@shared/types'
import { libraryCoverSrc } from '../libraryCard'
import type { useWebReading } from './useWebReading'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}
type WebReading = ReturnType<typeof useWebReading>

/**
 * 浏览页的「起始页 + 常用网站」域：问候语、继续阅读、收藏的增删改与落盘。
 *
 * 从 Browse.vue 整块搬出来；地址/网页状态与打开动作由 Browse.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface BrowseStartPageDeps {
  message: BrowseMessage
  address: Ref<string>
  state: Ref<BrowseState>
  readingPage: WebReading['readingPage']
  currentHost: () => string
  go: (options?: { reading?: boolean }) => Promise<void>
  emit: {
    (e: 'open-book', bookId: string): void
    (e: 'open-web-book', url: string): void
  }
}

export function useBrowseStartPage(deps: BrowseStartPageDeps) {
  const { message, address, state, readingPage, currentHost, go, emit } = deps

  const startGreeting = computed(() => {
    const hour = new Date().getHours()
    if (hour < 6) return '夜深了，读两页再睡'
    if (hour < 12) return '早上好，挑一本开始'
    if (hour < 18) return '下午好，续上昨天那章'
    return '晚上好，慢慢读'
  })

  type StartRecent = {
    key: string
    title: string
    meta: string
    cover: string | null
    kind: 'library' | 'web'
    bookId?: string
    url?: string
  }

  const recentBooks = ref<StartRecent[]>([])
  const startInput = ref<HTMLInputElement | null>(null)

  /** 起始页的「继续阅读」：本地书库 + 网页书架，按最近读过排序。 */
  async function loadStartRecent() {
    let books: BookListItem[] = []
    let shelfBooks: WebShelfBook[] = []
    try {
      // 两个来源各自兜底：启动瞬间书库还在建索引时，任意一个抛错都会把整排「继续阅读」清空，
      // 看上去像“书架还是空的”。分开 catch 至少还能显示拿到的那部分。
      const [library, shelf] = await Promise.all([
        window.api.library.list().catch(() => ({ books: [] as BookListItem[] })),
        window.api.shelf.list().catch(() => ({ ok: false as const })),
      ])
      books = library.books ?? []
      if (shelf.ok) shelfBooks = shelf.books
    } catch {
      return
    }
    const local = books.slice(0, 6).map((book) => ({
      sortAt: book.progress?.updatedAt || book.updatedAt,
      item: {
        key: `library-${book.id}`,
        title: book.title,
        meta: `${book.chapterCount} 章 · ${book.progress ? '继续上次进度' : '尚未开始'}`,
        cover: libraryCoverSrc(book.id, book.coverPath),
        kind: 'library' as const,
        bookId: book.id,
      },
    }))
    const web = shelfBooks.slice(0, 4).map((book) => ({
      sortAt: book.progress?.updatedAt || book.updatedAt,
      item: {
        key: `web-${book.id}`,
        title: book.title,
        meta: book.lastChapter?.title ? `网页书架 · ${book.lastChapter.title}` : '网页书架',
        cover: book.coverUrl || null,
        kind: 'web' as const,
        url: book.progress ? book.lastChapter.url : book.catalogUrl,
      },
    }))
    recentBooks.value = [...local, ...web]
      .sort((a, b) => b.sortAt.localeCompare(a.sortAt))
      .slice(0, 5)
      .map((entry) => entry.item)
  }

  function openRecent(item: StartRecent) {
    if (item.kind === 'library' && item.bookId) {
      emit('open-book', item.bookId)
      return
    }
    if (item.url) emit('open-web-book', item.url)
  }

  // ---------------------------------------------------------------------------
  // 常用网站：沿用 settings.get / settings.set 落盘，不另开 IPC 频道
  // ---------------------------------------------------------------------------

  const browseFavorites = ref<BrowseFavorite[]>([])
  /** 起始页只是把原生网页视图藏起来：回到网页时页面还在，不重开也不丢滚动位置。 */
  const showStartPage = ref(false)
  const favoriteDraft = ref<{ url: string; title: string; originalUrl: string } | null>(null)
  /** 首字色块用固定色板：不拉站点图标，也就不受离线与跨域影响。 */
  const FAVORITE_COLORS = ['#4b93dd', '#3b9d77', '#b48436', '#c2689a', '#7c6fd0', '#2f9da8']

  const startPageVisible = computed(() => showStartPage.value && !readingPage.value)

  function hostOf(url: string): string {
    try {
      return new URL(url).hostname.replace(/^www\./i, '')
    } catch {
      return url
    }
  }

  function favoriteColor(url: string): string {
    let hash = 0
    for (let i = 0; i < url.length; i += 1) hash = (hash * 31 + url.charCodeAt(i)) >>> 0
    return FAVORITE_COLORS[hash % FAVORITE_COLORS.length]!
  }

  function favoriteInitial(item: BrowseFavorite): string {
    return (item.title || hostOf(item.url)).trim().slice(0, 1).toUpperCase() || '·'
  }

  /** 同域名算同一个站点：站内翻章时星标不会一会儿亮一会儿灭。 */
  const currentFavorite = computed<BrowseFavorite | null>(() => {
    if (startPageVisible.value) return null
    const host = currentHost()
    if (!host) return null
    return browseFavorites.value.find((item) => hostOf(item.url) === host) ?? null
  })

  let favoritesLoad: Promise<void> | null = null

  /** 收藏只加载一次；写之前先等它落地，免得启动瞬间的点击盖掉已存列表。 */
  async function ensureFavorites(): Promise<void> {
    if (!favoritesLoad) {
      favoritesLoad = (async () => {
        try {
          const settings = await window.api.settings.get()
          browseFavorites.value = settings.browseFavorites ?? []
        } catch {
          /* 读不到就按空列表起页，不打断浏览 */
        }
      })()
    }
    await favoritesLoad
  }

  /** 先改本地再落盘：保存失败回滚，界面与磁盘不会各说一套。 */
  async function persistFavorites(next: BrowseFavorite[]): Promise<void> {
    const previous = browseFavorites.value
    browseFavorites.value = next
    try {
      await window.api.settings.set({ browseFavorites: next })
    } catch (e: unknown) {
      browseFavorites.value = previous
      message.error(e instanceof Error ? e.message : '常用网站保存失败')
    }
  }

  async function toggleCurrentSiteFavorite(): Promise<void> {
    const host = currentHost()
    const url = state.value.url
    if (!host || !url || url === 'about:blank' || startPageVisible.value) {
      message.warning('先打开一个网页，再把它存成常用网站')
      return
    }
    await ensureFavorites()
    const existing = currentFavorite.value
    if (existing) {
      await persistFavorites(browseFavorites.value.filter((item) => item.url !== existing.url))
      message.success(`已取消收藏「${existing.title}」`)
      return
    }
    const title = (state.value.title || host).trim().slice(0, 60) || host
    await persistFavorites([...browseFavorites.value, { url, title, addedAt: new Date().toISOString() }])
    message.success(`已收藏「${title}」`)
  }

  /** 回起始页：只藏视图、不卸载网页，回来还能接着读。 */
  function openStartPage(): void {
    favoriteDraft.value = null
    address.value = ''
    showStartPage.value = true
  }

  /** 侧栏的「添加」：起始页既是唯一的管理面，就顺手把编辑框打开，少一次点击。 */
  function openFavoriteManager(): void {
    openStartPage()
    startFavoriteDraft()
  }

  function openFavorite(item: BrowseFavorite): void {
    favoriteDraft.value = null
    showStartPage.value = false
    address.value = item.url
    void go()
  }

  function startFavoriteDraft(item?: BrowseFavorite): void {
    favoriteDraft.value = item
      ? { url: item.url, title: item.title, originalUrl: item.url }
      : { url: address.value, title: '', originalUrl: '' }
  }

  function cancelFavoriteDraft(): void {
    favoriteDraft.value = null
  }

  async function saveFavoriteDraft(): Promise<void> {
    const draft = favoriteDraft.value
    if (!draft) return
    await ensureFavorites()
    let parsed: URL
    try {
      parsed = new URL(draft.url.trim())
    } catch {
      message.warning('网址要写成完整地址，例如 https://example.com')
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      message.warning('只支持 http / https 地址')
      return
    }
    const url = parsed.toString()
    const title = (draft.title.trim() || hostOf(url)).slice(0, 60)
    const others = browseFavorites.value.filter((item) => item.url !== draft.originalUrl)
    if (others.some((item) => item.url === url)) {
      message.info('这个地址已经在常用网站里了')
      return
    }
    const addedAt =
      browseFavorites.value.find((item) => item.url === draft.originalUrl)?.addedAt || new Date().toISOString()
    const entry: BrowseFavorite = { url, title, addedAt }
    // 改名 / 换地址都在原位替换，卡片不会因为编辑一下跳到末尾。
    await persistFavorites(
      draft.originalUrl
        ? browseFavorites.value.map((item) => (item.url === draft.originalUrl ? entry : item))
        : [...browseFavorites.value, entry],
    )
    favoriteDraft.value = null
  }

  async function removeFavorite(item: BrowseFavorite): Promise<void> {
    await ensureFavorites()
    await persistFavorites(browseFavorites.value.filter((entry) => entry.url !== item.url))
    message.success(`已移除「${item.title}」`)
  }
  return {
    startGreeting,
    recentBooks,
    startInput,
    loadStartRecent,
    openRecent,
    browseFavorites,
    showStartPage,
    favoriteDraft,
    startPageVisible,
    hostOf,
    favoriteColor,
    favoriteInitial,
    currentFavorite,
    ensureFavorites,
    toggleCurrentSiteFavorite,
    openStartPage,
    openFavoriteManager,
    openFavorite,
    startFavoriteDraft,
    cancelFavoriteDraft,
    saveFavoriteDraft,
    removeFavorite,
  }
}
