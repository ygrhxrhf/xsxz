import { mkdir, readFile, readdir, rm, rename, stat, cp, writeFile } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { atomicWriteText, type AtomicWriteOptions } from './atomicFile'
import { withBookMutationClaim, withLibraryWrite } from './libraryMaintenance'
import { runLimited } from './concurrency'
export { atomicWriteText } from './atomicFile'
import type {
  AiBookUsage,
  AiChatFileV2,
  AiChatThread,
  AiChatThreadsFile,
  AiEvidenceChatMessage,
  AiEvidenceClaim,
  AiMemoryBase,
  AiMemoryCharacter,
  AiMemoryFile,
  AiSummaries,
  AiUsage,
  Book,
  BookListItem,
  CatalogChapter,
  ChapterFile,
  ChapterMeta,
  ChapterStatus,
  ExternalSource,
  AiChatContextAnchor,
  AiChatStep,
  FailCode,
  ImportType,
  ReadingProgress,
  TrashItem,
  CharacterCard,
  UnlockMethod,
} from '../shared/types'
import { defaultLibraryPath } from './libraryPath'
import { canonicalizeUrl } from '../shared/urlHash'
import { correctCharacterAliases, correctMemorySummary, type MemoryItemKind } from './aiMaterial'

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

let currentLibraryPath = defaultLibraryPath()

export function getLibraryPath(): string {
  return currentLibraryPath
}

export async function setLibraryPath(next: string): Promise<void> {
  await withLibraryWrite(async () => {
    const trimmed = (next || '').trim() || defaultLibraryPath()
    const previous = currentLibraryPath
    currentLibraryPath = trimmed
    try {
      await ensureLibrary()
    } catch (error) {
      currentLibraryPath = previous
      throw error
    }
  })
}

/** 书 id 只允许 [A-Za-z0-9_]：真实 id 形如 d_<hex>/i_<hex>，回收站条目名同形。
 *  收紧在路径拼装的唯一出口，既挡住 IPC 传来的 `../` 穿越，也挡住内部误传。 */
const BOOK_ID_RE = /^[A-Za-z0-9_]+$/

function assertBookId(bookId: string): string {
  if (typeof bookId !== 'string' || !BOOK_ID_RE.test(bookId)) {
    throw new Error(`非法的书籍编号：${String(bookId)}`)
  }
  return bookId
}

export function bookDir(bookId: string): string {
  return join(getLibraryPath(), assertBookId(bookId))
}

function chapterPath(bookId: string, file: string): string {
  return join(bookDir(bookId), file)
}

function indexFile(): string {
  return join(getLibraryPath(), 'index.json')
}

export function bookIdFromUrl(host: string, catalogUrl: string): string {
  const href = canonicalizeUrl(catalogUrl)
  const clean = `${host}\n${href}`.toLowerCase()
  return 'd_' + createHash('sha256').update(clean).digest('hex').slice(0, 16)
}

/** www.example.com 与 example.com 是同一本书。 */
export function normalizeBookHost(host: string): string {
  return (host ?? '').trim().toLowerCase().replace(/^www\./, '')
}

function withWwwHost(host: string): string {
  return host.startsWith('www.') ? host : `www.${host}`
}

/** 只改主机大小写和 www，路径原样保留。 */
function setBookUrlHost(url: string, host: string): string | null {
  try {
    const u = new URL(url)
    u.hostname = host
    return u.toString()
  } catch {
    return null
  }
}

/** 目录地址里的主机同样参与身份，所以也要跟着归一。 */
export function normalizeBookUrl(url: string): string {
  return setBookUrlHost(url, normalizeBookHost(urlHost(url))) ?? url
}

function hostVariants(host: string): string[] {
  const bare = normalizeBookHost(host)
  return [...new Set([bare, withWwwHost(bare)])]
}

function urlVariants(url: string): string[] {
  const bare = setBookUrlHost(url, normalizeBookHost(urlHost(url))) ?? url
  const withWww = setBookUrlHost(bare, withWwwHost(urlHost(bare)))
  return [...new Set(withWww ? [bare, withWww] : [bare])]
}

function urlHost(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/**
 * 同一本书的候选 id：去 www 的规范键在前，其余写法在后。
 * www 要双向补：当年按 www 建的书，这次从裸主机进来也得找得到。
 */
export function bookIdCandidates(host: string, catalogUrl: string): string[] {
  const out: string[] = []
  for (const h of hostVariants(host)) {
    for (const u of urlVariants(catalogUrl)) {
      const id = bookIdFromUrl(h, u)
      if (!out.includes(id)) out.push(id)
    }
  }
  return out
}

/** 新书一律用规范键；候选顺序保证它与 bookIdCandidates[0] 一致。 */
export function canonicalBookId(host: string, catalogUrl: string): string {
  return bookIdCandidates(host, catalogUrl)[0]
}

export async function findExistingBookId(host: string, catalogUrl: string): Promise<string | null> {
  for (const candidate of bookIdCandidates(host, catalogUrl)) {
    if (await bookExists(candidate)) return candidate
  }
  return null
}

export function assertImportable(
  filePath: string,
): { ok: true } | { ok: false; message: string } {
  const ext = extname(filePath || '').toLowerCase()
  if (ext === '.txt' || ext === '.epub') return { ok: true }
  const typeLabel = ext ? ext.slice(1) : '无后缀'
  return {
    ok: false,
    message: `不支持的文件类型「${typeLabel}」，仅接受 txt / epub`,
  }
}

export function bookIdFromBytes(bytes: Uint8Array): string {
  return 'i_' + createHash('sha256').update(Buffer.from(bytes)).digest('hex').slice(0, 16)
}

export function normalizeChapterUrl(url: string): string {
  try {
    const u = new URL(canonicalizeUrl(url))
    u.hostname = u.hostname.toLowerCase()
    return u.toString()
  } catch {
    return url
  }
}

function now(): string {
  return new Date().toISOString()
}

function pad4(n: number): string {
  return String(n).padStart(4, '0')
}

function applyOverallStatus(book: Book): void {
  const allReady = book.chapters.length > 0 && book.chapters.every((c) => c.status === 'ready' || c.status === 'empty')
  book.status = allReady ? 'ready' : 'partial'
}

/** Serialize load-modify-save so setProgress cannot revert ready promotion. */
const bookLocks = new Map<string, Promise<unknown>>()

/**
 * 删除墓碑：deleteBook 成功后记下 bookId，本进程内后续写（下载/AI/导入的迟到写）
 * 一律失败，绝不靠 saveBookUnlocked 的 mkdir 把已删的书重建成僵尸书。
 * 重新建书（createBookFromBootstrap）与回收站还原会清掉墓碑。
 */
const deletedBookIds = new Set<string>()
/** 建书/删除/还原自身要绕过墓碑检查；用上下文标记而不是全局开关，避免并发串话。 */
const bookMutationContext = new AsyncLocalStorage<boolean>()

export function assertBookAlive(bookId: string): void {
  if (deletedBookIds.has(bookId) && !bookMutationContext.getStore()) {
    throw new Error('这本书已删除，操作已取消')
  }
}

/**
 * 删除/还原/清空回收站与下载的互斥闸门：由 download.ts 注册（library 不能反向
 * import download，会成环）。tryAcquire 原子占位，删除期间下载入口一律被拒，
 * 反之下载占位/在跑时删除被拒。未注册时（纯书库测试）只靠墓碑与书级锁。
 */
export interface BookMutationGate {
  busyReason(): string | null
  tryAcquire(): (() => void) | null
}
let bookMutationGate: BookMutationGate | null = null

export function setBookMutationGate(gate: BookMutationGate | null): void {
  bookMutationGate = gate
}

async function withBookMutation<T>(work: () => Promise<T>): Promise<T> {
  // 占位与忙判定同同步段（withBookMutationClaim 入口即登记），AI/导入
  // 入口查到占位就拒绝启动，不再有 check-then-act 缝隙。
  // 内层 withLibraryWrite 把删除/还原/清空计入维护写：恢复/搬迁的
  // beginLibraryRestore 在删除进行中会被挡下，恢复进行中删除也会被拒。
  // 锁顺序：占位 → 下载闸门 → 维护写计数 → 书级锁（withBookLock 内再
  // 嵌一层 withLibraryWrite 只是计数 +1，不等待，不自等）；rebuildIndex
  // 在书级锁外跑、其 writeIndex 经 atomicWriteText 嵌套计数，同样不等待。
  return withBookMutationClaim(undefined, async () => {
    const gate = bookMutationGate
    const release = gate?.tryAcquire()
    if (gate && !release) {
      throw new Error(gate.busyReason() ?? '下载任务进行中，请等待完成或取消后再操作')
    }
    try {
      return await withLibraryWrite(work)
    } finally {
      release?.()
    }
  })
}

/** Per-book serial lock; shared with the annotations store in the same dir. */
type BodyChangeHook = (bookId: string, chapterId: string, oldBody: string, newBody: string) => Promise<void>
let bodyChangeHook: BodyChangeHook | null = null

/**
 * 正文被改写（清正文 / 重下 / 手工修复）后要迁移已读位置。
 * 钩子由 readFrontier 注册：library 不能反过来 import readFrontier，会成环。
 */
export function registerBodyChangeHook(hook: BodyChangeHook): void {
  bodyChangeHook = hook
}

export async function withBookLock<T>(bookId: string, fn: () => Promise<T>): Promise<T> {
  return withLibraryWrite(async () => {
    const prev = bookLocks.get(bookId) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = prev.then(() => mine)
    bookLocks.set(bookId, tail)
    await prev.catch(() => {})
    try {
      // 排队期间书被删：迟到写在这里失败，不重建目录。
      assertBookAlive(bookId)
      return await fn()
    } finally {
      release()
      if (bookLocks.get(bookId) === tail) bookLocks.delete(bookId)
    }
  })
}

function chapterBodyText(file: Pick<ChapterFile, 'body'>): string {
  return typeof file.body === 'string' ? file.body.trim() : ''
}

function shouldPromoteReady(file: Pick<ChapterFile, 'body' | 'status'>): boolean {
  if (file.status === 'failed') return false
  if (file.status === 'ready') return true
  return chapterBodyText(file).length > 0 && (file.status === 'pending' || file.status === 'empty' || !file.status)
}

function applyChapterStatus(
  meta: ChapterMeta,
  status: ChapterStatus,
  extra?: { failCode?: FailCode; failMessage?: string; url?: string; unlockedBy?: UnlockMethod },
): void {
  meta.status = status
  if (extra?.url) {
    meta.url = extra.url
    if (status === 'ready' && meta.suggestedUrl === extra.url) delete meta.suggestedUrl
  }
  if (status === 'ready' || status === 'pending') {
    delete meta.failCode
    delete meta.failMessage
  } else if (extra?.failCode) {
    meta.failCode = extra.failCode
    meta.failMessage = extra.failMessage
  }
  if (status === 'ready') {
    if (extra?.unlockedBy) meta.unlockedBy = extra.unlockedBy
    else delete meta.unlockedBy
  }
}

/** 非法（非字符串数组）整段当 []。合法项 trim、丢空串，同书大小写不敏感去重并保留先出现写法。 */
function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const item of value) {
    const tag = item.trim()
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags
}

async function loadBookUnlocked(bookId: string): Promise<Book> {
  const raw = await readFile(join(bookDir(bookId), 'book.json'), 'utf-8')
  const book = JSON.parse(raw) as Book
  book.tags = normalizeTags(book.tags)
  book.ignoredChapterTitles = Array.isArray(book.ignoredChapterTitles)
    ? book.ignoredChapterTitles.map(String).filter(Boolean)
    : []
  book.unreadUpdateChapterIds = Array.isArray(book.unreadUpdateChapterIds)
    ? book.unreadUpdateChapterIds.map(String).filter(Boolean)
    : []
  return book
}

async function saveBookUnlocked(book: Book): Promise<void> {
  assertBookAlive(book.id)
  book.updatedAt = now()
  await mkdir(bookDir(book.id), { recursive: true })
  await atomicWriteText(join(bookDir(book.id), 'book.json'), JSON.stringify(book, null, 2))
}

