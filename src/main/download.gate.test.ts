import { readFileSync } from 'node:fs'
import { mkdtemp as mkdtempAsync, rm as rmAsync, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  class FakeWebContents {
    isDestroyed(): boolean {
      return false
    }
    getURL(): string {
      return 'about:blank'
    }
    async loadURL(): Promise<void> {}
    async executeJavaScript(): Promise<string> {
      return '<html></html>'
    }
    on(): this {
      return this
    }
    removeListener(): this {
      return this
    }
    stop(): void {}
  }
  class WebContentsView {
    webContents = new FakeWebContents()
    setVisible(): void {}
    setBounds(): void {}
  }
  return {
    BrowserWindow: WebContentsView,
    WebContentsView,
    session: { fromPartition: (partition: string) => ({ partition }) },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    app: {
      getPath(): string {
        throw new Error('gate tests inject library path')
      },
    },
  }
})

import {
  cancelDownload,
  checkAllUpdates,
  checkUpdate,
  confirmDownload,
  isDownloadBusy,
  loadPageHtml,
  localIoErrorMessage,
  navigationLandedOnTarget,
  previewDownload,
  resetDownloadStateForTests,
  retryFailed,
  setBrowseView,
  setOwnerWindow,
  setTestHtmlLoader,
  startDownloadFromPage,
  waitForIdle,
} from './download'
import {
  createBookFromBootstrap,
  deleteBook,
  listTrash,
  loadBook,
  markChapterStatus,
  purgeTrash,
  readChapter,
  restoreFromTrash,
  saveBook,
  setLibraryPath,
  writeChapterFile,
} from './library'
import { registerLibraryIpc } from './ipc/libraryIpc'
import { setAtomicWriteBeforeCommitForTests } from './atomicFile'
import type { DownloadProgress } from '../shared/types'

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '../../fixtures', name), 'utf-8')
const BUSY = '已有下载任务在进行中，请等待完成或取消后再试'

