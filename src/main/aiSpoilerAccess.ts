/**
 * 「请求越界阅读授权」的挂起与应答（纯逻辑，不碰 Electron）。
 *
 * 模型在 `progress` 模式下想读已读边界之外的正文时，先调 `request_spoiler_access`。
 * 这个模块负责把工具执行挂起、给渲染端发一张一次性授权卡、等读者点「允许本次 / 拒绝」，
 * 或者超时 / 作业取消时按拒绝收尾。授权只对当前这一轮回答生效，不写盘。
 */
import { randomUUID } from 'node:crypto'
import type { AiSpoilerDecision, AiSpoilerRequestEvent } from '../shared/types'

/** 读者多久不回应就按拒绝处理：留足思考时间，又不能把一轮问答挂死。 */
export const SPOILER_REQUEST_TIMEOUT_MS = 90_000

export interface SpoilerAccessAsk {
  jobId: string
  /** 模型给出的理由，展示在授权卡上；过长截断，避免卡片被撑爆。 */
  reason: string
  /** 模型想读的章节标题（如果能确定）。 */
  chapterTitle?: string
  /** 当前防剧透边界所在的章节标题，帮助读者判断越过的是哪一章。 */
  boundaryChapterTitle?: string
}

export interface SpoilerGateDeps {
  /** 主进程推给渲染端的事件通道（ai.spoilerRequest / ai.spoilerResolved）。 */
  send: (channel: string, payload: unknown) => void
  timeoutMs?: number
}

type Settle = (decision: AiSpoilerDecision) => void

/** requestId → 结算函数；同一进程内所有作业共用一个登记表，应答按 requestId 路由。 */
const pending = new Map<string, Settle>()

function bounded(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxChars) : undefined
}

/**
 * 挂起本轮，等读者决定。
 *
 * 已经取消的作业不再发卡片，直接返回 `cancelled`；超时返回 `timeout`；
 * 无论哪种收尾都发一次 `ai.spoilerResolved`，否则界面上的卡片不会自己消失。
 */
export function requestSpoilerAccess(
  ask: SpoilerAccessAsk,
  deps: SpoilerGateDeps,
  options: { signal?: AbortSignal } = {},
): Promise<AiSpoilerDecision> {
  if (options.signal?.aborted) return Promise.resolve('cancelled')
  const requestId = randomUUID()
  const timeoutMs = Math.max(1_000, Math.trunc(deps.timeoutMs ?? SPOILER_REQUEST_TIMEOUT_MS))
  const event: AiSpoilerRequestEvent = {
    jobId: ask.jobId,
    requestId,
    reason: bounded(ask.reason, 500) ?? '想查看已读范围之外的正文',
    ...(bounded(ask.chapterTitle, 120) ? { chapterTitle: bounded(ask.chapterTitle, 120) } : {}),
    ...(bounded(ask.boundaryChapterTitle, 120) ? { boundaryChapterTitle: bounded(ask.boundaryChapterTitle, 120) } : {}),
  }

  return new Promise<AiSpoilerDecision>((resolve) => {
    let settled = false
    const signal = options.signal
    const settle: Settle = (decision) => {
      if (settled) return
      settled = true
      pending.delete(requestId)
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      deps.send('ai.spoilerResolved', { jobId: ask.jobId, requestId, decision })
      resolve(decision)
    }
    const onAbort = (): void => settle('cancelled')
    const timer = setTimeout(() => settle('timeout'), timeoutMs)

    pending.set(requestId, settle)
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    deps.send('ai.spoilerRequest', event)
  })
}

/** 渲染端应答；requestId 已经超时 / 失效时返回 false，界面据此提示请求已过期。 */
export function respondSpoilerAccess(requestId: string, allow: boolean): boolean {
  const settle = pending.get(requestId)
  if (!settle) return false
  settle(allow ? 'granted' : 'denied')
  return true
}

/** 测试用：确认没有悬挂的请求。 */
export function pendingSpoilerRequestCount(): number {
  return pending.size
}
