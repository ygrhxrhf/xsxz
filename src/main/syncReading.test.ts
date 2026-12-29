import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation, SyncScopePrefs, WebAnnotation } from '../shared/types'
import type { SyncExtras } from './syncCloud'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => false,
    encryptStringAsync: async () => {
      throw new Error('safeStorage unavailable in tests')
    },
    decryptStringAsync: async () => {
      throw new Error('safeStorage unavailable in tests')
    },
  },
}))

import { addAnnotation, listAnnotations, updateAnnotation } from './annotations'
import { setAtomicWriteBeforeCommitForTests } from './atomicFile'
import { setReadingPos, getReadingPos, setBrowseStateDirForTests } from './browseState'
import { createBookFromBootstrap, loadBook, setLibraryPath, setProgress } from './library'
import { applyRemoteSyncExtras, collectLocalSyncExtras } from './syncReading'
import { addWebAnnotation, listAllWebAnnotations, setWebAnnotationsDirForTests } from './webAnnotations'

const ALL: SyncScopePrefs = { progress: true, bookmarks: true, annotations: true }

let dir: string

async function seedBook() {
  await createBookFromBootstrap({
    bookId: 'd_sync',
    title: '同步用书',
    author: '',
    importType: 'txt',
    chapterTitles: ['第一章', '第二章'],
  })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'spbf-sync-read-'))
  await setLibraryPath(dir)
  setBrowseStateDirForTests(dir)
  setWebAnnotationsDirForTests(dir, dir)
  await seedBook()
})

afterEach(async () => {
  setAtomicWriteBeforeCommitForTests(null)
  setBrowseStateDirForTests(null)
  setWebAnnotationsDirForTests(null)
  await rm(dir, { recursive: true, force: true })
})

function bookmark(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 'bm1',
    bookId: 'd_sync',
    chapterId: 'c0001',
    kind: 'bookmark',
    start: 0,
    end: 0,
    excerpt: '',
    createdAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  }
}

function highlight(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 'hl1',
    bookId: 'd_sync',
    chapterId: 'c0001',
    kind: 'highlight',
    start: 1,
    end: 5,
    excerpt: '划线段落',
    note: '备注',
    noteSource: 'user',
    createdAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  }
}

