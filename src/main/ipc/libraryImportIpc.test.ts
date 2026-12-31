import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  importTxt: vi.fn(),
  importEpub: vi.fn(),
  assertImportable: vi.fn(() => ({ ok: true as const })),
  getSettings: vi.fn(async () => ({ coverGen: { enabled: true, autoOnImport: true } })),
  generateBookCover: vi.fn(async () => undefined),
  request: vi.fn(),
  retry: vi.fn(async () => undefined),
  restoring: vi.fn(() => false),
  mutationInProgress: vi.fn(() => false),
}))

const state = vi.hoisted(() => ({ imports: 0 }))

vi.mock('electron', () => ({ dialog: {} }))
vi.mock('../chapterBodySessions', () => ({}))
vi.mock('../library', () => ({ assertImportable: mocks.assertImportable }))
vi.mock('../readFrontier', () => ({}))
vi.mock('../search', () => ({}))
vi.mock('../importTxt', () => ({ importTxt: mocks.importTxt }))
vi.mock('../importEpub', () => ({ importEpub: mocks.importEpub }))
vi.mock('../coverImage', () => ({ generateBookCover: mocks.generateBookCover }))
vi.mock('../quality', () => ({}))
vi.mock('../readingSession', () => ({}))
vi.mock('../exportBook', () => ({}))
vi.mock('../readingStats', () => ({}))
vi.mock('../settings', () => ({ getSettings: mocks.getSettings }))
vi.mock('../libraryMaintenance', () => ({
  isLibraryRestoring: mocks.restoring,
  isBookMutationInProgress: mocks.mutationInProgress,
  isLibraryPathSwitching: () => false,
  runAsBookMutation: (work: () => Promise<unknown>) => work(),
  tryBeginBookMutation: () => ({ ok: true, release: () => {} }),
}))
vi.mock('../semanticSearch', () => ({}))
vi.mock('../aiEvidenceIndex', () => ({}))

import { registerLibraryIpc } from './libraryIpc'

let importHandler: (...args: any[]) => any

beforeEach(() => {
  vi.clearAllMocks()
  state.imports = 0
  const handlers = new Map<string, (...args: any[]) => any>()
  registerLibraryIpc((channel, fn) => handlers.set(channel, fn), {
    bookOverview: {
      decorate: async () => [],
      retry: mocks.retry,
      request: mocks.request,
      wake: () => undefined,
    },
    imports: {
      current: () => state.imports,
      begin: () => {
        state.imports++
      },
      end: () => {
        state.imports--
      },
    },
    getParentWindow: () => null,
  })
  importHandler = handlers.get('library.import')!
})

afterEach(() => {
  expect(state.imports).toBe(0)
})

const preview = { title: '书', encoding: 'utf-8', count: 2, titles: ['一', '二'], sample: '正文' }

describe('library.import IPC', () => {
  it('returns a preview without creating a book or calling AI', async () => {
    mocks.importTxt.mockResolvedValue({ bookId: 'book1', preview })
    const options = { previewOnly: true, encoding: 'gbk' }

    expect(await importHandler({}, { filePath: '/books/a.txt', options })).toEqual({
      ok: true,
      bookId: 'book1',
      preview,
    })
    expect(mocks.importTxt).toHaveBeenCalledWith('/books/a.txt', options)
    expect(mocks.request).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(mocks.generateBookCover).not.toHaveBeenCalled()
  })

  it('reports an existing book without generating overview or cover', async () => {
    mocks.importEpub.mockResolvedValue({ bookId: 'book2', existing: true })

    expect(await importHandler({}, { filePath: '/books/b.epub' })).toEqual({
      ok: true,
      bookId: 'book2',
      existing: true,
    })
    expect(mocks.importEpub).toHaveBeenCalledWith('/books/b.epub', undefined)
    expect(mocks.request).not.toHaveBeenCalled()
    expect(mocks.generateBookCover).not.toHaveBeenCalled()
  })

  it('honors skipAi for a real import', async () => {
    mocks.importTxt.mockResolvedValue({ bookId: 'book3' })

    expect(await importHandler({}, { filePath: '/books/c.txt', options: { skipAi: true } })).toEqual({
      ok: true,
      bookId: 'book3',
    })
    expect(mocks.request).not.toHaveBeenCalled()
    expect(mocks.generateBookCover).not.toHaveBeenCalled()
  })

  it('queues overview and automatic cover for a normal import', async () => {
    mocks.importTxt.mockResolvedValue({ bookId: 'book4' })

    expect(await importHandler({}, { filePath: '/books/d.txt' })).toEqual({ ok: true, bookId: 'book4' })
    expect(mocks.request).toHaveBeenCalledWith('book4')
    await vi.waitFor(() => expect(mocks.generateBookCover).toHaveBeenCalledWith('book4'))
    expect(state.imports).toBe(0)
  })

  it('reports the underlying import error without an Error prefix and releases the lock', async () => {
    mocks.importTxt.mockRejectedValue(new Error('TXT 文件没有正文'))

    expect(await importHandler({}, { filePath: '/books/e.txt' })).toEqual({
      ok: false,
      message: 'TXT 文件没有正文',
    })
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it('treats a malformed options payload as absent', async () => {
    mocks.importTxt.mockResolvedValue({ bookId: 'book5' })

    expect(await importHandler({}, { filePath: '/books/g.txt', options: null })).toEqual({
      ok: true,
      bookId: 'book5',
    })
    expect(mocks.importTxt).toHaveBeenCalledWith('/books/g.txt', undefined)
    await vi.waitFor(() => expect(mocks.generateBookCover).toHaveBeenCalledWith('book5'))
  })

  it('refuses import while a book deletion/restore holds the mutation claim', async () => {
    mocks.mutationInProgress.mockReturnValue(true)
    expect(await importHandler({}, { filePath: '/books/f.txt' })).toEqual({
      ok: false,
      message: '书籍删除/还原进行中，请等待完成后再导入',
    })
    expect(mocks.importTxt).not.toHaveBeenCalled()
    expect(state.imports).toBe(0)
    mocks.mutationInProgress.mockReturnValue(false)
  })

  it('refuses a second import while one is running', async () => {
    state.imports = 1
    expect(await importHandler({}, { filePath: '/books/f.txt' })).toEqual({
      ok: false,
      message: '已经有一个导入在进行，请等它完成',
    })
    expect(mocks.importTxt).not.toHaveBeenCalled()
    state.imports = 0
  })
})
