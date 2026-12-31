import { dialog } from 'electron'
import { openChapterBodySession, readChapterBodySession, closeChapterBodySession, beginChapterBodyOpen, endChapterBodyOpen, cancelChapterBodyOpen, destroyChapterBodyOwner } from '../chapterBodySessions'
import { randomUUID } from 'node:crypto'
import { chapterBodySourcePath } from '../library'
import type { BrowserWindow } from 'electron'
import type { ImportOptions, ReadingProgress } from '../../shared/types'
import {
  assertImportable,
  deleteBook,
  getBook,
  libraryDirState,
  listBooks,
  listTrash,
  purgeTrash,
  readChapter,
  readChapterCharStats,
  repairChapterBody,
  restoreFromTrash,
  setCover,
  setProgress,
  setChapterIgnored,
  setUpdatePaused,
  updateChapterBody,
  updateMeta,
} from '../library'
import { confirmLegacyReadRange, getReadFrontier, markReadFrontier } from '../readFrontier'
import { searchInBook } from '../search'
import { importTxt } from '../importTxt'
import { generateBookCover } from '../coverImage'
import { importEpub } from '../importEpub'
import { auditBook } from '../quality'
import { loadCatalog } from '../readingSession'
import { exportBook } from '../exportBook'
import { readReadingStats } from '../readingStats'
import { getSettings } from '../settings'
import {
  isBookMutationInProgress,
  isLibraryPathSwitching,
  isLibraryRestoring,
  runAsBookMutation,
  tryBeginBookMutation,
} from '../libraryMaintenance'
import { importReaderAsset, type ReaderAssetKind } from '../library'
import { wakeSemanticIndex } from '../semanticSearch'
import { wakeEvidenceIndex } from '../aiEvidenceIndex'

/** 主进程 IPC 注册器：把 core 模块和 Electron 解耦，测试里可传入假实现。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 与 ipcMain.handle 的 ...args: any[] 对齐
export type IpcRegistrar = (channel: string, listener: (...args: any[]) => unknown) => void

export interface LibraryIpcDeps {
  /** 书库概览服务：列表装饰、失败重试、唤醒队列。 */
  bookOverview: {
    decorate(books: Awaited<ReturnType<typeof listBooks>>, settings: Awaited<ReturnType<typeof getSettings>>): Promise<unknown>
    retry(bookId: string): Promise<void>
    request(bookId: string): void
    wake(): void
  }
  /** 导入互斥计数由 index.ts 持有，backup.* 的守卫也读它，所以注入而不是复制。 */
  imports: {
    current(): number
    begin(): void
    end(): void
  }
  /** `library.pickCoverFile` 需要父窗口；无窗口时返回 null。 */
  getParentWindow(): BrowserWindow | null
  /** AI/导入忙时拒绝删除/还原/清空回收站的中文原因；下载忙由书库层闸门判定。 */
  mutationBusyReason?(): string | null
}

/**
 * 书库域的能力注册：只依赖磁盘与 Electron 对话框，不依赖浏览视图。
 * 频道名、入参形状与返回结构必须与迁移前逐字一致（`docs/ipc-contract.md` 与
 * `src/preload/ipcContract.test.ts` 同时约束）。
 */
