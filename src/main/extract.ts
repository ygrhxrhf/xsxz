/**
 * 通用小说提取器（不绑站点）。
 *
 * 对当前页 HTML 跑一套启发式，按得分选最优。
 * 不写站点插件；失败返回 FailCode。
 */
import { Readability } from '@mozilla/readability'
import { JSDOM } from './jsdomLazy'
import type { CatalogChapter, ExtractBootstrap, FailCode, PageKind, SiteRule, UnlockMethod } from '../shared/types'
import { FAIL_CODE_ZH } from '../shared/types'
import { canonicalizeUrl, isPathLikeHash } from '../shared/urlHash'
import { injectImageTokens } from '../shared/chapterImageSource'
import { bodyText, cleanBodyText, effectiveLength, linkDensity, looksGarbled, visibleText } from './bodyText'
import { unlockAllowed, unlockPaywalledBody } from './paywallUnlock'
import { isSafeUserRegex } from './regexSafety'
import type { CatalogDetect } from './browseReading'

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function catalogSeenKey(url: string): string {
  try {
    return canonicalizeUrl(url)
  } catch {
    return url
  }
}

function resolveCatalogHref(rawHref: string, pageUrl: string, resolvedHref?: string): string {
  const raw = (rawHref || '').trim()
  const candidates = [resolvedHref, raw]
  for (const c of candidates) {
    if (!c) continue
    try {
      return new URL(c, pageUrl).href
    } catch {
      /* try next */
    }
  }
  return resolvedHref || raw
}

/** Empty, javascript:, and in-page fragments (`#`, `#top`, `#content`, `#list`). Keep `#/…` routes. */
function shouldSkipCatalogHref(rawHref: string, resolvedHref?: string): boolean {
  const raw = (rawHref || '').trim()
  if (!raw) return true
  if (/^javascript:/i.test(raw)) return true

  if (raw.startsWith('#')) return !isPathLikeHash(raw)

  try {
    const u = new URL(resolvedHref || raw)
    if (isPathLikeHash(u.hash)) return false
    const path = u.pathname.replace(/\/+$/, '') || '/'
    if (u.hash && !isPathLikeHash(u.hash) && path === '/') return true
  } catch {
    const i = raw.indexOf('#')
    if (i >= 0) return !isPathLikeHash(raw.slice(i))
  }
  return false
}

function sameDomain(a: string, b: string): boolean {
  try {
    const target = new URL(a)
    const page = new URL(b)
    if (target.hostname !== page.hostname) return false
    // 协议也要比：只认 http/https，且 https 页不跟降级到 http 的链接。
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false
    if (page.protocol === 'https:' && target.protocol !== 'https:') return false
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// title extraction
// ---------------------------------------------------------------------------

const SITE_SUFFIX_RE = /[-_|—]\s*[^-\s|_—]{2,30}\s*$/

/**
 * 站点声明的书名 / 简介。章节页的 `<title>` 和 h1 往往是章名，
 * 这几个 meta 才是书页信息（`og:novel:*` 是国内小说站的通行写法）。
 */
const BOOK_TITLE_META = [
  'meta[property="og:novel:book_name"]',
  'meta[name="og:novel:book_name"]',
  'meta[property="og:book:title"]',
  'meta[property="og:novel:title"]',
  'meta[name="book_name"]',
  'meta[name="bookName"]',
]

const BOOK_TITLE_SELECTORS = [
  '#info h1',
  '.book-info h1',
  '.bookinfo h1',
  '.book-detail h1',
  'h1.book-name',
  'h1.bookname',
  '#bookName',
  '#bookname',
]

const BOOK_AUTHOR_SELECTORS = [
  '#info .author',
  '.book-info .author',
  '.bookinfo .author',
  '.book-detail .author',
  '.author',
  '#author',
]

const BOOK_COVER_SELECTORS = [
  '#fmimg img',
  '.book-cover img',
  '.book-cover-image img',
  '.cover img',
  '#cover img',
  'img.book-cover',
  '.bookinfo img',
  '.book-info img',
]

/** 明确的「简介」容器：章节页上也常见，不会和章首正文混淆。 */
const BOOK_INTRO_STRONG_SELECTORS = [
  '#intro',
  '#bookIntro',
  '#bookintro',
  '#book-intro',
  '#bookSummary',
  '#booksummary',
  '.book-intro',
  '.bookintro',
  '.book-intro-content',
  '.bookdesc',
  '.book-desc',
  '.book-description',
  '.intro',
]

/** 泛用容器只在书页上用：章节页的 `.summary` / `.description` 可能是别的模块。 */
const BOOK_INTRO_WEAK_SELECTORS = [
  '#description',
  '.description',
  '.summary',
  '.book-summary',
  '.book-summary-content',
  '.content-intro',
]

const MAX_INTRO_CHARS = 800

function metaContent(doc: Document, selectors: string[]): string {
  for (const selector of selectors) {
    const el = querySafe(doc, selector)
    const text = (el?.getAttribute('content') ?? '').replace(/\s+/g, ' ').trim()
    if (text) return text
  }
  return ''
}

function stripBookMarks(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/^[《【\[]\s*/, '').replace(/\s*[》】\]]$/, '').trim()
}

function isHiddenElement(el: Element): boolean {
  if (el.closest('[hidden], [aria-hidden="true"]')) return true
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = (node as HTMLElement).style
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return true
  }
  return false
}

function firstSelectorText(doc: Document, selectors: string[], min = 2, max = 120): string {
  for (const selector of selectors) {
    const el = querySafe(doc, selector)
    if (!el || isHiddenElement(el)) continue
    const text = stripBookMarks(visibleText(el))
    if (text.length >= min && text.length <= max) return text
  }
  return ''
}

function extractBookTitle(doc: Document): string {
  // 站点声明的书名比 og:title / h1 可靠：章节页的 h1 是章名。
  const novel = metaContent(doc, BOOK_TITLE_META)
  if (novel) return stripBookMarks(novel)
  const container = firstSelectorText(doc, BOOK_TITLE_SELECTORS, 2, 80)
  if (container) return container
  // og:title
  const og = doc.querySelector('meta[property="og:title"]')
  if (og) return og.getAttribute('content')?.replace(SITE_SUFFIX_RE, '').trim() || ''
  // h1
  const h1 = doc.querySelector('h1')
  if (h1 && visibleText(h1).length >= 2) return visibleText(h1).replace(SITE_SUFFIX_RE, '').trim()
  // <title>
  return (doc.title || '').replace(SITE_SUFFIX_RE, '').trim()
}

function extractAuthor(doc: Document): string {
  const og = doc.querySelector('meta[property="og:novel:author"]')
  if (og) return og.getAttribute('content')?.trim() || ''
  const el = doc.querySelector('.author, .bookinfo a[href*="author"], .info .author')
  return el ? visibleText(el) : ''
}

function ruleSelector(value?: string): string | undefined {
  const s = (value ?? '').trim()
  return s || undefined
}

function querySafe(doc: Document, selector: string): Element | null {
  try {
    return doc.querySelector(selector)
  } catch {
    return null
  }
}

function textFromRuleSelector(doc: Document, selector?: string): string {
  const sel = ruleSelector(selector)
  if (!sel) return ''
  const el = querySafe(doc, sel)
  return el ? visibleText(el) : ''
}

