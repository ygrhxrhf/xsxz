import { describe, expect, it, vi } from 'vitest'
import { openVerticalChapter, scanVerticalParagraphs, verticalParagraphSource, type ChapterBodyApi } from './verticalChapterSource'
import { verticalStringSource } from './verticalTextSource'
import { streamVerticalSourceTokens } from './verticalAsyncTokens'
import { streamVerticalTokens } from './verticalTokenStream'

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> { const result: T[] = []; for await (const item of source) result.push(item); return result }

describe('章节增量读源', () => {
  it('按空行分段，跨分片换行与原 UTF-16 坐标不丢失', async () => {
    const text = '\n\n甲😀\n乙\n\n\n丙\n\n尾\n'
    const source = verticalStringSource(text)
    const ranges = await collect(scanVerticalParagraphs(source, 2))
    const pieces = await Promise.all(ranges.map(async (r) => { const part = verticalParagraphSource(source, r); return part.read(0, part.length) }))
    expect(pieces).toEqual(text.split(/\n{2,}/).filter(Boolean))
    expect(ranges.map((r) => r.paragraph)).toEqual([0, 1, 2])
  })
  it('分片跨越字素和字组时与受控分词一致', async () => {
    const text = ('中文😀e\u0301，https://example.com/a?x=2。12……\n').repeat(350)
    const actual = await collect(streamVerticalSourceTokens(verticalStringSource(text), 7))
    expect(actual).toEqual([...streamVerticalTokens(text)])
  })
  it('不会静默接受不连续 IPC，关闭会话可重复调用', async () => {
    const close = vi.fn(async () => ({ ok: true as const }))
    const api: ChapterBodyApi = {
      openChapterBody: async () => ({ ok: true, sessionId: 's', bodyLength: 4, bodyRawLength: null }),
      readChapterBodyChunk: async () => ({ ok: true, text: 'ab', offset: 1, nextOffset: 3, totalLength: 4 }),
      closeChapterBody: close,
    }
    const session = await openVerticalChapter(api, 'book', 'chapter')
    await expect(session.source.read(0, 2)).rejects.toThrow(/不连续/)
    await session.close(); await session.close()
    expect(close).toHaveBeenCalledTimes(1)
    await expect(openVerticalChapter(api, 'book', 'chapter', 'bodyRaw')).rejects.toThrow(/缺少/)
    expect(close).toHaveBeenCalledTimes(2)
  })
  it('单个异常超长字组明确报错', async () => {
    await expect(collect(streamVerticalSourceTokens(verticalStringSource('a'.repeat(5000)), 80))).rejects.toThrow(/过长/)
  })
})