async function persistChapterJson(bookId: string, relFile: string, data: ChapterFile): Promise<void> {
  assertBookAlive(bookId)
  await mkdir(join(bookDir(bookId), 'chapters'), { recursive: true })
  await atomicWriteText(chapterPath(bookId, relFile), JSON.stringify(data, null, 2))
}

async function reconcilePendingChapters(bookId: string): Promise<void> {
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    // 廉价前置判据：对账只为把「文件里已有正文、但 book.json 仍标 pending/empty」的章补成 ready。
    // 全是 ready 的书对账是纯 no-op，却要逐章读盘（1600 章 = 1600 次 readFile）。
    // 先看 book.json 有没有待补的章，没有就直接返回，把大书的这条路径降到 O(1)。
    if (!book.chapters.some((meta) => meta.status === 'pending' || meta.status === 'empty')) return
    let dirty = false
    for (const meta of book.chapters) {
      if (meta.status !== 'pending' && meta.status !== 'empty') continue
      try {
        const file = JSON.parse(await readFile(chapterPath(bookId, meta.file), 'utf-8')) as ChapterFile
        if (!shouldPromoteReady(file)) continue
        if (file.status !== 'ready') {
          file.status = 'ready'
          delete file.failCode
          await persistChapterJson(bookId, meta.file, file)
        }
        // 走到这里 meta.status 必为 pending/empty（上面的前置过滤保证），补成 ready。
        applyChapterStatus(meta, 'ready', { url: file.url })
        dirty = true
      } catch {
        /* missing or corrupt chapter file */
      }
    }
    if (dirty) {
      if (book.status !== 'downloading') applyOverallStatus(book)
      await saveBookUnlocked(book)
    }
  })
}

/**
 * 地址优先，先为整份目录的精确匹配保留身份。同名只在两侧唯一且旧地址已消失时
 * 才可能是改址。已就绪的正文必须由用户核对后才能换源。
 */
export function mergeIncomingChapters(
  book: Book,
  incoming: CatalogChapter[],
  opts?: { requeueChangedUrls?: boolean },
): { added: number; changed: number } {
  const old = [...book.chapters].sort((a, b) => a.index - b.index)
  const byUrl = new Map<string, ChapterMeta>()
  const uniqueTitle = new Map<string, ChapterMeta | null>()
  const used = new Set<string>()
  for (const ch of old) {
    if (ch.url) byUrl.set(normalizeChapterUrl(ch.url), ch)
    const title = ch.title.trim()
    if (title) uniqueTitle.set(title, uniqueTitle.has(title) ? null : ch)
    used.add(ch.id)
    used.add(ch.file)
  }
  const seen = new Set<string>()
  const titles = new Map<string, number>()
  const rows = incoming.filter(row => {
    const key = row.url ? normalizeChapterUrl(row.url) : ''
    if (key && seen.has(key)) return false
    if (key) seen.add(key)
    const title = row.title.trim()
    titles.set(title, (titles.get(title) ?? 0) + 1)
    return true
  })
  let serial = old.length
  let added = 0
  let changed = 0
  const matched = new Set<ChapterMeta>()
  const ordered: ChapterMeta[] = []
  for (const row of rows) {
    const direct = row.url ? byUrl.get(normalizeChapterUrl(row.url)) : undefined
    const title = row.title.trim()
    const candidate = titles.get(title) === 1 ? uniqueTitle.get(title) : null
    const fallback = candidate && (!candidate.url || !seen.has(normalizeChapterUrl(candidate.url))) ? candidate : null
    const existing = direct ?? fallback
    if (existing) {
      if (direct) delete existing.suggestedUrl
      else if (row.url && !existing.url) existing.url = row.url
      else if (row.url && opts?.requeueChangedUrls) {
        if (existing.status === 'ready') existing.suggestedUrl = row.url
        else existing.url = row.url
        changed++
      }
      if (!matched.has(existing)) ordered.push(existing)
      matched.add(existing)
      continue
    }
    do { serial++ } while (used.has('c' + pad4(serial)) || used.has('chapters/' + pad4(serial) + '.json'))
    ordered.push({
      id: 'c' + pad4(serial), file: 'chapters/' + pad4(serial) + '.json',
      index: 0, title: row.title, url: row.url, status: 'pending',
    })
    added++
  }

  // 用已知章节判断站点是否倒排。没有共同锚点时只追加，绝不丢弃旧目录项。
  const anchors = ordered.filter(ch => matched.has(ch))
  if (anchors.length > 1 && anchors[0].index > anchors[anchors.length - 1].index) ordered.reverse()
  const before = new Map<ChapterMeta, ChapterMeta[]>()
  let omitted: ChapterMeta[] = []
  for (const ch of old) {
    if (!matched.has(ch)) omitted.push(ch)
    else if (omitted.length) {
      before.set(ch, omitted)
      omitted = []
    }
  }
  const merged = ordered.flatMap(ch => [...(before.get(ch) ?? []), ch])
  book.chapters = matched.size ? merged.concat(omitted) : old.concat(ordered)
  book.chapters.forEach((ch, i) => { ch.index = i + 1 })
  return { added, changed }
}

/** 网络读取可能耗时数十秒，合并时在写锁内重读，避免回滚这期间保存的进度和修订。 */
export function mergeDownloadedCatalog(
  bookId: string,
  chapters: CatalogChapter[],
  mode: 'start' | 'update' | 'retry',
  source?: { url: string; host: string; title: string; author: string },
) {
  return withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    const result = mergeIncomingChapters(book, chapters, { requeueChangedUrls: mode === 'update' })
    if (source) {
      if (source.title && (!book.title || book.title === source.url)) book.title = source.title
      if (source.author && !book.author) book.author = source.author
      book.sourceUrl = source.url
      book.sourceHost = source.host
    }
    if (mode === 'retry') {
      for (const ch of book.chapters) if (ch.status !== 'ready') ch.status = 'pending'
    }
    book.status = 'downloading'
    await saveBookUnlocked(book)
    return { book, ...result }
  })
}

// ---------------------------------------------------------------------------
// ensure dirs
// ---------------------------------------------------------------------------

export async function ensureLibrary(): Promise<void> {
  await mkdir(getLibraryPath(), { recursive: true })
  await mkdir(join(getLibraryPath(), '__tmp__'), { recursive: true }).catch(() => {})
}

// ---------------------------------------------------------------------------
// trash（回收站）
// ---------------------------------------------------------------------------

function trashDir(): string {
  return join(getLibraryPath(), '__trash__')
}

/** 回收站条目名固定为 `<bookId>-<删除时间毫秒>`；不合法返回 null。 */
function safeTrashName(name: string): string | null {
  return /^[A-Za-z0-9_]+-\d+$/.test(name) ? name : null
}

function splitTrashName(name: string): { bookId: string; trashedAt: string } | null {
  const idx = name.lastIndexOf('-')
  if (idx <= 0) return null
  const ms = Number(name.slice(idx + 1))
  const bookId = name.slice(0, idx)
  if (!Number.isFinite(ms)) return null
  return { bookId, trashedAt: new Date(ms).toISOString() }
}

// ---------------------------------------------------------------------------
// index (cache)
// ---------------------------------------------------------------------------

interface IndexData {
  version: number
  /** 上次写入时间：缓存是什么时候的，一眼能看出来。 */
  writtenAt?: string
  /** bookId → book.json 的 mtime(ms)。对得上就说明这本书没被改过，缓存可直接用。 */
  mtimes?: Record<string, number>
  books: BookListItem[]
}

/** 2 起 BookListItem 带 sourceUrl；旧索引缺这一列，必须重建一次。 */
const INDEX_VERSION = 2

/**
 * 书库级读盘的并发上限。
 *
 * 1048 本逐本 `stat` 串行在本机要 160ms，真机上还要过杀毒软件；并行 32 路只要 24ms。
 * 上限压住是因为并发太高会让机械盘 / 杀软排队，反而更慢。
 */
const LIBRARY_IO_CONCURRENCY = 32

async function readIndex(): Promise<IndexData | null> {
  try {
    const parsed = JSON.parse(await readFile(indexFile(), 'utf-8')) as IndexData
    return Array.isArray(parsed.books) ? parsed : null
  } catch {
    return null
  }
}

async function bookJsonMtime(bookId: string): Promise<number | null> {
  try {
    return (await stat(join(bookDir(bookId), 'book.json'))).mtimeMs
  } catch {
    return null
  }
}

async function writeIndex(data: IndexData): Promise<void> {
  await atomicWriteText(indexFile(), JSON.stringify(data, null, 2))
}

/**
 * 读索引，并保证增量补丁的基底是当前版本。
 *
 * 旧版索引（v1，缺 `sourceUrl`）不能直接当基底：那样会把缺列的旧行原样以
 * `version: 2` 写回，而 mtime 缓存仍命中，重建门永远不会再触发。
 * 遇到旧版本先整体重建一次；重建不出当前版本（书库目录当时读不出来）就跳过这次增量——
 * 索引只是缓存，book.json 才是真值，下次重建会补上，绝不能只写回一本把其余书目丢掉。
 */
type IndexPatchBase = { state: 'ok'; data: IndexData | null } | { state: 'skip' }

async function readIndexForPatch(): Promise<IndexPatchBase> {
  const cached = await readIndex()
  if (cached === null) return { state: 'ok', data: null }
  if (cached.version === INDEX_VERSION) return { state: 'ok', data: cached }
  await rebuildIndex()
  const rebuilt = await readIndex()
  return rebuilt !== null && rebuilt.version === INDEX_VERSION
    ? { state: 'ok', data: rebuilt }
    : { state: 'skip' }
}

async function upsertIndexItem(book: Book): Promise<void> {
  const base = await readIndexForPatch()
  if (base.state === 'skip') return
  const cached = base.data
  const books = (cached?.books ?? []).filter((item) => item?.id !== book.id)
  books.push(bookToList(book))
  books.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const mtimes = { ...(cached?.mtimes ?? {}) }
  const mtime = await bookJsonMtime(book.id)
  if (mtime !== null) mtimes[book.id] = mtime
  await writeIndex({ version: INDEX_VERSION, books, writtenAt: new Date().toISOString(), mtimes })
}

/** 从索引里删掉一本书（增量）：书被移入回收站后不必整库重扫，改一条即可。 */
async function removeIndexItem(bookId: string): Promise<void> {
  const base = await readIndexForPatch()
  if (base.state === 'skip') return
  const cached = base.data
  if (!cached) return
  const books = cached.books.filter((item) => item?.id !== bookId)
  if (books.length === cached.books.length) return
  const mtimes = { ...(cached.mtimes ?? {}) }
  delete mtimes[bookId]
  await writeIndex({ version: INDEX_VERSION, books, writtenAt: new Date().toISOString(), mtimes })
}

/** 书库根的非书籍资产目录：阅读器自定义字体与背景图，不按书籍扫描、不计入备份一致性校验。 */
export const ASSET_DIRECTORIES: ReadonlySet<string> = new Set(['fonts', 'backgrounds'])

