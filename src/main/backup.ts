import { mkdir, mkdtemp, readdir, readFile, writeFile, rm, rename, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, resolve, win32 } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'
import { ASSET_DIRECTORIES, getLibraryPath, rebuildIndex } from './library'
import { ensureWebAnnotationsMigrated, libraryHasWebAnnotations, resetWebAnnotationsCache } from './webAnnotations'
import { getSettings, updateSettings } from './settings'
import {
  assertZipWithinLimits,
  declaredUncompressedSize,
  extractZipEntryBounded,
  readZipEntryBounded,
  ZipByteBudget,
  MAX_BACKUP_ENTRIES,
  MAX_BACKUP_ENTRY_BYTES,
  MAX_BACKUP_UNCOMPRESSED_BYTES,
  MAX_BACKUP_ZIP_BYTES,
  type ZipLimits,
} from './importLimits'

const SKIP_DIRS = new Set(['__trash__', '__tmp__'])

export type BackupLimits = ZipLimits & { maxZipBytes?: number }

function defaultBackupLimits(): BackupLimits {
  return {
    maxEntries: MAX_BACKUP_ENTRIES,
    maxTotalBytes: MAX_BACKUP_UNCOMPRESSED_BYTES,
    maxEntryBytes: MAX_BACKUP_ENTRY_BYTES,
    label: '备份文件',
  }
}

/** 收集书库下所有文件的相对路径；顶层跳过回收站与临时目录。 */
async function collectFiles(root: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true })
  const files: string[] = []
  for (const ent of entries) {
    if (ent.isDirectory()) {
      if (!rel && SKIP_DIRS.has(ent.name)) continue
      files.push(...(await collectFiles(root, join(rel, ent.name))))
    } else if (ent.isFile()) {
      files.push(join(rel, ent.name))
    }
  }
  return files
}

export function backupFileName(now = new Date(), automatic = false): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return (
    `spbf-${automatic ? 'auto' : 'backup'}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.zip`
  )
}

export async function createBackup(
  destDir: string,
  automatic = false,
  options: { limits?: BackupLimits } = {},
): Promise<
  | { ok: true; path: string; files: number; skipped?: string[] }
  | { ok: false; message: string }
> {
  const dir = (destDir || '').trim()
  if (!dir) return { ok: false, message: '请选择备份保存目录' }

  const lib = getLibraryPath()
  const rel = relative(resolve(lib), resolve(dir))
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) {
    return { ok: false, message: '备份目录不能位于书库内' }
  }
  const books = await rebuildIndex()
  const hasAnnotations = await libraryHasWebAnnotations()
  // 先把旧 userData 的 web-annotations.json 迁进书库根目录，再收文件：不迁就打进 zip 会漏掉所有旧标注。
  await ensureWebAnnotationsMigrated()
  // 坏书/孤儿目录隔离：一本坏书不许阻断整库备份。先逐本校验，坏的排除并点名，
  // 好书照常打包；zip 里的 index.json 同步剔除被跳过的书，恢复校验才对得上。
  let skipped: string[] = []
  let skippedIds = new Set<string>()
  try {
    const inspection = await inspectLibraryBooks(lib)
    skipped = inspection.skipped
    skippedIds = inspection.skippedIds
  } catch {
    return { ok: false, message: '无法读取书库目录' }
  }
  const goodBooks = books.filter((book) => !skippedIds.has(book.id))
  if (goodBooks.length === 0 && !hasAnnotations) {
    return {
      ok: false,
      message: skipped.length
        ? `没有可备份的好书，以下书籍已损坏或不完整：${skipped.join('；')}`
        : '书库是空的，没有可备份的内容',
    }
  }
  let files: string[]
  try {
    files = (await collectFiles(lib)).filter((name) => !skippedIds.has(name.split(/[\\/]/)[0]!))
  } catch {
    return { ok: false, message: '无法读取书库目录' }
  }
  if (files.length === 0) return { ok: false, message: '书库是空的，没有可备份的内容' }
  // 创建与恢复同一套限额：先按恢复口径预检条目数/单文件/总量，
  // 不产出恢复时会被自己拒绝的包。超限点名到文件，发布前失败。
  const limits = options.limits ?? defaultBackupLimits()
  try {
    const entries = await Promise.all(files.map(async (name) => ({
      name: name.split('\\').join('/'),
      uncompressedSize: (await stat(join(lib, name))).size,
    })))
    assertZipWithinLimits(entries, { ...limits, label: '书库备份' })
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '书库超出备份限额' }
  }

  // 目录不存在就建；建不了要给可执行的下一步，而不是把 ENOENT/EACCES 直接甩给用户。
  try {
    await mkdir(dir, { recursive: true })
  } catch (e: unknown) {
    const code = e && typeof e === 'object' && 'code' in e ? String((e as { code?: unknown }).code) : ''
    const hint = code === 'ENOENT'
      ? '目标盘或上级目录不存在，请先在文件管理器里创建该目录'
      : code === 'ENOTDIR'
        ? '路径中间有一段是文件而不是文件夹，请改选一个目录'
        : code === 'EACCES' || code === 'EPERM'
          ? '没有写入权限，请换一个有权限的目录（如「文档」或桌面）'
          : '请检查该目录是否可用'
    return { ok: false, message: `无法写入备份目录：${hint}。` }
  }

  try {
    const dest = join(dir, backupFileName(new Date(), automatic))
    const staged = `${dest}.${randomUUID()}.tmp`
    try {
      await writeArchive(lib, files, staged, skippedIds)
      const stagedSize = (await stat(staged)).size
      if (stagedSize > (limits.maxZipBytes ?? MAX_BACKUP_ZIP_BYTES)) {
        throw new Error('备份包过大，超过恢复上限，已取消发布；请拆分书库或清理大文件后重试')
      }
      await verifyArchive(staged, files)
      await rename(staged, dest)
    } catch (error) {
      await rm(staged, { force: true }).catch(() => {})
      throw error
    }
    return { ok: true, path: dest, files: files.length, ...(skipped.length ? { skipped } : {}) }
  } catch (e: unknown) {
    return { ok: false, message: e instanceof Error ? `备份写入失败：${e.message}` : '备份写入失败' }
  }
}