function gate(): { promise: Promise<void>; release: () => void } {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

describe('下载闸门（占位/串行/定向取消）', () => {
  let dir: string
  const loadedUrls: string[] = []
  const events: DownloadProgress[] = []

  beforeEach(async () => {
    dir = await mkdtempAsync(join(tmpdir(), 'spbf-gate-'))
    await setLibraryPath(dir)
    loadedUrls.length = 0
    events.length = 0
    resetDownloadStateForTests()
    setOwnerWindow({
      contentView: { addChildView(): void {}, removeChildView(): void {} },
      webContents: {
        send(channel: string, payload: DownloadProgress): void {
          if (channel === 'download.progress') events.push(payload)
        },
      },
    } as never)
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.endsWith('/book/') || url.includes('index.html')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
  })

  afterEach(async () => {
    resetDownloadStateForTests()
    await rmAsync(dir, { recursive: true, force: true })
  })

  async function seedBook(bookId = 'd_gate'): Promise<string> {
    const book = await createBookFromBootstrap({
      bookId,
      title: '万古神帝',
      author: '飞天鱼',
      sourceUrl: 'https://example.com/book/',
      sourceHost: 'example.com',
      importType: 'download',
      chapterTitles: ['第一章 前世记忆', '第二章 苏醒'],
      chapterUrls: ['https://example.com/book/1.html', 'https://example.com/book/2.html'],
    })
    return book.id
  }

  it('checkUpdate 目录加载期占位：并发入口一律被拒，释放后正文与 URL 对应', async () => {
    const bookId = await seedBook()
    const catalogGate = gate()
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.endsWith('/book/')) {
        await catalogGate.promise
        return fixture('catalog.html')
      }
      return fixture('chapter.html')
    })
    const updating = checkUpdate(bookId)
    // 目录还没回来、active 还没登记，占位已经生效
    await vi.waitFor(() => expect(loadedUrls.some((u) => u.endsWith('/book/'))).toBe(true))
    expect(isDownloadBusy()).toBe(true)
    await expect(retryFailed(bookId)).resolves.toEqual({ ok: false, message: BUSY })
    await expect(checkUpdate(bookId)).resolves.toEqual({ ok: false, message: BUSY })
    await expect(startDownloadFromPage(fixture('catalog.html'), 'https://example.com/book/')).resolves.toEqual({
      ok: false,
      message: BUSY,
    })
    await expect(previewDownload()).resolves.toMatchObject({ ok: false, message: '书库或下载任务正忙，请稍后再试' })
    const all = await checkAllUpdates()
    expect(all.ok).toBe(false)
    expect(all.message).toBe(BUSY)

    catalogGate.release()
    await expect(updating).resolves.toMatchObject({ ok: true, bookId })
    await waitForIdle()
    expect(isDownloadBusy()).toBe(false)
    const book = await loadBook(bookId)
    for (const ch of book.chapters.filter((c) => c.status === 'ready')) {
      const file = await readChapter(bookId, ch.id)
      expect(file.url).toBe(ch.url)
      expect(file.body.length).toBeGreaterThan(80)
    }
  })

  it('preview 占位期间 confirm/start 被拒；预览完成后 confirm 正常下载', async () => {
    const sampleGate = gate()
    setBrowseView({
      webContents: {
        isDestroyed: () => false,
        getURL: () => 'https://example.com/book/',
        executeJavaScript: async () => fixture('catalog.html'),
      },
    } as never)
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.includes('4.html')) await sampleGate.promise
      if (url.endsWith('/book/')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
    const previewing = previewDownload()
    await vi.waitFor(() => expect(loadedUrls.some((u) => u.includes('4.html'))).toBe(true))
    await expect(confirmDownload('whatever')).resolves.toEqual({ ok: false, message: BUSY })
    await expect(startDownloadFromPage(fixture('catalog.html'), 'https://example.com/book/')).resolves.toEqual({
      ok: false,
      message: BUSY,
    })
    sampleGate.release()
    const preview = await previewing
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    const confirmed = await confirmDownload(preview.preview.token)
    expect(confirmed.ok).toBe(true)
    await waitForIdle()
    if (confirmed.ok) {
      const book = await loadBook(confirmed.bookId)
      expect(book.chapters.every((c) => c.status === 'ready')).toBe(true)
    }
  })

  it('loadPageHtml 串行：并发调用逐个加载，结果与各自 URL 对应', async () => {
    const firstGate = gate()
    const order: string[] = []
    setTestHtmlLoader(async (url) => {
      order.push(`start:${url}`)
      if (url.includes('1.html')) await firstGate.promise
      order.push(`end:${url}`)
      return `<html>${url}</html>`
    })
    const a = loadPageHtml('https://example.com/book/1.html')
    const b = loadPageHtml('https://example.com/book/2.html')
    await vi.waitFor(() => expect(order).toEqual(['start:https://example.com/book/1.html']))
    firstGate.release()
    await expect(a).resolves.toContain('1.html')
    await expect(b).resolves.toContain('2.html')
    expect(order).toEqual([
      'start:https://example.com/book/1.html',
      'end:https://example.com/book/1.html',
      'start:https://example.com/book/2.html',
      'end:https://example.com/book/2.html',
    ])
  })

  it('取消只影响目标任务：cancel 其他 bookId 不打断当前下载', async () => {
    const chapterGate = gate()
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.includes('1.html')) await chapterGate.promise
      if (url.endsWith('/book/')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
    const started = await startDownloadFromPage(fixture('catalog.html'), 'https://example.com/book/')
    expect(started.ok).toBe(true)
    if (!started.ok || !started.bookId) return
    await vi.waitFor(() => expect(loadedUrls.some((u) => u.includes('1.html'))).toBe(true))
    cancelDownload('d_someone_else')
    chapterGate.release()
    await waitForIdle()
    const book = await loadBook(started.bookId)
    expect(book.chapters.every((c) => c.status === 'ready')).toBe(true)
    expect(events.at(-1)?.status).toBe('done')
  })

  it('checkUpdate 目录期定向取消生效且占位释放，可再次检查', async () => {
    const bookId = await seedBook()
    const catalogGate = gate()
    let catalogHits = 0
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.endsWith('/book/')) {
        catalogHits++
        if (catalogHits === 1) await catalogGate.promise
        return fixture('catalog.html')
      }
      return fixture('chapter.html')
    })
    const updating = checkUpdate(bookId)
    await vi.waitFor(() => expect(catalogHits).toBe(1))
    cancelDownload('d_someone_else')
    expect(isDownloadBusy()).toBe(true)
    cancelDownload(bookId)
    catalogGate.release()
    await expect(updating).resolves.toMatchObject({ ok: false, message: '已取消' })
    expect(isDownloadBusy()).toBe(false)
    await expect(checkUpdate(bookId)).resolves.toMatchObject({ ok: true, bookId })
    await waitForIdle()
  })

  it('navigationLandedOnTarget：重定向放行，停在旧页/空白页拒绝', () => {
    const target = 'https://example.com/book/2.html'
    expect(navigationLandedOnTarget('https://example.com/book/1.html', target, target)).toBe(true)
    // 登录重定向、www 规范化是合法落点（墙页判定靠它）
    expect(navigationLandedOnTarget('https://example.com/book/1.html', target, 'https://example.com/login')).toBe(true)
    expect(
      navigationLandedOnTarget('https://example.com/book/1.html', target, 'https://www.example.com/book/2.html'),
    ).toBe(true)
    // 还停在上一章 = 导航被打断的串页形状
    expect(navigationLandedOnTarget('https://example.com/book/1.html', target, 'https://example.com/book/1.html')).toBe(
      false,
    )
    expect(navigationLandedOnTarget('https://example.com/book/1.html', target, 'about:blank')).toBe(false)
    expect(navigationLandedOnTarget(target, target, target)).toBe(true)
  })
})