function bookTitleWithRule(doc: Document, rule?: SiteRule): string {
  return textFromRuleSelector(doc, rule?.title) || extractBookTitle(doc)
}

function authorWithRule(doc: Document, rule?: SiteRule): string {
  return textFromRuleSelector(doc, rule?.author) || extractAuthor(doc)
}

// ---------------------------------------------------------------------------
// book identity：书名 / 作者 / 封面 / 简介
// ---------------------------------------------------------------------------

/** 这一页的书写信息。网页书架按它建卡片，字段口径和书库一致。 */
export interface BookIdentity {
  title: string
  author: string
  coverUrl?: string
  description: string
}

export interface BookIdentityOptions {
  /** 页面被识别成正文页时的章节标题：书名不能取它。 */
  chapterTitle?: string
  /** 缺省按正文页处理：不用泛用简介容器，避免把正文当简介。 */
  pageKind?: 'catalog' | 'chapter'
}

/** 章名特征：`第12章`、`第 12 章`、`001 背叛`、`chapter 5`、`楔子 / 番外`。 */
const CHAPTER_TITLE_SPACED_RE = /第\s*[0-9一二三四五六七八九十百千万零〇两壹贰叁肆伍陆柒捌玖拾佰仟]+\s*[章节卷回部集话回]/
export function looksLikeChapterTitle(text: string): boolean {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!value) return false
  return CHAPTER_TITLE_SPACED_RE.test(value) || CHAPTER_RE.test(value) || SEQ_RE.test(value)
}

/** 章节标题里真正是章名的那一段：`第 2 章 起风 - 万古神帝` 只取前一段。 */
function chapterTitleCore(chapterTitle: string): string {
  const value = (chapterTitle ?? '').replace(/\s+/g, ' ').trim()
  if (!value) return ''
  if (looksLikeChapterTitle(value) && !/[-–—_|｜]/.test(value)) return value
  const segments = value.split(/\s*[-–—_|｜]\s*/).map((segment) => segment.trim()).filter(Boolean)
  return segments.find((segment) => looksLikeChapterTitle(segment)) ?? ''
}

/** `<title>` 里属于站点名的段落：「某小说网」「笔趣阁」这类。 */
const TITLE_SITE_JUNK_RE = /(?:小说网|小说阅读|阅读网|文学网|书城|笔趣|顶点|新笔趣|全文阅读|无弹窗|手机版)/i
/** 判重前先从段尾剥掉的目录/站点后缀。 */
const TITLE_TAIL_JUNK_RE = /(?:最新章节列表|最新章节|章节目录|目录|全文阅读|无弹窗|免费阅读|在线阅读|txt下载|小说)+$/i
/** 目录 / 导航链接文字里的词，不是书名。 */
const BOOK_LINK_JUNK_RE = /^(?:加入书架|加书架|书架|目录|章节目录|作品目录|返回目录|回目录|返回书目|全部章节|查看目录|章节列表|最新章节|书页|返回书页|首页|上一章|下一章|上一页|下一页|投推荐票|投月票|推荐本书|下载本书|手机阅读|电脑阅读|开始阅读|继续阅读|TOC|Chapter List)$/i

function usableBookTitle(candidate: string | undefined | null, chapterTitle: string): string {
  const text = stripBookMarks((candidate ?? '').replace(/\s+/g, ' '))
  if (text.length < 2 || text.length > 80) return ''
  if (looksLikeChapterTitle(text)) return ''
  const chapter = chapterTitleCore(chapterTitle)
  if (chapter && (chapter.includes(text) || text.includes(chapter))) return ''
  return text
}

