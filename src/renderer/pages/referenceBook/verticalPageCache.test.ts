import { describe, expect, it } from 'vitest'
import { VerticalPageCache } from './verticalPageCache'
import { streamVerticalPaper } from './verticalPaperStream'
import { openVerticalChapter, scanVerticalParagraphs, verticalParagraphSource, type ChapterBodyApi } from './verticalChapterSource'
import type { VerticalMetricsProvider } from './verticalTypography'

const provider: VerticalMetricsProvider = { version: 'test', measure(token) { return { advance: 1, ink: null, carets: token.boundaries.map((offset) => ({ offset, x: 0, y: 0 })), draw: null } } }
const config = { columnWidth: 1, columnGap: 0, indent: 0, hangLimit: 0, squeezeLimit: 0 }
const paper = { width: 4, height: 4, margins: { inner: 1, outer: 1, top: 0, bottom: 0 }, firstPageSide: 'left' as const }

describe('章节读源、纸面页流与有限缓存', () => {
  it('多章读取、淘汰、重放及关闭会话，保持原文锚点', async () => {
    const bodies: Record<string, string> = { a: '甲'.repeat(100), b: '乙'.repeat(100) }
    let opens = 0, closes = 0
    const api: ChapterBodyApi = {
      async openChapterBody(_book, chapter) { opens++; return { ok: true, sessionId: chapter, bodyLength: bodies[chapter]!.length, bodyRawLength: null } },
      async readChapterBodyChunk(id, _field, offset, length) { const text = bodies[id]!.slice(offset, offset + length); return { ok: true, text, offset, nextOffset: offset + text.length, totalLength: bodies[id]!.length } },
      async closeChapterBody() { closes++; return { ok: true } },
    }
    async function* events() {
      for (const id of ['a', 'b']) {
        const chapter = await openVerticalChapter(api, 'book', id)
        try {
          for await (const range of scanVerticalParagraphs(chapter.source, 16)) {
            const text = verticalParagraphSource(chapter.source, range)
            yield { kind: 'paragraph' as const, source: { chapterId: id, paragraph: range.paragraph, start: 0, end: text.length }, text }
          }
        } finally { await chapter.close() }
      }
    }
    const cache = new VerticalPageCache(() => streamVerticalPaper(events(), provider, 1, config, paper), 3)
    const first = await cache.get(0)
    expect(first?.page.firstTextAnchor).toMatchObject({ chapterId: 'a', paragraph: 0, start: 0 })
    const far = await cache.get(15)
    expect(far?.index.some((entry) => entry.chapterId === 'b')).toBe(true)
    expect(cache.size).toBeLessThanOrEqual(3)
    expect(await cache.get(0)).toEqual(first)
    expect(cache.size).toBeLessThanOrEqual(3)
    const boundary = first!.index[0]!.end
    expect(await cache.findAnchor({ chapterId: 'a', paragraph: 0, offset: boundary })).toBe(1)
    expect(await cache.findAnchor({ chapterId: 'a', paragraph: 0, offset: 100 })).toBe(12)
    expect(await cache.findAnchor({ chapterId: 'a', paragraph: 0, offset: 101 })).toBeNull()
    expect(cache.size).toBeLessThanOrEqual(3)
    await cache.close()
    expect(opens).toBe(closes)
    await expect(cache.get(0)).rejects.toThrow(/关闭/)
  })

  it('并发请求串行、到达末尾后返回空且不丢失已缓存页', async () => {
    async function* events() {
      const text = '甲'.repeat(20)
      yield { kind: 'paragraph' as const, source: { chapterId: 'a', paragraph: 0, start: 0, end: text.length }, text: { length: text.length, async read(offset: number, size: number) { return text.slice(offset, offset + size) } } }
    }
    const cache = new VerticalPageCache(() => streamVerticalPaper(events(), provider, 1, config, paper), 3)
    const [a, b, c] = await Promise.all([cache.get(0), cache.get(1), cache.get(99)])
    expect(a?.page.pageNumber).toBe(0)
    expect(b?.page.pageNumber).toBe(1)
    expect(c).toBeNull()
    expect(cache.total).toBe(3)
    expect((await cache.get(0))?.page.pageNumber).toBe(0)
    await cache.close()
  })
})
