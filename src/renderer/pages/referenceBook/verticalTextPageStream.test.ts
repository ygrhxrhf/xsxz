import { describe, expect, it } from 'vitest'
import { paginateVerticalText } from './verticalPagination'
import { streamVerticalTextPages } from './verticalTextPageStream'
import type { VerticalMetricsProvider } from './verticalTypography'
const provider: VerticalMetricsProvider = { version: 'test', measure(t) { return { advance: Math.max(1, t.text.length), ink: null, carets: [], draw: null } } }
const config = { columnHeight: 4, columnWidth: 1, columnGap: 0, indent: 1, hangLimit: 1, squeezeLimit: 0.2 }
const paragraph = (text: string) => ({ text, source: { chapterId: 'c', paragraph: 0, start: 0, end: text.length } })
describe('竖排正文逐页续接', () => {
  it('与既有分页页和源索引一致', () => {
    const rows = [paragraph('甲乙丙丁，戊己「庚」辛😀\r\n子丑寅卯')]
    const result = paginateVerticalText(rows, provider, 1, config, 2)
    const batches = [...streamVerticalTextPages(rows, provider, 1, config, 2)]
    expect(batches.map((batch) => batch.page)).toEqual(result.pages)
    expect(batches.flatMap((batch) => batch.index)).toEqual(result.index)
  })
  it('只取首批时无需生成超长正文后面的页面', () => {
    const iterator = streamVerticalTextPages([paragraph('甲'.repeat(100_000))], provider, 1, config, 2)
    expect(iterator.next().value?.page.pageNumber).toBe(0)
    expect(iterator.next().value?.page.pageNumber).toBe(1)
  })
})