/** 从 `<title>` 里挑书名：丢掉章名、站点名和「目录」这类后缀。 */
function bookTitleFromDocumentTitle(rawTitle: string, pageUrl: string, chapterTitle: string): string {
  const raw = (rawTitle ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  let host = ''
  try { host = new URL(pageUrl).hostname.replace(/^www\./i, '') } catch { host = '' }
  const hostLabel = host.split('.')[0] ?? ''
  const segments = raw.split(/\s*[-–—_|｜]\s*/).map((segment) => segment.trim()).filter(Boolean)
  for (const segment of segments) {
    const trimmed = segment.replace(TITLE_TAIL_JUNK_RE, '').trim()
    const usable = usableBookTitle(trimmed, chapterTitle)
    if (!usable) continue
    if (TITLE_SITE_JUNK_RE.test(usable)) continue
    if (host && usable.toLowerCase().includes(host.toLowerCase())) continue
    if (hostLabel && usable.toLowerCase() === hostLabel.toLowerCase()) continue
    return usable
  }
  return ''
}

/** 章节页面包屑里指回目录页的那个链接，文字通常就是书名。 */
function bookTitleFromCatalogLink(doc: Document, pageUrl: string): string {
  const catalogUrl = findCatalogLink(doc, pageUrl)
  if (!catalogUrl) return ''
  const key = catalogSeenKey(catalogUrl)
  for (const anchor of [...doc.querySelectorAll('a[href]')] as HTMLAnchorElement[]) {
    const href = resolveCatalogHref((anchor.getAttribute('href') || '').trim(), pageUrl, anchor.href)
    if (catalogSeenKey(href) !== key) continue
    const text = stripBookMarks(visibleText(anchor))
    if (text.length < 2 || text.length > 60) continue
    if (BOOK_LINK_JUNK_RE.test(text) || looksLikeChapterTitle(text)) continue
    return text
  }
  return ''
}

/**
 * 找不到「目录」链接时，退一步看页面里指向上级路径的链接：
 * `/book/123/456.html` 上的 `/book/123/` 通常就挂着书名。
 */
function bookTitleFromParentLink(doc: Document, pageUrl: string): string {
  let target: URL
  try { target = new URL(pageUrl) } catch { return '' }
  const targetPath = target.pathname.replace(/\/+$/, '') || '/'
  if (targetPath === '/') return ''
  let best: { depth: number; title: string } | null = null
  for (const anchor of [...doc.querySelectorAll('a[href]')] as HTMLAnchorElement[]) {
    let href: URL
    try { href = new URL(anchor.getAttribute('href') || '', pageUrl) } catch { continue }
    if (href.origin !== target.origin) continue
    const path = href.pathname.replace(/\/+$/, '') || '/'
    if (path === '/' || path === targetPath) continue
    if (!targetPath.startsWith(`${path}/`) && !targetPath.startsWith(`${path}.`)) continue
    const text = stripBookMarks(visibleText(anchor))
    if (text.length < 2 || text.length > 60) continue
    if (BOOK_LINK_JUNK_RE.test(text) || looksLikeChapterTitle(text) || TITLE_SITE_JUNK_RE.test(text)) continue
    const depth = path.split('/').length
    if (!best || depth > best.depth) best = { depth, title: text }
  }
  return best?.title ?? ''
}

const INTRO_LABEL_RE = /^\s*(?:内容简介|作品简介|书籍简介|小说简介|内容介绍|故事简介|作品介绍|简介|文案)\s*[:：]\s*/
const INTRO_AUTHOR_LINE_RE = /^\s*(?:作者|小说作者)\s*[:：]\s*[^\s]{1,20}\s+/
const INTRO_META_JUNK_RE = /(?:最新章节|章节目录|无弹窗|全文阅读|免费阅读|请收藏|首发域名)/

function cleanIntro(text: string): string {
  return text
    .replace(INTRO_LABEL_RE, '')
    .replace(INTRO_AUTHOR_LINE_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function bookDescription(doc: Document, pageKind: 'catalog' | 'chapter'): string {
  const selectors = pageKind === 'catalog'
    ? [...BOOK_INTRO_STRONG_SELECTORS, ...BOOK_INTRO_WEAK_SELECTORS]
    : BOOK_INTRO_STRONG_SELECTORS
  for (const selector of selectors) {
    const el = querySafe(doc, selector)
    if (!el || isHiddenElement(el)) continue
    const text = cleanIntro(bodyText(el))
    if (text.length >= 20) return text.slice(0, MAX_INTRO_CHARS)
  }
  if (pageKind !== 'catalog') return ''
  const meta = cleanIntro(metaContent(doc, [
    'meta[property="og:description"]',
    'meta[name="description"]',
    'meta[name="Description"]',
  ]))
  // 站点会把「本站提供 xx 小说全文阅读」这类说明写进 meta，长度够也不是简介。
  if (meta.length >= 20 && !INTRO_META_JUNK_RE.test(meta)) return meta.slice(0, MAX_INTRO_CHARS)
  return ''
}

function bookCoverUrl(doc: Document, pageUrl: string): string | undefined {
  const meta = metaContent(doc, [
    'meta[property="og:image"]',
    'meta[name="og:image"]',
    'meta[property="twitter:image"]',
    'meta[name="twitter:image"]',
  ])
  let raw = meta
  if (!raw) {
    for (const selector of BOOK_COVER_SELECTORS) {
      const img = querySafe(doc, selector)
      if (!img || isHiddenElement(img)) continue
      raw = img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-original') || ''
      if (raw.trim()) break
    }
  }
  if (!raw.trim()) return undefined
  try {
    const url = new URL(raw.trim(), pageUrl)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

function bookAuthor(doc: Document, rule?: SiteRule): string {
  const author = textFromRuleSelector(doc, rule?.author)
    || metaContent(doc, ['meta[property="og:novel:author"]', 'meta[name="og:novel:author"]'])
    || firstSelectorText(doc, BOOK_AUTHOR_SELECTORS, 1, 60)
  return stripBookMarks(author.replace(/^\s*(?:作者|小说作者|作\s*者)\s*[:：]\s*/, ''))
}

function bookIdentityFromDoc(doc: Document, pageUrl: string, rule?: SiteRule, options: BookIdentityOptions = {}): BookIdentity {
  const chapterTitle = (options.chapterTitle ?? '').replace(/\s+/g, ' ').trim()
  const pageKind = options.pageKind ?? 'chapter'
  const titleCandidates = [
    textFromRuleSelector(doc, rule?.title),
    metaContent(doc, BOOK_TITLE_META),
    firstSelectorText(doc, BOOK_TITLE_SELECTORS, 2, 80),
    bookTitleFromCatalogLink(doc, pageUrl),
    bookTitleFromParentLink(doc, pageUrl),
    bookTitleFromDocumentTitle(doc.title, pageUrl, chapterTitle),
    extractBookTitle(doc),
  ]
  let title = ''
  for (const candidate of titleCandidates) {
    title = usableBookTitle(candidate, chapterTitle)
    if (title) break
  }
  return {
    title,
    author: bookAuthor(doc, rule),
    coverUrl: bookCoverUrl(doc, pageUrl),
    description: bookDescription(doc, pageKind),
  }
}

/** 取这一页的书写信息。章节页不会把章名当书名，简介只认明确的简介容器。 */
export function extractBookIdentity(
  html: string,
  pageUrl: string,
  rule?: SiteRule,
  options: BookIdentityOptions = {},
): BookIdentity {
  const doc = new JSDOM(html, { url: pageUrl }).window.document
  return bookIdentityFromDoc(doc, pageUrl, rule, options)
}

interface CatalogHit {
  bookTitle: string
  author: string
  coverUrl?: string
  chapters: CatalogChapter[]
}

function tryCatalogFromRule(doc: Document, pageUrl: string, rule?: SiteRule, tail = false): CatalogHit | null {
  const sel = ruleSelector(rule?.catalog)
  if (!sel) return null
  const container = querySafe(doc, sel)
  if (!container) return null
  let anchors: HTMLAnchorElement[] = []
  try {
    anchors = [...container.querySelectorAll('a[href]')] as HTMLAnchorElement[]
  } catch {
    return null
  }
  const seen = new Set<string>()
  const chapters: CatalogChapter[] = []
  let index = 0
  for (const a of anchors) {
    const rawHref = (a.getAttribute('href') || '').trim()
    if (shouldSkipCatalogHref(rawHref, a.href)) continue
    if (!sameDomain(a.href, pageUrl)) continue
    const text = visibleText(a)
    if (text.length < 1 || text.length > 100 || isPager(rawHref, text)) continue
    const url = resolveCatalogHref(rawHref, pageUrl, a.href)
    const href = catalogSeenKey(url)
    if (seen.has(href)) continue
    seen.add(href)
    index++
    chapters.push({ title: text, url, index })
  }
  if (chapters.length < (tail ? 1 : 2)) return null
  return {
    bookTitle: bookTitleWithRule(doc, rule),
    author: authorWithRule(doc, rule),
    chapters,
  }
}

function tryBodyFromRule(doc: Document, rule?: SiteRule): string | null {
  const sel = ruleSelector(rule?.body)
  if (!sel) return null
  const el = querySafe(doc, sel)
  if (!el) return null
  // A site rule may intentionally point at a text/plain script carrying the chapter.
  const text = cleanBodyText(el.tagName === 'SCRIPT' ? visibleText(el) : bodyText(el))
  if (effectiveLength(text) >= 80) return text
  return null
}

// ---------------------------------------------------------------------------
// catalog detection
// ---------------------------------------------------------------------------

const CHAPTER_RE =
  /第[0-9一二三四五六七八九十百千万零〇两壹贰叁肆伍陆柒捌玖拾佰仟]+[章节卷回部集]|chapter\s*\d+|^(?:楔子|序章|序言|前言|引子|尾声|终章|后记|番外)/i
// 「001 背叛」「002重获新生」「3179」都算章名：数字后可以没有分隔符，也可以直接跟正文。
const SEQ_RE = /^\s*\d{1,5}\s*(?:[.、:：\s]|$|[\u4e00-\u9fff“”"「」])/u

function isChapterLink(a: HTMLAnchorElement): boolean {
  const text = visibleText(a)
  if (text.length < 2 || text.length > 100) return false
  return CHAPTER_RE.test(text) || SEQ_RE.test(text)
}

function tryCatalogFromDoc(doc: Document, pageUrl: string, tail = false): CatalogHit | null {
  const allLinks = [...doc.querySelectorAll('a[href]')] as HTMLAnchorElement[]
  // Group by parent container
  const containers = new Map<Element, HTMLAnchorElement[]>()
  for (const a of allLinks) {
    const rawHref = (a.getAttribute('href') || '').trim()
    if (shouldSkipCatalogHref(rawHref, a.href)) continue
    if (!sameDomain(a.href, pageUrl)) continue
    if (!isChapterLink(a) || isPager(rawHref, visibleText(a))) continue
    const parent = a.parentElement || doc.body
    // Walk up past DD/LI/TR to find the common container (e.g. DL/UL/TABLE)
    let key: Element = parent
    while (/^(DD|LI|TR|DT)$/i.test(key.tagName) && key.parentElement) {
      key = key.parentElement
    }
    const arr = containers.get(key) || []
    arr.push(a)
    containers.set(key, arr)
  }

  let best: { container: Element; links: HTMLAnchorElement[] } | null = null
  for (const [container, links] of containers) {
    // 短篇 / 试读站的目录只有几章：门槛放到 2，靠下面的「像不像目录」兜住误判
    if (links.length < (tail ? 1 : 2)) continue
    if (!best || links.length > best.links.length) {
      best = { container, links }
    }
  }
  if (!best) return null

  // Biquge 类站点常把「最新章节」块和正文卷放在同一个 <dl> 里：
  // 前者是倒序的少量重复链接，后者才是完整目录。按 DT 分节后，
  // 与主节大量重叠的小节只补主节没有的新链接，且按「最新在前」倒序放回末尾。
  const urlOf = (a: HTMLAnchorElement): string =>
    resolveCatalogHref((a.getAttribute('href') || '').trim(), pageUrl, a.href)
  const keyOf = (a: HTMLAnchorElement): string => catalogSeenKey(urlOf(a))

  const sections = new Map<Element, HTMLAnchorElement[]>()
  for (const a of best.links) {
    let heading: Element | null = null
    if (/^DL$/i.test(best.container.tagName)) {
      const item = a.closest('dd, dt')
      heading = item && item.parentElement === best.container ? item : null
      while (heading && !/^DT$/i.test(heading.tagName)) heading = heading.previousElementSibling
    }
    const key = heading || best.container
    const arr = sections.get(key) || []
    arr.push(a)
    sections.set(key, arr)
  }

  const sectionKeys = new Map<Element, Set<string>>()
  for (const [section, links] of sections) sectionKeys.set(section, new Set(links.map(keyOf)))
  const main = [...sections.entries()].reduce((a, b) => (b[1].length > a[1].length ? b : a))
  const mainKeys = sectionKeys.get(main[0])!

  const seen = new Set<string>()
  const chapters: CatalogChapter[] = []
  let index = 0
  const push = (a: HTMLAnchorElement): void => {
    const url = urlOf(a)
    const key = catalogSeenKey(url)
    if (seen.has(key)) return
    seen.add(key)
    index++
    chapters.push({ title: visibleText(a), url, index })
  }

  const duplicateSections: HTMLAnchorElement[][] = []
  for (const [section, links] of sections) {
    if (section === main[0]) {
      for (const a of links) push(a)
      continue
    }
    const keys = sectionKeys.get(section)!
    let overlap = 0
    for (const key of keys) if (mainKeys.has(key)) overlap++
    if (keys.size > 0 && overlap / keys.size >= 0.5) duplicateSections.push(links)
    else for (const a of links) push(a)
  }
  for (const links of duplicateSections) for (const a of [...links].reverse()) push(a)

  if (chapters.length < (tail ? 1 : 2)) return null

  // 章节多的容器已经足够可信；只有短目录才要求它「长得像目录」，
  // 否则章节页侧栏的「最新更新 / 推荐阅读」散链会被当成整本书的目录。
  if (chapters.length > 1 && chapters.length < 5) {
    if (chapterTitleRatio(chapters) < 0.6) return null
    if (siblingPathRatio(chapters.map((c) => c.url)) < 0.6) return null
  }

  return {
    bookTitle: extractBookTitle(doc),
    author: extractAuthor(doc),
    chapters,
  }
}

/** 章节标题的常见写法：给「短目录」判定用，避免把侧栏推荐当目录。 */
const CHAPTER_TITLE_HINT_RE =
  /^\s*(?:第\s*[0-9一二三四五六七八九十百千万零〇两]+\s*[章节回]|正文|楔子|序章|序言|前言|番外|外传|后记|尾声|终章|\d{1,4}\s*[.、:：)）]?\s*\S)/

function chapterTitleRatio(chapters: Array<{ title: string }>): number {
  if (chapters.length === 0) return 0
  const hits = chapters.filter((c) => CHAPTER_TITLE_HINT_RE.test(c.title)).length
  return hits / chapters.length
}

/** 同一目录下的兄弟链接占比：目录页的链接地址几乎都长在同一个父路径下。 */
function siblingPathRatio(urls: string[]): number {
  if (urls.length < 2) return 0
  const parentOf = (u: string): string => {
    try {
      const parsed = new URL(u)
      // hash 路由的目录页（#/book/65/1.html）父路径在 hash 里，不能只看 pathname
      const path = `${parsed.pathname}${parsed.hash}`
      return path.slice(0, path.lastIndexOf('/'))
    } catch {
      return ''
    }
  }
  const counts = new Map<string, number>()
  for (const u of urls) {
    const key = parentOf(u)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  let max = 0
  for (const n of counts.values()) if (n > max) max = n
  return max / urls.length
}

// ---------------------------------------------------------------------------
// catalog link discovery (from chapter page)
// ---------------------------------------------------------------------------

function findCatalogLink(doc: Document, pageUrl: string): string | null {
  const catalogTexts = [
    '目录',
    '章节列表',
    '返回目录',
    '回目录',
    '返回书页',
    '书页',
    '查看所有章节',
    '所有章节',
    'TOC',
    'Chapter List',
  ]
  const anchors = [...doc.querySelectorAll('a[href]')] as HTMLAnchorElement[]
  for (const a of anchors) {
    const text = visibleText(a)
    const rawHref = (a.getAttribute('href') || '').trim()
    if (shouldSkipCatalogHref(rawHref, a.href)) continue
    if (catalogTexts.some((t) => text.includes(t)) && sameDomain(a.href, pageUrl)) {
      return resolveCatalogHref(rawHref, pageUrl, a.href)
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// body extraction
// ---------------------------------------------------------------------------

const BODY_SELECTORS = [
  '#content',
  '#chaptercontent',
  '#booktext',
  '#BookText',
  '#readbook',
  '#partContent',
  '#novel_content',
  '#article_content',
  '#text_area',
  '.content',
  '.chapter-content',
  '.read-content',
  '.bookcontent',
  '.novelcontent',
  '.articlecontent',
  'article',
]

const AD_PARAGRAPHS = [
  /^(?:最新网址|最新地址|本站网址|本书地址|小说最新地址).{0,100}(?:https?:\/\/|www\.|\.(?:com|net|cn|cc|org)|请收藏|搜索)/i,
  /^(?:请|记得)(?:先)?(?:收藏|关注)(?:本站|本书|本网站|我们的)?(?:网址|地址|域名|微信公众号|公众号|QQ群).{0,100}$/,
  /^(?:广告|推广|友情提示)[:：]\s*.{5,120}(?:点击|下载|关注|访问|网址|公众号|扫码|注册)/,
  // 站点声明：正文没删干净时每章末尾都挂着，阅读时极其扎眼
  /^(?:本书|本站|本网站)?[^\n]{0,30}(?:所有小说|所有章节|本站内容|本书内容)[^\n]{0,20}(?:转载|网友上传|来自互联网|收集整理|仅供)[^\n]{0,90}$/,
  /^[^\n]{0,40}(?:均为网友上传|由网友上传|仅为宣传本书|只为大家能|请支持正版|如有侵权请)[^\n]{0,70}$/,
  // 「一秒记住【笔趣阁】biquge365.net，更新快，无弹窗！」这类章首站名水印
  /^一秒记住[^\n]{0,80}$/,
  /^[^\n]{0,20}(?:记住|收藏)(?:本书|本站|本网站)[^\n]{0,80}(?:更新快|无弹窗|不迷路|请记住|域名|网址)[^\n]{0,40}$/,
]

/** 章内导航噪音：整段就是站点按钮或提示时删掉，正文段落不受影响。 */
const NAV_PARAGRAPHS = [
  /^(?:上一[章节回]|下一[章节回]|返回目录|回目录|章节目录|目录|书页|加入书架|加入书签|投推荐票|投月票|推荐本书|手机阅读|电脑阅读|字体大小|背景颜色|护眼模式|自动滚屏|本章未完|未完待续|点击下一页|翻页|下载本书)(?:\s*[（(【\[].{0,40}[）)】\]])?$/,
  /^(?:本站|小说网|顶点小说|笔趣|全文阅读|无弹窗|免费阅读|请记住本书首发域名)[^\n]{0,60}(?:https?:\/\/|www\.|\.[a-z]{2,6}\b|收藏|域名|地址)/i,
  /^(?:相关推荐|推荐阅读|猜你喜欢|热门推荐|其它作品|作者其他作品|喜欢本站|友情链接|精彩推荐)[:：]?$/,
  /^(?:章节错误|内容有误|举报本章|报错|意见反馈|商务合作|广告投放)[:：]?\s*.{0,40}$/,
  // 章节页的分页标记：「第190章 先生早晨(第1/2页)」整段只是标题+页码时删掉
  /^[^\n]{0,60}[（(]\s*第\s*\d+\s*\/\s*\d+\s*页\s*[）)]$/,
  // 站点把面包屑和正文粘成一段：「笔趣阁 > 书名\n加入书架 手机阅读」。
  // 只在整段很短时生效（isNoise 已限 160 字），长段落里的同样字样是真正文。
  /^[\s\S]{0,40}>[\s\S]{0,40}$/,
  // 字号 / 护眼 / 关灯这类排版控件被当成段落：「字体：\n大\n中\n小\n护眼\n关灯」。
  /^(?:字体|字号|背景)[:：]?[\s\S]{0,60}$/,
]

/** 完全相同的长段落只留一次：站点把正文连发两遍时清掉重复。 */
const REPEAT_PARAGRAPH_MIN_LENGTH = 12

/**
 * 分段页残句：「(第1/3页),点击下一页继续阅读」「（本章未完，请翻页）」。
 *
 * 站点常把这类字样粘在正文中间，整段删会带走剧情，所以只在句内切掉；
 * 连同紧邻的括号 / 逗号一起吃掉，避免留下半个标点。
 */
const PAGER_FRAGMENT_RES: RegExp[] = [
  /[（(【\[]?\s*第\s*\d+\s*\/\s*\d+\s*页\s*[）)】\]]?[，,、]?\s*(?:点击|按|点)?\s*(?:下一页|下页|继续阅读)[。！!]?/g,
  /[（(【\[]?\s*(?:本章未完|未完待续)[，,]?\s*(?:请翻页|点击下一页|下一页继续阅读)[）)】\]]?[。！!]?/g,
]
const BODY_CLEAN_LINE_LIMIT = 200
const BODY_CLEAN_MAX_LINES = 20

/** 站点规则里的正文噪音正则：每行一条，非法行与超限行忽略，不抛错。 */
function parseBodyCleanPatterns(value: string | undefined): RegExp[] {
  if (typeof value !== 'string' || !value.trim()) return []
  const patterns: RegExp[] = []
  for (const line of value.split('\n')) {
    const text = line.trim()
    if (!text || text.length > BODY_CLEAN_LINE_LIMIT) continue
    if (isSafeUserRegex(text)) patterns.push(new RegExp(text, 'i')) /* 非法/危险正则只忽略这一行 */
    if (patterns.length >= BODY_CLEAN_MAX_LINES) break
  }
  return patterns
}

/** 章内噪音与重复段清理：噪音删太多时整体放弃，避免把正文一起删掉。 */
function cleanAdParagraphs(raw: string, rule?: SiteRule): string {
  const extra = parseBodyCleanPatterns(rule?.bodyCleanPatterns)
  const isNoise = (text: string): boolean => {
    if (!text) return false
    if (text.length <= 160 && [...AD_PARAGRAPHS, ...NAV_PARAGRAPHS].some((pattern) => pattern.test(text))) return true
    // 纵深防御：用户正则只测短段落（噪音行通常很短），超长段不喂给不可信正则
    return text.length <= 2000 && extra.length > 0 && extra.some((pattern) => pattern.test(text))
  }

  const paragraphs = raw.split(/\n{2,}/)
  let noiseRemoved = 0
  const noiseKept = paragraphs.filter((paragraph) => {
    const text = paragraph.trim()
    if (!text || !isNoise(text)) return true
    noiseRemoved++
    return false
  })

  let base = raw
  if (noiseRemoved) {
    const candidate = noiseKept.join('\n\n').trim()
    const rawLength = effectiveLength(raw)
    const candidateLength = effectiveLength(candidate)
    if (candidateLength >= 80 && candidateLength >= rawLength * 0.7) base = candidate
  }

  // 站点把同一段正文连发两遍时只留一次；去重可靠，不参与上面的回退判定。
  const seen = new Set<string>()
  const deduped = base.split(/\n{2,}/).filter((paragraph) => {
    const text = paragraph.trim()
    if (!text || text.length < REPEAT_PARAGRAPH_MIN_LENGTH) return true
    if (seen.has(text)) return false
    seen.add(text)
    return true
  })
  const dedupedChanged = deduped.length !== paragraphs.length && deduped.length !== base.split(/\n{2,}/).length
  const joined = dedupedChanged ? deduped.join('\n\n').trim() : base
  // 分段页残句：只在句内切除，删完还剩正文才算数。
  const stripped = joined.split(/\n{2,}/)
    .map((paragraph) => PAGER_FRAGMENT_RES.reduce((text, re) => text.replace(re, ''), paragraph))
    .map((paragraph) => paragraph.replace(/\s{2,}/g, ' ').trim())
    .filter((paragraph) => paragraph.length > 0)
    .join('\n\n')
  if (stripped && effectiveLength(stripped) >= 80 && stripped !== joined) return stripped
  if (!dedupedChanged) return base
  return effectiveLength(joined) >= 80 ? joined : base
}

/** 文本从哪来的：正文容器里的截断章文才能用弱档付费词。 */
type BodySource = 'container' | 'fallback' | 'none'

function tryExtractBody(doc: Document): {
  body: string
  ok: boolean
  partialText: string
  source: BodySource
  /** 抽到的候选是乱码 / 字形替换：调用方据此报 BodyGarbled 而不是 BodyEmpty。 */
  garbled: boolean
} {
  // 1. Common selectors
  for (const sel of BODY_SELECTORS) {
    const el = doc.querySelector(sel)
    if (!el) continue
    const text = cleanBodyText(bodyText(el))
    const garbled = looksGarbled(text)
    if (effectiveLength(text) >= 80 && !garbled) return { body: text, ok: true, partialText: text, source: 'container', garbled: false }
    if (text.length > 0) return { body: '', ok: false, partialText: text, source: 'container', garbled }
  }

  // 2. Readability
  try {
    const article = new Readability(doc).parse()
    if (article && article.textContent) {
      const articleDoc = doc.createElement('div')
      articleDoc.innerHTML = article.content ?? ''
      const text = cleanBodyText(bodyText(articleDoc))
      const garbled = looksGarbled(text)
      if (effectiveLength(text) >= 80 && !garbled) return { body: text, ok: true, partialText: text, source: 'fallback', garbled: false }
      if (text.length > 0) return { body: '', ok: false, partialText: text, source: 'fallback', garbled }
    }
  } catch { /* skip */ }

  // 3. Largest text block
  const blocks = doc.querySelectorAll('div, section, article')
  let best: { el: Element; len: number } | null = null
  let sawGarbledBlock = false
  for (const el of blocks) {
    if (linkDensity(el) > 0.35) continue
    const text = bodyText(el)
    // 乱码块不能当候选：它的尺寸通常更大，选它等于把乱码写进书库
    if (looksGarbled(text)) {
      if (effectiveLength(text) >= 80) sawGarbledBlock = true
      continue
    }
    const len = effectiveLength(text)
    if (len >= 80 && (!best || len > best.len)) {
      best = { el, len }
    }
  }
  if (best) {
    const text = cleanBodyText(bodyText(best.el))
    return { body: text, ok: true, partialText: text, source: 'fallback', garbled: false }
  }

  return { body: '', ok: false, partialText: '', source: 'none', garbled: sawGarbledBlock }
}

function isLoginWall(doc: Document, bodyText: string): boolean {
  const indicators = ['请登录', '登录后阅读', '需要登录']
  const title = doc.title || ''
  // Check body text
  if (bodyText.length < 200 && indicators.some((w) => bodyText.includes(w))) return true
  // Check title: 站点页头常把「登录」两个字挂进 title，只算登录页那几种写法
  if (bodyText.length < 200 && /(请登录|用户登录|登录本站|login)/i.test(title)) return true
  // Check full page text for login indicators when body is empty
  if (bodyText.length === 0) {
    const pageText = visibleText(doc.body)
    if (indicators.some((w) => pageText.includes(w))) return true
  }
  return false
}

// 付费墙的判据只有「话术」是不够的：站点页头页脚常带 VIP/会员入口。
// 因此额外要求正文很短——真章不会只剩个开头。
const PAYWALL_MAX_EFFECTIVE = 800
/** 明确的解锁话术：出现即说明这一章没打算白给。 */
const PAYWALL_STRONG = [
  '购买本章',
  '本章需要付费',
  '本章需付费',
  '付费解锁',
  '订阅后可读',
  '订阅后阅读',
  '请输入订阅密码',
  '解锁本章',
  '解锁后续',
  '打赏解锁',
  '本章试读',
  '剩余章节需',
]
/** 页头页脚常见入口文案：单独出现不足以证明这一章对你关闭。 */
const PAYWALL_AMBIGUOUS = ['付费阅读', '付费章节', 'VIP章节', '会员后可读']

function hitsPaywall(text: string, words: string[]): boolean {
  return words.some((w) => text.includes(w))
}

function isPaywall(doc: Document, bodyText: string, fromContainer: boolean): boolean {
  if (effectiveLength(bodyText) > PAYWALL_MAX_EFFECTIVE) return false
  const title = doc.title || ''
  const pageText = bodyText.length > 0 ? '' : doc.body ? visibleText(doc.body) : ''
  const haystack = `${title} ${bodyText}${pageText}`
  if (hitsPaywall(haystack, PAYWALL_STRONG)) return true
  // 弱档词站点到处都写：只有从正文容器截到一段被拦下的章文时，它才说明这一章对你关闭
  return fromContainer && hitsPaywall(bodyText, PAYWALL_AMBIGUOUS)
}

/**
 * 验证页标题。后两条是 Cloudflare / Turnstile 的挑战页标题：站点先回一页「请稍候…」，
 * 脚本跑完才对，下载层若把这份骨架当正文就会记成 UnknownPage。
 * 只按标题认是安全的——真内容页不会用「请稍候…」当章节标题。
 */
const INTERCEPT_TITLE = [
  '安全验证',
  '人机验证',
  'Access Denied',
  'Just a moment',
  'Attention Required',
  '请稍候',
  'Checking your browser',
  'Verifying you are human',
]
const INTERCEPT_TEXT = [
  '请完成人机验证',
  '检测到异常访问',
  '点击按钮继续',
  'Cloudflare',
  'Access Denied',
  '正在进行安全验证',
  '正在验证您是否是真人',
  '验证您不是自动程序',
]

/**
 * 正文长到这个程度就当真：页面里再冒出拦截话术，也只是站点脚本 / 页脚的噪音。
 * 真正的验证页没有正文，长度天然上不去。
 */
const INTERCEPT_TRUST_MIN_EFFECTIVE = 400

function isInterceptedPage(doc: Document, body: string): boolean {
  if (isLoginWall(doc, body)) return false
  const title = doc.title || ''
  // 硬信号：标题本身就是验证页标题
  if (INTERCEPT_TITLE.some((w) => title.includes(w))) return true
  // 正文已经抽全：不再根据别处的关键词把这一章判成拦截页
  if (effectiveLength(body) >= INTERCEPT_TRUST_MIN_EFFECTIVE) return false
  // 软信号：只扫跳过 script / style 的页面文本，`<script>var x='Access Denied'` 不算证据
  const pageText = doc.body ? bodyText(doc.body) : ''
  return INTERCEPT_TEXT.some((w) => pageText.includes(w))
}

type WallKind = 'NeedLogin' | 'Paywall' | 'Intercepted'

/** 一处判定，extractPage / extractBody 共用；顺序即优先级。 */
function classifyWall(doc: Document, text: string, fromContainer: boolean): WallKind | null {
  if (isLoginWall(doc, text)) return 'NeedLogin'
  if (isPaywall(doc, text, fromContainer)) return 'Paywall'
  if (isInterceptedPage(doc, text)) return 'Intercepted'
  return null
}

function wallFail(kind: WallKind, pageKind: PageKind): ExtractResult {
  return { ok: false, pageKind, failCode: kind, failMessage: FAIL_CODE_ZH[kind] }
}

interface BodyWallFail {
  body: string
  ok: boolean
  failCode: FailCode
  failMessage: string
  /** 付费墙自动恢复的结论；没有试过时为 undefined。 */
  unlockReason?: string
}

function bodyWallFail(kind: WallKind, unlockReason?: string): BodyWallFail {
  const fail: BodyWallFail = { body: '', ok: false, failCode: kind, failMessage: FAIL_CODE_ZH[kind] }
  if (unlockReason) fail.unlockReason = unlockReason
  return fail
}

interface UnlockMeta {
  unlockedBy: UnlockMethod
  unlockDetail: string
  continuationUrls?: string[]
}

/**
 * 撞付费墙时的第一反应：正文可能已经在页面里，只是被站点挡着。
 * 恢复失败才退回原来的「按墙暂停」，语义与顺序都不变。
 */
function tryUnlockPaywall(
  html: string,
  pageUrl: string,
  rule: SiteRule | undefined,
  visibleBody: string,
  doc?: Document,
  /** 失败时把「为什么没救回来」回填给调用方，进人工提示。 */
  out?: { reason?: string },
): { body: string; meta: UnlockMeta } | null {
  if (!unlockAllowed(rule)) {
    if (out) out.reason = '本站已关闭自动解锁'
    return null
  }
  const attempt = unlockPaywalledBody(html, pageUrl, rule, { visibleBody, doc })
  if (!attempt.ok || !attempt.hit) {
    if (out) out.reason = attempt.reason
    return null
  }
  return {
    body: cleanAdParagraphs(attempt.hit.body, rule),
    meta: {
      unlockedBy: attempt.hit.method,
      unlockDetail: attempt.hit.detail,
      continuationUrls: attempt.hit.continuationUrls,
    },
  }
}

function chapterBootstrap(
  doc: Document,
  rule: SiteRule | undefined,
  pageUrl: string,
  catalogHint?: string,
): ExtractBootstrap {
  const catalogUrl = findCatalogLink(doc, pageUrl)
  return {
    pageKind: 'chapter',
    bookTitle: bookTitleWithRule(doc, rule),
    author: authorWithRule(doc, rule),
    catalogUrl: catalogUrl || catalogHint || undefined,
    chapters: [],
  }
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

interface ExtractResult extends Partial<UnlockMeta> {
  ok: boolean
  pageKind: PageKind
  bootstrap?: ExtractBootstrap
  body?: string
  failCode?: FailCode
  failMessage?: string
}

/**
 * 从当前页 HTML 推断页面类型并提取内容。
 *
 * @param html 当前页 HTML 字符串
 * @param pageUrl 当前页 URL
 * @param catalogHint 若已知目录页 URL，传入以跳过目录发现
 * @param rule 可选站点规则；0 命中 / 非法 CSS / 短正文回退通用路径
 */
export function extractPage(html: string, pageUrl: string, catalogHint?: string, rule?: SiteRule): ExtractResult {
  const dom = new JSDOM(html, { url: pageUrl })
  const doc = dom.window.document

  // 页面整体已经明显是乱码时，优先报告编码问题；否则目录页会被误报成「没有目录」。
  // bodyText 会跳过 script/style，避免把站点脚本里的编码样例当成页面正文。
  const pageText = doc.body ? bodyText(doc.body) : ''
  if (looksGarbled(pageText)) {
    return { ok: false, pageKind: 'unknown', failCode: 'BodyGarbled', failMessage: FAIL_CODE_ZH.BodyGarbled }
  }

  const ruledCatalog = tryCatalogFromRule(doc, pageUrl, rule)
  if (ruledCatalog && ruledCatalog.chapters.length >= 2) {
    return {
      ok: true,
      pageKind: 'catalog',
      bootstrap: {
        pageKind: 'catalog',
        bookTitle: ruledCatalog.bookTitle,
        author: ruledCatalog.author,
        coverUrl: ruledCatalog.coverUrl,
        chapters: ruledCatalog.chapters,
      },
    }
  }

  // Try catalog first
  const catalog = tryCatalogFromDoc(doc, pageUrl)
  if (catalog && catalog.chapters.length >= 5) {
    return {
      ok: true,
      pageKind: 'catalog',
      bootstrap: {
        pageKind: 'catalog',
        bookTitle: bookTitleWithRule(doc, rule) || catalog.bookTitle,
        author: authorWithRule(doc, rule) || catalog.author,
        coverUrl: catalog.coverUrl,
        chapters: catalog.chapters,
      },
    }
  }

  const ruledBody = tryBodyFromRule(doc, rule)
  if (ruledBody) {
    const wall = classifyWall(doc, ruledBody, true)
    if (wall === 'Paywall') {
      const unlocked = tryUnlockPaywall(html, pageUrl, rule, ruledBody, doc)
      if (unlocked) {
        return {
          ok: true,
          pageKind: 'chapter',
          bootstrap: chapterBootstrap(doc, rule, pageUrl, catalogHint),
          body: unlocked.body,
          ...unlocked.meta,
        }
      }
    }
    if (wall) return wallFail(wall, 'chapter')
    return {
      ok: true,
      pageKind: 'chapter',
      bootstrap: chapterBootstrap(doc, rule, pageUrl, catalogHint),
      body: ruledBody,
    }
  }

  // Try body extraction (likely a chapter page)
  const { body, ok: bodyOk, partialText, source, garbled } = tryExtractBody(doc)
  const fromContainer = source === 'container'
  if (bodyOk) {
    const wall = classifyWall(doc, body, fromContainer)
    if (wall === 'Paywall') {
      const unlocked = tryUnlockPaywall(html, pageUrl, rule, body, doc)
      if (unlocked) {
        return {
          ok: true,
          pageKind: 'chapter',
          bootstrap: chapterBootstrap(doc, rule, pageUrl, catalogHint),
          body: unlocked.body,
          ...unlocked.meta,
        }
      }
    }
    if (wall) return wallFail(wall, 'chapter')
    // This looks like a chapter page - try to find catalog link
    return {
      ok: true,
      pageKind: 'chapter',
      bootstrap: chapterBootstrap(doc, rule, pageUrl, catalogHint),
      body,
    }
  }

  // Body too short / empty — a wall (login, paywall, captcha) explains why
  if (partialText.length > 0) {
    const wall = classifyWall(doc, partialText, fromContainer)
    if (wall === 'Paywall') {
      const unlocked = tryUnlockPaywall(html, pageUrl, rule, partialText, doc)
      if (unlocked) {
        return {
          ok: true,
          pageKind: 'chapter',
          bootstrap: chapterBootstrap(doc, rule, pageUrl, catalogHint),
          body: unlocked.body,
          ...unlocked.meta,
        }
      }
    }
    if (wall) return wallFail(wall, 'unknown')
    if (garbled) return { ok: false, pageKind: 'unknown', failCode: 'BodyGarbled', failMessage: FAIL_CODE_ZH.BodyGarbled }
    return { ok: false, pageKind: 'unknown', failCode: 'BodyEmpty', failMessage: '正文为空或过短' }
  }

  // No body found at all — the surrounding page text may say why
  const wall = classifyWall(doc, '', false)
  if (wall === 'Paywall') {
    const unlocked = tryUnlockPaywall(html, pageUrl, rule, '', doc)
    if (unlocked) {
      return {
        ok: true,
        pageKind: 'chapter',
        bootstrap: chapterBootstrap(doc, rule, pageUrl, catalogHint),
        body: unlocked.body,
        ...unlocked.meta,
      }
    }
  }
  if (wall) return wallFail(wall, 'unknown')

  if (garbled) return { ok: false, pageKind: 'unknown', failCode: 'BodyGarbled', failMessage: FAIL_CODE_ZH.BodyGarbled }
  return { ok: false, pageKind: 'unknown', failCode: 'UnknownPage', failMessage: '无法识别为书' }
}

/**
 * 从目录页 HTML 提取章节列表。
 */
export function extractCatalog(html: string, catalogUrl: string, rule?: SiteRule, tail = false): CatalogChapter[] {
  const dom = new JSDOM(html, { url: catalogUrl })
  const doc = dom.window.document
  const ruled = tryCatalogFromRule(doc, catalogUrl, rule, tail)
  if (ruled) return ruled.chapters
  const hit = tryCatalogFromDoc(doc, catalogUrl, tail)
  return hit?.chapters ?? []
}

/** 目录分页链接的 URL 特征：显式 page/pg 参数、`_N.html`、`/list/2/` 这类分页路径。 */
const CATALOG_PAGE_HREF_RE = /[?&](?:page|p|pg)=\d+|\/\d+\/?$|_\d+\.html?$/i
/** 目录分页链接的文案特征：只要「下一页 / 第 N 页 / 末页」这类明确分页词。 */
const CATALOG_PAGE_TEXT_RE = /^(?:下一页|下页|后一页|末页|尾页|最后一页|第\s*\d+\s*页|\d+\s*\/\s*\d+\s*页)$/

function isPager(href: string, label: string): boolean {
  const text = label.replace(/\s+/g, '')
  return CATALOG_PAGE_TEXT_RE.test(text) ||
    (CATALOG_PAGE_HREF_RE.test(href) && /^(?:[>»›]+|上一页|首页|上页|前一页)$/.test(text)) ||
    (/^\d+$/.test(text) && /[?&](?:page|p|pg)=\d+|\/list\/\d+\/?$|(?:list|index)_\d+\.html?$/i.test(href))
}

/**
 * 收集目录页的「分页续页」候选：同域、且明确像分页的链接。
 *
 * 与正文续页（`paywallUnlock.findContinuationUrls`）分开：目录分页更保守——
 * 只认带 page 参数、`_N.html`、`/N/` 尾段，或文案就是分页词的链接，绝不把
 * 「下一章」`/2.html` 这种章节链接当续页。调用方抓回后须再跑 `extractCatalog`
 * 自校验，只有真产出章节才合并。
 */
export function findCatalogPageUrls(html: string, catalogUrl: string, limit = 5): string[] {
  let doc: Document
  try {
    doc = new JSDOM(html, { url: catalogUrl }).window.document
  } catch {
    return []
  }
  let current: URL
  try {
    current = new URL(catalogUrl)
  } catch {
    return []
  }
  const out: string[] = []
  const push = (raw: string): void => {
    if (!raw || out.length >= limit || /^javascript:/i.test(raw)) return
    let resolved: URL
    try {
      resolved = new URL(raw, catalogUrl)
    } catch {
      return
    }
    if (resolved.origin !== current.origin || resolved.href === current.href || !/^https?:$/.test(resolved.protocol)) return
    // 只收「像分页」的：URL 特征或文案特征二者之一，避免把章节链接收进来。
    if (!out.includes(resolved.href)) out.push(resolved.href)
  }
  const anchors = [...doc.querySelectorAll('a[href]')] as HTMLAnchorElement[]
  for (const a of anchors) {
    if (out.length >= limit) break
    const raw = (a.getAttribute('href') || '').trim()
    const text = visibleText(a).replace(/\s+/g, '')
    if (!isPager(raw, text) || shouldSkipCatalogHref(raw, a.href)) continue
    push(raw)
  }
  return out
}

interface ExtractBodyResult extends Partial<UnlockMeta> {
  body: string
  bodyRaw?: string
  ok: boolean
  failCode?: FailCode
  failMessage?: string
  /** 撞付费墙且自动恢复失败时的一句话原因。 */
  unlockReason?: string
}

/**
 * 从章页 HTML 提取正文。撞付费墙时先尝试页面内恢复（见 paywallUnlock.ts）。
 */
export function extractBody(html: string, pageUrl: string, rule?: SiteRule): ExtractBodyResult {
  // 抽取前把正文图换成文本标记：三条正文路径（选择器/Readability/付费墙恢复）
  // 都会把标记当普通文字带出来，下载器就能原位换回 [图] 段落。
  const injected = injectImageTokens(html, pageUrl)
  html = injected.html
  const dom = new JSDOM(html, { url: pageUrl })
  const doc = dom.window.document
  const unlockOut: { reason?: string } = {}
  const ruledBody = tryBodyFromRule(doc, rule)
  if (ruledBody) {
    if (looksGarbled(ruledBody)) return { body: '', ok: false, failCode: 'BodyGarbled', failMessage: FAIL_CODE_ZH.BodyGarbled }
    const wall = classifyWall(doc, ruledBody, true)
    if (wall === 'Paywall') {
      const unlocked = tryUnlockPaywall(html, pageUrl, rule, ruledBody, doc, unlockOut)
      if (unlocked) return { body: unlocked.body, bodyRaw: unlocked.body, ok: true, ...unlocked.meta }
    }
    if (wall) return bodyWallFail(wall, unlockOut.reason)
    return { body: cleanAdParagraphs(ruledBody, rule), bodyRaw: ruledBody, ok: true }
  }
  const { body, ok, partialText, source, garbled } = tryExtractBody(doc)
  const fromContainer = source === 'container'
  if (!ok) {
    const wall = classifyWall(doc, partialText, fromContainer)
    if (wall === 'Paywall') {
      const unlocked = tryUnlockPaywall(html, pageUrl, rule, partialText, doc, unlockOut)
      if (unlocked) return { body: unlocked.body, bodyRaw: unlocked.body, ok: true, ...unlocked.meta }
    }
    if (wall) return bodyWallFail(wall, unlockOut.reason)
    if (garbled) return { body: '', ok: false, failCode: 'BodyGarbled', failMessage: FAIL_CODE_ZH.BodyGarbled }
    return { body: '', ok: false, failCode: 'BodyEmpty', failMessage: '正文为空或过短' }
  }
  const wall = classifyWall(doc, body, fromContainer)
  if (wall === 'Paywall') {
    const unlocked = tryUnlockPaywall(html, pageUrl, rule, body, doc, unlockOut)
    if (unlocked) return { body: unlocked.body, bodyRaw: unlocked.body, ok: true, ...unlocked.meta }
  }
  if (wall) return bodyWallFail(wall, unlockOut.reason)
  return { body: cleanAdParagraphs(body, rule), bodyRaw: body, ok: true }
}

/**
 * 供浏览阅读模式用的目录探测：回答「这一页骨子里是不是书页」。
 *
 * 只暴露两个布尔判断，不导出内部启发式；调用方拿到 false 就继续当章节读。
 */
export const catalogDetect: CatalogDetect = {
  hasCatalog(doc, url, rule) {
    const ruled = tryCatalogFromRule(doc, url, rule)
    if (ruled && ruled.chapters.length >= 2) return true
    const generic = tryCatalogFromDoc(doc, url)
    return Boolean(generic && generic.chapters.length >= 5)
  },
  hasChapterLinks(doc, url) {
    let count = 0
    for (const a of doc.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const raw = (a.getAttribute('href') || '').trim()
      if (shouldSkipCatalogHref(raw, a.href)) continue
      if (!sameDomain(a.href, url)) continue
      if (!isChapterLink(a)) continue
      count += 1
      if (count >= 2) return true
    }
    return false
  },
}
