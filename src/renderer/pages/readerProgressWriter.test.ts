import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReaderProgressWriter, type CapturedProgressWrite } from './readerProgressWriter'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('createReaderProgressWriter', () => {
  let writes: string[]

  beforeEach(() => {
    vi.useFakeTimers()
    writes = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('schedule 只登记脏标记：连续滚动不跑 capture，停稳 250ms 后只抓一次最新位置', async () => {
    let position = 0
    let captures = 0
    const machine = createReaderProgressWriter(() => {
      captures += 1
      const label = `#${position}`
      return async () => { writes.push(label) }
    })

    position = 1
    machine.schedule()
    position = 2
    machine.schedule()
    position = 3
    machine.schedule()
    // scroll 事件里绝不跑 capture 重活。
    expect(captures).toBe(0)
    expect(machine.pending()).toBe(true)
    await vi.advanceTimersByTimeAsync(249)
    expect(captures).toBe(0)
    expect(writes).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(captures).toBe(1)
    expect(writes).toEqual(['#3'])
    expect(machine.pending()).toBe(false)
  })

  it('防抖期间继续滚动会重置停稳计时', async () => {
    let captures = 0
    const machine = createReaderProgressWriter(() => {
      captures += 1
      return async () => { writes.push('ok') }
    })

    machine.schedule()
    await vi.advanceTimersByTimeAsync(200)
    machine.schedule()
    await vi.advanceTimersByTimeAsync(200)
    expect(captures).toBe(0)
    await vi.advanceTimersByTimeAsync(50)
    expect(captures).toBe(1)
    expect(writes).toEqual(['ok'])
  })

  it('连续滚动不停时 maxWait 强制 capture：自动滚屏进度不整段悬空', async () => {
    let position = 0
    const machine = createReaderProgressWriter(
      () => {
        const label = `#${position}`
        return async () => { writes.push(label) }
      },
      { maxWaitMs: 2000 },
    )
    // 每 200ms 滚一次、防抖 250ms 永不触发，滚满 2 秒必须落一次盘。
    for (let i = 1; i <= 10; i++) {
      position = i
      machine.schedule()
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(writes).toEqual(['#10'])
    // 落盘后继续滚，新的 maxWait 周期重新起表。
    for (let i = 11; i <= 20; i++) {
      position = i
      machine.schedule()
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(writes).toEqual(['#10', '#20'])
  })

  it('writeNow flush 待捕获进度：立刻抓当前上下文，旧防抖定时器不再重复抓', async () => {
    let captures = 0
    const machine = createReaderProgressWriter(() => {
      captures += 1
      const label = `#${captures}`
      return async () => { writes.push(label) }
    })

    machine.schedule()
    expect(captures).toBe(0)
    expect(await machine.writeNow()).toBe('saved')
    expect(captures).toBe(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(captures).toBe(1)
    expect(writes).toEqual(['#1'])
  })

  it('上下文已换（切章没走 flush）时旧脏标记丢弃，不拿新章位置顶替旧章', async () => {
    let context = 'book-a:c1'
    let captures = 0
    const machine = createReaderProgressWriter(
      () => {
        captures += 1
        const label = context
        return async () => { writes.push(label) }
      },
      { contextKey: () => context },
    )

    machine.schedule()
    context = 'book-a:c2'
    await vi.advanceTimersByTimeAsync(1000)
    expect(captures).toBe(0)
    expect(writes).toEqual([])
    expect(machine.pending()).toBe(false)

    // 显式 flush 抓的是当前上下文，不受旧脏标记影响。
    machine.schedule()
    context = 'book-b:c1'
    expect(await machine.writeNow()).toBe('saved')
    expect(writes).toEqual(['book-b:c1'])
  })

  it('写盘串行：上一条还没落地时，新位置排在它后面，不会并发覆盖', async () => {
    const gate = deferred()
    const order: string[] = []
    let index = 0
    const machine = createReaderProgressWriter((): CapturedProgressWrite => {
      const label = `w${++index}`
      return async () => {
        order.push(`${label}:start`)
        if (label === 'w1') await gate.promise
        writes.push(label)
        order.push(`${label}:end`)
      }
    })

    machine.schedule()
    await vi.advanceTimersByTimeAsync(250)
    expect(order).toEqual(['w1:start'])

    void machine.writeNow()
    void machine.writeNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['w1:start'])

    gate.resolve()
    await vi.advanceTimersByTimeAsync(1000)
    expect(order).toEqual(['w1:start', 'w1:end', 'w2:start', 'w2:end', 'w3:start', 'w3:end'])
    expect(writes).toEqual(['w1', 'w2', 'w3'])
  })

  it('抓不到位置时保留脏标记：容器恢复后下一次 flush 把进度补写出去', async () => {
    let canCapture = false
    const machine = createReaderProgressWriter(() => {
      if (!canCapture) return null
      return async () => { writes.push('ok') }
    })

    machine.schedule()
    await vi.advanceTimersByTimeAsync(250)
    expect(writes).toEqual([])
    expect(machine.pending()).toBe(true)
    expect(await machine.writeNow()).toBe('skipped')
    expect(machine.pending()).toBe(true)

    canCapture = true
    expect(await machine.writeNow()).toBe('saved')
    expect(writes).toEqual(['ok'])
    expect(machine.pending()).toBe(false)
  })

  it('没有待捕获进度时 writeNow 仍抓当前上下文（切章 / 读完的显式落盘）', async () => {
    let captures = 0
    const machine = createReaderProgressWriter(() => {
      captures += 1
      return async () => { writes.push('now') }
    })

    expect(await machine.writeNow()).toBe('saved')
    expect(captures).toBe(1)
    expect(writes).toEqual(['now'])
  })

  it('写失败只算这一条：返回 failed，之后的写入照常落地', async () => {
    let shouldFail = true
    const machine = createReaderProgressWriter(() => async () => {
      if (shouldFail) {
        shouldFail = false
        throw new Error('disk busy')
      }
      writes.push('ok')
    })

    expect(await machine.writeNow()).toBe('failed')
    expect(writes).toEqual([])
    expect(await machine.writeNow()).toBe('saved')
    expect(writes).toEqual(['ok'])
  })

  it('writeNow 抓不到新位置时等在飞的那条写完，把它的结果告诉调用方', async () => {
    const gate = deferred()
    let remaining = 1
    const machine = createReaderProgressWriter(() => {
      if (!remaining--) return null
      return async () => {
        await gate.promise
        writes.push('done')
      }
    })

    machine.schedule()
    await vi.advanceTimersByTimeAsync(250)
    const pending = machine.writeNow()
    expect(writes).toEqual([])
    gate.resolve()
    expect(await pending).toBe('saved')
    expect(writes).toEqual(['done'])
  })
})
