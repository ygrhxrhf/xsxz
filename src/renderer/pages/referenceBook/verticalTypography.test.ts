import { describe, expect, it } from 'vitest'
import { buildVerticalSource, tokenizeVerticalText, type VerticalMetricsProvider } from './verticalTypography'

describe('竖排源流', () => {
  it('保留真实章题原文，区分合成章题、同段号与同文件的多个图块', () => {
    const title = '第一章\t山雨'
    const image = '[图]a.png|300|200|山景'
    const flow = buildVerticalSource([
      { chapterId: 'a', title: '第一章 山雨', paragraphs: [
        { paragraph: 0, text: title }, { paragraph: 2, text: image }, { paragraph: 5, text: image },
      ] },
      { chapterId: 'b', title: '第二章', paragraphs: [{ paragraph: 0, text: ' 原文\r\n', noIndent: true }] },
      { chapterId: 'c', title: '空章', paragraphs: [] },
    ])
    expect(flow.map(({ kind }) => kind)).toEqual(['heading', 'image', 'image', 'heading', 'paragraph', 'heading'])
    expect(flow[0]).toMatchObject({ text: title, source: { chapterId: 'a', paragraph: 0, start: 0, end: title.length } })
    expect(flow[1]).toMatchObject({ anchor: { chapterId: 'a', paragraph: 2 }, image: { file: 'a.png', caption: '山景' } })
    expect(flow[1]).not.toHaveProperty('source')
    expect(flow[2]).toMatchObject({ anchor: { chapterId: 'a', paragraph: 5 } })
    expect(flow[1]).toHaveProperty('id', '["image","a",2]')
    expect(flow[2]).toHaveProperty('id', '["image","a",5]')
    expect(flow[3]).toMatchObject({ chapterId: 'b', source: null })
    expect(flow[4]).toMatchObject({ text: ' 原文\r\n', noIndent: true, source: { chapterId: 'b', paragraph: 0, start: 0, end: 5 } })
    expect(flow[5]).toMatchObject({ chapterId: 'c', source: null })
  })

  it('拒绝会让原文锚点歧义的重复章或段', () => {
    const chapter = { chapterId: 'a', title: '', paragraphs: [] }
    expect(() => buildVerticalSource([chapter, chapter])).toThrow('重复的竖排章 ID')
    expect(() => buildVerticalSource([{ ...chapter, paragraphs: [
      { paragraph: 3, text: '甲' }, { paragraph: 3, text: '乙' },
    ] }])).toThrow('原段落下标无效')
  })
})

describe('竖排字组', () => {
  it('逐字素保留扩展字、变体选择符、组合字与 ZWJ，CRLF 作为一次硬断', () => {
    const raw = '𠮷󠄀「 e\u0301👩‍💻\r\n　」'
    const tokens = tokenizeVerticalText(raw)
    expect(tokens.map((token) => token.text)).toEqual(['𠮷󠄀', '「', ' ', 'e\u0301', '👩‍💻', '\r\n', '　', '」'])
    expect(tokens.map(({ kind }) => kind)).toEqual(['glyph', 'glyph', 'space', 'glyph', 'glyph', 'hard-break', 'space', 'glyph'])
    let offset = 0
    for (const token of tokens) {
      expect(token.boundaries).toEqual([offset, offset + token.text.length])
      expect(raw.slice(token.start, token.end)).toBe(token.text)
      offset = token.end
    }
    expect(offset).toBe(raw.length)
  })

  it('仅将两个 ASCII 数字编成纵中横；保留字组内合法边界', () => {
    const tokens = tokenizeVerticalText('A、12、2026、AI、Linux kernel……——「『繁體』」')
    expect(tokens.filter(({ orientation }) => orientation !== 'upright').map(({ text, orientation, boundaries, start }) => (
      [text, orientation, boundaries.map((b) => b - start)]
    ))).toEqual([
      ['12', 'tate-chu-yoko', [0, 1, 2]], ['2026', 'sideways', [0, 1, 2, 3, 4]],
      ['AI', 'sideways', [0, 1, 2]], ['Linux', 'sideways', [0, 1, 2, 3, 4, 5]],
      ['kernel', 'sideways', [0, 1, 2, 3, 4, 5, 6]],
    ])
    expect(tokens.filter(({ text }) => ['……', '——'].includes(text)).map(({ boundaries }) => boundaries.length)).toEqual([3, 3])
  })

  it('在 URL 自然边界提供断点，保留百分号实体和尾标点', () => {
    const raw = '见https://example.com/path/%E4%BD%A0?q=12&lang=en。另见https://example.net/end.'
    const tokens = tokenizeVerticalText(raw)
    expect(tokens.map(({ text }) => text).join('')).toBe(raw)
    expect(tokens.filter(({ url }) => url).map(({ text }) => text)).toEqual([
      'https://example.com/', 'path/', '%E4%BD%A0?', 'q=', '12&', 'lang=', 'en', 'https://example.net/', 'end',
    ])
    expect(tokens.at(-1)).toMatchObject({ text: '.', url: false })
  })

  it('允许注入字组度量，显示替换不修改原文范围', () => {
    const [token] = tokenizeVerticalText('（')
    const provider: VerticalMetricsProvider = {
      version: 'fake-v1',
      measure: (group, em) => ({
        advance: em,
        ink: { x: 0, y: 0, width: em, height: em },
        carets: group.boundaries.map((offset, i) => ({ offset, x: 0, y: i * em })),
        draw: { text: '︵', fontKey: 'fixture', baseline: { x: 0, y: em }, rotation: 0, scaleX: 1 },
      }),
    }
    expect(provider.measure(token, 10)).toMatchObject({ advance: 10, draw: { text: '︵' }, carets: [{ offset: 0 }, { offset: 1 }] })
    expect(token).toMatchObject({ text: '（', start: 0, end: 1 })
  })
})
