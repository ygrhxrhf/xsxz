import { describe, expect, it, vi } from 'vitest'
import type { AiMemoryFile } from '../shared/types'
import { isAiMemoryFile } from './library'
import {
  executeMemoryOrchestration,
  planMemoryPromptRequests,
  selectMemoryChapterBatches,
  type MemoryChapterInput,
} from './aiMemoryOrchestrator'
import { buildAiMemoryCandidates } from './aiMemory'
import { countTextCharacters } from './aiBudget'

function chapters(count: number): MemoryChapterInput[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `c${String(index + 1).padStart(4, '0')}`,
    index: index + 1,
    title: `第${index + 1}章`,
    status: 'ready',
    body: `${String(index + 1)}${'正文'.repeat(100)}`,
  }))
}

function rawCharacter(candidateId: string, name = '顾清'): Record<string, unknown> {
  return {
    characters: [{ name, aliases: [], role: '主角', status: '调查', summary: `${name}正在调查。`, citationIds: [candidateId] }],
    relations: [], foreshadows: [], events: [], reviewDecisions: [],
  }
}

describe('memory chapter selection', () => {
  it('clamps to reading progress and queues every pending chapter after the previous cutoff', () => {
    const all = chapters(12).reverse()
    const selected = selectMemoryChapterBatches(all, 'c0012', 'c0010', 'c0002', 'update')
    expect(selected.batches.map((batch) => batch.map((item) => item.id))).toEqual([
      ['c0003', 'c0004', 'c0005', 'c0006', 'c0007'],
      ['c0008', 'c0009', 'c0010'],
    ])
    expect(selected.remainingChapters).toBe(0)
    expect(selected.eligibleChapterIds.at(-1)).toBe('c0010')
  })

  it('截断单次运行的章数，并把没跑完的章数留给下一次', () => {
    const selected = selectMemoryChapterBatches(chapters(20), 'c0020', 'c0020', 'c0002', 'update', 12)
    expect(selected.batches.map((batch) => batch.length)).toEqual([5, 5, 2])
    expect(selected.batches.flat().map((item) => item.id).at(-1)).toBe('c0014')
    expect(selected.remainingChapters).toBe(6)
    expect(selected.eligibleChapterIds).toHaveLength(20)

    const tiny = selectMemoryChapterBatches(chapters(12), 'c0012', 'c0010', 'c0002', 'update', 3)
    expect(tiny.batches.map((batch) => batch.length)).toEqual([3])
    expect(tiny.remainingChapters).toBe(5)
  })

  it('excludes non-ready chapters and returns no material without reading progress', () => {
    const all = chapters(4)
    all[1]!.status = 'failed'
    expect(selectMemoryChapterBatches(all, 'c0004', 'c0004', undefined, 'update').batches[0]?.map((item) => item.id))
      .toEqual(['c0001', 'c0003', 'c0004'])
    expect(selectMemoryChapterBatches(all, 'c0004', null, undefined, 'update')).toEqual({
      batches: [], remainingChapters: 0, eligibleChapterIds: [],
    })
  })

  it('有覆盖名单时补跳读漏掉的章，而不是只看水位', () => {
    // 水位在 c0010，但 c0004、c0005 从没送过模型（跳读/中途失败留下的空洞）。
    const covered = ['c0001', 'c0002', 'c0003', 'c0006', 'c0007', 'c0008', 'c0009', 'c0010']
    const selected = selectMemoryChapterBatches(chapters(10), 'c0010', 'c0010', 'c0010', 'update', 12, covered)
    expect(selected.batches.flat().map((item) => item.id)).toEqual(['c0004', 'c0005'])
    // 全被覆盖过时就什么都不用跑。
    const all = chapters(3).map((chapter) => chapter.id)
    expect(selectMemoryChapterBatches(chapters(3), 'c0003', 'c0003', 'c0003', 'update', 12, all).batches).toEqual([])
  })

  it('跑完一批就把这批章节记进覆盖名单', async () => {
    const update = await executeMemoryOrchestration(
      '测试书',
      null,
      [chapters(2)],
      0,
      '更新记忆',
      async () => rawCharacter(buildAiMemoryCandidates('c0001', '第1章', chapters(1)[0]!.body!)[0]!.id),
    )
    expect(update.memory.coveredChapterIds).toEqual(['c0001', 'c0002'])
    // 覆盖名单要能过磁盘校验，否则下次启动读回来整本书的记忆都会被当成无效文件。
    expect(isAiMemoryFile(update.memory)).toBe(true)
  })

  it('章数上限只约束增量更新，重建一次跑完整个已读窗口', () => {
    const selected = selectMemoryChapterBatches(chapters(12), 'c0012', 'c0012', 'c0008', 'rebuild', 5)
    expect(selected.batches.map((batch) => batch.length)).toEqual([5, 5, 2])
    expect(selected.batches[0]?.[0]?.id).toBe('c0001')
    expect(selected.remainingChapters).toBe(0)
  })
})