async function writeArchive(
  lib: string,
  files: string[],
  staged: string,
  skippedIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  const zip = new JSZip()
  for (const name of files) {
    const key = name.split('\\').join('/')
    if (!safeZipPath(key)) throw Error('书库文件名无法恢复：' + name)
    if (key === 'index.json' && skippedIds.size > 0) {
      // 被隔离的坏书不进 zip，索引里也不能留它，否则恢复时索引与目录对不上。
      const index = JSON.parse(await readFile(join(lib, name), 'utf-8')) as {
        books?: Array<{ id?: unknown }>
        mtimes?: Record<string, unknown>
      }
      index.books = (index.books ?? []).filter((book) => !skippedIds.has(String(book.id)))
      if (index.mtimes) for (const id of skippedIds) delete index.mtimes[id]
      zip.file(key, JSON.stringify(index, null, 2))
      continue
    }
    zip.file(key, await readFile(join(lib, name)))
  }
  await writeFile(staged, await zip.generateAsync({ type: 'nodebuffer' }))
}

/**
 * 逐本校验书库目录，返回坏书/孤儿目录清单（点名到书名或目录名）。
 * 孤儿目录（无 book.json 或不在索引里）与元数据/章节损坏的书都算隔离对象；
 * 索引本身读不了时抛错——那时无从判断哪本是好的，不能假装备份成功。
 */
export async function inspectLibraryBooks(
  lib: string,
): Promise<{ skipped: string[]; skippedIds: Set<string> }> {
  const entries = await readdir(lib, { withFileTypes: true }).catch(() => [])
  const directories = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('__') && !ASSET_DIRECTORIES.has(entry.name))
    .map((entry) => entry.name)
  const result = await validateContents(
    directories,
    (key) => readFile(join(lib, key), 'utf-8'),
    true,
    true,
  )
  return { skipped: result.skipped, skippedIds: new Set(result.skippedIds) }
}

/** 校验真正落盘的临时包，验证通过后才发布文件和轮换旧副本。 */
async function verifyArchive(staged: string, files: string[]): Promise<void> {
  const archive = await JSZip.loadAsync(await readFile(staged), { checkCRC32: true })
  const folders = new Set<string>()
  for (const name of files) {
    const key = name.split('\\').join('/')
    if (!archive.file(key)) throw Error('备份缺少文件：' + key)
    const top = key.split('/')[0]
    if (key.includes('/') && !top.startsWith('__') && !ASSET_DIRECTORIES.has(top)) folders.add(top)
  }
  await validateContents([...folders], async (key) => {
    const entry = archive.file(key)
    if (!entry) throw Error('备份缺少文件：' + key)
    const data = await readZipEntryBounded(entry, {
      maxEntryBytes: MAX_BACKUP_ENTRY_BYTES,
      label: '备份文件',
    })
    return data.toString('utf-8')
  }, false)
}

