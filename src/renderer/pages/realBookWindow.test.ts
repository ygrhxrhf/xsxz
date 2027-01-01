import { describe, expect, it } from 'vitest'
import type { ChapterMeta, ChapterStatus } from '@shared/types'
import {
  buildRealBookWindow,
  localOfMerged,
  mergedWindowParagraphs,
  preloadWithinByteBudget,
  realBookPreloadGroups,
  utf8ByteLength,
  windowIndexOf,
} from './realBookWindow'

type Status = ChapterStatus
function ch(index: number, status: Status = 'ready'): ChapterMeta {
  return { id: `c${index}`, index, title: `第 ${index + 1} 章`, status, file: `c${index}.txt` }
}

/** 每章 3 段：段落文本 = 「章号.段号」，原始下标 = 章号*100 + 段号（章间不冲突）。 */
function inputOf(meta: ChapterMeta) {
  const base = meta.index * 100
  return {
    paragraphs: [0, 1, 2].map((n) => `${meta.index}.${n}`),
    paragraphIndexes: [0, 1, 2].map((n) => base + n),
  }
}

describe('realBookWindow（整本连排窗口）', () => {
  it('取包含当前章的连续 ready 段，中间一断就收住', () => {
    // 1 ready, 2 ready, 3 pending, 4 ready：当前=2 → 窗口只含 1,2（3 断了）。
    const chapters = [ch(0), ch(1), ch(2), ch(3, 'pending'), ch(4)]
    const win = buildRealBookWindow(chapters, { id: 'c2' }, inputOf)!
    // c0,c1,c2 都 ready，c3 断 → 窗口=连续段 c0..c2（当前 c2 在尾部）。
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c0', 'c1', 'c2'])
    expect(win.currentIndex).toBe(2)
    expect(win.length).toBe(9)
  })

  it('近前章放不下时不跳过它装入更早章节', () => {
    const chapters = [ch(0), ch(1), ch(2)]
    const input = (meta: ChapterMeta) => {
      const count = [1, 10, 2][meta.index]!
      return { paragraphs: Array(count).fill('字'), paragraphIndexes: Array.from({ length: count }, (_, i) => i) }
    }
    expect(
      buildRealBookWindow(chapters, { id: 'c2' }, input, { maxParagraphs: 3 })!.chapters.map((c) => c.meta.id),
    ).toEqual(['c2'])
  })

  it('章节上限为一时不加入后续章节', () => {
    expect(
      buildRealBookWindow([ch(0), ch(1)], { id: 'c0' }, inputOf, { maxChapters: 1 })!.chapters.map((c) => c.meta.id),
    ).toEqual(['c0'])
  })

  it('当前章未 ready 就没有窗口', () => {
    const chapters = [ch(0), ch(1, 'pending'), ch(2)]
    expect(buildRealBookWindow(chapters, { id: 'c1' }, inputOf)).toBeNull()
  })

  it('前后都不 ready 时退化成单章窗口', () => {
    const chapters = [ch(0, 'pending'), ch(1), ch(2, 'pending')]
    const win = buildRealBookWindow(chapters, { id: 'c1' }, inputOf)!
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c1'])
    expect(win.length).toBe(3)
  })

  it('maxChapters 封顶：优先前向', () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4), ch(5), ch(6)]
    // 当前=3，maxChapters=3：前向塞满优先（4,5,6 够 3 章吗？当前+前向=3 章：3,4,5）
    const win = buildRealBookWindow(chapters, { id: 'c3' }, inputOf, { maxChapters: 3 })!
    const ids = win.chapters.map((c) => c.meta.id)
    expect(ids).toContain('c3')
    // 前向优先：3 章 = 当前(3) + 后向(4,5)，不再回头补前向(2,1)
    expect(ids).toEqual(['c3', 'c4', 'c5'])
  })

  it('maxParagraphs 封顶：当前章必进，前向优先塞，塞不下就停', () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4)]
    // 每章 3 段；maxParagraphs=7 → 当前(3)+后向(4)=6 段，再塞前向(2)就 9>7，停。
    const win = buildRealBookWindow(chapters, { id: 'c2' }, inputOf, { maxParagraphs: 7 })!
    const ids = win.chapters.map((c) => c.meta.id)
    expect(ids).toContain('c2')
    // 当前章(2)+后向(3)已 6 段；(4) 再 +3=9>7 不进。回头补前向 (1)=+3=9>7 不进，(0) 不进。
    expect(ids).toEqual(['c2', 'c3'])
  })

  it('windowIndexOf / localOfMerged 按 start 边界定位', () => {
    const chapters = [ch(0), ch(1), ch(2)]
    const win = buildRealBookWindow(chapters, { id: 'c1' }, inputOf)!
    expect(win.length).toBe(9)
    expect(win.chapters[0]?.start).toBe(0)
    expect(win.chapters[1]?.start).toBe(3)
    expect(win.chapters[2]?.start).toBe(6)
    // 合并下标 4 落在第 2 章（start=3），局部下标 = 4-3 = 1
    expect(windowIndexOf(win, 4)).toBe(1)
    expect(localOfMerged(win, 4)).toEqual({ win: 1, local: 1 })
    // 合并下标 0 → 第 0 章，局部 0
    expect(localOfMerged(win, 0)).toEqual({ win: 0, local: 0 })
    // 越界小值夹到 0，越界大值落在最后一章
    expect(localOfMerged(win, -1)).toEqual({ win: 0, local: 0 })
    expect(localOfMerged(win, 100)).toEqual({ win: 2, local: 100 - 6 })
  })

  it('mergedWindowParagraphs 首尾相接且原始下标同步', () => {
    const chapters = [ch(0), ch(1)]
    const win = buildRealBookWindow(chapters, { id: 'c0' }, inputOf)!
    const merged = mergedWindowParagraphs(win)
    expect(merged.paragraphs).toEqual(['0.0', '0.1', '0.2', '1.0', '1.1', '1.2'])
    expect(merged.paragraphIndexes).toEqual([0, 1, 2, 100, 101, 102])
    expect(merged.paragraphs.length).toBe(win.length)
  })

  it('bodyAvailable 断窗口：正文取不到就当断', () => {
    const chapters = [ch(0), ch(1), ch(2)]
    // 第 2 章正文取不到 → 窗口收在 1 之前。
    const win = buildRealBookWindow(chapters, { id: 'c0' }, inputOf, { bodyAvailable: (meta) => meta.index !== 2 })!
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c0', 'c1'])
  })

  it('跨章翻页：越过上一章末段即进入下一章（合并下标不重排）', () => {
    const chapters = [ch(0), ch(1)]
    const win = buildRealBookWindow(chapters, { id: 'c0' }, inputOf)!
    const c1Start = win.chapters[1]!.start
    const c0Last = c1Start - 1
    // c0 的末段（合并下标 c0Last）仍属 c0；下一页 c1Start 已属 c1。
    expect(localOfMerged(win, c0Last)).toEqual({ win: 0, local: 2 })
    expect(windowIndexOf(win, c1Start)).toBe(1)
    expect(localOfMerged(win, c1Start)).toEqual({ win: 1, local: 0 })
  })

  it('连排不变式：合并数组是各章段落的纯拼接，无章间插页', () => {
    const chapters = [ch(0), ch(1), ch(2)]
    const win = buildRealBookWindow(chapters, { id: 'c1' }, inputOf)!
    const merged = mergedWindowParagraphs(win)
    // 各章 start 严格首尾相接，块长 = total，总长 = 各章 total 之和。
    let cursor = 0
    for (const c of win.chapters) {
      expect(c.start).toBe(cursor)
      for (let k = 0; k < c.total; k += 1) {
        expect(merged.paragraphs[c.start + k]).toBe('' + c.meta.index + '.' + k)
        expect(merged.paragraphIndexes[c.start + k]).toBe(c.meta.index * 100 + k)
      }
      cursor += c.total
    }
    expect(merged.paragraphs.length).toBe(cursor)
    expect(merged.paragraphs.length).toBe(win.length)
  })
})

