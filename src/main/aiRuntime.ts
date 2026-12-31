/**
 * AI 运行时：车道队列与常驻服务、以及 ai.* 各频道共用的提交/落盘助手。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：构造参数与函数体逐字未变。
 * 原来直接抓 `mainWindow?.webContents.send` 的地方改为经 `initAiRuntime`
 * 注入的 `send`——主窗口是谁只有入口文件知道，运行时不该知道。
 */

import { configureSemanticQueue } from './semanticSearch'
import { isDownloadBusy } from './download'
import { isBookMutationInProgress, isLibraryPathSwitching } from './libraryMaintenance'
import { assertTrustedAiEndpoint, resolveEffectiveAiProvider } from './settings'
import { DEFAULT_AI_PREFS, type ExternalSource, type Settings } from '../shared/types'
import { resolveAiTaskInstruction } from '../shared/aiPrompts'
import { getBook, readSummaries, recordAiUsage } from './library'
import { runAiSaveStage, AiPendingSaveStore, type AiConfig, type AiSuccessDoneEvent } from './ai'
import { queueWaitingText } from './aiStageCopy'
import { describeMaterialCoverage } from './aiMaterial'
import type { AiBookUsage, AiBudgetEstimate, AiCitation, AiJobStart, AiMaterialCoverage, AiPromptKind, AiRequestStage, AiUsage } from '../shared/types'
import type { AiExclusiveResult, AiJobPolicy } from './aiScheduler'
import { AiQueue } from './aiScheduler'
import { AiReadingFollowService } from './aiReadingFollow'
import { BookOverviewService } from './bookOverview'
import { getReadFrontier, readClippedChapter } from './readFrontier'

/** 渲染层推送：入口文件在启动时注入（mainWindow?.webContents.send）。 */
let send: (channel: string, payload?: unknown) => void = () => {}

export function initAiRuntime(sendFn: (channel: string, payload: unknown) => void): void {
  send = sendFn
}

/**
 * AI 车道队列：用户点开的任务走 interactive，概览等自动任务走 background 且取活前必须让交互车道空闲。
 * 队列只排队不拒绝，所以「请先停止当前生成」只剩同一本书的写入冲突这一种触发场景。
 */
export const aiQueue = new AiQueue()
configureSemanticQueue(aiQueue)
/** 整文件替换写入的记忆族任务，同书必须串行，否则后写覆盖前写。 */
export const MEMORY_WRITE_CLASSES = ['memory', 'follow']
export const bookOverview = new BookOverviewService(aiQueue, () => {
  send('bookOverview.changed')
})
export const aiPendingSaves = new AiPendingSaveStore()
/** 后台追剧：单元跑在同一条 background 车道上，下载忙或书库恢复时自动退让。 */
export const aiReadingFollow = new AiReadingFollowService(aiQueue, { isDownloadBusy: () => isDownloadBusy() })
export function trustedAiConfig(
  settings: Settings,
  apiKey: string,
  override: { baseUrl?: string; model?: string; provider?: AiConfig['provider']; thinkingEnabled?: boolean } = {},
): AiConfig {
  const provider = override.provider === 'deepseek' || override.provider === 'custom'
    ? override.provider
    : undefined
  const ai = {
    ...(settings.ai ?? DEFAULT_AI_PREFS),
    ...(provider ? { provider } : {}),
    ...(typeof override.thinkingEnabled === 'boolean' ? { thinkingEnabled: override.thinkingEnabled } : {}),
  }
  const baseUrl = override.baseUrl ?? settings.baseUrl
  assertTrustedAiEndpoint(baseUrl, ai)
  return {
    baseUrl,
    model: override.model ?? settings.model,
    apiKey,
    provider: resolveEffectiveAiProvider(baseUrl, ai.provider),
    thinkingEnabled: ai.thinkingEnabled,
  }
}

export function aiTaskInstruction(settings: Settings, kind: AiPromptKind): string {
  return resolveAiTaskInstruction(settings.ai ?? DEFAULT_AI_PREFS, kind)
}

export function sendAiStage(jobId: string, stage: AiRequestStage, detail?: string): void {
  send('ai.stage', { jobId, stage, ...(detail ? { detail } : {}) })
}

/** 排队中的任务被取消时不会有模型结果，必须补发 ai.done，否则界面永远显示生成中。 */
export function sendAiQueueCancel(jobId: string): void {
  send('ai.done', { jobId, ok: false, message: '已从队列取消' })
}

/**
 * 提交流式任务：队列只排队不拒绝，所以对渲染层仍只有 `{ ok:true, jobId }` 这一种开始结果，
 * 额外带上排队位次，并在排队时立刻补一个 `queued` 阶段，界面才知道该显示「排队中」而不是「卡住」。
 */
