/**
 * 浏览域的运行时与 IPC 注册（browse.* 十八个频道 + 浏览 View 的全部状态机）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。浏览 View 的状态（可见性、阅读模式、章节链接、广告 CSS、
 * 恢复滚动）只有这里改；主窗口只拿 `createBrowseView` 造出的视图去挂载，
 * 站点规则与镜像域要的能力走显式导出。
 */

import { BrowserWindow, WebContentsView, type Session } from 'electron'
import { getBrowseZoom, getLastBrowsePosition, getReadingPos, setBrowsePosition, setBrowseZoom, setReadingPos, clampZoom } from './browseState'
import { READ_SCROLL, restoreScrollScript, START_HIDE, STOP_HIDE, UNDO_HIDE, CLEAR_HIDE, COUNT_HIDE } from './browsePageScripts'
import { browserAdCss } from './browserAds'
import { findSiteRuleForUrl } from './siteRules'
import { discoverChapterLinks, extractBrowseReadingPage } from './browseReading'
import { appendReadingContinuations, destroyReadingSession, loadCatalog, loadReadingPage, prefetchReadingPage } from './readingSession'
import { catalogDetect } from './extract'
import { isAllowedRemoteUrl, registerBrowseWebContents } from './remoteViewGuards'
import { getWebShelfChapters, locateChapterInShelf, setWebShelfProgress } from './webShelf'
import type { BrowseChapterLink, BrowseReadingChapter, BrowseReadingPage, BrowseState, SiteRule } from '../shared/types'
import type { IpcRegistrar } from './ipc/libraryIpc'

const SIDEBAR_WIDTH = 200
let mainWindow: BrowserWindow | null = null
let browseView: WebContentsView | null = null
let browseAdCssKey: string | null = null
let browseAdApplySeq = 0
let browseVisible = false
let browseReadingMode = false