export async function rebuildIndex(): Promise<BookListItem[]> {
  const lib = getLibraryPath()
  let entries: string[]
  try {
    entries = (await readdir(lib, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith('__') && !ASSET_DIRECTORIES.has(d.name))
      .map((d) => d.name)
  } catch {
    return []
  }

  // 缓存命中判据：书目录集合一致，且每本 book.json 的 mtime 都没变过。
  // 走缓存时只做一次 stat；不走缓存要逐本 loadBook + 逐章对账（1600 章要读 1600 个文件）。
  const mtimes: Record<string, number> = {}
  await runLimited(entries, LIBRARY_IO_CONCURRENCY, async (id) => {
    const mtime = await bookJsonMtime(id)
    if (mtime !== null) mtimes[id] = mtime
  })
  const ids = Object.keys(mtimes)
  const cached = await readIndex()
  const cachedMtimes = cached?.version === INDEX_VERSION ? cached.mtimes : undefined
  if (
    cached &&
    cachedMtimes &&
    cached.books.length === ids.length &&
    Object.keys(cachedMtimes).length === ids.length &&
    ids.every((id) => cachedMtimes[id] === mtimes[id])
  ) {
    return cached.books
  }

  // 增量重建：读书存进度会让 book.json 的 mtime 变一次，而旧实现此时要整库重扫 1047 本
  // （实测 3.9s，正在下载的书还要逐章对账，冷启动 23.9s）。mtime 没变的书直接复用缓存行，
  // 只对变过 / 新出现 / 状态未定的书做 loadBook + 对账。
  const reusable = new Map<string, BookListItem>()
  if (cached && cachedMtimes) {
    for (const item of cached.books) if (item?.id) reusable.set(item.id, item)
  }
  const items: BookListItem[] = []
  const fresh: Record<string, number> = {}
  for (const id of ids) {
    const hit = reusable.get(id)
    if (hit && cachedMtimes?.[id] === mtimes[id] && hit.status === 'ready') {
      items.push(hit)
      fresh[id] = mtimes[id]!
      continue
    }
    try {
      await reconcilePendingChapters(id)
      const book = await loadBook(id)
      items.push(bookToList(book))
    } catch {
      // 坏书不进列表，但 mtime 照记：否则索引的 id 集合永远对不上，每次都要重扫整库。
      fresh[id] = mtimes[id]!
      continue
    }
    // 对账可能改写了 book.json，落盘前重新取一遍 mtime
    fresh[id] = (await bookJsonMtime(id)) ?? mtimes[id]!
  }
  items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  await writeIndex({ version: INDEX_VERSION, books: items, writtenAt: new Date().toISOString(), mtimes: fresh })
  return items
}

function bookToList(b: Book): BookListItem {
  const readyCount = b.chapters.filter((c) => c.status === 'ready').length
  const unlockedCount = b.chapters.filter((c) => c.status === 'ready' && c.unlockedBy).length
  const unreadIds = (b.unreadUpdateChapterIds ?? []).filter((id) => b.chapters.some((c) => c.id === id))
  const hasUpdateAnomaly = b.chapters.some((c) => c.status !== 'ready' && c.status !== 'empty') || b.status !== 'ready'
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    tags: normalizeTags(b.tags),
    coverPath: b.coverPath,
    sourceUrl: b.sourceUrl,
    importType: b.importType,
    status: b.status,
    chapterCount: b.chapters.length,
    readyCount,
    unlockedCount,
    progress: b.progress,
    updatedAt: b.updatedAt,
    updatePaused: b.updatePaused === true,
    ignoredChapterTitles: b.ignoredChapterTitles ?? [],
    unreadUpdates: unreadIds.length,
    firstUnreadChapterId: unreadIds[0],
    hasUpdateAnomaly,
  }
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function bookExists(bookId: string): Promise<boolean> {
  try {
    await stat(join(bookDir(bookId), 'book.json'))
    return true
  } catch {
    return false
  }
}

/**
 * 书是否已完整入库：book.json 存在且每章都落到 ready/empty。
 * 导入中途被杀会留下「目录已建、章节残缺」的半本书；只看 bookExists 会让再次导入永远短路，
 * 半本书再也不会被修复。调用方用这个判据决定要不要重跑导入。
 */
export async function isBookComplete(bookId: string): Promise<boolean> {
  try {
    const book = await loadBookUnlocked(bookId)
    return book.chapters.length > 0 && book.chapters.every((chapter) => chapter.status === 'ready' || chapter.status === 'empty')
  } catch {
    return false
  }
}

export async function loadBook(bookId: string): Promise<Book> {
  return loadBookUnlocked(bookId)
}

export async function saveBook(book: Book): Promise<void> {
  await withBookLock(book.id, async () => {
    await saveBookUnlocked(book)
  })
}

export async function listBooks(): Promise<BookListItem[]> {
  return rebuildIndex()
}

/**
 * 书库目录本身能不能读。listBooks() 把“目录读不到”和“目录里没书”都返回成 []，
 * 界面就只能说“还没有书”——换了书库路径或盘符掉线时，用户会以为自己的书全没了。
 */
/**
 * 书库索引的版本签名（index.json 的 mtime）。
 *
 * 任何一本书的 book.json 变了，索引都会被增量重写，所以「索引 mtime 没变」就说明
 * 整个书库的书目状态没变——上层可以据此整段复用上一轮的结果，不必再逐本读盘。
 */
export async function libraryIndexMtime(): Promise<number | null> {
  try {
    return (await stat(indexFile())).mtimeMs
  } catch {
    return null
  }
}

export async function libraryDirState(): Promise<{ path: string; readable: boolean }> {
  const path = getLibraryPath()
  try {
    const st = await stat(path)
    if (!st.isDirectory()) return { path, readable: false }
    await readdir(path)
    return { path, readable: true }
  } catch {
    return { path, readable: false }
  }
}

export async function getBook(bookId: string): Promise<Book> {
  await reconcilePendingChapters(bookId)
  return loadBook(bookId)
}

export async function deleteBook(bookId: string): Promise<void> {
  // 与下载互斥（闸门占位）+ 书级锁串行：下载/AI/导入忙时中文拒绝，
  // 在飞的单次写先完成、排队中的迟到写被墓碑挡下，不生成僵尸书。
  await withBookMutation(async () => {
    const needRebuild = await bookMutationContext.run(true, () =>
      withBookLock(bookId, async () => {
        const src = bookDir(bookId)
        try {
          await stat(join(src, 'book.json'))
        } catch {
          deletedBookIds.add(bookId)
          return true
        }
        deletedBookIds.add(bookId)
        let renamed = false
        try {
          await mkdir(trashDir(), { recursive: true })
          const dest = join(trashDir(), `${bookId}-${Date.now()}`)
          await rename(src, dest)
          renamed = true
          // 增量更新索引：书已不在原目录，从索引里删一条即可，不必整库重扫（大书库省一次全量 loadBook）。
          await removeIndexItem(bookId)
        } catch (error) {
          // 没搬走就别留墓碑：书还在原地，后续写不该被误杀。
          if (!renamed) deletedBookIds.delete(bookId)
          throw error
        }
        return false
      }),
    )
    // rebuildIndex 会对账逐本拿书级锁，必须在本书锁外跑，否则自等死锁。
    if (needRebuild) await rebuildIndex()
  })
}

export async function listTrash(): Promise<TrashItem[]> {
  let entries: Dirent[]
  try {
    entries = await readdir(trashDir(), { withFileTypes: true })
  } catch {
    return []
  }
  const items: TrashItem[] = []
  for (const ent of entries) {
    if (!ent.isDirectory() || !safeTrashName(ent.name)) continue
    const parts = splitTrashName(ent.name)
    if (!parts) continue
    try {
      const raw = await readFile(join(trashDir(), ent.name, 'book.json'), 'utf-8')
      const book = JSON.parse(raw) as Book
      items.push({
        name: ent.name,
        bookId: parts.bookId,
        title: book.title || '(未命名)',
        author: book.author || '',
        chapterCount: Array.isArray(book.chapters) ? book.chapters.length : 0,
        trashedAt: parts.trashedAt,
        sizeBytes: await dirSizeBytes(join(trashDir(), ent.name)),
      })
    } catch {
      /* skip corrupt trash entry */
    }
  }
  items.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt))
  return items
}

/** 目录占用的字节数：回收站条目要显示「删掉的这些占了多少盘」。 */
async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0
  const walk = async (current: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const full = join(current, ent.name)
      if (ent.isDirectory()) {
        await walk(full)
        continue
      }
      try {
        total += (await stat(full)).size
      } catch {
        /* 读不到大小就跳过这一项 */
      }
    }
  }
  await walk(dir)
  return total
}

/** 回收站条目保留天数：超过就由启动时的清理删掉。 */
const TRASH_MAX_AGE_DAYS = 30

/**
 * 清掉回收站里过期的条目：回收站不是长期仓库，占的是同一块盘。
 * 与删除/还原/清空走同一维护闸门（withBookMutation）：还原正在 rename
 * 某条目时不并发 rm 同目录，恢复/路径切换期间同样被拒（启动清理被拒
 * 只跳过本次，下次启动再清）。
 */
export async function purgeExpiredTrash(maxAgeDays = TRASH_MAX_AGE_DAYS): Promise<number> {
  return withBookMutation(async () => {
    const deadline = Date.now() - maxAgeDays * 86_400_000
    let entries: Dirent[]
    try {
      entries = await readdir(trashDir(), { withFileTypes: true })
    } catch {
      return 0
    }
    let count = 0
    for (const ent of entries) {
      if (!ent.isDirectory() || !safeTrashName(ent.name)) continue
      const parts = splitTrashName(ent.name)
      if (!parts) continue
      if (new Date(parts.trashedAt).getTime() > deadline) continue
      await rm(join(trashDir(), ent.name), { recursive: true, force: true }).catch(() => {})
      count++
    }
    return count
  })
}

export async function restoreFromTrash(name: string): Promise<void> {
  const safe = safeTrashName(name)
  if (!safe) throw new Error('回收站条目名不合法')
  const parts = splitTrashName(safe)
  if (!parts) throw new Error('回收站条目名不合法')
  await withBookMutation(async () => {
    await bookMutationContext.run(true, () =>
      withBookLock(parts.bookId, async () => {
        if (await bookExists(parts.bookId)) {
          throw new Error('书库中已存在这本书，无法还原')
        }
        await rename(join(trashDir(), safe), bookDir(parts.bookId))
        deletedBookIds.delete(parts.bookId)
      }),
    )
    await rebuildIndex()
  })
}

export async function purgeTrash(name?: string): Promise<number> {
  return withBookMutation(async () => {
    if (name) {
      const safe = safeTrashName(name)
      if (!safe) throw new Error('回收站条目名不合法')
      const parts = splitTrashName(safe)
      const purge = async (): Promise<number> => {
        await rm(join(trashDir(), safe), { recursive: true, force: true })
        return 1
      }
      // 与同 id 的在飞写串行；墓碑不动：书仍是已删除状态（或已重建、与回收站副本无关）。
      return parts
        ? bookMutationContext.run(true, () => withBookLock(parts.bookId, purge))
        : purge()
    }
    let count = 0
    try {
      const entries = await readdir(trashDir(), { withFileTypes: true })
      for (const ent of entries) {
        if (ent.isDirectory() && safeTrashName(ent.name)) count++
      }
    } catch {
      return 0
    }
    await rm(trashDir(), { recursive: true, force: true })
    return count
  })
}

/**
 * 旧书可能存着 CRLF（早期导入端没做换行规范化）：读出来先统一，
 * 否则阅读器按空行分段时整章会挤成一段。只改内存里的副本，不改磁盘格式。
 */
function normalizeChapterNewlines(file: ChapterFile): ChapterFile {
  if (file.body?.includes('\r')) file.body = file.body.replace(/\r\n?/g, '\n')
  if (file.bodyRaw?.includes('\r')) file.bodyRaw = file.bodyRaw.replace(/\r\n?/g, '\n')
  return file
}

/** 全书字数的单章结果；`chars` 只服务界面上的加权阅读进度。 */
export interface ChapterCharStat {
  chapterId: string
  chars: number
}

const CHAPTER_STATS_FILE = 'read-stats.json'
const CHAPTER_STATS_VERSION = 1

/**
 * 磁盘上的字数缓存：每章记「字数 + 文件 mtime」，只有 mtime 变过的章才需要重新读。
 *
 * `bookMtimeMs` 是算这张表时 book.json 的 mtime：字数只跟章正文有关，而正文改动
 * （下载、解锁、AI 清理、修补）都会写 book.json，所以它对得上就整张表直接用，
 * 一个章节文件都不用碰。
 */
interface ChapterStatsCacheFile {
  version: number
  bookMtimeMs?: number
  chapters: Record<string, { chars: number; mtimeMs: number }>
}

/** 进程内记忆：同一本书同一次运行里只算一版，连 book.json 都不用再 stat。 */
const chapterStatsMemo = new Map<string, { bookMtimeMs: number; stats: ChapterCharStat[] }>()

/** 正文被改写后调用：下次取字数必须重算，不能拿旧表。 */
function invalidateChapterStats(bookId: string): void {
  chapterStatsMemo.delete(bookId)
  void rm(chapterStatsPath(bookId), { force: true }).catch(() => {})
}