export function aiStart(policy: AiJobPolicy, run: (jobId: string, signal: AbortSignal) => Promise<void>): AiJobStart {
  // 删除/还原占位与 AI 登记同同步段互斥：删除先占位时 AI 拒绝启动，
  // 不会写回已删的书；AI 先登记时删除的忙判定会拒绝。
  if (isBookMutationInProgress()) {
    return { ok: false, message: '书籍删除/还原进行中，请等待完成后再操作' }
  }
  if (isLibraryPathSwitching()) {
    return { ok: false, message: '书库路径正在切换，请等待完成后再操作' }
  }
  const started = aiQueue.start(run, { ...policy, onCancelled: sendAiQueueCancel })
  if (started.queued) sendAiStage(started.jobId, 'queued', queueWaitingText(started.position))
  return { ok: true, jobId: started.jobId, queued: started.queued, position: started.position }
}

/** 独占任务同样排队等待，模型错误仍原样抛给各频道自己的中文文案。 */
export function aiExclusive<T>(
  policy: AiJobPolicy,
  run: (signal: AbortSignal, jobId: string) => Promise<T>,
): Promise<AiExclusiveResult<T>> {
  if (isBookMutationInProgress()) {
    return Promise.resolve({ ok: false, message: '书籍删除/还原进行中，请等待完成后再操作' })
  }
  if (isLibraryPathSwitching()) {
    return Promise.resolve({ ok: false, message: '书库路径正在切换，请等待完成后再操作' })
  }
  return aiQueue.runExclusive(run, policy)
}

/** 引用由本地检索算出、早于回答生成数十秒；搭既有 ai.stage 事件先推，避免新增通道。 */
export function sendAiEvidence(jobId: string, citations: AiCitation[], uptoChapterId: string): void {
  send('ai.stage', {
    jobId, stage: 'requesting' as AiRequestStage, citations, uptoChapterId,
  })
}

/** 外部 MCP 来源由工具调用当场算出；走独立事件而不复用 ai.stage，免得把阶段指示倒回 requesting。 */
export function sendAiExternalSources(jobId: string, externalSources: ExternalSource[]): void {
  send('ai.externalSources', { jobId, externalSources })
}

export function sendAiBudget(
  jobId: string,
  task: 'recap' | 'chapterSummary' | 'chapterNote' | 'memory' | 'qa',
  budget: AiBudgetEstimate,
): void {
  send('ai.budget', { jobId, task, budget })
}

export async function persistAiUsage(bookId: string, usage: AiUsage | undefined): Promise<AiBookUsage | undefined> {
  try {
    return await recordAiUsage(bookId, usage)
  } catch {
    return undefined
  }
}

export async function readVisibleSummaries(bookId: string): Promise<import('../shared/types').AiSummaries> {
  const [book, stored, frontier] = await Promise.all([getBook(bookId), readSummaries(bookId), getReadFrontier(bookId)])
  const byChapter: Record<string, string> = {}
  const fullIds = new Set<string>()
  for (const chapter of book.chapters) {
    if (!frontier.chapters[chapter.id] || chapter.status !== 'ready') continue
    if ((await readClippedChapter(bookId, chapter.id, frontier)).full) {
      fullIds.add(chapter.id)
      if (stored.byChapter[chapter.id]) byChapter[chapter.id] = stored.byChapter[chapter.id]
    }
  }
  const storyIndex = book.chapters.findIndex((chapter) => chapter.id === stored.storySoFar?.uptoChapterId)
  const storySafe = storyIndex >= 0 && book.chapters.slice(0, storyIndex + 1)
    .filter((chapter) => chapter.status === 'ready').every((chapter) => fullIds.has(chapter.id))
  return { ...stored, byChapter, ...(storySafe ? {} : { storySoFar: undefined }) }
}

export async function materialCoverageFor(bookId: string): Promise<AiMaterialCoverage | null> {
  const book = await getBook(bookId)
  const summaries = await readVisibleSummaries(bookId)
  const coverage = describeMaterialCoverage(book.chapters, book.progress?.chapterId, new Set(Object.keys(summaries.byChapter)))
  if (!coverage) return null
  return { ...coverage, follow: await aiReadingFollow.coverage(bookId) }
}

export async function saveAiDone(
  jobId: string,
  event: AiSuccessDoneEvent,
  save: () => Promise<void>,
  options: {
    signal?: AbortSignal
    stoppedEvent?: AiSuccessDoneEvent
    saveStopped?: () => Promise<void>
    retrySave?: () => Promise<void>
  } = {},
): Promise<void> {
  await runAiSaveStage(
    aiPendingSaves,
    jobId,
    event,
    save,
    options,
    sendAiStage,
    (done) => send('ai.done', done),
  )
}