describe('memory prompt planning', () => {
  it('keeps every complete prompt within 30000 characters and preserves every candidate once', () => {
    const body = '甲'.repeat(50_000)
    const candidates = buildAiMemoryCandidates('c0001', '长章', body)
    const requests = planMemoryPromptRequests('测试书', '抽取可信记忆。', candidates, null, false)
    expect(requests.length).toBeGreaterThan(1)
    expect(requests.every((request) => countTextCharacters(request.prompt) <= 30_000)).toBe(true)
    expect(requests.flatMap((request) => request.candidates).map((item) => item.id))
      .toEqual(candidates.map((item) => item.id))
  })

  it('never sends a review source beyond the current eligible chapter whitelist', () => {
    const candidate = buildAiMemoryCandidates('c0002', '第二章', '甲'.repeat(100))[0]!
    const memory: AiMemoryFile = {
      version: 1,
      characters: [{
        id: 'character-review', name: '顾清', aliases: [], role: '主角', status: '调查',
        summary: '待复核', sources: [{ ...candidate }], accuracy: 'review', updatedAt: '2026-01-01T00:00:00.000Z',
      }],
      relations: [], foreshadows: [], events: [], updatedAt: '2026-01-01T00:00:00.000Z',
    }
    expect(planMemoryPromptRequests('测试书', '复核。', [], memory, true, new Set(['c0001']))).toEqual([])
  })

  it('rejects a custom instruction that leaves no room for one evidence candidate', () => {
    const candidates = buildAiMemoryCandidates('c0001', '第一章', '甲'.repeat(100))
    expect(() => planMemoryPromptRequests('测试书', '要求'.repeat(20_000), candidates, null, false))
      .toThrow('记忆请求提示词和必要证据过长，无法在 30000 字预算内发送')
  })
})

