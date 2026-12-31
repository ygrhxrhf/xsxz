import { describe, expect, it, vi } from 'vitest'
import { createTtsBodyHashCache, ttsBodyHash, validTtsPosition } from './ttsPosition'

describe('listening position', () => {
  it('accepts the same chapter and body and rejects edited or missing paragraphs', () => {
    const body = '第一段\n\n第二段'
    const position = { chapterId: 'c1', paragraphIndex: 1, bodyHash: ttsBodyHash(body), updatedAt: new Date().toISOString() }
    expect(validTtsPosition(position, 'c1', body)).toBe(true)
    expect(validTtsPosition(position, 'c2', body)).toBe(false)
    expect(validTtsPosition(position, 'c1', '第一段\n\n新第二段')).toBe(false)
    expect(validTtsPosition({ ...position, paragraphIndex: 2 }, 'c1', body)).toBe(false)
  })
})

describe('createTtsBodyHashCache', () => {
  it('同一正文只哈希一次，换正文才重算，换回旧正文也重算（只留一份）', () => {
    const compute = vi.fn((body: string) => ttsBodyHash(body))
    const hashOf = createTtsBodyHashCache(compute)
    const body = '第一段\n\n第二段'
    expect(hashOf(body)).toBe(ttsBodyHash(body))
    expect(hashOf(body)).toBe(ttsBodyHash(body))
    expect(hashOf('第一段\n\n第二段')).toBe(ttsBodyHash(body))
    expect(compute).toHaveBeenCalledTimes(1)

    expect(hashOf('另一章正文')).toBe(ttsBodyHash('另一章正文'))
    expect(compute).toHaveBeenCalledTimes(2)
    expect(hashOf(body)).toBe(ttsBodyHash(body))
    expect(compute).toHaveBeenCalledTimes(3)
  })
})
