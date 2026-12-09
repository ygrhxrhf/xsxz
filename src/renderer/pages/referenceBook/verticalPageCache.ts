import type { VerticalPaperStreamBatch } from './verticalPaperStream'

/** 页号保持全局稳定；淘汰后从头重放，内存有界但回退可能耗时。 */
export class VerticalPageCache {
  private readonly pages = new Map<number, VerticalPaperStreamBatch>()
  private iterator: AsyncIterator<VerticalPaperStreamBatch> | null = null
  private next = 0
  private end: number | null = null
  private closed = false
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly create: () => AsyncIterator<VerticalPaperStreamBatch>, readonly capacity = 12) {
    if (!Number.isSafeInteger(capacity) || capacity < 2) throw new Error('竖排页缓存容量无效')
  }

  get size(): number { return this.pages.size }
  get total(): number | null { return this.end }

  /** 串行化翻页及重放，防止同时驱动同一异步迭代器。 */
  get(pageNumber: number): Promise<VerticalPaperStreamBatch | null> {
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 0) return Promise.reject(new Error('竖排页码无效'))
    const task = this.queue.then(() => this.load(pageNumber))
    this.queue = task.then(() => undefined, () => undefined)
    return task
  }

  /** 从书首顺序查找原文锚点；页间边界归下一页，段末归该段末页。 */
  findAnchor(anchor: { chapterId: string; paragraph: number; offset: number }): Promise<number | null> {
    if (!anchor.chapterId || !Number.isSafeInteger(anchor.paragraph) || anchor.paragraph < 0 || !Number.isSafeInteger(anchor.offset) || anchor.offset < 0) return Promise.reject(new Error('竖排锚点无效'))
    const task = this.queue.then(async () => {
      let fallback: number | null = null
      for (let number = 0; ; number++) {
        const batch = await this.load(number)
        if (!batch) return fallback
        for (const entry of batch.index) {
          if (entry.chapterId !== anchor.chapterId || entry.paragraph !== anchor.paragraph) continue
          if (entry.start <= anchor.offset && anchor.offset < entry.end) return number
          if (entry.end === anchor.offset) fallback = number
        }
      }
    })
    this.queue = task.then(() => undefined, () => undefined)
    return task
  }

  private remember(page: VerticalPaperStreamBatch): void {
    const number = page.page.pageNumber
    this.pages.delete(number)
    this.pages.set(number, page)
    while (this.pages.size > this.capacity) this.pages.delete(this.pages.keys().next().value!)
  }

  private async reset(): Promise<void> {
    const previous = this.iterator
    this.iterator = null
    this.next = 0
    if (previous?.return) await previous.return()
  }

  private async load(number: number): Promise<VerticalPaperStreamBatch | null> {
    if (this.closed) throw new Error('竖排页缓存已关闭')
    const cached = this.pages.get(number)
    if (cached) { this.remember(cached); return cached }
    if (this.end !== null && number >= this.end) return null
    try {
      if (number < this.next) await this.reset()
      this.iterator ??= this.create()
      while (this.next <= number) {
        const result = await this.iterator.next()
        if (result.done) { this.end = this.next; await this.reset(); return null }
        if (result.value.page.pageNumber !== this.next) throw new Error('竖排分页流页码不连续')
        this.next++
        this.remember(result.value)
      }
      return this.pages.get(number) ?? null
    } catch (error) {
      await this.reset().catch(() => undefined)
      throw error
    }
  }

  /** 等待正在执行的读取完成，再结束流并释放其会话。 */
  close(): Promise<void> {
    this.closed = true
    const task = this.queue.then(async () => { await this.reset(); this.pages.clear() })
    this.queue = task.then(() => undefined, () => undefined)
    return task
  }
}
