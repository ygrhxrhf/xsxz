import { describe, expect, it } from 'vitest'
import { hitTestVerticalColumns, isVerticalBreakAllowed, layoutVerticalColumns, type VerticalColumnConfig } from './verticalColumns'
import { tokenizeVerticalText, type VerticalMetricsProvider } from './verticalTypography'

const provider: VerticalMetricsProvider = {
  version: 'unit-v1',
  measure: (token, em) => ({
    advance: token.kind === 'space' ? em / 2 : em,
    ink: { x: 0, y: 0, width: em, height: em },
    carets: token.boundaries.map((offset, index) => ({ offset, x: token.orientation === 'tate-chu-yoko' ? index * em / 2 : 0, y: token.orientation === 'tate-chu-yoko' ? em / 2 : index * em / (token.boundaries.length - 1) })),
    draw: null,
  }),
}
const config: VerticalColumnConfig = { columnHeight: 5, columnWidth: 2, indent: 2, columnGap: 1, hangLimit: 1, squeezeLimit: 0.2 }
const paragraph = (text: string, noIndent = false) => ({ source: { chapterId: 'c', paragraph: 3, start: 0, end: text.length }, text, noIndent })

describe('竖排断列禁则', () => {
  it('闭合标点不落在新列首，开放标点不留在旧列末', () => {
    const tokens = tokenizeVerticalText('甲，乙「丙」')
    expect(isVerticalBreakAllowed(tokens[0], tokens[1])).toBe(false)
    expect(isVerticalBreakAllowed(tokens[3], tokens[4])).toBe(false)
    expect(isVerticalBreakAllowed(tokens[1], tokens[2])).toBe(true)
    expect(isVerticalBreakAllowed(tokens[2], tokens[3])).toBe(true)
  })

  it('从最右列开始向左断列，并在边界回看禁则', () => {
    const result = layoutVerticalColumns(paragraph('甲乙「丙丁'), provider, 1, { ...config, columnHeight: 3, indent: 0 })
    expect(result.columns.map((column) => column.tokens.map(({ token }) => token.text))).toEqual([
      ['甲', '乙'], ['「', '丙', '丁']
    ])
    expect(result.columns[0]?.rightToLeftIndex).toBe(0)
    expect(result.diagnostics).toContain('禁则回看：「|丙')
  })

  it.each([
    ['甲乙丙」，丁', 4, ['甲乙', '丙」，丁']],
    ['甲乙「『丙丁', 4, ['甲乙', '「『丙丁']],
    ['甲乙丙」』丁', 3, ['甲乙', '丙」』', '丁']],
  ])('连续禁则回看 %s，保留原文与新列几何', (text, height, expected) => {
    const result = layoutVerticalColumns(paragraph(text), provider, 1, { ...config, columnHeight: height, indent: 0, hangLimit: 0 })
    expect(result.columns.map((column) => column.tokens.map(({ token }) => token.text).join(''))).toEqual(expected)
    const placed = result.columns.flatMap((column) => column.tokens)
    expect(placed.map(({ token }) => token.text).join('')).toBe(text)
    expect(placed.map(({ source }) => [source.start, source.end])).toEqual(Array.from(text, (_, i) => [i, i + 1]))
    for (const column of result.columns) {
      expect(column.used).toBeLessThanOrEqual(height)
      for (const [index, item] of column.tokens.entries()) {
        expect(item.columnIndex).toBe(column.index)
        expect(item.box.y).toBe(index)
      }
    }
  })

  it('整列无法找到合法断点时强制换列并记录原因，不丢字或空转', () => {
    const text = '甲」』，乙'
    const result = layoutVerticalColumns(paragraph(text), provider, 1, { ...config, columnHeight: 2, indent: 0, hangLimit: 0 })
    expect(result.columns.map((column) => column.tokens.map(({ token }) => token.text).join(''))).toEqual(['甲」', '』，', '乙'])
    expect(result.diagnostics.some((entry) => entry.includes('强制断列（无合法禁则边界）'))).toBe(true)
    expect(result.columns.flatMap((column) => column.tokens).map(({ token }) => token.text).join('')).toBe(text)
  })

  it('段首默认缩进两个字格，续列和 noIndent 不重复缩进', () => {
    const normal = layoutVerticalColumns(paragraph('甲乙丙丁', false), provider, 1, config)
    expect(normal.columns[0]?.tokens[0]?.box.y).toBe(2)
    expect(normal.columns[1]?.tokens[0]?.box.y).toBe(0)
    const plain = layoutVerticalColumns(paragraph('甲乙', true), provider, 1, config)
    expect(plain.columns[0]?.tokens[0]?.box.y).toBe(0)
  })

  it('连续硬换行保留 CRLF 等原文范围，不与布局换列混淆', () => {
    const text = '甲\r\n\n乙\r'
    const result = layoutVerticalColumns(paragraph(text), provider, 1, { ...config, indent: 0 })
    expect(result.columns.map((column) => column.hardBreakSource && [column.hardBreakSource.start, column.hardBreakSource.end])).toEqual([
      [1, 3], [3, 4], [5, 6], null,
    ])
    const spans = result.columns.flatMap((column) => [
      ...column.tokens.map((item) => item.source),
      ...(column.hardBreakSource ? [column.hardBreakSource] : []),
    ])
    expect(spans.map(({ start, end }) => text.slice(start, end)).join('')).toBe(text)
  })

  it('硬换行关闭当前列但消费源换行，不让后文重新缩进', () => {
    const result = layoutVerticalColumns(paragraph('甲\n乙'), provider, 1, config)
    expect(result.columns).toHaveLength(2)
    expect(result.columns[0]?.hardBreak).toBe(true)
    expect(result.columns[1]?.tokens[0]?.token.text).toBe('乙')
    expect(result.columns[1]?.tokens[0]?.box.y).toBe(0)
  })
})

