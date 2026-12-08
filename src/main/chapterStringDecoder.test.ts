import { describe, expect, it } from 'vitest'
import { ChapterStringDecoder } from './chapterStringDecoder'

function decode(parts: string[], normalize = true): string {
  const decoder = new ChapterStringDecoder(normalize)
  let text = ''
  for (const part of parts) {
    const result = decoder.push(part)
    text += result.text
  }
  decoder.finish()
  return text
}

describe('ChapterStringDecoder', () => {
  it('matches JSON.parse and newline normalization at every split', () => {
    const raw = JSON.stringify('中文😀\r\n一\r二\n\\"\t\ud800')
    const expected = JSON.parse(raw).replace(/\r\n?/g, '\n')
    const content = raw.slice(1)
    for (let i = 0; i <= content.length; i++) {
      expect(decode([content.slice(0, i), content.slice(i)])).toBe(expected)
    }
    expect(decode([...content])).toBe(expected)
  })
  it('preserves raw newlines when normalization is disabled', () => {
    expect(decode(['a\\r', '\\nb"'], false)).toBe('a\r\nb')
  })
  it('stops at closing quote and reports consumption', () => {
    const result = new ChapterStringDecoder().push('abc"tail')
    expect(result).toEqual({ text: 'abc', consumed: 4, done: true })
  })
  it('rejects invalid escapes, controls and truncation', () => {
    for (const input of ['\\x"', '\\u00q0"', '\n"', '\\u12', 'abc']) {
      expect(() => decode([input])).toThrow()
    }
  })
})