export function registerLibraryIpc(register: IpcRegistrar, deps: LibraryIpcDeps): void {
  const { bookOverview, imports, getParentWindow, mutationBusyReason } = deps

  register('library.list', async () => {
    const books = await listBooks()
    // 带上目录状态：目录读不到和“目录里没书”必须能分开，否则换路径/掉盘时界面会说“还没有书”。
    const dir = await libraryDirState()
    return { books: await bookOverview.decorate(books, await getSettings()), libraryPath: dir.path, readable: dir.readable }
  })
  register('bookOverview.retry', async (_e, payload: { bookId?: string }) => {
    try {
      const bookId = payload?.bookId
      if (typeof bookId !== 'string' || !/^[a-z0-9_]+$/i.test(bookId)) return { ok: false, message: '书籍编号无效' }
      await bookOverview.retry(bookId)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
  register('library.get', async (_e, { bookId }: { bookId: string }) => {
    try {
      const book = await getBook(bookId)
      return { book }
    } catch (e: unknown) {
      return { ok: false, message: String(e) }
    }
  })
  register('library.readBookStats', async (_e, { bookId }: { bookId: string }) => {
    try {
      // 只解析一次 book.json 再并发读章节（见 readChapterCharStats）；
      // 旧写法逐章调 readChapter 会每章重解析整本 book.json，6928 章的书要 147s。
      return { stats: await readChapterCharStats(bookId) }
    } catch (e: unknown) {
      return { ok: false, message: String(e) }
    }
  })
  register('library.readChapter', async (_e, { bookId, chapterId }: { bookId: string; chapterId: string }) => {
    try {
      const chapter = await readChapter(bookId, chapterId)
      // 正文刚落盘就补索引：不 await，读章返回不该为检索加速件等待。
      wakeEvidenceIndex(bookId)
      return { chapter }
    } catch (e: unknown) {
      return { ok: false, message: String(e) }
    }
  })
  const watchedSenders = new WeakSet<object>()
  function waitForSource(source: Promise<string>, signal: AbortSignal): Promise<string> {
    if (signal.aborted) return Promise.reject(signal.reason)
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      source.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }
  register('library.openChapterBody', async (e, payload: { bookId: string; chapterId: string; requestId?: string }) => {
    let controller: AbortController | undefined
    let requestId = ''
    const owner = e?.sender?.id
    try {
      if (!Number.isSafeInteger(owner) || typeof payload?.bookId !== 'string' || !/^[a-z0-9_]+$/i.test(payload.bookId) || typeof payload.chapterId !== 'string' || !payload.chapterId || (payload.requestId !== undefined && (typeof payload.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.requestId)))) throw new Error('章节读取参数无效')
      if (e.sender.isDestroyed()) throw new Error('章节读取窗口已关闭')
      if (!watchedSenders.has(e.sender)) {
        watchedSenders.add(e.sender)
        e.sender.once('destroyed', () => { void destroyChapterBodyOwner(owner) })
      }
      requestId = payload.requestId ?? randomUUID()
      controller = beginChapterBodyOpen(owner, requestId)
      const source = await waitForSource(chapterBodySourcePath(payload.bookId, payload.chapterId), controller.signal)
      controller.signal.throwIfAborted()
      const opened = await openChapterBodySession(source, owner, controller.signal)
      if (e.sender.isDestroyed() || controller.signal.aborted) { await closeChapterBodySession(opened.sessionId, owner); throw new Error('章节读取已取消') }
      return { ok: true, ...opened }
    } catch (error: unknown) { return { ok: false, message: String(error) } }
    finally { if (controller) endChapterBodyOpen(owner, requestId, controller) }
  })
  register('library.cancelChapterBodyOpen', async (e, payload: { requestId: string }) => {
    try {
      if (!Number.isSafeInteger(e?.sender?.id) || typeof payload?.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.requestId)) throw new Error('章节读取参数无效')
      cancelChapterBodyOpen(e.sender.id, payload.requestId)
      return { ok: true }
    } catch (error: unknown) { return { ok: false, message: String(error) } }
  })
  register('library.readChapterBodyChunk', async (e, payload: { sessionId: string; field: 'body' | 'bodyRaw'; offset: number; length: number }) => {
    try {
      if (!Number.isSafeInteger(e?.sender?.id) || !payload) throw new Error('章节读取参数无效')
      return { ok: true, ...await readChapterBodySession(payload.sessionId, payload.field, payload.offset, payload.length, e.sender.id) }
    }
    catch (e: unknown) { return { ok: false, message: String(e) } }
  })
  register('library.closeChapterBody', async (e, payload: { sessionId: string }) => {
    try {
      if (!Number.isSafeInteger(e?.sender?.id) || !payload) throw new Error('章节读取参数无效')
      await closeChapterBodySession(payload.sessionId, e.sender.id); return { ok: true }
    }
    catch (e: unknown) { return { ok: false, message: String(e) } }
  })
  // 删除/还原/清空：占位与 AI/导入忙判定在同一同步段完成，AI/导入入口
  // 查到占位就拒绝启动——不再有「查完忙、await 期间对方启动」的缝隙。
  async function runBookMutation<T>(work: () => Promise<T>): Promise<T> {
    const claim = tryBeginBookMutation(mutationBusyReason)
    if (!claim.ok) throw new Error(claim.message)
    try {
      return await runAsBookMutation(work)
    } finally {
      claim.release()
    }
  }
  register('library.delete', async (_e, { bookId }: { bookId: string }) => {
    try {
      await runBookMutation(() => deleteBook(bookId))
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.listTrash', async () => {
    try {
      const items = await listTrash()
      return { ok: true, items }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.restoreTrash', async (_e, { name }: { name: string }) => {
    try {
      await runBookMutation(() => restoreFromTrash(name))
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.purgeTrash', async (_e, payload?: { name?: string }) => {
    try {
      const purged = await runBookMutation(() => purgeTrash(payload?.name))
      return { ok: true, purged }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.import', async (_e, payload: { filePath: string; options?: unknown }) => {
    let started = false
    try {
      const filePath = payload?.filePath
      // 渲染进程只应传对象；null / 字符串等异常形状按未传 options 处理。
      const options = payload?.options && typeof payload.options === 'object'
        ? (payload.options as ImportOptions)
        : undefined
      if (isLibraryRestoring()) return { ok: false, message: '书库正在恢复，请稍后再试' }
      if (isLibraryPathSwitching()) return { ok: false, message: '书库路径正在切换，请等待完成后再导入' }
      // 删除/还原占位与导入登记同同步段互斥：删除先占位时导入拒绝启动，
      // 不会把刚删的书在导入尾段复活；导入先登记时删除的忙判定会拒绝。
      if (isBookMutationInProgress()) {
        return { ok: false, message: '书籍删除/还原进行中，请等待完成后再导入' }
      }
      // 导入是长任务：重复点击会同时开两个导入，写同一份索引
      if (imports.current() > 0) return { ok: false, message: '已经有一个导入在进行，请等它完成' }
      imports.begin()
      started = true
      const guard = assertImportable(filePath)
      if (!guard.ok) return guard
      const ext = filePath.toLowerCase().split('.').pop()
      const result = ext === 'epub' ? await importEpub(filePath, options) : await importTxt(filePath, options)
      if (result.preview || result.existing || options?.skipAi) return { ok: true, ...result }
      // 导入即入架：登记这本书的概览生成，不靠全库扫描。
      bookOverview.request(result.bookId)
      // 导入即自动补封面：没封面才真的会发请求（generateBookCover 自己短路），
      // 不阻塞导入返回；失败静默——“没生成封面”不值得把一次成功导入报成错误。
      void (async () => {
        try {
          const prefs = (await getSettings()).coverGen
          if (!prefs?.enabled || !prefs.autoOnImport) return
          await generateBookCover(result.bookId)
        } catch {
          /* 自动生成失败不影响导入结果 */
        }
      })()
      return { ok: true, bookId: result.bookId, ...(result.droppedImages ? { droppedImages: result.droppedImages } : {}) }
    } catch (e: unknown) {
      // 导入失败直接回显「TXT 文件没有正文」这类原因，不加 Error 前缀。
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    } finally {
      if (started) imports.end()
    }
  })
  register('library.setProgress', async (_e, { bookId, progress }: { bookId: string; progress: unknown }) => {
    try {
      await setProgress(bookId, progress as ReadingProgress)
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, message: String(e) }
    }
  })
  register(
    'library.setUpdatePaused',
    async (_e, payload: { bookId: string; paused?: boolean; chapterTitle?: string; ignore?: boolean }) => {
      try {
        if (typeof payload?.chapterTitle === 'string' && payload.chapterTitle.trim()) {
          return { ok: true, book: await setChapterIgnored(payload.bookId, payload.chapterTitle, payload.ignore === true) }
        }
        return { ok: true, book: await setUpdatePaused(payload.bookId, payload?.paused === true) }
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
  )
  register('library.getReadFrontier', async (_e, payload: { bookId: string }) => {
    try { return { ok: true, frontier: await getReadFrontier(payload.bookId) } }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('library.markReadFrontier', async (_e, payload: { bookId: string; chapterId: string; paragraphIndex: number; characterOffset: number }) => {
    try {
      const position = await markReadFrontier(payload.bookId, payload.chapterId, payload.paragraphIndex, payload.characterOffset)
      wakeSemanticIndex(payload.bookId)
      return { ok: true, position }
    }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('library.confirmLegacyReadRange', async (_e, payload: { bookId: string }) => {
    try { return { ok: true, frontier: await confirmLegacyReadRange(payload.bookId) } }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('library.getReadingStats', async (_e, payload?: { limitDays?: number }) => {
    try {
      const limit = typeof payload?.limitDays === 'number' ? payload.limitDays : 30
      return { ok: true, stats: await readReadingStats(limit) }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register(
    'library.updateMeta',
    async (_e, payload: { bookId: string; title: string; author: string; tags: string[] }) => {
      try {
        return await updateMeta(payload)
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
  )
  register('library.setCover', async (_e, payload: { bookId: string; sourcePath: string }) => {
    try {
      return await setCover(payload)
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.generateCover', async (_e, payload: { bookId: string; force?: boolean }) => {
    try {
      return await generateBookCover(payload.bookId, { force: payload?.force === true, manual: true })
    } catch (e: unknown) {
      return { ok: false, code: 'failed', message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.pickCoverFile', async () => {
    const parent = getParentWindow()
    if (!parent) return null
    const result = await dialog.showOpenDialog(parent, {
      title: '选择封面图片',
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
      properties: ['openFile'],
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  register('library.updateChapterBody', async (_e, args: { bookId: string; chapterId: string; body: string; restoreRaw?: boolean }) => {
    try {
      await updateChapterBody(args.bookId, args.chapterId, args.body, args.restoreRaw)
      bookOverview.wake()
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, message: String(e) }
    }
  })
  register('library.repairChapterBody', async (_e, args: { bookId: string; chapterId: string; body: string }) => {
    try { await repairChapterBody(args.bookId, args.chapterId, args.body); bookOverview.wake(); return { ok: true } }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('library.audit', async (_e, args: { bookId: string; compareCatalog?: boolean }) => {
    try {
      if (!args.compareCatalog) return { ok: true, report: await auditBook(args.bookId) }
      const book = await getBook(args.bookId)
      if (book.importType !== 'download' || !book.sourceUrl) return { ok: false, message: '此书没有在线目录' }
      const catalog = await loadCatalog(book.sourceUrl, true)
      if (!catalog.ok) return catalog
      const rows = catalog.chapters.map((c, i) => ({ ...c, index: i + 1 }))
      return { ok: true, report: await auditBook(args.bookId, rows) }
    }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register(
    'library.export',
    async (_e, args: { bookId: string; format: 'txt' | 'epub'; destDir: string }) => {
      try {
        return await exportBook(args.bookId, args.format, args.destDir)
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
  )
  register('library.searchInBook', async (_e, { bookId, query }: { bookId: string; query: string }) => {
    try {
      const hits = await searchInBook(bookId, query || '')
      return { ok: true, hits }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('library.pickReaderAsset', async (_e, args: { kind: 'font' | 'background' }) => {
    try {
      const kind = args?.kind === 'background' ? 'background' : 'font'
      const filters = kind === 'font'
        ? [{ name: '字体文件', extensions: ['ttf', 'otf', 'woff2'] }]
        : [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }]
      const parent = getParentWindow()
      const picked = parent
        ? await dialog.showOpenDialog(parent, { title: kind === 'font' ? '选择正文字体' : '选择背景图片', filters, properties: ['openFile'] })
        : { filePaths: [] as string[] }
      const source = picked.filePaths[0]
      if (!source) return { ok: false, message: '未选择文件' }
      return { ok: true, ...(await importReaderAsset(kind, source)) }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
}
