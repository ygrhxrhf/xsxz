import { describe, expect, it } from 'vitest'
import { readVerticalSourceChunk, verticalStringSource } from './verticalTextSource'

describe('竖排原文异步读源', () => {
  it('分片保持 UTF-16 坐标，即使代理对位于分片边界', async () => {
    const source = verticalStringSource('甲😀乙')
    const chunks = await Promise.all([0, 1, 2, 3].map((offset) => readVerticalSourceChunk(source, offset, 1)))
    expect(chunks.join('')).toBe('甲😀乙')
    expect(await readVerticalSourceChunk(source, 4, 1)).toBe('')
  })
  it('拒绝缺失分片和无效坐标', async () => {
    await expect(readVerticalSourceChunk({ length: 5, async read() { return '' } }, 0, 2)).rejects.toThrow('无效分片')
    await expect(readVerticalSourceChunk(verticalStringSource('甲'), 0, 0)).rejects.toThrow('无效')
  })
})