function chapterStatsPath(bookId: string): string {
  return join(bookDir(bookId), 'ai', CHAPTER_STATS_FILE)
}

async function readChapterStatsCache(bookId: string): Promise<ChapterStatsCacheFile> {
  try {
    const parsed = JSON.parse(await readFile(chapterStatsPath(bookId), 'utf-8')) as ChapterStatsCacheFile
    if (parsed?.version === CHAPTER_STATS_VERSION && parsed.chapters && typeof parsed.chapters === 'object') return parsed
  } catch {
    /* 缓存缺失或损坏：按全量重算 */
  }
  return { version: CHAPTER_STATS_VERSION, chapters: {} }
}

/**
 * 全书各章字数。旧实现在 IPC 里逐章调 `readChapter`：每章都要重新 `loadBook`
 * （解析一次整本 book.json，6928 章的书是 1MB 级 JSON），实测 21ms/章 → 单本 147s。
 *
 * 这里整本只解析一次 book.json，再按章文件的 mtime 复用缓存：正文没变的章连读都不读，
 * 只 stat 一次（2000 章约 60ms）。首次（或正文刚改过）才会真的读章节文件。
 */
export async function readChapterCharStats(bookId: string): Promise<ChapterCharStat[]> {
  const bookMtimeMs = await bookJsonMtime(bookId)
  const memo = chapterStatsMemo.get(bookId)
  if (bookMtimeMs !== null && memo && memo.bookMtimeMs === bookMtimeMs) return memo.stats
  const book = await loadBookUnlocked(bookId)
  const cache = await readChapterStatsCache(bookId)
  // 正文只在 book.json 被改写时才会变（字数是固定的，不跟着阅读变）：
  // 表里的 bookMtimeMs 对得上、且每章都有记录，就直接用，无需逐个 stat 章节文件。
  if (
    bookMtimeMs !== null &&
    cache.bookMtimeMs === bookMtimeMs &&
    book.chapters.every((meta) => cache.chapters[meta.id])
  ) {
    const stats = book.chapters.map((meta) => ({ chapterId: meta.id, chars: cache.chapters[meta.id]!.chars }))
    chapterStatsMemo.set(bookId, { bookMtimeMs, stats })
    return stats
  }
  const chars = new Map<string, number>()
  const next: Record<string, { chars: number; mtimeMs: number }> = {}
  const stale: ChapterMeta[] = []
  // stat 并发高一些：每个只是一次元数据查询，和正文读取的量级不同。
  await runLimited(book.chapters, LIBRARY_IO_CONCURRENCY, async (meta) => {
    let mtimeMs: number
    try {
      mtimeMs = (await stat(chapterPath(bookId, meta.file))).mtimeMs
    } catch {
      // 章文件不存在（还没下载 / 已被清理）：按 0 字算，也不写缓存，等它出现再算。
      chars.set(meta.id, 0)
      return
    }
    const hit = cache.chapters[meta.id]
    if (hit && hit.mtimeMs === mtimeMs) {
      chars.set(meta.id, hit.chars)
      next[meta.id] = hit
      return
    }
    stale.push(meta)
  })
  await runLimited(stale, 8, async (meta) => {
    try {
      const raw = await readFile(chapterPath(bookId, meta.file), 'utf-8')
      const body = (JSON.parse(raw) as ChapterFile).body ?? ''
      chars.set(meta.id, body.length)
      const mtimeMs = (await stat(chapterPath(bookId, meta.file))).mtimeMs
      next[meta.id] = { chars: body.length, mtimeMs }
    } catch {
      // 坏 JSON：按 0 字算，别把整张表拖成失败
      chars.set(meta.id, 0)
    }
  })
  const stats = book.chapters.map((meta) => ({ chapterId: meta.id, chars: chars.get(meta.id) ?? 0 }))
  if (bookMtimeMs !== null) chapterStatsMemo.set(bookId, { bookMtimeMs, stats })
  if (stale.length > 0 || cache.bookMtimeMs !== bookMtimeMs || Object.keys(cache.chapters).length !== Object.keys(next).length) {
    await mkdir(join(bookDir(bookId), 'ai'), { recursive: true }).catch(() => {})
    await atomicWriteText(
      chapterStatsPath(bookId),
      JSON.stringify({ version: CHAPTER_STATS_VERSION, bookMtimeMs, chapters: next }, null, 2),
    ).catch(() => {})
  }
  return stats
}

/**
 * 章节元数据的进程内索引：章节 id → 章节目录项。
 *
 * 读一章原本要 `loadBook` 一次，也就是把整本 book.json（6928 章约 1MB）重新解析一遍，
 * 实测每章 20ms。翻页、预取邻章都走这里，book.json 的 mtime 没变就复用同一张表。
 */
const chapterMetaCache = new Map<string, { bookMtimeMs: number | null; byId: Map<string, ChapterMeta> }>()

async function chapterMetaFor(bookId: string, chapterId: string): Promise<ChapterMeta | undefined> {
  const bookMtimeMs = await bookJsonMtime(bookId)
  const cached = chapterMetaCache.get(bookId)
  if (cached && bookMtimeMs !== null && cached.bookMtimeMs === bookMtimeMs) return cached.byId.get(chapterId)
  const book = await loadBookUnlocked(bookId)
  const byId = new Map(book.chapters.map((chapter) => [chapter.id, chapter]))
  chapterMetaCache.set(bookId, { bookMtimeMs, byId })
  return byId.get(chapterId)
}

export async function chapterBodySourcePath(bookId: string, chapterId: string): Promise<string> {
  const meta = await chapterMetaFor(bookId, chapterId)
  if (!meta) throw new Error(`章节 ${chapterId} 不存在`)
  return chapterPath(bookId, meta.file)
}

export async function readChapter(bookId: string, chapterId: string): Promise<ChapterFile> {
  const meta = await chapterMetaFor(bookId, chapterId)
  if (!meta) throw new Error(`章节 ${chapterId} 不存在`)
  try {
    const raw = await readFile(chapterPath(bookId, meta.file), 'utf-8')
    const file = normalizeChapterNewlines(JSON.parse(raw) as ChapterFile)
    if (shouldPromoteReady(file) && file.status !== 'ready') {
      await writeChapterFile(bookId, chapterId, { ...file, status: 'ready' })
      const latest = await loadBook(bookId)
      if (latest.status !== 'downloading') await refreshBookStatus(bookId)
      return { ...file, status: 'ready' }
    }
    if (file.status === 'ready' && meta.status !== 'ready') {
      await markChapterStatus(bookId, chapterId, 'ready', { url: file.url })
      const latest = await loadBook(bookId)
      if (latest.status !== 'downloading') await refreshBookStatus(bookId)
    }
    return file
  } catch {
    const file: ChapterFile = {
      title: meta.title,
      url: meta.url,
      body: '',
      status: meta.status,
      failCode: meta.failCode,
    }
    return file
  }
}

export async function updateChapterBody(bookId: string, chapterId: string, body: string, restoreRaw?: boolean): Promise<void> {
  // 在锁内只记下新旧正文，迁移已读位置放到锁外做（withBookLock 不可重入）
  const changed = await withBookLock(bookId, async () => {
    const book = await loadBook(bookId)
    const meta = book.chapters.find((c) => c.id === chapterId)
    if (!meta) throw new Error(`章节 ${chapterId} 不存在`)
    const file: ChapterFile = JSON.parse(await readFile(chapterPath(bookId, meta.file), 'utf-8'))
    const before = file.body
    if (restoreRaw) {
      if (file.bodyRaw) file.body = file.bodyRaw
    } else {
      if (file.bodyRaw === undefined) file.bodyRaw = file.body
      file.body = body
    }
    await atomicWriteText(chapterPath(bookId, meta.file), JSON.stringify(file, null, 2))
  // 正文改了：字数表作废（book.json 不一定跟着变，不能只靠它的 mtime）。
  invalidateChapterStats(bookId)
    return before === file.body ? null : { oldBody: before, newBody: file.body }
  })
  if (changed) await bodyChangeHook?.(bookId, chapterId, changed.oldBody, changed.newBody).catch(() => {})
}

/** 人工修复正文：保留首次编辑前的文本，失败章可直接恢复为可读状态。 */
export async function repairChapterBody(bookId: string, chapterId: string, body: string): Promise<void> {
  const text = body.replace(/\r\n?/g, '\n').trim()
  if (!text) throw new Error('正文不能为空')
  const old = await readChapter(bookId, chapterId)
  await writeChapterFile(bookId, chapterId, {
    ...old,
    body: text,
    bodyRaw: old.bodyRaw ?? old.body,
    status: 'ready',
    failCode: undefined,
  })
  await refreshBookStatus(bookId)
}

export async function setProgress(bookId: string, progress: ReadingProgress): Promise<void> {
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    book.progress = { ...progress, updatedAt: now() }
    if (book.unreadUpdateChapterIds?.length) {
      const targetIndex = book.chapters.find((c) => c.id === progress.chapterId)?.index ?? 0
      book.unreadUpdateChapterIds = book.unreadUpdateChapterIds.filter((id) => {
        const meta = book.chapters.find((c) => c.id === id)
        return meta ? meta.index > targetIndex : false
      })
    }
    await saveBookUnlocked(book)
  })
}

/** 追更收件箱：单书暂停或恢复检查更新。 */
export async function setUpdatePaused(bookId: string, paused: boolean): Promise<BookListItem> {
  return withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    book.updatePaused = paused
    await saveBookUnlocked(book)
    await upsertIndexItem(book)
    return bookToList(book)
  })
}

/** 追更收件箱：忽略/取消忽略某个番外标题（精确匹配）。 */
export async function setChapterIgnored(bookId: string, title: string, ignored: boolean): Promise<BookListItem> {
  return withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    const target = String(title || '').trim()
    const current = new Set(book.ignoredChapterTitles ?? [])
    if (ignored) current.add(target)
    else current.delete(target)
    book.ignoredChapterTitles = [...current]
    await saveBookUnlocked(book)
    await upsertIndexItem(book)
    return bookToList(book)
  })
}

/** 追更收件箱：检查更新发现新章后登记待读。 */
export async function markUnreadUpdates(bookId: string, chapterIds: readonly string[]): Promise<void> {
  if (!chapterIds.length) return
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    const known = new Set(book.chapters.map((c) => c.id))
    const existing = new Set(book.unreadUpdateChapterIds ?? [])
    for (const id of chapterIds) if (known.has(id)) existing.add(id)
    book.unreadUpdateChapterIds = [...existing]
    await saveBookUnlocked(book)
  })
}

/**
 * 把云端同步回来的阅读进度写回本机：只在章节仍存在、且云端比本机新时覆盖，
 * 保留云端原始的 updatedAt（否则每次同步都会把时间戳刷成现在，覆盖掉别的设备更新记录）。
 * 返回是否真的写了盘。
 */
export async function mergeProgress(bookId: string, progress: ReadingProgress): Promise<boolean> {
  return withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    if (!book.chapters.some((c) => c.id === progress.chapterId)) return false
    const localAt = Date.parse(book.progress?.updatedAt ?? '')
    const remoteAt = Date.parse(progress.updatedAt)
    if (Number.isFinite(localAt) && Number.isFinite(remoteAt) && localAt >= remoteAt) return false
    book.progress = { ...progress }
    await saveBookUnlocked(book)
    return true
  })
}

export async function copyOriginFile(bookId: string, sourcePath: string): Promise<void> {
  await withLibraryWrite(async () => {
    const destDir = join(bookDir(bookId), 'origin')
    await mkdir(destDir, { recursive: true })
    await cp(sourcePath, join(destDir, basename(sourcePath)))
  })
}