/** 仅删除本应用自动备份文件；手动备份及其它文件不受影响。 */
async function pruneAutoBackups(destDir: string, keep = 5): Promise<void> {
  const names = (await readdir(destDir)).filter((name) => /^spbf-auto-\d{8}-\d{6}\.zip$/.test(name)).sort()
  for (const name of names.slice(0, Math.max(0, names.length - keep))) {
    await rm(join(destDir, name), { force: true })
  }
}

export async function autoBackupDueState(
  now = new Date(),
): Promise<'disabled' | 'notDue' | 'due'> {
  const prefs = (await getSettings()).autoBackup
  if (!prefs?.destDir) return 'disabled'
  const last = Date.parse(prefs.lastSuccessAt)
  if (Number.isFinite(last) && now.getTime() - last < 7 * 24 * 60 * 60_000) return 'notDue'
  return 'due'
}

/** disabled/notDue 时清掉「暂未完成」假报：没到期/没启用不是失败。 */
async function clearAutoBackupFalseError(): Promise<void> {
  const prefs = (await getSettings()).autoBackup
  if (prefs?.lastError?.startsWith('自动备份暂未完成')) {
    await updateSettings({ autoBackup: { lastError: '' } }).catch(() => {})
  }
}

export async function runAutoBackupIfDue(now = new Date()): Promise<
  { status: 'disabled' | 'notDue' | 'created' | 'failed'; message?: string }
> {
  const state = await autoBackupDueState(now)
  if (state !== 'due') {
    await clearAutoBackupFalseError()
    return { status: state }
  }
  const destDir = (await getSettings()).autoBackup?.destDir ?? ''
  let result: Awaited<ReturnType<typeof createBackup>>
  try { result = await createBackup(destDir, true) }
  catch (error) { result = { ok: false, message: error instanceof Error ? error.message : String(error) } }
  if (!result.ok) {
    await updateSettings({ autoBackup: { lastError: result.message } })
    return { status: 'failed', message: result.message }
  }
  // 跳过坏书的包不是完整备份：不参与轮换，保留最后一份完整包，
  // 否则坏书期间每周一份残包会把完整包逐个挤掉。
  if (!result.skipped?.length) {
    try { await pruneAutoBackups(destDir) }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await updateSettings({ autoBackup: { lastSuccessAt: now.toISOString(), lastError: `备份成功，但清理旧备份失败：${message}` } })
      return { status: 'failed', message }
    }
  }
  const skippedNote = result.skipped?.length
    ? `备份完成，但跳过了损坏或不完整的书籍：${result.skipped.join('；')}`
    : ''
  await updateSettings({ autoBackup: { lastSuccessAt: now.toISOString(), lastError: skippedNote } })
  return { status: 'created', message: skippedNote ? `${result.path}（${skippedNote}）` : result.path }
}

/** 自动备份复查间隔：到期判定是每周，6 小时复查一次足够把「启动时忙」补回来。 */
export const AUTO_BACKUP_RECHECK_MS = 6 * 60 * 60_000

/**
 * 自动备份周期检查：启动后先查一次，之后每 intervalMs 复查。
 * 以前只在启动 2 秒查一次，启动时书库忙就整周跳过；现在忙只是推迟到下个周期。
 * attempt 自行处理忙/到期判定；重叠触发（上次还没跑完）直接跳过本轮。
 * 返回 stop 函数，退出时调用。
 */
export function scheduleAutoBackupChecks(
  attempt: () => Promise<void>,
  options: { initialDelayMs?: number; intervalMs?: number } = {},
): () => void {
  const initialDelayMs = options.initialDelayMs ?? 2_000
  const intervalMs = options.intervalMs ?? AUTO_BACKUP_RECHECK_MS
  let running = false
  let stopped = false
  const tick = (): void => {
    if (stopped || running) return
    running = true
    void attempt()
      .catch((error: unknown) => console.warn('自动备份检查失败：', error))
      .finally(() => {
        running = false
      })
  }
  const initial = setTimeout(tick, initialDelayMs)
  const interval = setInterval(tick, intervalMs)
  initial.unref?.()
  interval.unref?.()
  return () => {
    stopped = true
    clearTimeout(initial)
    clearInterval(interval)
  }
}

