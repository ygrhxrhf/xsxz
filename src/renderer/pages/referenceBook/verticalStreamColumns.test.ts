import { describe, expect, it } from 'vitest'
import { layoutVerticalColumns, streamVerticalColumns, streamVerticalSourceColumns } from './verticalColumns'
import { verticalStringSource } from './verticalTextSource'
import type { VerticalMetricsProvider } from './verticalTypography'

const provider: VerticalMetricsProvider = { version: 'test', measure(token) { return { advance: token.kind === 'space' ? 0.5 : token.text.length, ink: null, carets: token.boundaries.map((offset, i) => ({ offset, x: 0, y: i })), draw: null } } }
const config = { columnHeight: 4, columnWidth: 1, columnGap: 0, indent: 1, hangLimit: 1, squeezeLimit: 0.2 }
const row = (text: string) => ({ text, source: { chapterId: 'c', paragraph: 5, start: 0, end: text.length } })
describe('竖排逐列续接', () => {
  it('常见正文与一次性断列的几何及源区间一致', () => {
    for (const text of ['', '甲乙丙丁，戊己「庚」辛', '甲\r\n乙\n', 'AB12中文é🧑‍💻', 'https://a.cn/a?x=12,尾']) {
      const expected = layoutVerticalColumns(row(text), provider, 1, config)
      const actual = [...streamVerticalColumns(row(text), provider, 1, config)]
      expect(actual.map((item) => item.column)).toEqual(expected.columns)
    }
  })
  it('异步分片与同步逐列相同，前几列不读取整段', async () => {
    const text = ('甲乙😀é，https://a.cn/a?x=12。').repeat(500)
    const source = verticalStringSource(text)
    let read = 0
    const measured = { length: source.length, async read(offset: number, length: number) { const result = await source.read(offset, length); read += result.length; return result } }
    const iterator = streamVerticalSourceColumns({ ...row(text), text: measured }, provider, 1, config)
    const first = await iterator.next()
    expect(read).toBeLessThan(text.length)
    const actual = [first.value!]
    for await (const item of iterator) actual.push(item)
    expect(actual).toEqual([...streamVerticalColumns(row(text), provider, 1, config)])
  })
  it('按需只读取若干列', () => {
    const it = streamVerticalColumns(row('甲'.repeat(100_000)), provider, 1, config)
    const a = it.next().value!
    const b = it.next().value!
    expect(a.column.tokens[0]!.source.start).toBe(0)
    expect(b.column.tokens[0]!.source.start).toBe(a.column.tokens.at(-1)!.source.end)
  })
})