const READING_SESSION_IDLE_MS = 5 * 60 * 1000
let readingSessionIdleTimer: ReturnType<typeof setTimeout> | null = null
let browsePreviousChapter: BrowseChapterLink | undefined
let browseNextChapter: BrowseChapterLink | undefined
/** 上面两个链接属于哪个页面：同源跳转后它们就过期了，不能拿来当「下一章」。 */
let browseLinksUrl = ''
let browsePageSeq = 0
let browseScrollTimer: ReturnType<typeof setInterval> | null = null
let browseRestore: { url: string; ratio: number } | null = null
/** 浏览页导航序号：连续 loadURL 时用来判断自己是否已被后一次取代，避免误报失败。 */
let browseLoadSeq = 0
let browseLastUrl = ''
let browseLastSavedUrl = ''
let browseLastSavedRatio = -1
let lastBounds = { x: SIDEBAR_WIDTH, y: 52, width: 900, height: 700 }
export function emitBrowseState(): void {
  if (!mainWindow || !browseView) return
  const wc = browseView.webContents
  const state: BrowseState = {
    url: wc.getURL(),
    title: wc.getTitle(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    zoom: wc.getZoomFactor(),
    previousChapter: browsePreviousChapter,
    nextChapter: browseNextChapter,
  }
  mainWindow.webContents.send('browse.state', state)
  mainWindow.webContents.send('browse.url', { url: state.url })
}

async function captureBrowsePosition(): Promise<void> {
  const wc = browseView?.webContents
  if (!wc || wc.isDestroyed()) return
  const url = wc.getURL()
  if (!/^https?:\/\//i.test(url) || wc.isLoading() || browseRestore?.url === url) return
  try {
    const ratio = await wc.executeJavaScript(READ_SCROLL)
    if (wc.getURL() === url && typeof ratio === 'number' && (browseLastSavedUrl !== url || Math.abs(browseLastSavedRatio - ratio) >= 0.002)) {
      browseLastSavedUrl = url
      browseLastSavedRatio = ratio
      await setBrowsePosition(url, ratio)
    }
  } catch { /* page may navigate while sampled */ }
}

export async function inspectBrowsePage(): Promise<void> {
  const wc = browseView?.webContents
  if (!wc || wc.isDestroyed()) return
  const url = wc.getURL()
  const seq = ++browsePageSeq
  browsePreviousChapter = undefined
  browseNextChapter = undefined
  browseLinksUrl = ''
  emitBrowseState()
  if (!/^https?:\/\//i.test(url)) return
  try {
    wc.setZoomFactor(await getBrowseZoom(url))
    const [html, rule] = await Promise.all([
      wc.executeJavaScript('document.documentElement.outerHTML'),
      findSiteRuleForUrl(url),
    ])
    if (seq !== browsePageSeq || wc.isDestroyed() || wc.getURL() !== url) return
    const links = discoverChapterLinks(html, url, rule)
    browsePreviousChapter = links.previous
    browseNextChapter = links.next
    browseLinksUrl = url
    emitBrowseState()
    if (browseRestore?.url === url) {
      const ratio = browseRestore.ratio
      browseRestore = null
      browseLastSavedUrl = url
      browseLastSavedRatio = ratio
      await wc.executeJavaScript(restoreScrollScript(ratio))
      setTimeout(() => {
        if (!wc.isDestroyed() && wc.getURL() === url) void wc.executeJavaScript(restoreScrollScript(ratio)).catch(() => {})
      }, 350)
    }
  } catch { /* page remains browsable */ }
}

export async function refreshBrowseAdCss(): Promise<void> {
  const view = browseView
  if (!view || view.webContents.isDestroyed()) return
  const wc = view.webContents
  const url = wc.getURL()
  const seq = ++browseAdApplySeq
  let rule: SiteRule | undefined
  if (/^https?:\/\//i.test(url)) {
    try { rule = await findSiteRuleForUrl(url) } catch { /* no site rule */ }
  }
  if (seq !== browseAdApplySeq || wc.isDestroyed() || wc.getURL() !== url) return
  if (browseAdCssKey) {
    try { await wc.removeInsertedCSS(browseAdCssKey) } catch { /* prior document navigated */ }
    browseAdCssKey = null
  }
  const css = /^https?:\/\//i.test(url) ? browserAdCss(rule) : ''
  if (!css || seq !== browseAdApplySeq || wc.isDestroyed()) return
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' })
    if (seq === browseAdApplySeq && !wc.isDestroyed() && wc.getURL() === url) {
      browseAdCssKey = key
    } else {
      await wc.removeInsertedCSS(key).catch(() => {})
    }
  } catch { /* browsing must continue if a site rejects injected CSS */ }
}

function attachBrowseListeners(view: WebContentsView): void {
  const wc = view.webContents
  const bump = () => emitBrowseState()
  wc.on('did-start-loading', bump)
  wc.on('did-stop-loading', bump)
  wc.on('did-navigate', bump)
  wc.on('did-navigate-in-page', bump)
  wc.on('will-navigate', (event, url) => {
    // 浏览 View 只放行 http/https/about:blank：file:/data:/自定义协议一律拦，
    // 免得网页把浏览区带到本地文件或协议处理程序上。
    if (!isAllowedRemoteUrl(url)) {
      event.preventDefault()
      return
    }
    void captureBrowsePosition()
  })
  wc.on('will-redirect', (event, url) => {
    if (!isAllowedRemoteUrl(url)) event.preventDefault()
  })
  wc.on('did-navigate', () => {
    const url = wc.getURL()
    if (url !== browseLastUrl && /^https?:\/\//i.test(url) && browseRestore?.url !== url) void setBrowsePosition(url, 0)
    browseLastUrl = url
    void inspectBrowsePage()
  })
  wc.on('did-navigate-in-page', () => {
    const url = wc.getURL()
    if (url !== browseLastUrl && /^https?:\/\//i.test(url)) {
      if (browseRestore?.url !== url) void setBrowsePosition(url, 0)
      void wc.executeJavaScript(CLEAR_HIDE).catch(() => {})
    }
    browseLastUrl = url
    void inspectBrowsePage()
  })
  wc.on('dom-ready', () => { void refreshBrowseAdCss() })
  wc.on('did-finish-load', () => { void refreshBrowseAdCss(); void inspectBrowsePage() })
  wc.on('did-navigate-in-page', () => { void refreshBrowseAdCss() })
  wc.on('page-title-updated', bump)
  wc.on('found-in-page', (_event, result) => {
    mainWindow?.webContents.send('browse.findResult', { matches: result.matches, activeMatch: result.activeMatchOrdinal })
  })
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const direction = input.alt && input.key === 'ArrowUp' ? 'previous' : input.alt && input.key === 'ArrowDown' ? 'next' : null
    const find = input.control && input.key.toLowerCase() === 'f'
    if (!direction && !find) return
    event.preventDefault()
    void wc.executeJavaScript(`(() => { const el = document.activeElement; return !!el?.closest('input, textarea, select, [contenteditable="true"]'); })()`)
      .then((editing) => { if (!editing) mainWindow?.webContents.send('browse.shortcut', direction ? { direction } : { find: true }) })
      .catch(() => {})
  })
  wc.setWindowOpenHandler(({ url }) => {
    // scheme 大小写不敏感（HTTP:// 也是合法 URL）：用小写比较，别把大写 scheme 的外链静默丢掉。
    if (/^https?:\/\//i.test(url)) {
      void wc.loadURL(url)
    }
    return { action: 'deny' }
  })
}

export function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const u = new URL(withProto)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.toString()
  } catch {
    return null
  }
}