function emptySummaries(): AiSummaries {
  return { version: 2, byChapter: {}, updatedAt: now() }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stringEntries(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (entries.some(([, text]) => typeof text !== 'string')) return null
  return Object.fromEntries(entries) as Record<string, string>
}

/**
 * Convert the legacy `byChapter = whole story so far` shape into v2 without
 * ever exposing legacy text as a per-chapter summary to a model caller.
 */
async function migrateSummariesV1(bookId: string, legacy: Record<string, string>): Promise<AiSummaries> {
  const migrated = emptySummaries()
  let book: Book | null = null
  try {
    book = await loadBook(bookId)
  } catch {
    return migrated
  }

  const progressId = book.progress?.chapterId
  let sourceId = progressId && legacy[progressId] ? progressId : undefined
  if (!sourceId) {
    sourceId = [...book.chapters]
      .sort((a, b) => b.index - a.index)
      .find((chapter) => Boolean(legacy[chapter.id]))?.id
  }
  if (sourceId) {
    migrated.storySoFar = {
      uptoChapterId: sourceId,
      text: legacy[sourceId]!,
      updatedAt: migrated.updatedAt,
    }
  }
  return migrated
}

export async function readSummaries(bookId: string): Promise<AiSummaries> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(join(bookDir(bookId), 'ai', 'summaries.json'), 'utf-8'))
  } catch {
    return emptySummaries()
  }
  if (!isRecord(parsed)) return emptySummaries()

  const byChapter = stringEntries(parsed.byChapter)
  if (!byChapter) return emptySummaries()
  if (parsed.version === 2) {
    const story = isRecord(parsed.storySoFar)
      && typeof parsed.storySoFar.uptoChapterId === 'string'
      && typeof parsed.storySoFar.text === 'string'
      && typeof parsed.storySoFar.updatedAt === 'string'
      ? {
          uptoChapterId: parsed.storySoFar.uptoChapterId,
          text: parsed.storySoFar.text,
          updatedAt: parsed.storySoFar.updatedAt,
        }
      : undefined
    return {
      version: 2,
      byChapter,
      ...(story ? { storySoFar: story } : {}),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : now(),
    }
  }
  return migrateSummariesV1(bookId, byChapter)
}

export async function writeChapterSummary(
  bookId: string,
  chapterId: string,
  text: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  // summaries.json 是整文件读改写：前情提要（storySoFar）与自动追剧（本章摘要）会写同一份文件，
  // 无锁并发会互相覆盖。加 per-book 锁与其它书库写串行。
  await withBookLock(bookId, async () => {
    await mkdir(join(bookDir(bookId), 'ai'), { recursive: true })
    const data = await readSummaries(bookId)
    data.byChapter[chapterId] = text
    data.updatedAt = now()
    await atomicWriteText(join(bookDir(bookId), 'ai', 'summaries.json'), JSON.stringify(data, null, 2), options)
  })
}

export async function readChapterMindmap(
  bookId: string,
  chapterId: string,
): Promise<import('../shared/mindmap').AiMindmapResult | null> {
  try {
    const raw = await readFile(join(bookDir(bookId), 'ai', 'mindmaps.json'), 'utf-8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const byChapter = isRecord(parsed.byChapter) ? parsed.byChapter : null
    const entry = byChapter?.[chapterId]
    if (!isRecord(entry) || !isRecord(entry.tree)) return null
    return entry as unknown as import('../shared/mindmap').AiMindmapResult
  } catch {
    return null
  }
}

export async function writeChapterMindmap(
  bookId: string,
  chapterId: string,
  result: import('../shared/mindmap').AiMindmapResult,
  options: AtomicWriteOptions = {},
): Promise<void> {
  await withBookLock(bookId, async () => {
    const aiDir = join(bookDir(bookId), 'ai')
    await mkdir(aiDir, { recursive: true })
    const filePath = join(aiDir, 'mindmaps.json')
    let byChapter: Record<string, unknown> = {}
    try {
      const raw = await readFile(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if (isRecord(parsed.byChapter)) byChapter = { ...parsed.byChapter }
    } catch {
      // 首次写入或文件损坏时重建。
    }
    byChapter[chapterId] = result
    await atomicWriteText(
      filePath,
      JSON.stringify({ version: 1, byChapter, updatedAt: now() }, null, 2),
      options,
    )
  })
}

export async function writeStorySoFar(
  bookId: string,
  uptoChapterId: string,
  text: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  await withBookLock(bookId, async () => {
    await mkdir(join(bookDir(bookId), 'ai'), { recursive: true })
    const data = await readSummaries(bookId)
    const updatedAt = now()
    data.storySoFar = { uptoChapterId, text, updatedAt }
    data.updatedAt = updatedAt
    await atomicWriteText(join(bookDir(bookId), 'ai', 'summaries.json'), JSON.stringify(data, null, 2), options)
  })
}

function trimChatPairs(messages: readonly AiEvidenceChatMessage[], limit = 40): AiEvidenceChatMessage[] {
  const units: AiEvidenceChatMessage[][] = []
  for (const message of messages) {
    if (message.role === 'user') {
      units.push([message])
    } else {
      const latest = units.at(-1)
      if (latest?.length === 1 && latest[0]?.role === 'user') latest.push(message)
    }
  }
  const kept: AiEvidenceChatMessage[][] = []
  let count = 0
  for (let index = units.length - 1; index >= 0; index -= 1) {
    const unit = units[index]!
    if (count + unit.length > limit) break
    kept.unshift(unit)
    count += unit.length
  }
  return kept.flat()
}

function isChatCitation(value: unknown): boolean {
  return isRecord(value) && typeof value.id === 'string' && value.id.length > 0 &&
    typeof value.chapterId === 'string' && value.chapterId.length > 0 &&
    typeof value.chapterTitle === 'string' && Number.isSafeInteger(value.paragraphIndex) &&
    Number(value.paragraphIndex) >= 0 && typeof value.excerpt === 'string' && value.excerpt.length > 0
}

/**
 * 逐条结论的宽容读取。
 *
 * 为什么宽容：`readChat` 只要有一条消息解析失败就整份历史作废，而这些是附加信息——
 * 字段形状对不上时把结论丢掉、正文与引用照旧读出，比让读者一下子看不到全部问答历史好得多。
 */
function parseChatClaims(value: unknown): AiEvidenceClaim[] | undefined {
  if (!Array.isArray(value)) return undefined
  const claims = value.flatMap((item): AiEvidenceClaim[] => {
    if (!isRecord(item) || typeof item.text !== 'string' || !Array.isArray(item.citationIds)) return []
    if (item.citationIds.some((id) => typeof id !== 'string')) return []
    return [{
      text: item.text,
      citationIds: item.citationIds as string[],
      ...(typeof item.quote === 'string' && item.quote.trim() ? { quote: item.quote } : {}),
    }]
  })
  return claims.length ? claims : undefined
}

function parseChatMessage(value: unknown, v2: boolean): AiEvidenceChatMessage | null {
  if (!isRecord(value) || (value.role !== 'user' && value.role !== 'assistant') || typeof value.content !== 'string') return null
  const message: AiEvidenceChatMessage = { role: value.role, content: value.content }
  if (!v2) return message
  // 选区锚点挂在**用户**那条消息上（这一问基于哪段原文），所以不能跟着助手的早退一起丢。
  const userContext = parseChatContext(value.context)
  if (value.role !== 'assistant') {
    if (userContext) message.context = userContext
    return message
  }
  if ('citations' in value) {
    if (!Array.isArray(value.citations) || !value.citations.every(isChatCitation)) return null
    message.citations = value.citations
  }
  // 不读这段，重开侧栏后每条回答都会退化成「旧版回答，未逐条对应」，徽标也一并丢失。
  const claims = parseChatClaims(value.claims)
  if (claims) message.claims = claims
  // 与 aiReplaceChat 的白名单保持一致：少了 disabled，读者关掉核验后存下的回答，
  // 重开侧栏就会丢掉徽标，界面只能显示成「未校验」。
  if (value.verification === 'verified' || value.verification === 'partial'
    || value.verification === 'not_run' || value.verification === 'disabled') {
    message.verification = value.verification
  }
  if (typeof value.droppedClaims === 'number' && Number.isSafeInteger(value.droppedClaims) && value.droppedClaims >= 0) {
    message.droppedClaims = value.droppedClaims
  }
  if ('uptoChapterId' in value) {
    if (typeof value.uptoChapterId !== 'string') return null
    message.uptoChapterId = value.uptoChapterId
  }
  if ('stopped' in value) {
    if (typeof value.stopped !== 'boolean') return null
    if (value.stopped) message.stopped = true
  }
  if (value.scope === 'book' || value.scope === 'general') {
    message.scope = value.scope
  }
  message.externalSources = parseExternalSources(value.externalSources)
  // 思考链与选区锚点同样要跟着回放：丢了它们，重开侧栏后回答看不出跑过哪些工具，
  // 追问也找不到原文出处。
  const steps = parseChatSteps(value.steps)
  if (steps) message.steps = steps
  if (userContext) message.context = userContext
  return message
}

/** 思考链的宽容读取：坏掉的单步丢掉，绝不让整条消息作废。 */
function parseChatSteps(value: unknown): AiChatStep[] | undefined {
  if (!Array.isArray(value)) return undefined
  const steps: AiChatStep[] = []
  for (const step of value) {
    if (!isRecord(step)) continue
    if (typeof step.label !== 'string' || !step.label) continue
    if (step.state !== 'running' && step.state !== 'done' && step.state !== 'error') continue
    steps.push({ label: step.label, state: step.state })
  }
  return steps.length ? steps : undefined
}

/** 选区锚点的宽容读取；一条都不合法时返回 undefined（与旧记录同义）。 */
function parseChatContext(value: unknown): AiChatContextAnchor[] | undefined {
  if (!Array.isArray(value)) return undefined
  const anchors: AiChatContextAnchor[] = []
  for (const item of value) {
    if (!isRecord(item) || item.kind !== 'selection') continue
    if (typeof item.chapterId !== 'string' || typeof item.chapterTitle !== 'string') continue
    if (typeof item.excerpt !== 'string' || typeof item.label !== 'string') continue
    const anchor: AiChatContextAnchor = {
      kind: 'selection',
      chapterId: item.chapterId,
      chapterTitle: item.chapterTitle,
      excerpt: item.excerpt,
      label: item.label,
    }
    if (typeof item.start === 'number') anchor.start = item.start
    if (typeof item.end === 'number') anchor.end = item.end
    anchors.push(anchor)
  }
  return anchors.length ? anchors : undefined
}

/**
 * 外部 MCP 来源的宽容读取：字段不合法的条目单独丢掉，绝不让整条消息作废。
 * 旧记录没有这个字段，返回空数组，界面不渲染这一组（与 citations 的「undefined = 旧记录」语义分开）。
 */
function parseExternalSources(value: unknown): ExternalSource[] {
  if (!Array.isArray(value)) return []
  const sources: ExternalSource[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id) continue
    if (typeof item.title !== 'string' || typeof item.providerName !== 'string') continue
    if (typeof item.excerpt !== 'string') continue
    sources.push({
      id: item.id,
      providerName: item.providerName,
      title: item.title,
      // 只放行 http(s)：持久化文件可能被手改，javascript: / 相对路径不能原样进侧栏渲染。
      ...(typeof item.url === 'string' && /^https?:\/\//i.test(item.url) ? { url: item.url } : {}),
      excerpt: item.excerpt.slice(0, 300),
    })
  }
  return sources
}

// ---------------------------------------------------------------------------
// 问答会话（<书>/ai/chats.json）
//
// 为什么拆成多条线程：一本书里「问人物线」「问这卷剧情」「问伏笔」是三种不同的
// 上下文，挤在一条历史里既互相污染，也没法各自重问。文件从 chat.json 的
// `{version, messages}` 换成 `{version:1, activeThreadId, threads[]}`，每条线程
// 各自沿用原来的 40 条裁剪与消息解析规则。
// ---------------------------------------------------------------------------

/** 每本书最多几条线程：再多会话栏就滚不动了，也确实该删了。 */
export const AI_CHAT_THREAD_LIMIT = 20
/** 旧 chat.json 迁成的唯一线程用固定 id：迁移幂等，重启不会长出第二条。 */
export const DEFAULT_CHAT_THREAD_ID = 'default'
/** 旧 chat.json 读出来的那条线程的标题。 */
export const DEFAULT_CHAT_THREAD_TITLE = '默认会话'
/** 会话 id 会进 IPC 与文件名判断，收紧到 URL-safe 短 id。 */
const CHAT_THREAD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** 自动标题取问题前多少个字符：够认出一句话，又不至于把会话栏撑爆。 */
const CHAT_THREAD_TITLE_LENGTH = 24

function chatThreadsPath(bookId: string): string {
  return join(bookDir(bookId), 'ai', 'chats.json')
}

function legacyChatPath(bookId: string): string {
  return join(bookDir(bookId), 'ai', 'chat.json')
}

function emptyChatThreads(): AiChatThreadsFile {
  return { version: 1, activeThreadId: '', threads: [] }
}

/** 读不到文件就当没有；只有「读到了但解析不了」才算坏文件。 */
async function readTextOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf-8')
  } catch {
    return null
  }
}