describe('删除/还原/清空与下载互斥 + 墓碑防僵尸', () => {
  let dir: string
  const loadedUrls: string[] = []

  beforeEach(async () => {
    dir = await mkdtempAsync(join(tmpdir(), 'spbf-gate-del-'))
    await setLibraryPath(dir)
    loadedUrls.length = 0
    resetDownloadStateForTests()
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.endsWith('/book/')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
  })

  afterEach(async () => {
    resetDownloadStateForTests()
    await rmAsync(dir, { recursive: true, force: true })
  })

  const exists = async (path: string): Promise<boolean> => {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }

  it('下载中删书被拒且无僵尸目录；空闲后可删，迟到写被墓碑挡下', async () => {
    const chapterGate = gate()
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.includes('1.html')) await chapterGate.promise
      if (url.endsWith('/book/')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
    const started = await startDownloadFromPage(fixture('catalog.html'), 'https://example.com/book/')
    expect(started.ok).toBe(true)
    if (!started.ok || !started.bookId) return
    const bookId = started.bookId
    await vi.waitFor(() => expect(loadedUrls.some((u) => u.includes('1.html'))).toBe(true))

    await expect(deleteBook(bookId)).rejects.toThrow('下载任务进行中')
    await expect(purgeTrash()).rejects.toThrow('下载任务进行中')
    expect(await exists(join(dir, bookId, 'book.json'))).toBe(true)

    chapterGate.release()
    await waitForIdle()
    const stale = await loadBook(bookId)
    await deleteBook(bookId)
    expect(await exists(join(dir, bookId))).toBe(false)
    expect((await listTrash()).map((t) => t.bookId)).toContain(bookId)

    // 迟到写（旧 book 对象 saveBook / 章节写）不得重建目录
    await expect(saveBook(stale)).rejects.toThrow('已删除')
    await expect(
      writeChapterFile(bookId, stale.chapters[0].id, {
        title: stale.chapters[0].title,
        body: '迟到正文',
        status: 'ready',
      }),
    ).rejects.toThrow('已删除')
    expect(await exists(join(dir, bookId))).toBe(false)
  })

  it('下载中还原被拒；空闲后还原成功且墓碑清除可再写', async () => {
    const started = await startDownloadFromPage(fixture('catalog.html'), 'https://example.com/book/')
    expect(started.ok).toBe(true)
    if (!started.ok || !started.bookId) return
    await waitForIdle()
    await deleteBook(started.bookId)
    const trash = await listTrash()
    expect(trash).toHaveLength(1)

    const chapterGate = gate()
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.includes('1.html')) await chapterGate.promise
      if (url.endsWith('/book/')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
    const again = await startDownloadFromPage(
      fixture('catalog.html').replaceAll('example.com', 'other.example.com'),
      'https://other.example.com/book/',
    )
    expect(again.ok).toBe(true)
    await vi.waitFor(() => expect(loadedUrls.some((u) => u.includes('other.example.com'))).toBe(true))
    await expect(restoreFromTrash(trash[0].name)).rejects.toThrow('下载任务进行中')
    chapterGate.release()
    await waitForIdle()

    await restoreFromTrash(trash[0].name)
    const restored = await loadBook(started.bookId)
    expect(restored.chapters.length).toBeGreaterThan(0)
    await expect(saveBook(restored)).resolves.toBeUndefined()
  })

  it('IPC 层 AI/导入忙时删除被拒并给中文原因', async () => {
    const handlers = new Map<string, (...args: never[]) => unknown>()
    registerLibraryIpc((channel, fn) => handlers.set(channel, fn as never), {
      bookOverview: {
        decorate: async () => [],
        retry: async () => {},
        request: () => {},
        wake: () => {},
      },
      imports: { current: () => 0, begin: () => {}, end: () => {} },
      getParentWindow: () => null,
      mutationBusyReason: () => 'AI 任务进行中，请等待完成后再操作',
    })
    const del = handlers.get('library.delete') as (e: unknown, args: { bookId: string }) => Promise<unknown>
    await expect(del({}, { bookId: 'd_whatever' })).resolves.toEqual({
      ok: false,
      message: 'AI 任务进行中，请等待完成后再操作',
    })
    const purge = handlers.get('library.purgeTrash') as (e: unknown, args?: object) => Promise<unknown>
    await expect(purge({}, {})).resolves.toEqual({ ok: false, message: 'AI 任务进行中，请等待完成后再操作' })
  })
})