export function applyBrowseBounds(): void {
  if (!browseView || !mainWindow) return
  if (!browseVisible || browseReadingMode) {
    browseView.setVisible(false)
    return
  }
  browseView.setVisible(true)
  browseView.setBounds(lastBounds)
}
/** 退出阅读模式后闲置一段时间回收阅读会话，避免隐藏视图长期占内存。 */
function scheduleReadingSessionIdle(): void {
  if (readingSessionIdleTimer) clearTimeout(readingSessionIdleTimer)
  readingSessionIdleTimer = setTimeout(() => {
    readingSessionIdleTimer = null
    destroyReadingSession()
  }, READING_SESSION_IDLE_MS)
}

/** 给阅读页补上「属于哪本网页书 + 目录位置」，并把章节上下文推给渲染进程。 */
export async function attachReadingChapter(page: BrowseReadingPage): Promise<BrowseReadingPage> {
  let chapter: BrowseReadingChapter = page.chapter ?? { title: page.title, url: page.url }
  try {
    const located = await locateChapterInShelf(page.url)
    if (located) {
      chapter = {
        ...chapter,
        shelfBookId: located.bookId,
        index: located.index >= 0 ? located.index : undefined,
        total: located.total || undefined,
      }
    }
  } catch { /* 书架读不到不影响阅读 */ }
  mainWindow?.webContents.send('browse.readingChapter', chapter)
  return { ...page, chapter }
}
  /**
 * 浏览域十八个频道的注册：频道名、入参与返回结构与 `docs/ipc-contract.md`
 * 「内置浏览」「网页阅读模式」两节逐字一致。
 */
