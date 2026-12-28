import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { renderedParagraphs } from '../shared/aiText'
import type { ReadFrontier } from '../shared/types'
import {
  buildReadingWindow,
  normalizeAiReadingContext,
  resolveReadingFence,
  sliceChapterText,
  type ReadingChapterRef,
} from './agentReading'

const sha = (body: string) => createHash('sha256').update(body).digest('hex')

const bodies: Record<string, string> = {
  c1: '第一章第一段。\n\n第一章第二段。',
  c2: '第二章第一段。\n\n第二章第二段很长很长。\n\n第二章第三段。',
  c3: '第三章第一段。\n\n第三章第二段。',
}
const chapters: ReadingChapterRef[] = [
  { id: 'c1', index: 0, title: '第一章', status: 'ready' },
  { id: 'c2', index: 1, title: '第二章', status: 'ready' },
  { id: 'c3', index: 2, title: '第三章', status: 'ready' },
]
const loadBody = async (id: string) => bodies[id] ?? ''

function frontierWith(points: Record<string, { paragraphIndex: number; characterOffset: number }>): ReadFrontier {
  return {
    chapters: Object.fromEntries(
      Object.entries(points).map(([id, point]) => [
        id,
        {
          ...point,
          bodyHash: sha(bodies[id] ?? ''),
          updatedAt: '',
        },
      ]),
    ),
    legacyConfirmed: true,
    legacyProposal: null,
    sessions: [],
  }
}

describe('normalizeAiReadingContext', () => {
  it('keeps valid coordinates and drops malformed fields', () => {
    expect(
      normalizeAiReadingContext({
        chapterId: ' c2 ',
        paragraphIndex: 1,
        characterOffset: 3,
        bodyHash: 'abc',
        selection: { chapterId: 'c2', start: 4, end: 8, excerpt: ' 原文 ' },
      }),
    ).toEqual({
      chapterId: 'c2',
      paragraphIndex: 1,
      characterOffset: 3,
      bodyHash: 'abc',
      selection: { chapterId: 'c2', start: 4, end: 8, excerpt: '原文' },
    })
    expect(normalizeAiReadingContext({ chapterId: 'c2', paragraphIndex: -1, characterOffset: 1.5 })).toEqual({
      chapterId: 'c2',
    })
    expect(normalizeAiReadingContext({ chapterId: 'c2', selection: { start: 9, end: 3 } })).toEqual({
      chapterId: 'c2',
      selection: { start: 9 },
    })
    expect(
      normalizeAiReadingContext({ chapterId: 'c2', selection: { excerpt: 'x'.repeat(3000) } })?.selection?.excerpt
        ?.length,
    ).toBe(2000)
  })

  it('rejects non-objects and missing chapterId', () => {
    expect(normalizeAiReadingContext(null)).toBeUndefined()
    expect(normalizeAiReadingContext([])).toBeUndefined()
    expect(normalizeAiReadingContext({ paragraphIndex: 1 })).toBeUndefined()
    expect(normalizeAiReadingContext({ chapterId: '   ' })).toBeUndefined()
  })
})

describe('resolveReadingFence', () => {
  it('book scope keeps every ready chapter readable', async () => {
    const fence = await resolveReadingFence({
      ordered: chapters,
      frontier: frontierWith({ c1: { paragraphIndex: 0, characterOffset: 2 } }),
      recallScope: 'book',
      fallbackChapterId: 'c1',
      loadBody,
    })
    expect(fence.boundary).toBeNull()
    expect(fence.readableChapterIds).toEqual(['c1', 'c2', 'c3'])
    const c3 = await fence.readBody('c3')
    expect(c3.body).toBe(bodies.c3)
    expect(c3.full).toBe(true)
  })

  it('progress scope clips the boundary chapter and hides later chapters', async () => {
    const fence = await resolveReadingFence({
      ordered: chapters,
      frontier: frontierWith({
        c1: { paragraphIndex: 1, characterOffset: renderedParagraphs(bodies.c1!)[1]!.length },
        c2: { paragraphIndex: 1, characterOffset: 2 },
      }),
      recallScope: 'progress',
      fallbackChapterId: 'c2',
      loadBody,
    })
    expect(fence.boundary).toMatchObject({ chapterId: 'c2', paragraphIndex: 1, characterOffset: 2, source: 'frontier' })
    expect(fence.readableChapterIds).toEqual(['c1', 'c2'])
    expect(fence.isReadable('c3')).toBe(false)
    expect((await fence.readBody('c1')).full).toBe(true)
    const c2 = await fence.readBody('c2')
    expect(c2.body).toBe(`第二章第一段。\n\n${renderedParagraphs(bodies.c2!)[1]!.slice(0, 2)}`)
    expect(c2.full).toBe(false)
    expect((await fence.readBody('c3')).body).toBe('')
  })

  it('uses a farther current reading coordinate without shrinking the frontier', async () => {
    const frontier = frontierWith({ c2: { paragraphIndex: 0, characterOffset: 3 } })
    const ahead = await resolveReadingFence({
      ordered: chapters,
      frontier,
      recallScope: 'progress',
      fallbackChapterId: 'c2',
      readingContext: { chapterId: 'c3', paragraphIndex: 0, characterOffset: 2, bodyHash: sha(bodies.c3!) },
      loadBody,
    })
    expect(ahead.boundary).toMatchObject({ chapterId: 'c3', paragraphIndex: 0, characterOffset: 2, source: 'context' })
    expect(ahead.readableChapterIds).toEqual(['c1', 'c2', 'c3'])
    expect((await ahead.readBody('c2')).full).toBe(true)
    expect((await ahead.readBody('c3')).body).toBe('第三章第一段。'.slice(0, 2))

    const behind = await resolveReadingFence({
      ordered: chapters,
      frontier,
      recallScope: 'progress',
      fallbackChapterId: 'c2',
      readingContext: { chapterId: 'c1', paragraphIndex: 0, characterOffset: 1, bodyHash: sha(bodies.c1!) },
      loadBody,
    })
    expect(behind.boundary).toMatchObject({ chapterId: 'c2', source: 'frontier' })
    expect(behind.readableChapterIds).toEqual(['c1', 'c2'])
  })

  it('ignores a reading coordinate whose body hash no longer matches', async () => {
    const fence = await resolveReadingFence({
      ordered: chapters,
      frontier: frontierWith({ c2: { paragraphIndex: 0, characterOffset: 2 } }),
      recallScope: 'progress',
      fallbackChapterId: 'c2',
      readingContext: { chapterId: 'c2', paragraphIndex: 2, characterOffset: 99, bodyHash: 'stale' },
      loadBody,
    })
    expect(fence.boundary).toMatchObject({ chapterId: 'c2', paragraphIndex: 0, characterOffset: 2, source: 'frontier' })
  })

  it('returns nothing readable when progress has neither frontier nor valid coordinate', async () => {
    const fence = await resolveReadingFence({
      ordered: chapters,
      frontier: frontierWith({}),
      recallScope: 'progress',
      fallbackChapterId: 'c1',
      loadBody,
    })
    expect(fence.boundary).toBeNull()
    expect(fence.readableChapterIds).toEqual([])
    expect((await fence.readBody('c1')).body).toBe('')
  })

  it('clips overlong paragraph positions to the paragraph end', async () => {
    const fence = await resolveReadingFence({
      ordered: chapters,
      frontier: frontierWith({}),
      recallScope: 'progress',
      fallbackChapterId: 'c2',
      readingContext: { chapterId: 'c2', paragraphIndex: 99, characterOffset: 9999 },
      loadBody,
    })
    const c2 = await fence.readBody('c2')
    expect(c2.body).toBe(bodies.c2)
    expect(c2.full).toBe(true)
  })
})