/**
 * 逐条宽容解析消息。
 *
 * 为什么不再「一条坏就整份作废」：线程是容器，一条脏记录不该让读者连整条会话都打不开；
 * 丢掉那一条、留下其余，仍是读者眼里的那份历史。`v2` 由文件版本决定 —— 旧 v1 文件本来
 * 就没有引用/停止这些附加字段，按 v2 判会把它们全判成坏消息。
 */
function parseThreadMessages(value: unknown, v2: boolean): AiEvidenceChatMessage[] {
  if (!Array.isArray(value)) return []
  const parsed = value.map((message) => parseChatMessage(message, v2))
  return trimChatPairs(parsed.filter((message): message is AiEvidenceChatMessage => message !== null))
}

function parseChatThread(value: unknown): AiChatThread | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !CHAT_THREAD_ID_PATTERN.test(value.id)) return null
  const updatedAt = typeof value.updatedAt === 'string' ? value.updatedAt : now()
  return {
    id: value.id,
    title: typeof value.title === 'string' ? value.title : '',
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : updatedAt,
    updatedAt,
    messages: parseThreadMessages(value.messages, true),
  }
}

/** 线程按最近更新在前：会话栏、active 回退都认这一个顺序，存储层只排一次。 */
function byUpdatedAtDesc(left: AiChatThread, right: AiChatThread): number {
  return right.updatedAt.localeCompare(left.updatedAt)
}

/**
 * 统一收口：去重、裁剪、校验 active 指向。
 *
 * 读和写都过这里：历史文件可能被老版本或手改塞进超限/重复/悬空 active，
 * 只在写时收口的话，界面读出来的会是修正前的形状。
 */
function normalizeChatThreads(file: AiChatThreadsFile): AiChatThreadsFile {
  const seen = new Set<string>()
  const threads = file.threads
    .filter((thread) => {
      if (seen.has(thread.id)) return false
      seen.add(thread.id)
      return true
    })
    .map((thread) => ({ ...thread, messages: trimChatPairs(thread.messages) }))
    .sort(byUpdatedAtDesc)
    .slice(0, AI_CHAT_THREAD_LIMIT)
  // 线程被裁掉或删掉后 active 可能悬空：落到最新的那条，一条都没有就空置。
  const activeThreadId = threads.some((thread) => thread.id === file.activeThreadId)
    ? file.activeThreadId
    : threads[0]?.id ?? ''
  return { version: 1, activeThreadId, threads }
}

function parseChatThreadsText(text: string): AiChatThreadsFile | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.threads)) return null
  const threads = data.threads.map(parseChatThread).filter((thread): thread is AiChatThread => thread !== null)
  // 原文声称有线程却一条都解析不出来 = 文件坏了；真的空数组才是「这本书还没会话」。
  if (data.threads.length > 0 && threads.length === 0) return null
  return normalizeChatThreads({
    version: 1,
    activeThreadId: typeof data.activeThreadId === 'string' ? data.activeThreadId : '',
    threads,
  })
}

/**
 * 旧 ai/chat.json：`undefined` = 没有这份文件；`'corrupt'` = 有但读不出来。
 *
 * 迁移只在内存里发生：读历史不该产生写盘（打开侧栏就改写书库是很脏的副作用），
 * 真正的 chats.json 由下一次写操作整体落成。
 */
async function readLegacyChatThread(bookId: string): Promise<AiChatThread | 'corrupt' | undefined> {
  const text = await readTextOrNull(legacyChatPath(bookId))
  if (text === null) return undefined
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return 'corrupt'
  }
  if (!isRecord(data) || (data.version !== 1 && data.version !== 2) || !Array.isArray(data.messages)) return 'corrupt'
  const updatedAt = typeof data.updatedAt === 'string' ? data.updatedAt : now()
  return {
    id: DEFAULT_CHAT_THREAD_ID,
    title: DEFAULT_CHAT_THREAD_TITLE,
    createdAt: updatedAt,
    updatedAt,
    messages: parseThreadMessages(data.messages, data.version === 2),
  }
}

export interface AiChatThreadsState {
  file: AiChatThreadsFile
  /** 历史文件存在但读不出来：按「没有会话」处理，同时把可读原因带给上层。 */
  corrupt: boolean
  /** 本次是从旧 chat.json 读出来的：还没落盘。 */
  migrated: boolean
}

/** 读整份会话集合（永不抛）。读不到 chats.json 时回落到旧 chat.json。 */
export async function readChatThreadsState(bookId: string): Promise<AiChatThreadsState> {
  const text = await readTextOrNull(chatThreadsPath(bookId))
  if (text !== null) {
    const file = parseChatThreadsText(text)
    return file
      ? { file, corrupt: false, migrated: false }
      : { file: emptyChatThreads(), corrupt: true, migrated: false }
  }
  const legacy = await readLegacyChatThread(bookId)
  if (legacy === undefined) return { file: emptyChatThreads(), corrupt: false, migrated: false }
  if (legacy === 'corrupt') return { file: emptyChatThreads(), corrupt: true, migrated: false }
  return {
    file: { version: 1, activeThreadId: DEFAULT_CHAT_THREAD_ID, threads: [legacy] },
    corrupt: false,
    migrated: true,
  }
}

export async function readChatThreads(bookId: string): Promise<AiChatThreadsFile> {
  return (await readChatThreadsState(bookId)).file
}

/** 整份落盘。只写 chats.json：chat.json 原样留着，供旧版本回退时查看最后状态。 */
export async function writeChatThreads(
  bookId: string,
  file: AiChatThreadsFile,
  options: AtomicWriteOptions = {},
): Promise<AiChatThreadsFile> {
  const normalized = normalizeChatThreads(file)
  await mkdir(join(bookDir(bookId), 'ai'), { recursive: true })
  await atomicWriteText(chatThreadsPath(bookId), JSON.stringify(normalized, null, 2), options)
  return normalized
}

export type ChatThreadLookup =
  | { ok: true; threadId: string; messages: AiEvidenceChatMessage[]; updatedAt: string; corrupt: boolean }
  | { ok: false; message: string }

function chatThreadMissing(threadId: string): { ok: false; message: string } {
  return { ok: false, message: `会话不存在，请刷新会话列表（${threadId}）` }
}

/**
 * 解析出确定的那条线程：给了 id 就必须存在（不静默落回默认线程），
 * 没给就用 active；一本书还没有任何线程时返回空串 + 空消息。
 */
export async function readChatThread(bookId: string, threadId?: string): Promise<ChatThreadLookup> {
  const state = await readChatThreadsState(bookId)
  const wanted = threadId ?? state.file.activeThreadId
  if (!wanted) return { ok: true, threadId: '', messages: [], updatedAt: now(), corrupt: state.corrupt }
  const thread = state.file.threads.find((item) => item.id === wanted)
  if (!thread) {
    // 指定了 id 却找不到：宁可报错，也不要让这一轮问答悄悄写进别的会话。
    return threadId ? chatThreadMissing(threadId) : { ok: true, threadId: '', messages: [], updatedAt: now(), corrupt: state.corrupt }
  }
  return {
    ok: true,
    threadId: thread.id,
    messages: thread.messages,
    updatedAt: thread.updatedAt,
    corrupt: state.corrupt,
  }
}

/** `readChat` 的线程版：拿不到指定线程时抛错，交给 handler 摊成中文文案。 */
export async function readChat(
  bookId: string,
  threadId?: string,
): Promise<AiChatFileV2 & { threadId: string }> {
  const found = await readChatThread(bookId, threadId)
  if (!found.ok) throw new Error(found.message)
  return { version: 2, messages: found.messages, updatedAt: found.updatedAt, threadId: found.threadId }
}

/** 会话标题：问题压平空白（含换行）后取前 24 个字符，超出补省略号。 */
export function chatThreadTitleFromQuestion(question: string): string {
  const flat = question.replace(/\s+/g, ' ').trim()
  // 按码点切：直接把 emoji 劈成两半会得到替换字符。
  const chars = Array.from(flat)
  return chars.length <= CHAT_THREAD_TITLE_LENGTH
    ? flat
    : `${chars.slice(0, CHAT_THREAD_TITLE_LENGTH).join('')}…`
}