describe('竖排逐字命中', () => {
  it('正立字按推进位置返回 UTF-16 插入点', () => {
    const result = layoutVerticalColumns(paragraph('甲乙'), provider, 1, { ...config, indent: 0 })
    const hit = hitTestVerticalColumns(result, 1, 1.4)
    expect(hit).toMatchObject({ offset: 1, source: { chapterId: 'c', paragraph: 3, start: 1, end: 1 } })
  })

  it('纵中横保留组内两个字素边界，命中不改源串', () => {
    const result = layoutVerticalColumns(paragraph('甲12乙'), provider, 1, { ...config, indent: 0 })
    const token = result.columns[0]?.tokens.find(({ token }) => token.text === '12')
    expect(token?.carets.map(({ offset }) => offset)).toEqual([1, 2, 3])
    expect(hitTestVerticalColumns(result, 0.05, 1.5)?.offset).toBe(1)
    expect(hitTestVerticalColumns(result, 0.5, 1.5)?.offset).toBe(2)
    expect(hitTestVerticalColumns(result, 0.95, 1.5)?.offset).toBe(3)
  })

  it('纸面轨道右向左排列，窄版自动换页且命中不跨页', () => {
    const result = layoutVerticalColumns(paragraph('甲乙丙丁戊己', true), provider, 1, { ...config, columnHeight: 2, columnWidth: 2, columnGap: 1, body: { left: 10, top: 20, width: 5, height: 2 } })
    expect(result.columns.map(({ pageIndex, box }) => [pageIndex, box.x, box.y])).toEqual([[0, 13, 20], [0, 10, 20], [1, 13, 20]])
    expect(hitTestVerticalColumns(result, 13.5, 20.1)?.offset).toBe(0)
    expect(hitTestVerticalColumns(result, 10.5, 20.1)?.offset).toBe(2)
    expect(hitTestVerticalColumns(result, 13.5, 20.1, undefined, 1)?.offset).toBe(4)
    expect(hitTestVerticalColumns(result, 13.5, 20.1, undefined, 2)).toBeNull()
  })

  it('安全带不足时不悬挂，超大缩进不会把字组推出列外', () => {
    const result = layoutVerticalColumns(paragraph('甲乙，丙'), provider, 1, { ...config, columnHeight: 2, indent: 99, body: { left: 0, top: 10, width: 8, height: 2 } })
    for (const column of result.columns) {
      expect(column.used).toBeLessThanOrEqual(2)
      for (const item of column.tokens) expect(item.box.y + item.box.height).toBeLessThanOrEqual(12)
    }
    expect(result.columns.flatMap((column) => column.tokens).map((item) => item.token.text).join('')).toBe('甲乙，丙')
  })

  it('悬挂仅占安全带，并报告实际墨迹越界', () => {
    const result = layoutVerticalColumns(paragraph('甲乙，', true), provider, 1, { ...config, columnHeight: 2, hangLimit: 1, body: { left: 0, top: 10, width: 2, height: 3 } })
    expect(result.columns[0]?.used).toBe(3)
    expect(result.diagnostics).toContain('悬挂点号：，')
    const wide: VerticalMetricsProvider = { ...provider, measure: (token, em) => ({ ...provider.measure(token, em), ink: { x: -1, y: 0, width: 4, height: 1 } }) }
    const overflow = layoutVerticalColumns(paragraph('甲', true), wide, 1, { ...config, body: { left: 0, top: 0, width: 2, height: 5 } })
    expect(overflow.diagnostics).toContain('墨迹超出版心安全域：甲')
  })

  it('跨列字素命中保留 UTF-16 源边界', () => {
    const text = '甲😀12乙'
    const result = layoutVerticalColumns(paragraph(text, true), provider, 1, { ...config, columnHeight: 1, columnWidth: 2, body: { left: 0, top: 0, width: 5, height: 1 } })
    expect(result.columns.flatMap((column) => column.tokens).map(({ source }) => text.slice(source.start, source.end)).join('')).toBe(text)
    expect(hitTestVerticalColumns(result, 0.1, 0.1, 1)?.offset).toBe(1)
    expect(hitTestVerticalColumns(result, 3.5, 0.5, undefined, 1)?.offset).toBe(4)
  })

  it('不凭空生成未测得的组内插入点', () => {
    const coarse: VerticalMetricsProvider = { ...provider, measure: (token, em) => ({ ...provider.measure(token, em), carets: [{ offset: token.start, x: 0, y: 0 }, { offset: token.end, x: 1, y: 0 }] }) }
    const result = layoutVerticalColumns(paragraph('12', true), coarse, 1, config)
    expect(result.columns[0]?.tokens[0]?.carets.map((caret) => caret.offset)).toEqual([0, 2])
    expect(hitTestVerticalColumns(result, 0.5, 0.5)?.offset).toBe(0)
  })

  it('拒绝无法容纳列的版心和非完整段落范围', () => {
    expect(() => layoutVerticalColumns(paragraph('甲'), provider, 1, { ...config, body: { left: 0, top: 0, width: 1, height: 5 } })).toThrow()
    expect(() => layoutVerticalColumns({ ...paragraph('甲'), source: { chapterId: 'c', paragraph: 3, start: 5, end: 6 } }, provider, 1, config)).toThrow()
  })

  it('点击列外仍按最近字组命中，指定列可隔离相邻列', () => {
    const result = layoutVerticalColumns(paragraph('甲乙丙丁戊己庚'), provider, 1, { ...config, indent: 0 })
    expect(hitTestVerticalColumns(result, 1, 0.2, 1)?.columnIndex).toBe(1)
    expect(hitTestVerticalColumns(result, 20, 0.2, 99)).toBeNull()
  })
})