interface RestoreOptions {
  /** 仅供故障测试模拟目录切换失败。 */
  rename?: typeof rename
  /** 仅供故障测试模拟解压写入失败。 */
  beforeExtractWrite?: (relativePath: string) => void | Promise<void>
  /** 仅供限额测试缩小上限。 */
  limits?: BackupLimits
}

function safeZipPath(name: string): string | null {
  const segments = name.replaceAll('\\', '/').split('/')
  if (!name || name.includes('\0') || name.includes(':') ||
    segments.some((part) => part === '..' || part === '.' || !part) ||
    isAbsolute(name) || win32.isAbsolute(name)) return null
  const normalized = normalize(segments.join('/'))
  return normalized === '.' ? null : normalized
}

/** 书库根的非书籍资产目录：备份/恢复时随库走，但不计入书籍目录一致性校验。 */
export { ASSET_DIRECTORIES } from './library'

export async function validateStagedLibrary(root: string, allowEmpty = false): Promise<number> {
  const entries = await readdir(root, { withFileTypes: true })
  const directories = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('__') && !ASSET_DIRECTORIES.has(entry.name))
  const result = await validateContents(directories.map(entry => entry.name), key => readFile(join(root, key), 'utf-8'), allowEmpty)
  return result.count
}

/**
 * 隔离式校验（备份/搬迁用）：坏书与孤儿目录只点名跳过，不阻断其余书。
 * 索引本身损坏仍抛错——无从判断哪本是好的。
 */
export async function validateStagedLibraryIsolated(
  root: string,
): Promise<{ count: number; skipped: string[] }> {
  const entries = await readdir(root, { withFileTypes: true })
  const directories = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('__') && !ASSET_DIRECTORIES.has(entry.name))
  const result = await validateContents(
    directories.map((entry) => entry.name),
    (key) => readFile(join(root, key), 'utf-8'),
    true,
    true,
  )
  return { count: result.count, skipped: result.skipped }
}

interface ValidateResult {
  count: number
  skipped: string[]
  skippedIds: string[]
}

async function validateContents(
  directories: string[],
  read: (key: string) => Promise<string>,
  allowEmpty: boolean,
  isolate = false,
): Promise<ValidateResult> {
  const index = JSON.parse(await read('index.json')) as unknown
  if (!index || typeof index !== 'object' || !('version' in index) || (index.version !== 1 && index.version !== 2) ||
    !('books' in index) || !Array.isArray(index.books)) throw new Error('索引格式无效')
  if (directories.length === 0 && !allowEmpty) {
    // 纯网页阅读的库只有 web-annotations.json（含 index.json）也没有书目录：照常备份/恢复。
    // 但这条文件是备份仅有的内容，坏 JSON 等于备了个空壳，恢复会清掉旧库：先解析确认有效。
    const raw = await read('web-annotations.json')
    const parsed = JSON.parse(raw) as unknown
    const items = parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items : []
    if (items.length === 0) throw new Error('备份中没有书籍')
  }
  const indexedIds = new Set<string>()
  const indexedTitles = new Map<string, string>()
  for (const item of index.books as unknown[]) {
    if (!item || typeof item !== 'object' || !('id' in item) ||
      typeof item.id !== 'string' || indexedIds.has(item.id)) {
      throw new Error('索引中的书籍信息无效')
    }
    indexedIds.add(item.id)
    if ('title' in item && typeof item.title === 'string') indexedTitles.set(item.id, item.title)
  }
  const skipped: string[] = []
  const skippedIds: string[] = []
  const directorySet = new Set(directories)
  if (indexedIds.size !== directories.length || directories.some((name) => !indexedIds.has(name))) {
    if (!isolate) throw new Error('索引与书籍目录不一致')
    for (const name of directories) {
      if (!indexedIds.has(name)) {
        skipped.push(`孤儿目录 ${name}（不在索引中）`)
        skippedIds.push(name)
      }
    }
    for (const id of indexedIds) {
      if (!directorySet.has(id)) {
        const title = indexedTitles.get(id)
        skipped.push(`${title ? `《${title}》` : id}（目录缺失）`)
        skippedIds.push(id)
      }
    }
  }
  let count = 0
  for (const name of directories) {
    if (skippedIds.includes(name)) continue
    try {
      await validateBookContents(name, read)
      count += 1
    } catch (error) {
      if (!isolate) throw error
      skipped.push(error instanceof Error ? error.message : `书籍 ${name} 损坏`)
      skippedIds.push(name)
    }
  }
  return { count, skipped, skippedIds }
}

