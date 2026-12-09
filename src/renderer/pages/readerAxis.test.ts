import { describe, expect, it } from 'vitest'
import {
  readerAxis,
  readerContentCoordinate,
  readerSpanOfRect,
  scrollReaderBy,
  setReaderScroll,
} from './readerAxis'
import type { ReaderScrollMetrics } from './readerAxis'

const metrics = (patch: Partial<ReaderScrollMetrics> = {}): ReaderScrollMetrics => ({
  scrollTop: 0,
  scrollLeft: 0,
  scrollHeight: 0,
  scrollWidth: 0,
  clientHeight: 0,
  clientWidth: 0,
  ...patch,
})

describe('readerAxis', () => {
  it('reads the vertical axis for horizontal typesetting', () => {
    expect(readerAxis(metrics({ scrollTop: 320, scrollHeight: 1000, clientHeight: 400 }), false))
      .toEqual({ position: 320, extent: 1000, viewport: 400 })
  })

  it('flips scrollLeft into a forward position for vertical typesetting', () => {
    // Chrome 竖排容器的 scrollLeft 是负值：-320 表示已经向左读了 320px。
    expect(readerAxis(metrics({ scrollLeft: -320, scrollWidth: 1000, clientWidth: 400 }), true))
      .toEqual({ position: 320, extent: 1000, viewport: 400 })
    // 浏览器在个别平台回正数时也不能读成负位置。
    expect(readerAxis(metrics({ scrollLeft: 120, scrollWidth: 1000, clientWidth: 400 }), true).position).toBe(0)
  })

  it('treats missing geometry as zero instead of NaN', () => {
    const axis = readerAxis(metrics({ scrollTop: Number.NaN, scrollHeight: Number.POSITIVE_INFINITY }), false)
    expect(axis).toEqual({ position: 0, extent: 0, viewport: 0 })
  })
})

describe('writer helpers', () => {
  it('writes negative scrollLeft in vertical mode and clamps the position', () => {
    const el = { scrollTop: 0, scrollLeft: 0 } as unknown as HTMLElement
    setReaderScroll(el, true, 240)
    expect(el.scrollLeft).toBe(-240)
    setReaderScroll(el, false, -30)
    expect(el.scrollTop).toBe(0)
  })

  it('advances along the active axis only', () => {
    const el = { scrollTop: 100, scrollLeft: -100 } as unknown as HTMLElement
    scrollReaderBy(el, true, 60)
    expect(el.scrollLeft).toBe(-160)
    expect(el.scrollTop).toBe(100)
    scrollReaderBy(el, false, 60)
    expect(el.scrollTop).toBe(160)
  })

  it('hands smooth scrolling to the browser on the active axis', () => {
    const calls: Array<Record<string, unknown>> = []
    const el = {
      scrollTop: 0,
      scrollLeft: 0,
      scrollTo: (options: Record<string, unknown>) => { calls.push(options) },
      scrollBy: (options: Record<string, unknown>) => { calls.push(options) },
    } as unknown as HTMLElement
    setReaderScroll(el, true, 120, 'smooth')
    scrollReaderBy(el, false, 80, 'smooth')
    expect(calls).toEqual([{ left: -120, behavior: 'smooth' }, { top: 80, behavior: 'smooth' }])
  })
})

describe('content coordinates', () => {
  it('measures from the content top for horizontal text', () => {
    // 段落顶比纸面顶低 40，已滚 30：内容坐标 70。
    expect(readerContentCoordinate(100, 140, 30, false)).toBe(70)
  })

  it('measures from the content right edge for vertical text', () => {
    // 段落右沿距纸面右沿 40，已向左滚 30：内容坐标 70。
    expect(readerContentCoordinate(600, 560, 30, true)).toBe(70)
  })

  it('turns a rect into a span on the reading axis', () => {
    const horizontal = readerSpanOfRect({ top: 140, right: 0, width: 300, height: 60 }, { top: 100, right: 0 }, false, 30)
    expect(horizontal).toEqual({ top: 70, bottom: 130 })
    const vertical = readerSpanOfRect({ top: 0, right: 560, width: 40, height: 500 }, { top: 0, right: 600 }, true, 30)
    expect(vertical).toEqual({ top: 70, bottom: 110 })
  })
})
