import { describe, expect, it } from 'vitest'
import { createVerticalChapterPageCache, type VerticalChapterPageOptions } from './verticalChapterPageCache'

function fixture(body: string) {
  let closed = 0
  const options: VerticalChapterPageOptions = {
    bookId: 'book', chapters: [{ id: 'chapter', title: '' }], em: 1,
    api: {
      async openChapterBody() { return { ok: true, sessionId: 'session', bodyLength: body.length, bodyRawLength: null } },
      async readChapterBodyChunk(_id, _field, offset, size) { const text = body.slice(offset, offset + size); return { ok: true, text, offset, nextOffset: offset + text.length, totalLength: body.length } },
      async closeChapterBody() { closed++; return { ok: true } },
    },
    provider: { version: 'test', measure(token) { return { advance: 1, ink: null, carets: token.boundaries.map((offset) => ({ offset, x: 0, y: 0 })), draw: null } } },
    config: { columnWidth: 1, columnGap: 0, indent: 0, hangLimit: 0, squeezeLimit: 0 },
    paper: { width: 4, height: 4, margins: { inner: 1, outer: 1, top: 0, bottom: 0 }, firstPageSide: 'left' }, capacity: 2,
  }
  return { options, getClosed: () => closed }
}

describe('章节页缓存适配器', () => {
  it('不支持的章题和批注明确拒绝', () => {
    const { options } = fixture('正文')
    expect(() => createVerticalChapterPageCache({ ...options, chapters: [{ id: 'chapter', title: '章题' }] })).toThrow(/章题/)
    expect(() => createVerticalChapterPageCache({ ...options, hasAnnotations: true })).toThrow(/批注/)
  })
  it('遇到图片抛出错误并释放会话', async () => {
    const { options, getClosed } = fixture('正文\n\n[图]a.png|100|200|图注')
    const cache = createVerticalChapterPageCache(options)
    await expect(cache.get(99)).rejects.toThrow(/图片/)
    expect(getClosed()).toBe(1)
    await cache.close()
  })
  it('普通正文按页读取并可回退', async () => {
    const { options, getClosed } = fixture('甲'.repeat(100))
    const cache = createVerticalChapterPageCache(options)
    const a = await cache.get(0)
    await cache.get(8)
    expect(await cache.get(0)).toEqual(a)
    expect(cache.size).toBeLessThanOrEqual(2)
    await cache.close()
    expect(getClosed()).toBe(2)
  })
})