describe('buildReadingWindow', () => {
  const body = Array.from({ length: 12 }, (_, index) => `第${index}段内容。`).join('\n\n')

  it('centers on the target paragraph and labels paragraph numbers', () => {
    const window = buildReadingWindow(body, 5, { before: 1, after: 1 })
    expect(window.startParagraph).toBe(4)
    expect(window.endParagraph).toBe(6)
    expect(window.centerParagraph).toBe(5)
    expect(window.text).toContain('〔第5段〕第4段内容。')
    expect(window.text).toContain('〔第7段〕第6段内容。')
    expect(window.hasBefore).toBe(true)
    expect(window.hasAfter).toBe(true)
    expect(window.truncated).toBe(true)
  })

  it('clamps out-of-range centers and stops at chapter ends', () => {
    const start = buildReadingWindow(body, -4, { before: 2, after: 2 })
    expect(start.centerParagraph).toBe(0)
    expect(start.startParagraph).toBe(0)
    expect(start.hasBefore).toBe(false)
    const end = buildReadingWindow(body, 99, { before: 2, after: 2 })
    expect(end.centerParagraph).toBe(11)
    expect(end.endParagraph).toBe(11)
    expect(end.hasAfter).toBe(false)
  })

  it('respects the character budget', () => {
    const long = Array.from({ length: 10 }, (_, index) => `${index}:${'字'.repeat(400)}`).join('\n\n')
    const window = buildReadingWindow(long, 5, { before: 5, after: 5, maxChars: 900 })
    expect(window.startParagraph).toBeGreaterThanOrEqual(4)
    expect(window.endParagraph).toBeLessThanOrEqual(6)
    expect(window.text.length).toBeLessThan(1200)
    expect(window.text).toContain(`〔第6段〕`)
  })

  it('truncates an overlong single paragraph around the offset', () => {
    const single = '甲'.repeat(500) + '乙'.repeat(5000) + '丙'.repeat(500)
    const window = buildReadingWindow(single, 0, { maxChars: 500, centerOffset: 3000 })
    expect(window.startParagraph).toBe(0)
    expect(window.endParagraph).toBe(0)
    expect(window.text.length).toBeLessThan(560)
    expect(window.text.startsWith('〔第1段〕…')).toBe(true)
    expect(window.text.endsWith('…')).toBe(true)
  })
})

describe('sliceChapterText', () => {
  it('pages through a long chapter with nextOffset', () => {
    const chapter = 'a'.repeat(2500) + 'b'.repeat(1500)
    const first = sliceChapterText(chapter, 0, 2000)
    expect(first.text.length).toBe(2000)
    expect(first.offset).toBe(0)
    expect(first.nextOffset).toBe(2000)
    expect(first.totalChars).toBe(4000)
    const second = sliceChapterText(chapter, first.nextOffset!, 2000)
    expect(second.text).toBe('a'.repeat(500) + 'b'.repeat(1500))
    expect(second.nextOffset).toBeUndefined()
  })

  it('clamps offset and maxChars', () => {
    const out = sliceChapterText('short', 999, 10)
    expect(out.text).toBe('')
    expect(out.offset).toBe(5)
    expect(out.maxChars).toBe(1000)
    expect(out.nextOffset).toBeUndefined()
  })
})
