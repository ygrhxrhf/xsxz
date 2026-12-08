import { describe, expect, it } from 'vitest'
import { findVerticalTextPage, paginateVerticalText, requireVerticalTextEvents } from './verticalPagination'
import { buildVerticalSource, type VerticalMetricsProvider } from './verticalTypography'
import { type VerticalColumnConfig } from './verticalColumns'

const metrics: VerticalMetricsProvider = {
  version: 'test',
  measure: (token, em) => ({ advance: em, ink: null, carets: token.boundaries.map((offset, i) => ({ offset, x: 0, y: i * em })), draw: null }),
}
const config: VerticalColumnConfig = { columnHeight: 2, columnWidth: 1, columnGap: 0, indent: 0, hangLimit: 0, squeezeLimit: 0 }
const paragraph = (chapterId: string, paragraph: number, text: string) => ({ source: { chapterId, paragraph, start: 0, end: text.length }, text, noIndent: true })
const paginate = (rows: ReturnType<typeof paragraph>[], tracks = 2) => paginateVerticalText(rows, metrics, 1, config, tracks)

describe('竖排正文分页', () => {
  it('段落跨页且跨章段号不冲突，页内依阅读顺序排列', () => {
    const result = paginate([paragraph('a', 2, '甲乙丙丁戊'), paragraph('b', 2, '天地')])
    expect(result.pages.map((p) => p.items.map((item) => [item.track, item.source.chapterId, item.source.start, item.source.end]))).toEqual([
      [[0, 'a', 0, 2], [1, 'a', 2, 4]], [[0, 'a', 4, 5], [1, 'b', 0, 2]],
    ])
    expect(result.index.map((e) => [e.chapterId, e.start, e.end, e.pageNumber])).toEqual([['a', 0, 4, 0], ['a', 4, 5, 1], ['b', 0, 2, 1]])
    expect(findVerticalTextPage(result.index, { chapterId: 'b', paragraph: 2, offset: 0 })?.pageNumber).toBe(1)
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })
  it('断页边界默认下游、上游亲和可选；段末不跳到其他段', () => {
    const { index } = paginate([paragraph('a', 0, '甲乙丙丁'), paragraph('a', 1, '戊')], 1)
    const anchor = { chapterId: 'a', paragraph: 0, offset: 2 }
    expect(findVerticalTextPage(index, anchor)?.pageNumber).toBe(1)
    expect(findVerticalTextPage(index, anchor, 'upstream')?.pageNumber).toBe(0)
    expect(findVerticalTextPage(index, { ...anchor, offset: 4 })?.pageNumber).toBe(1)
    expect(findVerticalTextPage(index, { ...anchor, offset: 5 })).toBeNull()
    expect(findVerticalTextPage(index, { ...anchor, chapterId: 'missing' })).toBeNull()
  })
  it('保留硬换行和字素内部 UTF-16 偏移；段末空续列不抢走段末锚点', () => {
    const text = '😀\r\n甲\n'
    const result = paginate([paragraph('a', 0, text)], 1)
    expect(result.index.map(({ start, end }) => text.slice(start, end)).join('')).toBe(text)
    expect(findVerticalTextPage(result.index, { chapterId: 'a', paragraph: 0, offset: 1 })?.pageNumber).toBe(0)
    expect(findVerticalTextPage(result.index, { chapterId: 'a', paragraph: 0, offset: text.length })?.pageNumber).toBe(1)
    expect(result.pages[2]?.firstTextAnchor).toBeNull()
  })
  it('空段保留锚点，空输入不制造页', () => {
    expect(paginate([]).pages).toEqual([])
    const result = paginate([paragraph('a', 4, '')], 1)
    expect(findVerticalTextPage(result.index, { chapterId: 'a', paragraph: 4, offset: 0 })?.pageNumber).toBe(0)
  })
  it('页边沿复用断列禁则及诊断', () => {
    const result = paginate([paragraph('a', 0, '甲「乙')], 1)
    expect(result.pages.map((p) => p.items[0]?.column.tokens.map((t) => t.token.text).join(''))).toEqual(['甲', '「乙'])
    expect(result.diagnostics.some((d) => d.message.includes('禁则回看'))).toBe(true)
  })
  it('拒绝不支持的事件和不完整或重复源身份', () => {
    const events = buildVerticalSource([{ chapterId: 'a', title: '标题', paragraphs: [{ paragraph: 0, text: '正文' }] }])
    expect(() => requireVerticalTextEvents(events)).toThrow('heading')
    for (const kind of ['image', 'image-caption', 'note-fragment']) expect(() => requireVerticalTextEvents([{ kind }])).toThrow(kind)
    expect(() => paginate([paragraph('a', 0, '甲'), paragraph('a', 0, '乙')])).toThrow('重复')
    expect(() => paginateVerticalText([{ ...paragraph('a', 0, '甲'), source: { chapterId: 'a', paragraph: 0, start: 1, end: 2 } }], metrics, 1, config, 1)).toThrow('完整段落')
    expect(() => paginate([], 0)).toThrow('正整数')
  })
})