describe('本地 IO 错误分类与停任务（P1-5）', () => {
  let dir: string
  const loadedUrls: string[] = []
  const events: DownloadProgress[] = []
  const EXISTING_BODY = '已有正文，绝不能被失败占位覆盖。'.repeat(10)

  beforeEach(async () => {
    dir = await mkdtempAsync(join(tmpdir(), 'spbf-gate-io-'))
    await setLibraryPath(dir)
    loadedUrls.length = 0
    events.length = 0
    resetDownloadStateForTests()
    setOwnerWindow({
      contentView: { addChildView(): void {}, removeChildView(): void {} },
      webContents: {
        send(channel: string, payload: DownloadProgress): void {
          if (channel === 'download.progress') events.push(payload)
        },
      },
    } as never)
    setTestHtmlLoader(async (url) => {
      loadedUrls.push(url)
      if (url.endsWith('/book/')) return fixture('catalog.html')
      return fixture('chapter.html')
    })
  })

  afterEach(async () => {
    setAtomicWriteBeforeCommitForTests(null)
    resetDownloadStateForTests()
    await rmAsync(dir, { recursive: true, force: true })
  })

  /** 六章与目录夹具对齐：只有第 2 章待重试，且它已有正文文件。 */
  async function seedRetryBook(): Promise<string> {
    const titles = ['第一章 前世记忆', '第二章 苏醒', '第三章 入门', '第四章 试炼', '第五章 突破', '第六章 师兄']
    const book = await createBookFromBootstrap({
      bookId: 'd_gate_io',
      title: '万古神帝',
      author: '飞天鱼',
      sourceUrl: 'https://example.com/book/',
      sourceHost: 'example.com',
      importType: 'download',
      chapterTitles: titles,
      chapterUrls: titles.map((_, i) => `https://example.com/book/${i + 1}.html`),
    })
    for (const ch of book.chapters) {
      await writeChapterFile(book.id, ch.id, {
        title: ch.title,
        url: ch.url,
        body: EXISTING_BODY,
        status: 'ready',
      })
    }
    await markChapterStatus(book.id, book.chapters[1].id, 'failed', {
      failCode: 'NavFailed',
      failMessage: '之前失败',
    })
    return book.id
  }

  it('localIoErrorMessage 按 code 分类，网络错误返回 null', () => {
    const err = (code: string) => Object.assign(new Error(code), { code })
    expect(localIoErrorMessage(err('ENOSPC'))).toContain('磁盘空间不足')
    expect(localIoErrorMessage(err('EDQUOT'))).toContain('磁盘空间不足')
    expect(localIoErrorMessage(err('EPERM'))).toContain('无写入权限')
    expect(localIoErrorMessage(err('EACCES'))).toContain('无写入权限')
    expect(localIoErrorMessage(err('EROFS'))).toContain('无写入权限')
    expect(localIoErrorMessage(err('ENOTDIR'))).toContain('本地文件写入失败')
    expect(localIoErrorMessage(err('EISDIR'))).toContain('本地文件写入失败')
    expect(localIoErrorMessage(new Error('ERR_CONNECTION_RESET'))).toBeNull()
    expect(localIoErrorMessage(err('ECONNRESET'))).toBeNull()
    expect(localIoErrorMessage(null)).toBeNull()
  })

  it('章节写盘 ENOSPC：立即停任务、不重试、已有正文保留、收到 error 终态', async () => {
    const bookId = await seedRetryBook()
    setAtomicWriteBeforeCommitForTests((filePath) => {
      if (filePath.includes('0002.json')) {
        throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
      }
    })
    await expect(retryFailed(bookId)).resolves.toEqual({ ok: true })
    await waitForIdle()
    expect(isDownloadBusy()).toBe(false)
    // 只试了一次第 2 章，没有按网络失败重试
    expect(loadedUrls.filter((u) => u.includes('2.html'))).toHaveLength(1)
    const chapter = await readChapter(bookId, 'c0002')
    expect(chapter.body).toBe(EXISTING_BODY)
    const terminal = events.at(-1)
    expect(terminal?.status).toBe('error')
    expect(terminal?.lastError).toContain('磁盘空间不足')
    expect((await loadBook(bookId)).status).not.toBe('downloading')
  })

  it('saveBook EPERM（正文已落盘、book.json 写不进）：正文不被占位覆盖，终态必发', async () => {
    const bookId = await seedRetryBook()
    let bookJsonCommits = 0
    setAtomicWriteBeforeCommitForTests((filePath) => {
      if (!filePath.endsWith('book.json')) return
      bookJsonCommits++
      // 第一次是 retry 合并目录，放行；之后（含收尾 refreshBookStatus）全部失败
      if (bookJsonCommits >= 2) {
        throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
      }
    })
    await expect(retryFailed(bookId)).resolves.toEqual({ ok: true })
    await waitForIdle()
    expect(isDownloadBusy()).toBe(false)
    // 权限恢复后读章：对账把已落盘正文补成 ready
    setAtomicWriteBeforeCommitForTests(null)
    const chapter = await readChapter(bookId, 'c0002')
    expect(chapter.body).not.toBe('')
    expect(chapter.body).not.toBe(EXISTING_BODY)
    expect(chapter.body).toContain('张若尘')
    const terminal = events.at(-1)
    expect(terminal?.status).toBe('error')
    expect(terminal?.lastError).toContain('无写入权限')
  })
})
