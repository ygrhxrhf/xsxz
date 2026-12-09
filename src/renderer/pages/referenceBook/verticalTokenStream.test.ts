import { describe, expect, it } from 'vitest'
import { tokenizeVerticalText } from './verticalTypography'
import { streamVerticalTokens, VERTICAL_MAX_GROUP_UNITS } from './verticalTokenStream'

describe('竖排惰性字组', () => {
  it('保留字组及原文 UTF-16 坐标', () => {
    for (const text of ['中文「你好」……——12 123 ABCé\r\n🧑‍💻é', 'https://example.com/a?x=12, 后文', 'http:// x', '甲\n乙']) {
      expect([...streamVerticalTokens(text)]).toEqual(tokenizeVerticalText(text))
    }
  })
  it('无需消耗整个超长段即可续读', () => {
    const iterator = streamVerticalTokens('甲'.repeat(300_000))
    expect(iterator.next().value?.start).toBe(0)
    expect(iterator.next().value?.start).toBe(1)
  })
  it('异常长字组或字素明确报错', () => {
    expect(() => [...streamVerticalTokens('A'.repeat(VERTICAL_MAX_GROUP_UNITS + 1))]).toThrow('字组过长')
    expect(() => [...streamVerticalTokens('甲' + '\u0301'.repeat(VERTICAL_MAX_GROUP_UNITS))]).toThrow('字素过长')
  })
})
