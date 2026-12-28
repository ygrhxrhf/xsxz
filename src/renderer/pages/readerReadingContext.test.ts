import { describe, expect, it } from 'vitest'
import { buildAgentReadingContext } from './readerReadingContext'

describe('buildAgentReadingContext', () => {
  it('prefers live reading coordinates over saved progress', () => {
    const context = buildAgentReadingContext({
      chapter: { id: 'c2' },
      progress: {
        chapterId: 'c2',
        scrollRatio: 0.4,
        paragraphIndex: 2,
        paragraphOffset: 8,
        bodyHash: 'fnv',
        updatedAt: '',
      },
      readingContext: { chapterId: 'c2', paragraphIndex: 5, characterOffset: 12 },
    })
    expect(context).toEqual({ chapterId: 'c2', paragraphIndex: 5, characterOffset: 12 })
    // 渲染端 FNV 指纹不进 readingContext，避免被主进程 SHA-256 校验当成旧坐标。
    expect(context).not.toHaveProperty('bodyHash')
  })

  it('falls back to saved progress for the same chapter only', () => {
    const same = buildAgentReadingContext({
      chapter: { id: 'c2' },
      progress: { chapterId: 'c2', scrollRatio: 0.4, paragraphIndex: 2, paragraphOffset: 8, updatedAt: '' },
    })
    expect(same).toMatchObject({ chapterId: 'c2', paragraphIndex: 2, characterOffset: 8 })
    const stale = buildAgentReadingContext({
      chapter: { id: 'c2' },
      progress: { chapterId: 'c1', scrollRatio: 0.4, paragraphIndex: 2, paragraphOffset: 8, updatedAt: '' },
    })
    expect(stale).toEqual({ chapterId: 'c2' })
  })

  it('attaches the selection as an untrusted locator', () => {
    const context = buildAgentReadingContext({
      chapter: { id: 'c2' },
      readingContext: { chapterId: 'c3', paragraphIndex: 9 },
      selection: {
        kind: 'selection',
        chapterId: 'c2',
        chapterTitle: '第二章',
        start: 4,
        end: 9,
        excerpt: '她把玉印收了起来。',
        label: '第二章第 2 段',
      },
    })
    expect(context.chapterId).toBe('c2')
    expect(context.paragraphIndex).toBeUndefined()
    expect(context.selection).toEqual({
      chapterId: 'c2',
      start: 4,
      end: 9,
      excerpt: '她把玉印收了起来。',
    })
  })
})