async function validateBookContents(
  name: string,
  read: (key: string) => Promise<string>,
): Promise<void> {
  let book: unknown
  try {
    book = JSON.parse(await read(name + '/book.json')) as unknown
  } catch {
    throw new Error(`书籍目录 ${name} 缺少或损坏 book.json`)
  }
  if (!book || typeof book !== 'object' || !('id' in book) || book.id !== name ||
    !('title' in book) || typeof book.title !== 'string' ||
    !('chapters' in book) || !Array.isArray(book.chapters)) {
    const title = book && typeof book === 'object' && 'title' in book && typeof book.title === 'string'
      ? `《${book.title}》` : `书籍目录 ${name}`
    throw new Error(`${title}的元数据无效`)
  }
  const chapterIds = new Set<string>()
  for (const chapter of book.chapters as unknown[]) {
    if (!chapter || typeof chapter !== 'object' || !('id' in chapter) || !('file' in chapter) ||
      !('status' in chapter) || typeof chapter.id !== 'string' ||
      chapterIds.has(chapter.id) || typeof chapter.file !== 'string' ||
      !safeZipPath(chapter.file) || !chapter.file.startsWith('chapters/')) {
      throw new Error(`《${book.title}》的章节路径无效`)
    }
    chapterIds.add(chapter.id)
    if (chapter.status !== 'ready') continue
    try {
      const file = JSON.parse(await read(name + '/' + chapter.file)) as unknown
      if (!file || typeof file !== 'object' || !('body' in file) || typeof file.body !== 'string') {
        throw Error('正文无效')
      }
    } catch (error) {
      const title = 'title' in chapter && typeof chapter.title === 'string' ? chapter.title : chapter.id
      throw Error(`《${book.title}》的「${title}」文件缺失或损坏，请先修复这一章`, { cause: error })
    }
  }
}

const PREVIOUS_PREFIX = '.spbf-previous-'

/**
 * 启动兜底：恢复流程在 `move(lib, previous)` 之后、`move(staged, lib)` 之前崩溃时，
 * 书库目录整体消失，只剩一个 `.spbf-previous-*` 兄弟目录——进程内 catch 拦不住断电/被杀。
 * 此时把残留的上一份书库移回原位；只在「当前书库缺失」时才动手，绝不覆盖已有书库。
 * 返回被恢复的目录名，没恢复则返回 null。
 */
export async function recoverInterruptedRestore(libPath = getLibraryPath()): Promise<string | null> {
  const parent = dirname(libPath)
  let leftovers: string[]
  try {
    leftovers = (await readdir(parent, { withFileTypes: true }))
      .filter((ent) => ent.isDirectory() && ent.name.startsWith(PREVIOUS_PREFIX))
      .map((ent) => ent.name)
  } catch {
    return null
  }
  if (leftovers.length === 0) return null
  // 崩溃只可能发生在「移走旧库」与「移入新库」之间，所以判定很简单：
  // 书库目录还在且有内容 = 完好（可能是崩溃前的旧库，也可能是已移入的新库）→ 只清残留；
  // 目录缺失或空 = 卡在中间态 → 把残留还原回原位。
  // 本函数在 startupGuard 建空壳之前调用，所以「空目录」只可能是真的丢了库。
  const libEntries = await readdir(libPath).catch(() => null)
  if (libEntries && libEntries.length > 0) {
    for (const name of leftovers) {
      await rm(join(parent, name), { recursive: true, force: true }).catch(() => {})
    }
    return null
  }
  // 目录缺失，或只剩一个空壳（ensureLibrary 先 mkdir 出来的）：清掉空壳再还原。
  if (libEntries !== null) {
    await rm(libPath, { recursive: true, force: true }).catch(() => {})
  }
  leftovers.sort()
  const chosen = leftovers[leftovers.length - 1]!
  try {
    await rename(join(parent, chosen), libPath)
  } catch (error) {
    console.warn('恢复上次中断的书库还原失败：', error)
    return null
  }
  for (const name of leftovers) {
    if (name === chosen) continue
    await rm(join(parent, name), { recursive: true, force: true }).catch(() => {})
  }
  return chosen
}

