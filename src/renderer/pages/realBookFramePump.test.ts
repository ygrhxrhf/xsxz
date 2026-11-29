// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { RealBookFramePump } from './realBookFramePump'

/**
 * 出帧泵的约定：状态变了才画一帧，画完由 shouldContinue 决定要不要接着排，
 * 静止/切出页面之后不能留下任何永久 rAF。rAF 与时钟全部注入，断言的是排帧次数与
 * 帧回调收到的 dt，而不是画了什么。
 */
function harness(options: { maxDt?: number; keep?: boolean } = {}) {
  const queue: Array<(now: number) => void> = []
  let seq = 0
  const request = vi.fn((callback: (now: number) => void) => {
    queue.push(callback)
    seq += 1
    return seq
  })
  const cancel = vi.fn((_handle: number) => { queue.length = 0 })
  const onFrame = vi.fn((_dt: number) => {})
  const pump = new RealBookFramePump({
    onFrame,
    shouldContinue: () => options.keep ?? false,
    request,
    cancel,
    now: () => 0,
    maxDt: options.maxDt,
  })
  /** 跑掉已排队的那一帧（模拟浏览器到点回调）。没有排着的帧时返回 false。 */
  const flush = (now: number): boolean => {
    const callback = queue.shift()
    if (!callback) return false
    callback(now)
    return true
  }
  /** 取走已排队但还没跑的回调：用来验证「取消之后浏览器仍把这一帧送回来」。 */
  const takePending = (): Array<(now: number) => void> => queue.splice(0, queue.length)
  return { pump, request, cancel, onFrame, flush, takePending }
}

describe('RealBookFramePump', () => {
  it('wake 只排队一帧：重复唤醒不会叠出第二个 rAF', () => {
    const h = harness()
    h.pump.wake()
    h.pump.wake()
    h.pump.wake()
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(h.pump.running).toBe(true)
  })

  it('shouldContinue 返回 false 时彻底停止，不再排队', () => {
    const h = harness({ keep: false })
    h.pump.wake()
    expect(h.flush(16)).toBe(true)
    expect(h.onFrame).toHaveBeenCalledTimes(1)
    expect(h.pump.running).toBe(false)
    // 停下来之后没有残留的 rAF：队列空着，也没再排新的。
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(h.flush(32)).toBe(false)
    expect(h.onFrame).toHaveBeenCalledTimes(1)
  })

  it('shouldContinue 返回 true 时继续排队，直到它说不为止', () => {
    let keep = true
    const queue: Array<(now: number) => void> = []
    const request = vi.fn((callback: (now: number) => void) => {
      queue.push(callback)
      return queue.length
    })
    const onFrame = vi.fn((_dt: number) => {})
    const pump = new RealBookFramePump({
      onFrame,
      shouldContinue: () => keep,
      request,
      cancel: () => {},
      now: () => 0,
    })
    pump.wake()
    for (let i = 0; i < 3; i += 1) queue.shift()!(i * 16)
    expect(onFrame).toHaveBeenCalledTimes(3)
    expect(pump.running).toBe(true)
    keep = false
    queue.shift()!(64)
    expect(onFrame).toHaveBeenCalledTimes(4)
    expect(pump.running).toBe(false)
    expect(queue).toHaveLength(0)
  })

  it('setActive(false) 取消已排队帧，且之后的 wake 无效', () => {
    const h = harness()
    h.pump.wake()
    const pending = h.takePending()
    expect(pending).toHaveLength(1)
    h.pump.setActive(false)
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(h.pump.active).toBe(false)
    expect(h.pump.running).toBe(false)
    // 取消之后即使浏览器把那一帧送回来，也不会画。
    for (const callback of pending) callback(16)
    expect(h.onFrame).not.toHaveBeenCalled()
    // 唤醒也无效：不排新帧，也没有画。
    h.pump.wake()
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(h.pump.running).toBe(false)
    expect(h.onFrame).not.toHaveBeenCalled()
  })

  it('setActive(true) 恢复调度，并重新从零计 dt', () => {
    const h = harness({ keep: true })
    h.pump.wake()
    h.flush(1000)
    expect(h.onFrame).toHaveBeenLastCalledWith(1 / 60)
    h.pump.setActive(false)
    expect(h.pump.running).toBe(false)
    h.pump.setActive(true)
    expect(h.pump.active).toBe(true)
    expect(h.pump.running).toBe(true)
    // 休眠期间时钟走了很久，恢复后的第一帧仍按 1/60 起算，不吃掉一大段时间。
    h.flush(99_000)
    expect(h.onFrame).toHaveBeenLastCalledWith(1 / 60)
  })

  it('dt 被 maxDt 钳制，且不会出现负值', () => {
    const h = harness({ maxDt: 0.1, keep: true })
    h.pump.wake()
    h.flush(5000)
    expect(h.onFrame).toHaveBeenLastCalledWith(1 / 60)
    // 一秒钟的空档：夹到 maxDt。
    h.flush(6000)
    expect(h.onFrame).toHaveBeenLastCalledWith(0.1)
    // 时钟回退：夹到 0。
    h.flush(5990)
    expect(h.onFrame).toHaveBeenLastCalledWith(0)
    // 正常区间：原样传下去（5990 → 6006 是 16ms）。
    h.flush(6006)
    expect(h.onFrame).toHaveBeenLastCalledWith(0.016)
  })

  it('dispose 后不再排队，也不再画', () => {
    const h = harness()
    h.pump.wake()
    const pending = h.takePending()
    h.pump.dispose()
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(h.pump.running).toBe(false)
    for (const callback of pending) callback(16)
    expect(h.onFrame).not.toHaveBeenCalled()
    h.pump.wake()
    h.pump.setActive(true)
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(h.pump.running).toBe(false)
    expect(h.onFrame).not.toHaveBeenCalled()
  })
})