describe('memory orchestration', () => {
  it('does not call the model when there are no new chapters and no review items', async () => {
    const complete = vi.fn()
    const result = await executeMemoryOrchestration('测试书', null, [], 0, '抽取记忆。', complete, {
      includeReviews: true,
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(complete).not.toHaveBeenCalled()
    expect(result.processedChapters).toBe(0)
    expect(result.changedItems).toBe(0)
    expect(isAiMemoryFile(result.memory)).toBe(true)
  })

  it('reviews flagged items on the next update even when there are no new chapters', async () => {
    const candidate = buildAiMemoryCandidates('c0001', '第一章', '甲'.repeat(100))[0]!
    const initial = (await executeMemoryOrchestration('测试书', null, [[{
      id: 'c0001', index: 1, title: '第一章', status: 'ready', body: '甲'.repeat(100),
    }]], 0, '抽取记忆。', async () => rawCharacter(candidate.id))).memory
    initial.characters[0]!.accuracy = 'review'
    const complete = vi.fn(async (request: { reviewItemIds: Set<string> }) => ({
      characters: [], relations: [], foreshadows: [], events: [],
      reviewDecisions: [{ itemId: [...request.reviewItemIds][0], confirmed: true }],
    }))
    const result = await executeMemoryOrchestration('测试书', initial, [], 0, '复核记忆。', complete, {
      includeReviews: true,
      reviewChapterIds: new Set(['c0001']),
    })
    expect(complete).toHaveBeenCalledOnce()
    expect(result.processedChapters).toBe(0)
    expect(result.memory.characters[0]?.accuracy).toBe('normal')
  })

  it('processes short chapters without a model call and still advances the durable cutoff', async () => {
    const complete = vi.fn()
    const result = await executeMemoryOrchestration('测试书', null, [[{
      id: 'c0001', index: 1, title: '短章', status: 'ready', body: '短'.repeat(79),
    }]], 2, '抽取记忆。', complete, { updatedAt: '2026-01-01T00:00:00.000Z' })
    expect(complete).not.toHaveBeenCalled()
    expect(result.processedChapters).toBe(1)
    expect(result.remainingChapters).toBe(2)
    expect(result.memory.uptoChapterId).toBe('c0001')
  })

  it('merges request results and reports unique semantic changes', async () => {
    const complete = vi.fn(async (request: { candidates: Array<{ id: string }> }) =>
      rawCharacter(request.candidates[0]!.id))
    const result = await executeMemoryOrchestration('测试书', null, [[chapters(1)[0]!]], 0, '抽取记忆。', complete, {
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(complete).toHaveBeenCalled()
    expect(result.memory.characters).toHaveLength(1)
    expect(result.changedItems).toBe(1)
    expect(result.processedChapters).toBe(1)
    expect(result.memory.uptoChapterId).toBe('c0001')
  })

  it('turns a review item uncertain when the explicit review request cannot confirm it', async () => {
    const firstCandidate = buildAiMemoryCandidates('c0001', '第一章', '甲'.repeat(100))[0]!
    const initial = (await executeMemoryOrchestration('测试书', null, [[{
      id: 'c0001', index: 1, title: '第一章', status: 'ready', body: '甲'.repeat(100),
    }]], 0, '抽取记忆。', async () => rawCharacter(firstCandidate.id))).memory
    initial.characters[0]!.accuracy = 'review'
    const complete = vi.fn(async () => ({
      characters: [], relations: [], foreshadows: [], events: [],
      reviewDecisions: [{ itemId: 'character-forged', confirmed: true }],
    }))
    const result = await executeMemoryOrchestration('测试书', initial, [[{
      id: 'c0002', index: 2, title: '短章', status: 'ready', body: '短'.repeat(79),
    }]], 0, '复核记忆。', complete, {
      includeReviews: true,
      updatedAt: '2026-02-01T00:00:00.000Z',
    })
    expect(complete).toHaveBeenCalledOnce()
    expect(result.processedChapters).toBe(1)
    expect(result.memory.characters[0]?.accuracy).toBe('uncertain')
    expect(result.changedItems).toBe(1)
  })

  it('checks cancellation between request groups and does not start another model call', async () => {
    const controller = new AbortController()
    const complete = vi.fn(async () => {
      controller.abort()
      return { characters: [], relations: [], foreshadows: [], events: [], reviewDecisions: [] }
    })
    await expect(executeMemoryOrchestration('测试书', null, [[{
      id: 'c0001', index: 1, title: '长章', status: 'ready', body: '甲'.repeat(50_000),
    }]], 0, '抽取记忆。', complete, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(complete).toHaveBeenCalledOnce()
  })

  it('leaves the caller memory unchanged when a later request fails', async () => {
    const candidate = buildAiMemoryCandidates('c0001', '第一章', '甲'.repeat(100))[0]!
    const initialResult = await executeMemoryOrchestration('测试书', null, [[{
      id: 'c0001', index: 1, title: '第一章', status: 'ready', body: '甲'.repeat(100),
    }]], 0, '抽取记忆。', async () => rawCharacter(candidate.id))
    const initial: AiMemoryFile = initialResult.memory
    const snapshot = structuredClone(initial)
    let calls = 0
    const complete = vi.fn(async (request: { candidates: Array<{ id: string }> }) => {
      calls += 1
      if (calls === 1) return rawCharacter(request.candidates[0]!.id, '新人物')
      throw new Error('network failed')
    })
    await expect(executeMemoryOrchestration('测试书', initial, [[{
      id: 'c0002', index: 2, title: '第二章', status: 'ready', body: '乙'.repeat(50_000),
    }]], 0, '抽取记忆。', complete)).rejects.toThrow('network failed')
    expect(complete).toHaveBeenCalledTimes(2)
    expect(initial).toEqual(snapshot)
  })
})