export async function restoreBackup(
  zipPath: string,
  options: RestoreOptions = {},
): Promise<{ ok: true; books: number; files: number } | { ok: false; message: string }> {
  if (!zipPath || !zipPath.toLowerCase().endsWith('.zip')) {
    return { ok: false, message: '请选择 .zip 备份文件' }
  }
  const limits: BackupLimits = options.limits ?? defaultBackupLimits()
  try {
    const info = await stat(zipPath)
    if (info.size > (limits.maxZipBytes ?? MAX_BACKUP_ZIP_BYTES)) {
      return { ok: false, message: '备份文件过大，拒绝恢复；请确认选择的是本软件导出的 zip' }
    }
  } catch {
    return { ok: false, message: '无法读取备份文件，请确认选择的是本软件导出的 zip' }
  }
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await readFile(zipPath), { checkCRC32: true })
  } catch {
    return { ok: false, message: '无法读取备份文件，请确认选择的是本软件导出的 zip' }
  }
  try {
    assertZipWithinLimits(
      Object.values(zip.files)
        .filter((file) => !file.dir)
        .map((file) => ({ name: file.name, uncompressedSize: declaredUncompressedSize(file) })),
      limits,
    )
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '备份文件超出限额，拒绝恢复' }
  }
  if (!zip.file('index.json')) {
    return { ok: false, message: '这不是有效的书库备份（缺少 index.json）' }
  }
  const lib = getLibraryPath()
  const parent = dirname(lib)
  const previous = join(parent, `.spbf-previous-${randomUUID()}`)
  let staged = ''
  let movedOld = false
  let switched = false
  const move = options.rename ?? rename
  try {
    await mkdir(parent, { recursive: true })
    staged = await mkdtemp(join(parent, '.spbf-restore-'))
    const entries = Object.values(zip.files).filter((file) => !file.dir)
    // 实际解压字节流式累计：声明大小可伪造，超限在解压中途中止整单回滚。
    const budget = new ZipByteBudget(limits.maxTotalBytes, limits.label)
    for (const file of entries) {
      const originalName = 'unsafeOriginalName' in file && typeof file.unsafeOriginalName === 'string'
        ? file.unsafeOriginalName : file.name
      const rel = safeZipPath(originalName)
      const topLevel = rel?.split(/[\\/]/)[0]
      if (!rel || !safeZipPath(file.name) || rel !== safeZipPath(file.name) ||
        topLevel === '__trash__' || topLevel === '__tmp__') {
        throw new Error('备份包含不安全的文件路径')
      }
      const dest = join(staged, rel)
      await options.beforeExtractWrite?.(rel)
      await mkdir(dirname(dest), { recursive: true })
      await extractZipEntryBounded(file, dest, {
        maxEntryBytes: limits.maxEntryBytes,
        budget,
        label: limits.label,
      })
    }
    const count = await validateStagedLibrary(staged)
    await mkdir(join(staged, '__tmp__'), { recursive: true })
    try {
      await stat(lib)
      await move(lib, previous)
      movedOld = true
    } catch (error: unknown) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
    await move(staged, lib)
    switched = true
    await rebuildIndex()
    // 恢复整体替换了书库目录，含 web-annotations.json：内存态指向旧书库内容，清掉后下次读盘重读。
    await resetWebAnnotationsCache(true)
    if (movedOld) {
      await rm(previous, { recursive: true, force: true }).catch((error: unknown) => {
        console.warn('恢复已完成，但旧书库临时目录清理失败：', previous, error)
      })
    }
    return { ok: true, books: count, files: entries.length }
  } catch (error: unknown) {
    if (movedOld) {
      try {
        if (switched) await move(lib, staged)
        await move(previous, lib)
      } catch {
        return { ok: false, message: `恢复失败且自动回滚未完成；原书库保存在 ${previous}` }
      }
    } else if (switched) {
      await rm(lib, { recursive: true, force: true }).catch(() => {})
    }
    return { ok: false, message: `恢复失败，原书库未改动：${error instanceof Error ? error.message : String(error)}` }
  } finally {
    if (staged) await rm(staged, { recursive: true, force: true }).catch(() => {})
  }
}
