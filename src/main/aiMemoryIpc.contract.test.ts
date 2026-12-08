import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('memory IPC main-process contract', () => {
  it('registers every frozen channel and wires trusted orchestration dependencies', async () => {
    const source = await readFile(new URL('./ipc/aiIpc.ts', import.meta.url), 'utf-8')
    for (const channel of ['ai.getMemory', 'ai.updateMemory', 'ai.rebuildMemory', 'ai.markMemoryInaccurate']) {
      expect(source).toContain(`register('${channel}'`)
    }
    expect(source).toContain('const { bookId } = parseMemoryBookPayload(payload)')
    expect(source).toContain('const payload = parseMemoryRunPayload(unsafePayload)')
    expect(source).toContain('const payload = parseMemoryMarkPayload(unsafePayload)')
    expect(source).toContain("aiTaskInstruction(settings, 'memory')")
    expect(source).toContain("{ task: 'memory', signal: requestSignal, advisor }")
    expect(source).toContain('selectMemoryChapterBatches(')
    expect(source).toContain("const hasReviewItems = mode === 'update'")
    expect(source).toContain('if (!selection.batches.length && !hasReviewItems)')
    expect(source).toContain('executeMemoryOrchestration(')
    expect(source).toContain('finalizeMemoryUpdate(')
    expect(source).toContain("markAiMemoryAccuracy(payload.bookId, collection, payload.itemId, 'review')")
  })

  it('keeps model failure/cancellation terminal events free of applicable memory results', async () => {
    const source = await readFile(new URL('./ipc/aiIpc.ts', import.meta.url), 'utf-8')
    const start = source.indexOf("const startMemoryUpdate = async")
    const end = source.indexOf("register('ai.retrySave'", start)
    const block = source.slice(start, end)
    expect(block).toContain("ok: false")
    expect(block).toContain("signal.aborted ? '已停止生成'")
    expect(block).not.toMatch(/ok:\s*false[^}]*memoryUpdate/s)
  })

  it('按书而不是全局判断记忆写入，且不再持有单个全局任务槽', async () => {
    const source = await readFile(new URL('./ipc/aiIpc.ts', import.meta.url), 'utf-8')
    const runtime = await readFile(new URL('./aiRuntime.ts', import.meta.url), 'utf-8')
    expect(runtime).toContain("export const MEMORY_WRITE_CLASSES = ['memory', 'follow']")
    expect(source.match(/aiQueue\.busyFor\(payload\.bookId, MEMORY_WRITE_CLASSES\)/g)?.length).toBe(3)
    expect(runtime).not.toContain('AiJobSlot')
    expect(runtime).toContain('const aiQueue = new AiQueue()')
    expect(runtime).toContain('export const bookOverview = new BookOverviewService(aiQueue,')
    expect(runtime).toContain('onCancelled: sendAiQueueCancel')
    // 兼容壳已删：车道由取活的一方自己声明，全书概览属于后台车道。
    const overview = await readFile(new URL('./bookOverview.ts', import.meta.url), 'utf-8')
    expect(await readFile(new URL('./ai.ts', import.meta.url), 'utf-8')).not.toContain('AiJobSlot')
    expect(overview).toContain("{ lane: 'background', cls: 'overview', bookId }")
  })

  it('记忆更新的单次章数来自设置，而不是写死 5 章', async () => {
    const source = await readFile(new URL('./ipc/aiIpc.ts', import.meta.url), 'utf-8')
    const start = source.indexOf('const startMemoryUpdate = async')
    const block = source.slice(start, source.indexOf("register('ai.retrySave'", start))
    expect(block.indexOf('const settings = await getSettings()')).toBeGreaterThan(-1)
    expect(block.indexOf('const settings = await getSettings()'))
      .toBeLessThan(block.indexOf('const selection = selectMemoryChapterBatches('))
    expect(block).toContain(
      'settings.ai?.followMaxChaptersPerRun ?? DEFAULT_AI_PREFS.followMaxChaptersPerRun',
    )
    expect(block).not.toContain('slice(0, 5)')
  })
})
