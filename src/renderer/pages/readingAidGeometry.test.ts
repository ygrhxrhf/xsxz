import { describe, expect, it } from 'vitest'
import { nearestReadingLine } from './readingAidGeometry'

const rect = (top: number, bottom: number, width = 35) => ({ top, bottom, width })

describe('reading aid visual lines', () => {
  it('merges rects split by a search hit or annotation on the same physical line', () => {
    const rects = [rect(50, 70), rect(24, 44), rect(25, 46), rect(51, 71)]
    expect(nearestReadingLine(rects, 40, 0, 100)).toEqual({ top: 24, bottom: 46 })
    expect(nearestReadingLine(rects, 58, 0, 100)).toEqual({ top: 50, bottom: 71 })
  })

  it('skips empty and fully clipped fragments without discarding a partially visible line', () => {
    const rects = [rect(4, 20), rect(35, 55), rect(55, 75, 0), rect(78, 101)]
    expect(nearestReadingLine(rects, 75, 75, 100)).toEqual({ top: 78, bottom: 101 })
    expect(nearestReadingLine(rects, 65, 55, 78)).toBeUndefined()
  })
})