function webHighlight(overrides: Partial<WebAnnotation> = {}): WebAnnotation {
  return {
    id: 'wh1',
    url: 'https://example.com/book/1.html',
    kind: 'highlight',
    start: 0,
    end: 2,
    excerpt: '网页划线',
    createdAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('collectLocalSyncExtras', () => {
  it('按开启范围收集本地进度、网页位置、书签与批注', async () => {
    await setProgress('d_sync', { chapterId: 'c0002', scrollRatio: 0.4, updatedAt: 'ignored' })
    await setReadingPos('https://example.com/book/1.html', 12, 0.5)
    const hl = await addAnnotation({
      bookId: 'd_sync',
      chapterId: 'c0001',
      kind: 'highlight',
      start: 1,
      end: 5,
      excerpt: '划线段落',
    })
    await addAnnotation({
      bookId: 'd_sync',
      chapterId: 'c0001',
      kind: 'bookmark',
      start: 0,
      end: 0,
      excerpt: '',
    })
    await updateAnnotation('d_sync', hl.id, { note: '批注' })
    const web = await addWebAnnotation({
      url: 'https://example.com/book/1.html',
      kind: 'highlight',
      start: 0,
      end: 2,
      excerpt: '网页划线',
    })

    const all = await collectLocalSyncExtras(ALL)
    expect(all.progress?.[0]).toMatchObject({ bookId: 'd_sync', progress: { chapterId: 'c0002', scrollRatio: 0.4 } })
    expect(all.progress?.[0]!.progress.updatedAt).toBeTruthy()
    expect(all.webProgress?.[0]).toMatchObject({ paragraphIndex: 12, scrollRatio: 0.5 })
    expect(all.annotations).toHaveLength(2)
    expect(all.annotations?.find((entry) => entry.item.kind === 'highlight')?.item).toMatchObject({
      id: hl.id,
      note: '批注',
      updatedAt: expect.any(String),
    })
    expect(all.webAnnotations?.map((item) => item.id)).toEqual([web.id])

    const noProgress = await collectLocalSyncExtras({ progress: false, bookmarks: true, annotations: false })
    expect(noProgress.progress).toBeUndefined()
    expect(noProgress.webProgress).toBeUndefined()
    expect(noProgress.annotations?.map((entry) => entry.item.kind)).toEqual(['bookmark'])
    expect(noProgress.webAnnotations).toBeUndefined()

    expect(await collectLocalSyncExtras({ progress: false, bookmarks: false, annotations: false })).toEqual({})
  })
})

describe('applyRemoteSyncExtras', () => {
  it('写回较新的阅读进度并保留云端时间戳，较旧与未知书跳过', async () => {
    await setProgress('d_sync', { chapterId: 'c0001', scrollRatio: 0.1, updatedAt: 'ignored' })
    const remote: SyncExtras = {
      progress: [
        {
          bookId: 'd_sync',
          progress: { chapterId: 'c0002', scrollRatio: 0.7, updatedAt: '2999-01-01T00:00:00.000Z' },
        },
        {
          bookId: 'missing_book',
          progress: { chapterId: 'c0001', scrollRatio: 0.5, updatedAt: '2999-01-01T00:00:00.000Z' },
        },
        {
          bookId: 'd_sync',
          progress: { chapterId: 'c9999', scrollRatio: 0.9, updatedAt: '2999-02-01T00:00:00.000Z' },
        },
      ],
    }

    expect(await applyRemoteSyncExtras(remote, ALL)).toEqual([])
    const book = await loadBook('d_sync')
    expect(book.progress).toMatchObject({
      chapterId: 'c0002',
      scrollRatio: 0.7,
      updatedAt: '2999-01-01T00:00:00.000Z',
    })

    // 较旧的云端进度不覆盖本机
    const older: SyncExtras = {
      progress: [
        { bookId: 'd_sync', progress: { chapterId: 'c0001', scrollRatio: 0.2, updatedAt: '2000-01-01T00:00:00.000Z' } },
      ],
    }
    expect(await applyRemoteSyncExtras(older, ALL)).toEqual([])
    expect((await loadBook('d_sync')).progress?.chapterId).toBe('c0002')
  })

  it('写回网页阅读位置：只更新较新的地址', async () => {
    await setReadingPos('https://example.com/book/1.html', 1, 0.1)
    const remote: SyncExtras = {
      webProgress: [
        {
          url: 'https://example.com/book/1.html',
          paragraphIndex: 20,
          scrollRatio: 0.8,
          updatedAt: '2999-01-01T00:00:00.000Z',
        },
        {
          url: 'https://example.com/book/2.html',
          paragraphIndex: 5,
          scrollRatio: 0.3,
          updatedAt: '2999-01-01T00:00:00.000Z',
        },
      ],
    }
    expect(await applyRemoteSyncExtras(remote, ALL)).toEqual([])
    expect(await getReadingPos('https://example.com/book/1.html')).toMatchObject({
      paragraphIndex: 20,
      scrollRatio: 0.8,
      updatedAt: '2999-01-01T00:00:00.000Z',
    })
    expect(await getReadingPos('https://example.com/book/2.html')).toMatchObject({ paragraphIndex: 5 })
  })

  it('合并本地标注：新的覆盖旧的，新 id 追加，章节不存在的丢弃', async () => {
    const existing = await addAnnotation({
      bookId: 'd_sync',
      chapterId: 'c0001',
      kind: 'highlight',
      start: 1,
      end: 5,
      excerpt: '旧摘录',
    })
    const remote: SyncExtras = {
      annotations: [
        {
          bookId: 'd_sync',
          item: highlight({ id: existing.id, excerpt: '云端新摘录', updatedAt: '2999-01-01T00:00:00.000Z' }),
        },
        { bookId: 'd_sync', item: bookmark({ id: 'bm-new' }) },
        { bookId: 'd_sync', item: highlight({ id: 'bad-chapter', chapterId: 'c9999' }) },
        { bookId: 'missing_book', item: bookmark({ id: 'x', bookId: 'missing_book' }) },
      ],
      webAnnotations: [webHighlight({ excerpt: '云端网页摘录', updatedAt: '2999-01-01T00:00:00.000Z' })],
    }

    expect(await applyRemoteSyncExtras(remote, ALL)).toEqual([])
    const items = await listAnnotations('d_sync')
    expect(items.map((item) => item.id).sort()).toEqual([existing.id, 'bm-new'].sort())
    expect(items.find((item) => item.id === existing.id)?.excerpt).toBe('云端新摘录')
    expect((await listAllWebAnnotations()).map((item) => item.excerpt)).toEqual(['云端网页摘录'])
  })

  it('关闭的范围不写回（书签关、批注开时只写划线）', async () => {
    const remote: SyncExtras = {
      annotations: [
        { bookId: 'd_sync', item: bookmark({ id: 'bm-off' }) },
        { bookId: 'd_sync', item: highlight({ id: 'hl-on' }) },
      ],
      progress: [
        { bookId: 'd_sync', progress: { chapterId: 'c0002', scrollRatio: 0.5, updatedAt: '2999-01-01T00:00:00.000Z' } },
      ],
    }
    expect(await applyRemoteSyncExtras(remote, { progress: false, bookmarks: false, annotations: true })).toEqual([])
    const items = await listAnnotations('d_sync')
    expect(items.map((item) => item.id)).toEqual(['hl-on'])
    expect((await loadBook('d_sync')).progress).toBeNull()
  })

  it('标注写盘失败时返回失败原因，不静默吞掉', async () => {
    setAtomicWriteBeforeCommitForTests((filePath) => {
      if (filePath.endsWith('annotations.json')) throw new Error('磁盘已满')
    })
    const failures = await applyRemoteSyncExtras(
      { annotations: [{ bookId: 'd_sync', item: bookmark({ id: 'bm-fail' }) }] },
      ALL,
    )
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('d_sync')
    expect(failures[0]).toContain('磁盘已满')
  })
})