function newChatThreadId(file: AiChatThreadsFile): string {
  const taken = new Set(file.threads.map((thread) => thread.id))
  // 第一条隐式会话沿用旧文件的固定 id，回退与迁移都指向同一条。
  if (!taken.has(DEFAULT_CHAT_THREAD_ID)) return DEFAULT_CHAT_THREAD_ID
  let id = ''
  do {
    id = `th_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  } while (taken.has(id))
  return id
}

export interface ChatThreadWriteOptions extends AtomicWriteOptions {
  /** 缺省 = 当前 active 线程。给了就必须存在，否则抛错（见下）。 */
  threadId?: string
}

/**
 * 把整段消息写进某条线程（缺省 active）。
 *
 * 只动这一条线程的消息与 updatedAt，其余线程原样保留 —— 分线程的意义就在于
 * 两条会话各问各的、互不覆盖。加了 per-book 锁：读写整份文件是 read-modify-write，
 * 两个线程同时保存时无锁会互相丢更新。
 */
export async function writeChat(
  bookId: string,
  messages: readonly AiEvidenceChatMessage[],
  options: ChatThreadWriteOptions = {},
): Promise<void> {
  await withBookLock(bookId, async () => {
    const { file } = await readChatThreadsState(bookId)
    const trimmed = trimChatPairs(messages)
    const wanted = options.threadId ?? file.activeThreadId
    const existing = wanted ? file.threads.find((thread) => thread.id === wanted) : undefined
    if (options.threadId && !existing) {
      // 显式指定却找不到：不能静默落回默认线程，否则读者以为写进了 A 会话，其实进了 B。
      throw new Error('会话不存在，请刷新会话列表')
    }
    const timestamp = now()
    let threads: AiChatThread[]
    let activeThreadId: string
    if (existing) {
      threads = file.threads.map((thread) => (thread.id === existing.id
        ? { ...thread, messages: trimmed, updatedAt: timestamp }
        : thread))
      activeThreadId = file.activeThreadId
    } else {
      // 旧调用方（划词提问等）不带 threadId、且这本书还没有任何会话：按需开一条，
      // 否则消息无处可落。标题留空，首次提问后由 markChatThreadStarted 补上。
      const id = wanted || newChatThreadId(file)
      threads = [...file.threads, { id, title: '', createdAt: timestamp, updatedAt: timestamp, messages: trimmed }]
      activeThreadId = file.activeThreadId || id
    }
    await writeChatThreads(bookId, { version: 1, activeThreadId, threads }, options)
  })
}

/**
 * 发起一轮问答时把线程设为 active，并在它还是空的时候用问题补标题。
 *
 * 为什么在任务开跑前调用：流式回答先落盘的场景下，等任务发起再补标题就晚了——
 * 线程已经不再「空」，自动标题永远轮不到。已有标题一律不覆盖。
 */
export async function markChatThreadStarted(bookId: string, threadId: string, question: string): Promise<void> {
  if (!threadId) return
  await withBookLock(bookId, async () => {
    const { file } = await readChatThreadsState(bookId)
    const thread = file.threads.find((item) => item.id === threadId)
    if (!thread) return
    const title = thread.title.trim() ? thread.title : chatThreadTitleFromQuestion(question)
    await writeChatThreads(bookId, {
      version: 1,
      activeThreadId: threadId,
      threads: file.threads.map((item) => (item.id === threadId ? { ...item, title } : item)),
    })
  })
}

/**
 * 发起问答前确定线程：缺省用 active；一本书一条会话都没有时按需建一条。
 *
 * 「按需建」是旧调用方（不带 threadId）仍然可用的前提；显式传了不存在的 id 则一律报错。
 */
export async function prepareChatThread(
  bookId: string,
  threadId?: string,
): Promise<{ ok: true; threadId: string } | { ok: false; message: string }> {
  if (threadId) {
    const found = await readChatThread(bookId, threadId)
    return found.ok ? { ok: true, threadId } : found
  }
  const state = await readChatThreadsState(bookId)
  if (state.file.activeThreadId) return { ok: true, threadId: state.file.activeThreadId }
  const timestamp = now()
  const id = newChatThreadId(state.file)
  await writeChatThreads(bookId, {
    version: 1,
    activeThreadId: id,
    threads: [{ id, title: '', createdAt: timestamp, updatedAt: timestamp, messages: [] }],
  })
  return { ok: true, threadId: id }
}

/** 新建一条会话并切过去。到上限时直接把可读原因交回去。 */
export async function createChatThread(
  bookId: string,
  title?: string,
): Promise<{ ok: true; threadId: string } | { ok: false; message: string }> {
  return withBookLock(bookId, async () => {
    const state = await readChatThreadsState(bookId)
    if (state.file.threads.length >= AI_CHAT_THREAD_LIMIT) {
      return { ok: false as const, message: `会话数量已达上限（${AI_CHAT_THREAD_LIMIT}），请先删除不用的会话` }
    }
    const timestamp = now()
    const id = newChatThreadId(state.file)
    await writeChatThreads(bookId, {
      version: 1,
      activeThreadId: id,
      threads: [...state.file.threads, {
        id,
        // 标题留空：第一条问题才是这条会话真正的名字（见 markChatThreadStarted）。
        title: (title ?? '').trim(),
        createdAt: timestamp,
        updatedAt: timestamp,
        messages: [],
      }],
    })
    return { ok: true as const, threadId: id }
  })
}

/**
 * 删除一条会话。删的是 active 时把 active 交给 updatedAt 最新的剩余会话，
 * 一条不剩就空置 —— 界面据此回到欢迎态，而不是指向一条已经不存在的会话。
 */
export async function deleteChatThread(
  bookId: string,
  threadId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  return withBookLock(bookId, async () => {
    const state = await readChatThreadsState(bookId)
    if (!state.file.threads.some((thread) => thread.id === threadId)) return chatThreadMissing(threadId)
    const threads = state.file.threads.filter((thread) => thread.id !== threadId)
    const activeThreadId = state.file.activeThreadId === threadId
      ? [...threads].sort(byUpdatedAtDesc)[0]?.id ?? ''
      : state.file.activeThreadId
    await writeChatThreads(bookId, { version: 1, activeThreadId, threads })
    return { ok: true as const }
  })
}

export type AiMemoryCollection = 'characters' | 'relations' | 'foreshadows' | 'events'
type AiMemoryIdKind = 'character' | 'relation' | 'foreshadow' | 'event'

function isAiCitation(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.chapterId === 'string' &&
    typeof value.chapterTitle === 'string' &&
    Number.isSafeInteger(value.paragraphIndex) && Number(value.paragraphIndex) >= 0 &&
    typeof value.excerpt === 'string' &&
    Array.from(value.excerpt).length >= 80 && Array.from(value.excerpt).length <= 160
}

function isAiMemoryBase(value: unknown): value is AiMemoryBase & Record<string, unknown> {
  return isRecord(value) &&
    typeof value.id === 'string' && value.id.length > 0 &&
    typeof value.summary === 'string' &&
    Array.isArray(value.sources) && value.sources.length > 0 && value.sources.every(isAiCitation) &&
    (value.accuracy === 'normal' || value.accuracy === 'review' || value.accuracy === 'uncertain') &&
    (value.userEditedSummary === undefined || typeof value.userEditedSummary === 'boolean') &&
    typeof value.updatedAt === 'string'
}

export function isAiMemoryFile(value: unknown): value is AiMemoryFile {
  if (!isRecord(value) || value.version !== 1 || typeof value.updatedAt !== 'string') return false
  if (value.uptoChapterId !== undefined && typeof value.uptoChapterId !== 'string') return false
  if (value.coveredChapterIds !== undefined &&
    (!Array.isArray(value.coveredChapterIds) || !value.coveredChapterIds.every((id) => typeof id === 'string'))) return false
  const isReveal = (reveal: unknown): boolean => reveal === undefined
    || (isRecord(reveal) && typeof reveal.alias === 'string' && isAiCitation(reveal.source))
  const isFaction = (faction: unknown): boolean => faction === undefined
    || (isRecord(faction) && typeof faction.name === 'string' && isAiCitation(faction.source))
  if (!Array.isArray(value.characters) || !value.characters.every((item) =>
    isAiMemoryBase(item) && typeof item.name === 'string' && Array.isArray(item.aliases) &&
    (item.userEditedAliases === undefined || typeof item.userEditedAliases === 'boolean') &&
    item.aliases.every((alias) => typeof alias === 'string') && typeof item.role === 'string' &&
    typeof item.status === 'string' && isReveal(item.reveal) && isFaction(item.faction))) return false
  const isStages = (stages: unknown): boolean => stages === undefined
    || (Array.isArray(stages) && stages.every((stage) =>
      isRecord(stage) && typeof stage.type === 'string' && isAiCitation(stage)))
  if (!Array.isArray(value.relations) || !value.relations.every((item) =>
    isAiMemoryBase(item) && typeof item.from === 'string' && typeof item.to === 'string' &&
    typeof item.relation === 'string' && typeof item.status === 'string' &&
    isStages(item.stages))) return false
  if (!Array.isArray(value.foreshadows) || !value.foreshadows.every((item) =>
    isAiMemoryBase(item) && typeof item.desc === 'string' &&
    (item.status === 'open' || item.status === 'resolved' || item.status === 'uncertain'))) return false
  if (!Array.isArray(value.events) || !value.events.every((item) =>
    isAiMemoryBase(item) && typeof item.title === 'string' && Array.isArray(item.participants) &&
    item.participants.every((participant) => typeof participant === 'string') &&
    typeof item.result === 'string')) return false
  const ids = [...value.characters, ...value.relations, ...value.foreshadows, ...value.events]
    .map((item) => item.id)
  return new Set(ids).size === ids.length
}

export function stableAiMemoryId(
  kind: AiMemoryIdKind,
  primaryKey: string,
  firstSourceId: string,
): string {
  const normalizedKey = primaryKey.normalize('NFKC').trim().toLocaleLowerCase('zh-CN').replace(/\s+/g, ' ')
  const normalizedSource = firstSourceId.normalize('NFKC').trim()
  const digest = createHash('sha256')
    .update(`${kind}\0${normalizedKey}\0${normalizedSource}`)
    .digest('hex')
    .slice(0, 16)
  return `${kind}-${digest}`
}

export async function readAiMemory(bookId: string): Promise<AiMemoryFile | null> {
  try {
    const value: unknown = JSON.parse(await readFile(join(bookDir(bookId), 'ai', 'memory.json'), 'utf-8'))
    return isAiMemoryFile(value) ? value : null
  } catch {
    return null
  }
}

export async function readAiMemoryCompat(bookId: string): Promise<AiMemoryFile | CharacterCard | null> {
  const memory = await readAiMemory(bookId)
  return memory ?? readCharacterCard(bookId)
}

export async function writeAiMemory(
  bookId: string,
  memory: AiMemoryFile,
  options: AtomicWriteOptions = {},
): Promise<void> {
  if (!isAiMemoryFile(memory)) throw new Error('小说记忆数据格式无效')
  const content = JSON.stringify(memory, null, 2)
  await mkdir(join(bookDir(bookId), 'ai'), { recursive: true })
  await atomicWriteText(
    join(bookDir(bookId), 'ai', 'memory.json'),
    content,
    options,
  )
}

function emptyBookUsage(updatedAt = now()): AiBookUsage {
  return { calls: 0, inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, updatedAt }
}

function finiteToken(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function isAiBookUsage(value: unknown): value is AiBookUsage {
  return isRecord(value) &&
    finiteToken(value.calls) === value.calls &&
    finiteToken(value.inputTokens) === value.inputTokens &&
    finiteToken(value.outputTokens) === value.outputTokens &&
    finiteToken(value.cacheHitTokens) === value.cacheHitTokens &&
    finiteToken(value.cacheMissTokens) === value.cacheMissTokens &&
    typeof value.updatedAt === 'string'
}

export async function readAiUsage(bookId: string): Promise<AiBookUsage> {
  try {
    const value: unknown = JSON.parse(await readFile(join(bookDir(bookId), 'ai', 'usage.json'), 'utf-8'))
    return isAiBookUsage(value) ? value : emptyBookUsage()
  } catch {
    return emptyBookUsage()
  }
}

export async function recordAiUsage(
  bookId: string,
  usage: AiUsage | undefined,
  options: AtomicWriteOptions = {},
): Promise<AiBookUsage> {
  return withBookLock(bookId, async () => {
    await mkdir(join(bookDir(bookId), 'ai'), { recursive: true })
    const current = await readAiUsage(bookId)
    const updatedAt = now()
    const next: AiBookUsage = {
      calls: current.calls + 1,
      inputTokens: current.inputTokens + finiteToken(usage?.inputTokens),
      outputTokens: current.outputTokens + finiteToken(usage?.outputTokens),
      cacheHitTokens: current.cacheHitTokens + finiteToken(usage?.cacheHitTokens),
      cacheMissTokens: current.cacheMissTokens + finiteToken(usage?.cacheMissTokens),
      updatedAt,
    }
    await atomicWriteText(join(bookDir(bookId), 'ai', 'usage.json'), JSON.stringify(next, null, 2), options)
    return next
  })
}

export async function correctAiCharacterAliases(
  bookId: string,
  itemId: string,
  aliases: readonly string[],
  options: AtomicWriteOptions = {},
): Promise<{ character: AiMemoryCharacter; affectedChapterIds: string[] }> {
  return withBookLock(bookId, async () => {
    const memory = await readAiMemory(bookId)
    if (!memory) throw new Error('尚未生成小说记忆')
    const corrected = correctCharacterAliases(memory, itemId, aliases, now())
    await writeAiMemory(bookId, corrected.memory, options)
    return { character: corrected.character, affectedChapterIds: corrected.affectedChapterIds }
  })
}

export async function correctAiMemorySummary(
  bookId: string,
  kind: MemoryItemKind,
  itemId: string,
  summary: string,
  options: AtomicWriteOptions = {},
): Promise<{ item: AiMemoryBase; affectedChapterIds: string[] }> {
  return withBookLock(bookId, async () => {
    const memory = await readAiMemory(bookId)
    if (!memory) throw new Error('尚未生成小说记忆')
    const corrected = correctMemorySummary(memory, kind, itemId, summary, now())
    await writeAiMemory(bookId, corrected.memory, options)
    return { item: corrected.item, affectedChapterIds: corrected.affectedChapterIds }
  })
}

export async function markAiMemoryAccuracy(
  bookId: string,
  collection: AiMemoryCollection,
  itemId: string,
  accuracy: Exclude<AiMemoryBase['accuracy'], 'normal'>,
  options: AtomicWriteOptions = {},
): Promise<AiMemoryBase> {
  if (accuracy !== 'review' && accuracy !== 'uncertain') throw new Error('记忆准确性状态无效')
  return withBookLock(bookId, async () => {
    const memory = await readAiMemory(bookId)
    if (!memory) throw new Error('尚未生成小说记忆')
    const item = memory[collection].find((candidate) => candidate.id === itemId)
    if (!item) throw new Error('记忆条目不存在')
    const updatedAt = now()
    item.accuracy = accuracy
    item.updatedAt = updatedAt
    memory.updatedAt = updatedAt
    await writeAiMemory(bookId, memory, options)
    return item
  })
}

async function readCharacterCard(bookId: string): Promise<CharacterCard | null> {
  try {
    return JSON.parse(await readFile(join(bookDir(bookId), 'ai', 'characters.json'), 'utf-8')) as CharacterCard
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// bootstrap book (from download or import)
// ---------------------------------------------------------------------------

export async function createBookFromBootstrap(opts: {
  bookId: string
  title: string
  author: string
  sourceUrl?: string
  sourceHost?: string
  importType: ImportType
  chapterTitles: string[]
  chapterUrls?: (string | undefined)[]
  coverUrl?: string
}): Promise<Book> {
  // 建书与删除同锁串行：删除先完成则这是重新建书（清墓碑），
  // 建书先完成则删除搬走的是新书，不会出现半删半建的僵尸目录。
  return bookMutationContext.run(true, () =>
    withBookLock(opts.bookId, async () => {
      deletedBookIds.delete(opts.bookId)
      return createBookFromBootstrapLocked(opts)
    }),
  )
}

async function createBookFromBootstrapLocked(opts: {
  bookId: string
  title: string
  author: string
  sourceUrl?: string
  sourceHost?: string
  importType: ImportType
  chapterTitles: string[]
  chapterUrls?: (string | undefined)[]
  coverUrl?: string
}): Promise<Book> {
  const dir = bookDir(opts.bookId)
  await mkdir(join(dir, 'chapters'), { recursive: true })
  await mkdir(join(dir, 'ai'), { recursive: true })

  const chapters: ChapterMeta[] = opts.chapterTitles.map((title, i) => {
    const url = opts.chapterUrls?.[i]
    const meta: ChapterMeta = {
      id: `c${pad4(i + 1)}`,
      index: i + 1,
      title,
      file: `chapters/${pad4(i + 1)}.json`,
      status: 'pending' as ChapterStatus,
    }
    if (url) meta.url = url
    return meta
  })

  const book: Book = {
    id: opts.bookId,
    title: opts.title,
    author: opts.author,
    tags: [],
    sourceUrl: opts.sourceUrl,
    sourceHost: opts.sourceHost,
    importType: opts.importType,
    createdAt: now(),
    updatedAt: now(),
    status: 'partial',
    chapters,
    progress: null,
  }
  await saveBookUnlocked(book)
  return book
}

const COVER_MAX_BYTES = 8 * 1024 * 1024
const COVER_STALE_NAMES = ['cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp'] as const

function coverDestName(sourcePath: string): 'cover.jpg' | 'cover.png' | 'cover.webp' | null {
  const ext = extname(sourcePath || '').toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'cover.jpg'
  if (ext === '.png') return 'cover.png'
  if (ext === '.webp') return 'cover.webp'
  return null
}

export async function updateMeta(payload: {
  bookId: string
  title: string
  author: string
  tags: string[]
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const title = typeof payload.title === 'string' ? payload.title.trim() : ''
  if (!title) return { ok: false, message: '书名不能为空' }
  const author = typeof payload.author === 'string' ? payload.author.trim() : ''
  const tags = normalizeTags(payload.tags)
  const bookId = payload.bookId
  if (!(await bookExists(bookId))) return { ok: false, message: '书不存在' }
  return withBookLock(bookId, async () => {
    let book: Book
    try {
      book = await loadBookUnlocked(bookId)
    } catch {
      return { ok: false, message: '书不存在' }
    }
    book.title = title
    book.author = author
    book.tags = tags
    await saveBookUnlocked(book)
    await upsertIndexItem(book)
    return { ok: true }
  })
}

export async function setCover(payload: {
  bookId: string
  sourcePath: string
}): Promise<{ ok: true; coverPath: string } | { ok: false; message: string }> {
  const sourcePath = typeof payload.sourcePath === 'string' ? payload.sourcePath.trim() : ''
  if (!sourcePath) return { ok: false, message: '封面文件不存在' }
  const destName = coverDestName(sourcePath)
  if (!destName) return { ok: false, message: '仅支持 jpg、png、webp' }
  let sourceStat: Awaited<ReturnType<typeof stat>>
  try {
    sourceStat = await stat(sourcePath)
  } catch {
    return { ok: false, message: '封面文件不存在' }
  }
  if (!sourceStat.isFile()) return { ok: false, message: '封面文件不存在' }
  if (sourceStat.size > COVER_MAX_BYTES) return { ok: false, message: '封面不能超过 8MB' }
  const bookId = payload.bookId
  if (!(await bookExists(bookId))) return { ok: false, message: '书不存在' }
  return withBookLock(bookId, async () => {
    let book: Book
    try {
      book = await loadBookUnlocked(bookId)
    } catch {
      return { ok: false, message: '书不存在' }
    }
    const destPath = join(bookDir(bookId), destName)
    await cp(sourcePath, destPath)
    for (const name of COVER_STALE_NAMES) {
      if (name === destName) continue
      await rm(join(bookDir(bookId), name), { force: true }).catch(() => {})
    }
    book.coverPath = destName
    await saveBookUnlocked(book)
    await upsertIndexItem(book)
    return { ok: true, coverPath: destName }
  })
}

export async function writeChapterFile(bookId: string, chapterId: string, data: ChapterFile): Promise<void> {
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    const meta = book.chapters.find((c) => c.id === chapterId)
    if (!meta) throw new Error(`章节 ${chapterId} 不存在`)
    const toWrite: ChapterFile = { ...data }
    if (shouldPromoteReady(toWrite)) {
      toWrite.status = 'ready'
      delete toWrite.failCode
    }
    await persistChapterJson(bookId, meta.file, toWrite)
    // 正文刚刚被改写：字数表作废（book.json 不一定跟着变，光靠它的 mtime 挡不住）。
    invalidateChapterStats(bookId)
    const nextStatus = toWrite.status
    let dirty = false
    if (nextStatus && meta.status !== nextStatus) {
      applyChapterStatus(meta, nextStatus, {
        failCode: toWrite.failCode,
        failMessage: toWrite.failMessage,
        url: toWrite.url,
        unlockedBy: toWrite.unlockedBy,
      })
      dirty = true
    } else {
      // 状态没变也要跟上来源标记：重下后「这章是恢复来的」不该留在旧值上
      if (nextStatus === 'ready' && meta.unlockedBy !== toWrite.unlockedBy) {
        applyChapterStatus(meta, 'ready', { unlockedBy: toWrite.unlockedBy })
        dirty = true
      }
      if (toWrite.url && meta.url !== toWrite.url) {
        meta.url = toWrite.url
        if (nextStatus === 'ready') delete meta.suggestedUrl
        dirty = true
      }
      if (nextStatus === 'ready' && (meta.failCode || meta.failMessage)) {
        applyChapterStatus(meta, 'ready')
        dirty = true
      }
      // 已失败再失败（重试换了个失败码/说明）：跟上新原因，别停在旧值上
      if (nextStatus === 'failed' && (meta.failCode !== toWrite.failCode || meta.failMessage !== toWrite.failMessage)) {
        applyChapterStatus(meta, 'failed', { failCode: toWrite.failCode, failMessage: toWrite.failMessage })
        dirty = true
      }
    }
    if (dirty) await saveBookUnlocked(book)
  })
}

/**
 * 批量写入章节正文：导入一本 txt 要写上千章，逐章走 `writeChapterFile`
 * 会把同一份 book.json 反复读、反复写上千次（导入卡住的主因）。
 * 这里只加一次锁、只读写一次 book.json，章节文件逐个落盘。
 */
export async function writeChaptersBatch(
  bookId: string,
  entries: Array<{ chapterId: string; file: ChapterFile }>,
): Promise<void> {
  if (entries.length === 0) return
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    const byId = new Map(book.chapters.map((meta) => [meta.id, meta]))
    let dirty = false
    for (const entry of entries) {
      const meta = byId.get(entry.chapterId)
      if (!meta) continue
      const toWrite: ChapterFile = { ...entry.file }
      if (shouldPromoteReady(toWrite)) {
        toWrite.status = 'ready'
        delete toWrite.failCode
      }
      await persistChapterJson(bookId, meta.file, toWrite)
      if (toWrite.status && meta.status !== toWrite.status) {
        applyChapterStatus(meta, toWrite.status, {
          failCode: toWrite.failCode,
          url: toWrite.url,
          unlockedBy: toWrite.unlockedBy,
        })
        dirty = true
      } else if (toWrite.url && meta.url !== toWrite.url) {
        meta.url = toWrite.url
        dirty = true
      }
    }
    if (dirty) await saveBookUnlocked(book)
  })
}

export async function markChapterStatus(
  bookId: string,
  chapterId: string,
  status: ChapterStatus,
  extra?: { failCode?: FailCode; failMessage?: string; url?: string; unlockedBy?: UnlockMethod },
): Promise<void> {
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    const meta = book.chapters.find((c) => c.id === chapterId)
    if (!meta) throw new Error(`章节 ${chapterId} 不存在`)
    applyChapterStatus(meta, status, extra)
    await saveBookUnlocked(book)
  })
}

export async function refreshBookStatus(bookId: string, status?: Book['status']): Promise<void> {
  await withBookLock(bookId, async () => {
    const book = await loadBookUnlocked(bookId)
    if (status) book.status = status
    else applyOverallStatus(book)
    await saveBookUnlocked(book)
  })
}

/**
 * 退出或被杀掉时 book.json 可能永远停在 downloading：没有任务在跑却显示下载中。
 * 启动时按实际章节重算一次，返回修复的本数。
 */
export async function recoverInterruptedStatus(
  items?: readonly Pick<BookListItem, 'id' | 'status'>[],
): Promise<number> {
  let fixed = 0
  for (const item of items ?? (await listBooks())) {
    if (item.status !== 'downloading') continue
    await refreshBookStatus(item.id)
    fixed += 1
  }
  return fixed
}

/** 阅读器自定义资产：字体与背景图。文件名白名单与各协议（spbf-font://u、spbf-image://b）一致。 */
export type ReaderAssetKind = 'font' | 'background'

const READER_ASSET_DIR: Record<ReaderAssetKind, string> = { font: 'fonts', background: 'backgrounds' }
const READER_ASSET_EXT: Record<ReaderAssetKind, RegExp> = {
  font: /\.(ttf|otf|woff2)$/i,
  background: /\.(png|jpe?g|webp|gif|avif)$/i,
}
/** 字体可能到 20MB 级（中文全量），背景图一般几 MB；超出即拒绝，防止把书库目录当垃圾场。 */
const READER_ASSET_MAX_BYTES: Record<ReaderAssetKind, number> = { font: 40 * 1024 * 1024, background: 20 * 1024 * 1024 }

export interface ReaderAssetImport {
  fileName: string
  bytes: number
}

/**
 * 把用户选的字体 / 背景图复制进书库目录，返回安全文件名。
 * 只认纯 ASCII 文件名（与协议白名单同口径）；重名内容覆盖。
 * 文件名带内容哈希后缀：同名换文件后 URL 与偏好值都会变化，
 * 渲染端才能感知「这张图/这个字体换了」而不是吃到旧缓存。
 * 写入走 withLibraryWrite：备份/恢复/迁移期间不落新文件。
 */
export async function importReaderAsset(kind: ReaderAssetKind, sourcePath: string): Promise<ReaderAssetImport> {
  if (!READER_ASSET_EXT[kind].test(sourcePath)) throw new Error('不支持的文件类型')
  const base = sourcePath.split(/[\\/]/).pop() ?? ''
  if (!/^[A-Za-z0-9._-]+$/.test(base) || base.startsWith('.')) {
    throw new Error('文件名含特殊字符，请先改成英文数字后重试')
  }
  const info = await stat(sourcePath)
  if (!info.isFile()) throw new Error('不是文件')
  if (info.size > READER_ASSET_MAX_BYTES[kind]) throw new Error('文件过大')
  const dir = join(getLibraryPath(), READER_ASSET_DIR[kind])
  const body = await readFile(sourcePath)
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 8)
  const dot = base.lastIndexOf('.')
  const stored = `${base.slice(0, dot)}.${hash}${base.slice(dot)}`
  await withLibraryWrite(async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, stored), body)
  })
  return { fileName: stored, bytes: info.size }
}
