import { describe, expect, it, vi } from 'vitest'
import { createResizeCoalescer } from './resizeCoalesce'

/** 手动帧时钟：request 只登记，tick 才跑，模拟浏览器一帧。 */
function fakeFrames() {
  let nextHandle = 1
  const queued = new Map<number, () => void>()
  return {
    request: (cb: () => void) => {
      const handle = nextHandle++
      queued.set(handle, cb)
      return handle
    },
    cancel: (handle: number) => {
      queued.delete(handle)
    },
    tick: () => {
      const callbacks = [...queued.values()]
      queued.clear()
      for (const cb of callbacks) cb()
    },
    get queuedCount() {
      return queued.size
    },
  }
}

describe('createResizeCoalescer（ResizeObserver 合并到帧）', () => {
  it('一帧内连发多次只跑一次，且读到最终尺寸', () => {
    const frames = fakeFrames()
    let width = 800
    const seen: number[] = []
    const coalescer = createResizeCoalescer(() => seen.push(width), frames)
    // 拖边框：同一帧内尺寸连变三次，RO 连发三次。
    width = 820
    coalescer.schedule()
    width = 860
    coalescer.schedule()
    width = 900
    coalescer.schedule()
    expect(frames.queuedCount).toBe(1)
    expect(seen).toEqual([])
    frames.tick()
    // 只跑一次，最终值 900 不丢。
    expect(seen).toEqual([900])
    expect(coalescer.pending).toBe(false)
  })

  it('跨帧触发逐帧各跑一次', () => {
    const frames = fakeFrames()
    const run = vi.fn()
    const coalescer = createResizeCoalescer(run, frames)
    coalescer.schedule()
    frames.tick()
    coalescer.schedule()
    coalescer.schedule()
    frames.tick()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('cancel 丢弃已排帧，之后可重新排', () => {
    const frames = fakeFrames()
    const run = vi.fn()
    const coalescer = createResizeCoalescer(run, frames)
    coalescer.schedule()
    expect(coalescer.pending).toBe(true)
    coalescer.cancel()
    expect(coalescer.pending).toBe(false)
    frames.tick()
    expect(run).not.toHaveBeenCalled()
    coalescer.schedule()
    frames.tick()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('回调内再 schedule 排到下一帧，不重入', () => {
    const frames = fakeFrames()
    let runs = 0
    const coalescer = createResizeCoalescer(() => {
      runs += 1
      if (runs === 1) coalescer.schedule()
    }, frames)
    coalescer.schedule()
    frames.tick()
    expect(runs).toBe(1)
    frames.tick()
    expect(runs).toBe(2)
  })
})
