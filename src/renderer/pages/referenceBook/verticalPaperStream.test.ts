import { describe, expect, it } from 'vitest'
import { streamVerticalPaper } from './verticalPaperStream'
import { paginateVerticalPaper } from './verticalPaperPagination'
import { verticalStringSource } from './verticalTextSource'
import type { VerticalMetricsProvider } from './verticalTypography'

const provider: VerticalMetricsProvider = { version: 'test', measure(token) { return { advance: token.kind === 'space' ? 0.5 : token.text.length, ink: null, carets: token.boundaries.map((offset, i) => ({ offset, x: 0, y: i })), draw: null } } }
const config = { columnWidth: 1, columnGap: 0, indent: 1, hangLimit: 0, squeezeLimit: 0.2 }
const paper = { width: 5, height: 4, margins: { inner: 1, outer: 1, top: 0, bottom: 0 }, firstPageSide: 'left' as const }
const row = (chapterId: string, paragraph: number, text: string) => ({ kind: 'paragraph' as const, text, source: { chapterId, paragraph, start: 0, end: text.length } })
async function all<T>(xs: AsyncIterable<T>): Promise<T[]> { const result: T[] = []; for await (const x of xs) result.push(x); return result }

describe('增量纸面页', () => {
  it('多章正文纸面页与既有排版一致', async () => {
    const rows = [row('a', 0, '甲乙丙丁，戊己「庚」辛'), row('a', 1, '甲\n乙😀'), row('b', 0, '12英文abc结束')]
    const expected = paginateVerticalPaper(rows, provider, 1, config, paper)
    const actual = await all(streamVerticalPaper(rows.map((r) => ({ ...r, text: verticalStringSource(r.text) })), provider, 1, config, paper))
    expect(actual.map((b) => b.page)).toEqual(expected.pages)
    expect(actual.flatMap((b) => b.index)).toEqual(expected.index)
  })
  it('单次只生成一页，附件明示报错', async () => {
    const text = '甲'.repeat(100_000)
    const row0 = row('a', 0, text)
    const source = verticalStringSource(text)
    let read = 0
    const iterator = streamVerticalPaper([{ ...row0, text: { length: text.length, async read(offset, size) { const part = await source.read(offset, size); read += part.length; return part } } }], provider, 1, config, paper)
    const first = await iterator.next()
    expect(first.value!.page.items).toHaveLength(3)
    expect(read).toBeLessThan(text.length)
    await iterator.return(undefined)
    await expect(all(streamVerticalPaper([{ kind: 'image' }], provider, 1, config, paper))).rejects.toThrow(/图片/)
  })
})
