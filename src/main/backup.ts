import { mkdir, mkdtemp, readdir, readFile, writeFile, rm, rename, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, resolve, win32 } from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'
import { ASSET_DIRECTORIES, getLibraryPath, rebuildIndex } from './library'
import { ensureWebAnnotationsMigrated, libraryHasWebAnnotations, resetWebAnnotationsCache } from './webAnnotations'
import { getSettings, updateSettings } from './settings'

const SKIP_DIRS = new Set(['__trash__', '__tmp__'])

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
): Promise<{ ok: true; path: string; files: number } | { ok: false; message: string }> {
  const dir = (destDir || '').trim()
  if (!dir) return { ok: false, message: '请选择备份保存目录' }

  const lib = getLibraryPath()
  const rel = relative(resolve(lib), resolve(dir))
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) {
    return { ok: false, message: '备份目录不能位于书库内' }
  }
  const books = await rebuildIndex()
  const hasAnnotations = await libraryHasWebAnnotations()
  if (books.length === 0 && !hasAnnotations) return { ok: false, message: '书库是空的，没有可备份的内容' }
  // 先把旧 userData 的 web-annotations.json 迁进书库根目录，再收文件：不迁就打进 zip 会漏掉所有旧标注。
  await ensureWebAnnotationsMigrated()
  let files: string[]
  try {
    files = await collectFiles(lib)
  } catch {
    return { ok: false, message: '无法读取书库目录' }
  }
  if (files.length === 0) return { ok: false, message: '书库是空的，没有可备份的内容' }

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
      await writeArchive(lib, files, staged)
      await verifyArchive(staged, files)
      await rename(staged, dest)
    } catch (error) {
      await rm(staged, { force: true }).catch(() => {})
      throw error
    }
    return { ok: true, path: dest, files: files.length }
  } catch (e: unknown) {
    return { ok: false, message: e instanceof Error ? `备份写入失败：${e.message}` : '备份写入失败' }
  }
}

async function writeArchive(lib: string, files: string[], staged: string): Promise<void> {
  const zip = new JSZip()
  for (const name of files) {
    const key = name.split('\\').join('/')
    if (!safeZipPath(key)) throw Error('书库文件名无法恢复：' + name)
    zip.file(key, await readFile(join(lib, name)))
  }
  await writeFile(staged, await zip.generateAsync({ type: 'nodebuffer' }))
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
    return entry.async('string')
  }, false)
}

/** 仅删除本应用自动备份文件；手动备份及其它文件不受影响。 */
async function pruneAutoBackups(destDir: string, keep = 5): Promise<void> {
  const names = (await readdir(destDir)).filter((name) => /^spbf-auto-\d{8}-\d{6}\.zip$/.test(name)).sort()
  for (const name of names.slice(0, Math.max(0, names.length - keep))) {
    await rm(join(destDir, name), { force: true })
  }
}

export async function runAutoBackupIfDue(now = new Date()): Promise<
  { status: 'disabled' | 'notDue' | 'created' | 'failed'; message?: string }
> {
  const prefs = (await getSettings()).autoBackup
  if (!prefs?.destDir) return { status: 'disabled' }
  const last = Date.parse(prefs.lastSuccessAt)
  if (Number.isFinite(last) && now.getTime() - last < 7 * 24 * 60 * 60_000) return { status: 'notDue' }
  let result: Awaited<ReturnType<typeof createBackup>>
  try { result = await createBackup(prefs.destDir, true) }
  catch (error) { result = { ok: false, message: error instanceof Error ? error.message : String(error) } }
  if (!result.ok) {
    await updateSettings({ autoBackup: { lastError: result.message } })
    return { status: 'failed', message: result.message }
  }
  try { await pruneAutoBackups(prefs.destDir) }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await updateSettings({ autoBackup: { lastSuccessAt: now.toISOString(), lastError: `备份成功，但清理旧备份失败：${message}` } })
    return { status: 'failed', message }
  }
  await updateSettings({ autoBackup: { lastSuccessAt: now.toISOString(), lastError: '' } })
  return { status: 'created', message: result.path }
}

interface RestoreOptions {
  /** 仅供故障测试模拟目录切换失败。 */
  rename?: typeof rename
  /** 仅供故障测试模拟解压写入失败。 */
  beforeExtractWrite?: (relativePath: string) => void | Promise<void>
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
  return validateContents(directories.map(entry => entry.name), key => readFile(join(root, key), 'utf-8'), allowEmpty)
}

async function validateContents(
  directories: string[],
  read: (key: string) => Promise<string>,
  allowEmpty: boolean,
): Promise<number> {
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
  for (const item of index.books as unknown[]) {
    if (!item || typeof item !== 'object' || !('id' in item) ||
      typeof item.id !== 'string' || indexedIds.has(item.id)) {
      throw new Error('索引中的书籍信息无效')
    }
    indexedIds.add(item.id)
  }
  if (indexedIds.size !== directories.length || directories.some((name) => !indexedIds.has(name))) {
    throw new Error('索引与书籍目录不一致')
  }
  for (const name of directories) {
    const book = JSON.parse(await read(name + '/book.json')) as unknown
    if (!book || typeof book !== 'object' || !('id' in book) || book.id !== name ||
      !('title' in book) || typeof book.title !== 'string' ||
      !('chapters' in book) || !Array.isArray(book.chapters)) throw new Error(`书籍 ${name} 的元数据无效`)
    const chapterIds = new Set<string>()
    for (const chapter of book.chapters as unknown[]) {
      if (!chapter || typeof chapter !== 'object' || !('id' in chapter) || !('file' in chapter) ||
        !('status' in chapter) || typeof chapter.id !== 'string' ||
        chapterIds.has(chapter.id) || typeof chapter.file !== 'string' ||
        !safeZipPath(chapter.file) || !chapter.file.startsWith('chapters/')) {
        throw new Error(`书籍 ${name} 的章节路径无效`)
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
  return directories.length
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
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await readFile(zipPath), { checkCRC32: true })
  } catch {
    return { ok: false, message: '无法读取备份文件，请确认选择的是本软件导出的 zip' }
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
      await writeFile(dest, await file.async('nodebuffer'))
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
    resetWebAnnotationsCache()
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
