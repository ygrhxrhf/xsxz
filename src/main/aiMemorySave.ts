import type { AiDoneEvent, AiMemoryUpdateResult, AiUsage } from '../shared/types'

interface MemorySaveDependencies {
  save: (signal?: AbortSignal) => Promise<void>
  retrySave: () => Promise<void>
  registerRetry: (save: () => Promise<void>) => string
  emitStage: () => void
  emitDone: (event: AiDoneEvent) => void
}

export async function finalizeMemoryUpdate(
  jobId: string,
  memoryUpdate: AiMemoryUpdateResult,
  usage: AiUsage | undefined,
  signal: AbortSignal,
  dependencies: MemorySaveDependencies,
): Promise<void> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  const remainingHint = memoryUpdate.remainingChapters > 0
    ? `剩余 ${memoryUpdate.remainingChapters} 章未处理。`
    : ''
  // 被丢掉的条目要明说：否则读者只会觉得「模型抽得好少」，不知道是格式没过关。
  const rejectedHint = memoryUpdate.rejectedItems > 0
    ? `另有 ${memoryUpdate.rejectedItems} 条因缺证据或字段不全被丢弃。`
    : ''
  const event: Extract<AiDoneEvent, { ok: true }> = {
    jobId,
    ok: true,
    text: `本次处理 ${memoryUpdate.processedChapters} 章，新增或更新 ${memoryUpdate.changedItems} 条记忆。${remainingHint}${rejectedHint}`,
    memoryUpdate,
    ...(usage ? { usage } : {}),
  }
  dependencies.emitStage()
  try {
    await dependencies.save(signal)
    dependencies.emitDone(event)
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const saveToken = dependencies.registerRetry(dependencies.retrySave)
    dependencies.emitDone({ ...event, saveToken })
  }
}