export function registerBrowseIpc(register: IpcRegistrar): void {
register('browse.load', async (_e, payload: { url: string }) => {
    const url = normalizeUrl(payload?.url ?? '')
    if (!url || !browseView) return { ok: false, message: '无效地址' }
    // 连点/连续导航时，后一次 loadURL 会 abort 前一次，前一次的 promise 以 ERR_ABORTED reject。
    // 用序号判断自己是否已被取代：被取代就不报错（真正生效的是后一次），避免界面谎报「打开失败」。
    const seq = ++browseLoadSeq
    browseRestore = null
    try {
      await browseView.webContents.loadURL(url)
      if (seq !== browseLoadSeq) return { ok: true }
      await setBrowsePosition(url, 0).catch(() => {})
      emitBrowseState()
      return { ok: true }
    } catch {
      if (seq !== browseLoadSeq) return { ok: true }
      return { ok: false, message: '网页打开失败，请检查网络或网址' }
    }
  })
  register('browse.back', async () => {
    if (!browseView?.webContents.navigationHistory.canGoBack()) return { ok: false }
    browseView.webContents.navigationHistory.goBack()
    return { ok: true }
  })
  register('browse.forward', async () => {
    if (!browseView?.webContents.navigationHistory.canGoForward()) return { ok: false }
    browseView.webContents.navigationHistory.goForward()
    return { ok: true }
  })
  register('browse.reload', async () => {
    browseView?.webContents.reload()
    return { ok: true }
  })
  register('browse.stop', async () => {
    browseView?.webContents.stop()
    return { ok: true }
  })
  register(
    'browse.setBounds',
    (_e, bounds: { x: number; y: number; width: number; height: number }) => {
      // 渲染层传 NaN/缺字段会让 setBounds 抛错或把视图摆到看不见的地方：先校验形状。
      const ok = bounds && [bounds.x, bounds.y, bounds.width, bounds.height]
        .every((value) => typeof value === 'number' && Number.isFinite(value))
      if (!ok) return { ok: false, message: '边界参数无效' }
      lastBounds = bounds
      applyBrowseBounds()
      return { ok: true }
    },
  )
  register('browse.setVisible', (_e, payload: { visible: boolean }) => {
    if (!payload?.visible) void captureBrowsePosition()
    browseVisible = Boolean(payload?.visible)
    applyBrowseBounds()
    return { ok: true }
  })
  register('browse.resume', async () => {
    const wc = browseView?.webContents
    if (!wc || wc.getURL() !== 'about:blank') return { ok: true, restored: false }
    const last = await getLastBrowsePosition()
    if (!last) return { ok: true, restored: false }
    browseRestore = { url: last.url, ratio: last.ratio }
    try {
      await wc.loadURL(last.url)
      return { ok: true, restored: true }
    } catch {
      browseRestore = null
      return { ok: false, message: '上次网页无法打开，请检查网络或网址' }
    }
  })
  register('browse.zoom', async (_e, payload: { factor: number }) => {
    const wc = browseView?.webContents
    if (!wc || !/^https?:\/\//i.test(wc.getURL()) || typeof payload?.factor !== 'number' || !Number.isFinite(payload.factor)) return { ok: false, message: '请先打开网页' }
    const factor = await setBrowseZoom(wc.getURL(), clampZoom(payload.factor))
    wc.setZoomFactor(factor)
    emitBrowseState()
    return { ok: true, factor }
  })
  register('browse.readingPage', async (_e, payload?: { url?: string }) => {
    const requested = typeof payload?.url === 'string' ? payload.url.trim() : ''
    // 指定地址：走阅读会话的隐藏视图，不改动可见网页（续章 / 目录跳章 / 书架续读）。
    if (requested) {
      const result = await loadReadingPage(requested)
      if (!result.ok) return { ok: false, message: result.message }
      return { ok: true, page: await attachReadingChapter(result.page) }
    }
    const wc = browseView?.webContents
    const url = wc?.getURL() ?? ''
    if (!wc || !/^https?:\/\//i.test(url)) return { ok: false, message: '请先打开章节网页' }
    try {
      const html = await wc.executeJavaScript('document.documentElement.outerHTML') as string
      if (wc.getURL() !== url) return { ok: false, message: '网页已跳转，请重新开启阅读模式' }
      if (html.length > 8_000_000) return { ok: false, message: '当前网页过大，无法开启阅读模式' }
      const rule = await findSiteRuleForUrl(url)
      const page = extractBrowseReadingPage(html, url, rule, catalogDetect)
      // 书页（目录页）：给出标记，前端改成「从第一章开始」，而不是丢一句糊涂错误。
      if (!page.ok) return { ok: false, message: page.message, isCatalog: Boolean(page.isCatalog) }
      const links = discoverChapterLinks(html, url, rule)
      // 站点分页章节只给当前页 HTML：补抓续页拼上，否则正文缺后半章。
      const body = await appendReadingContinuations(page.page.body, html, url, rule)
      const withChapter: BrowseReadingPage = {
        ...page.page,
        body,
        chapter: { title: page.page.title, url, previous: links.previous, next: links.next },
      }
      return { ok: true, page: await attachReadingChapter(withChapter) }
    } catch { return { ok: false, message: '读取当前网页失败' } }
  })
  register('browse.prefetchChapter', async (_e, payload?: { url?: string }) => {
    const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
    if (!url) return { ok: false, cached: false }
    return prefetchReadingPage(url)
  })
  register('browse.chapterCatalog', async (_e, payload?: { catalogUrl?: string; url?: string }) => {
    const requested = typeof payload?.catalogUrl === 'string' ? payload.catalogUrl.trim() : ''
    if (requested) {
      const result = await loadCatalog(requested)
      if (!result.ok) return { ok: false, message: result.message }
      const current = typeof payload?.url === 'string' && payload.url ? payload.url : browseView?.webContents.getURL() ?? ''
      return { ok: true, catalogUrl: result.catalogUrl, chapters: result.chapters, currentIndex: result.chapters.findIndex((chapter) => chapter.url === current) }
    }
    const chapterUrl = typeof payload?.url === 'string' && payload.url ? payload.url : browseView?.webContents.getURL() ?? ''
    if (!/^https?:\/\//i.test(chapterUrl)) return { ok: false, message: '请先打开这本书的章节页' }
    // 1) 书架快照优先：不打扰站点就能出目录
    try {
      const located = await locateChapterInShelf(chapterUrl)
      if (located) {
        const shelfChapters = await getWebShelfChapters(located.bookId)
        if (shelfChapters.ok && shelfChapters.chapters.length) {
          return { ok: true, catalogUrl: chapterUrl, chapters: shelfChapters.chapters, currentIndex: located.index }
        }
      }
    } catch { /* 书架读不到继续抓站点 */ }
    // 2) 该页本身就是目录页
    const result = await loadCatalog(chapterUrl)
    if (!result.ok) return { ok: false, message: result.message }
    return { ok: true, catalogUrl: result.catalogUrl, chapters: result.chapters, currentIndex: result.chapters.findIndex((chapter) => chapter.url === chapterUrl) }
  })
  register('browse.saveReadingPos', async (_e, payload?: { url?: string; title?: string; paragraphIndex?: number; scrollRatio?: number }) => {
    const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
    if (!url) return { ok: false }
    const position = await setReadingPos(url, Number(payload?.paragraphIndex), Number(payload?.scrollRatio))
    if (!position) return { ok: false }
    try {
      const located = await locateChapterInShelf(url)
      if (located) {
        const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim().slice(0, 200) : '未命名章节'
        await setWebShelfProgress(located.bookId, { title, url }, position.paragraphIndex, position.scrollRatio)
      }
    } catch { /* 书架写失败不影响阅读位置 */ }
    return { ok: true }
  })
  register('browse.getReadingPos', async (_e, payload?: { url?: string }) => {
    const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
    if (!url) return { ok: true, position: null }
    return { ok: true, position: await getReadingPos(url) }
  })
  register('browse.setReadingMode', (_e, payload: { enabled: boolean }) => {
    browseReadingMode = Boolean(payload?.enabled)
    if (browseReadingMode) {
      if (readingSessionIdleTimer) {
        clearTimeout(readingSessionIdleTimer)
        readingSessionIdleTimer = null
      }
    } else {
      scheduleReadingSessionIdle()
    }
    applyBrowseBounds()
    return { ok: true }
  })
  register('browse.chapter', async (_e, payload: { direction: 'previous' | 'next' }) => {
    const wc = browseView?.webContents
    const target = payload?.direction === 'previous' ? browsePreviousChapter : browseNextChapter
    if (!wc || !target) return { ok: false, message: '未识别到可靠的章节链接' }
    // 链接是在 browseLinksUrl 那一页发现的；页面同源跳转后（或 inspect 还没跑完）它们已过期，
    // 继续用会加载错章。要求发现链接的页面就是当前页。
    if (browseLinksUrl !== wc.getURL()) return { ok: false, message: '页面已变化，请重新识别章节链接' }
    try { await wc.loadURL(target.url); return { ok: true } }
    catch { return { ok: false, message: '章节打开失败' } }
  })
  register('browse.find', (_e, payload: { query: string; forward: boolean; findNext: boolean }) => {
    const wc = browseView?.webContents
    const query = typeof payload?.query === 'string' ? payload.query.slice(0, 200).trim() : ''
    if (!wc || !query) return { ok: false }
    wc.findInPage(query, { forward: payload.forward !== false, findNext: Boolean(payload.findNext) })
    return { ok: true }
  })
  register('browse.stopFind', () => { browseView?.webContents.stopFindInPage('clearSelection'); return { ok: true } })
  register('browse.hide', async (_e, payload: { action: 'start' | 'stop' | 'undo' | 'count' }) => {
    const wc = browseView?.webContents
    if (!wc || !/^https?:\/\//i.test(wc.getURL())) return { ok: false, message: '请先打开网页' }
    try {
      const script = payload?.action === 'start' ? START_HIDE : payload?.action === 'stop' ? STOP_HIDE : payload?.action === 'undo' ? UNDO_HIDE : payload?.action === 'count' ? COUNT_HIDE : null
      if (!script) return { ok: false, message: '无效操作' }
      return { ok: true, remaining: await wc.executeJavaScript(script) as number }
    } catch { return { ok: false, message: '网页已跳转，请重试' } }
  })
}

export function initBrowse(win: BrowserWindow): void {
  mainWindow = win
}

export function createBrowseView(ses: Session): WebContentsView {
  browseView = new WebContentsView({
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  registerBrowseWebContents(browseView.webContents)
  attachBrowseListeners(browseView)
  browseScrollTimer = setInterval(() => { if (browseVisible && !browseReadingMode) void captureBrowsePosition() }, 1500)
  return browseView
}

/** 主窗口关闭时的浏览侧回收：视图、广告 CSS、滚动采样定时器。 */
export function releaseBrowse(): void {
  mainWindow = null
  browseView = null
  browseAdCssKey = null
  browseAdApplySeq++
  if (browseScrollTimer) clearInterval(browseScrollTimer)
  browseScrollTimer = null
}

/** 退出时收掉阅读会话的闲置定时器；隐藏视图本体由 destroyReadingSession 负责。 */
export function stopReadingSessionIdle(): void {
  if (readingSessionIdleTimer) {
    clearTimeout(readingSessionIdleTimer)
    readingSessionIdleTimer = null
  }
}

/** 镜像域要的种子地址：缺省取当前浏览页。 */
export function currentBrowseUrl(): string {
  return browseView?.webContents.getURL() || ''
}

/** 站点规则域要的判定：浏览页当前是否停在 http(s) 页面上。 */
export function browseOnHttpPage(): boolean {
  return Boolean(browseView?.webContents.getURL().startsWith('http'))
}

/** 广告过滤器要的目标页：只回「当前浏览页可拦截」的最小信息。 */
export function activeBrowseTarget(): { id: number; url: string } | null {
  const wc = browseView?.webContents
  return wc && !wc.isDestroyed() ? { id: wc.id, url: wc.getURL() } : null
}
