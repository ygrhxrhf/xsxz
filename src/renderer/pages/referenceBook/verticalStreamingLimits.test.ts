import { describe, expect, it } from 'vitest'
import { tokenizeVerticalText, type VerticalMetricsProvider } from './verticalTypography'
import { layoutVerticalColumns } from './verticalColumns'

const metrics: VerticalMetricsProvider = {
  version: 'streaming-counterexample',
  measure: (token, em) => ({ advance: em, ink: null, carets: token.boundaries.map((offset) => ({ offset, x: 0, y: 0 })), draw: null }),
}
const config = { columnHeight: 2, columnWidth: 1, indent: 1, columnGap: 0, hangLimit: 0, squeezeLimit: 0 }
const paragraph = (text: string) => ({ source: { chapterId: 'c', paragraph: 0, start: 0, end: text.length }, text })

describe('可续接分页的现有语义反例', () => {
  it('同一个不受长度限制的英文字组可以占一整格，不能把任意切片当独立段', () => {
    const text = 'a'.repeat(2048)
    const tokens = tokenizeVerticalText(text)
    expect(tokens).toHaveLength(1)
    expect(tokens[0]!.boundaries).toHaveLength(text.length + 1)
    expect(layoutVerticalColumns(paragraph(text), metrics, 1, config).columns).toHaveLength(1)
    const separately = [text.slice(0, 1024), text.slice(1024)].flatMap((part) => layoutVerticalColumns(paragraph(part), metrics, 1, config).columns)
    expect(separately).toHaveLength(2)
  })

  it('数字组方向由完整长度决定，切点改变纵中横', () => {
    expect(tokenizeVerticalText('123').map((t) => t.orientation)).toEqual(['sideways'])
    expect(['12', '3'].flatMap((s) => tokenizeVerticalText(s).map((t) => t.orientation))).toEqual(['tate-chu-yoko', 'upright'])
  })

  it('CRLF、组合字符和代理对跨切片时不能分别分词', () => {
    for (const [whole, parts] of [['\r\n', ['\r', '\n']], ['a\u0301', ['a', '\u0301']], ['😀', ['\ud83d', '\ude00']]] as const) {
      expect(tokenizeVerticalText(whole)).toHaveLength(1)
      expect(parts.flatMap((part) => tokenizeVerticalText(part))).toHaveLength(2)
    }
  })
})