describe('连排字节预算', () => {
  it('utf8ByteLength 与 TextEncoder 一致（含代理对与孤代理）', () => {
    const encoder = new TextEncoder()
    for (const text of ['', 'abc', '中文正文', '𐀀😀', 'a中𐀀', '\ud800x']) {
      expect(utf8ByteLength(text)).toBe(encoder.encode(text).length)
    }
  })

  it('maxBodyBytes 封顶：当前章必进，前向近者先，超预算在该方向收住不跳章', () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4)]
    // 每章正文 100 字节；预算 250 → 当前 c2 + 前向 c3，后向 c1 塞不下收住。
    const input = () => ({ paragraphs: ['字'], paragraphIndexes: [0], bodyBytes: 100 })
    const win = buildRealBookWindow(chapters, { id: 'c2' }, input, { maxBodyBytes: 250 })!
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c2', 'c3'])
    expect(win.currentIndex).toBe(0)
  })

  it('当前章自己超预算也进窗口（锚点不丢），邻章全部收住', () => {
    const chapters = [ch(0), ch(1), ch(2)]
    const input = (meta: ChapterMeta) => ({
      paragraphs: ['字'],
      paragraphIndexes: [0],
      bodyBytes: meta.id === 'c1' ? 10_000 : 10,
    })
    const win = buildRealBookWindow(chapters, { id: 'c1' }, input, { maxBodyBytes: 100 })!
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c1'])
  })

  it('前向大章塞不下时，后向小章仍可用剩余预算', () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3)]
    const bytes: Record<string, number> = { c0: 10, c1: 10, c2: 100, c3: 10_000 }
    const input = (meta: ChapterMeta) => ({ paragraphs: ['字'], paragraphIndexes: [0], bodyBytes: bytes[meta.id]! })
    // 当前 c2=100，预算 150：前向 c3 塞不下收住，后向 c1=10 进，c0=10 进。
    const win = buildRealBookWindow(chapters, { id: 'c2' }, input, { maxBodyBytes: 150 })!
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c0', 'c1', 'c2'])
  })

  it('没给 bodyBytes 时按可见段落字节估算', () => {
    const chapters = [ch(0), ch(1)]
    const input = () => ({ paragraphs: ['中'.repeat(100)], paragraphIndexes: [0] })
    // 每章约 302 字节；预算 400 只装得下当前章。
    const win = buildRealBookWindow(chapters, { id: 'c0' }, input, { maxBodyBytes: 400 })!
    expect(win.chapters.map((c) => c.meta.id)).toEqual(['c0'])
  })

  it('预载分组：前向近→远、后向近→远，断章后不取，半径封顶', () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4, 'pending'), ch(5)]
    const [forward, backward] = realBookPreloadGroups(chapters, 'c2')
    expect(forward.map((c) => c.id)).toEqual(['c3'])
    expect(backward.map((c) => c.id)).toEqual(['c1', 'c0'])
    const many = Array.from({ length: 100 }, (_, i) => ch(i))
    const [f2, b2] = realBookPreloadGroups(many, 'c50')
    expect(f2).toHaveLength(30)
    expect(b2).toHaveLength(30)
    expect(f2[0]!.id).toBe('c51')
    expect(b2[0]!.id).toBe('c49')
  })

  it('预载超预算少读：远章根本不发 load，保留字节不超预算', async () => {
    const chapters = Array.from({ length: 61 }, (_, i) => ch(i))
    const groups = realBookPreloadGroups(chapters, 'c30')
    const loaded: string[] = []
    const result = await preloadWithinByteBudget(groups, {
      budgetBytes: 1000,
      reservedBytes: 100,
      batchSize: 2,
      cachedBytes: () => undefined,
      load: async (meta) => {
        loaded.push(meta.id)
        return 300
      },
    })
    // 当前 100 + 前向 c31/c32/c33 各 300 = 1000 满；c34 同批读到但超预算淘汰，
    // 其后远章（含全部后向）不再发读。
    expect(loaded).toEqual(['c31', 'c32', 'c33', 'c34'])
    expect(result.usedBytes).toBe(1000)
    expect(result.evictIds).toEqual(['c34'])
  })

  it('预载已缓存远章超预算点名淘汰，近章保留', async () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4)]
    const groups = realBookPreloadGroups(chapters, 'c2')
    const cached = new Map([
      ['c3', 100],
      ['c4', 100],
      ['c1', 100],
      ['c0', 100],
    ])
    const result = await preloadWithinByteBudget(groups, {
      budgetBytes: 350,
      reservedBytes: 100,
      cachedBytes: (meta) => cached.get(meta.id),
      load: async () => {
        throw new Error('已缓存不应再读')
      },
    })
    // 当前 100 + c3 + c4 = 300，后向 c1 塞不下（400>350）淘汰且封住后向，c0 一并淘汰。
    expect(result.usedBytes).toBe(300)
    expect(result.evictIds).toEqual(['c1', 'c0'])
  })

  it('预载读失败封住该方向，另一方向继续；过期 shouldStop 不再发新批', async () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4), ch(5)]
    const groups = realBookPreloadGroups(chapters, 'c2')
    const loaded: string[] = []
    const result = await preloadWithinByteBudget(groups, {
      budgetBytes: 10_000,
      reservedBytes: 0,
      batchSize: 1,
      cachedBytes: () => undefined,
      load: async (meta) => {
        loaded.push(meta.id)
        return meta.id === 'c3' ? undefined : 10
      },
    })
    // 前向 c3 失败 → c4/c5 不读；后向 c1/c0 照读。
    expect(loaded).toEqual(['c3', 'c1', 'c0'])
    expect(result.usedBytes).toBe(20)

    let stop = false
    const loaded2: string[] = []
    await preloadWithinByteBudget(groups, {
      budgetBytes: 10_000,
      reservedBytes: 0,
      batchSize: 1,
      cachedBytes: () => undefined,
      load: async (meta) => {
        loaded2.push(meta.id)
        stop = true
        return 10
      },
      shouldStop: () => stop,
    })
    expect(loaded2).toEqual(['c3'])
  })

  it('预算结算严格按 flat 顺序：已缓存小章不抢未缓存近章的预算（探针）', async () => {
    // flat = [c3 未缓存大章, c4 已缓存小章, c1 后向已缓存]。旧实现扫描时先
    // retain 已缓存的 c4/c1，c3 读回来反而超预算被淘汰且封前向。
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4)]
    const groups = realBookPreloadGroups(chapters, 'c2')
    const cached = new Map([
      ['c4', 100],
      ['c1', 100],
      ['c0', 100],
    ])
    const result = await preloadWithinByteBudget(groups, {
      budgetBytes: 500,
      reservedBytes: 100,
      cachedBytes: (meta) => cached.get(meta.id),
      load: async (meta) => (meta.id === 'c3' ? 300 : undefined),
    })
    // 严格按序：c3 先占 300（合计 400），c4 再占 100 恰好满，后向 c1/c0 淘汰。
    expect(result.usedBytes).toBe(500)
    expect(result.evictIds).toEqual(['c1', 'c0'])
  })

  it('未缓存近章塞不下封方向时，其后已缓存章也淘汰不保留（探针）', async () => {
    const chapters = [ch(0), ch(1), ch(2), ch(3), ch(4)]
    const groups = realBookPreloadGroups(chapters, 'c2')
    const cached = new Map([
      ['c4', 50],
      ['c1', 50],
      ['c0', 50],
    ])
    const result = await preloadWithinByteBudget(groups, {
      budgetBytes: 500,
      reservedBytes: 100,
      cachedBytes: (meta) => cached.get(meta.id),
      load: async (meta) => (meta.id === 'c3' ? 450 : undefined),
    })
    // c3 超预算淘汰并封前向，c4 随之淘汰；后向仍可用剩余预算。
    expect(result.usedBytes).toBe(200)
    expect(result.evictIds).toEqual(['c3', 'c4'])
  })

  it('当前章单独超预算时不预载任何邻章', async () => {
    const chapters = [ch(0), ch(1), ch(2)]
    const loaded: string[] = []
    const result = await preloadWithinByteBudget(realBookPreloadGroups(chapters, 'c1'), {
      budgetBytes: 100,
      reservedBytes: 500,
      cachedBytes: () => undefined,
      load: async (meta) => {
        loaded.push(meta.id)
        return 10
      },
    })
    expect(loaded).toEqual([])
    expect(result.usedBytes).toBe(500)
  })
})
