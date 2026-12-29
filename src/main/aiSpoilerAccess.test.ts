import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SPOILER_REQUEST_TIMEOUT_MS,
  pendingSpoilerRequestCount,
  requestSpoilerAccess,
  respondSpoilerAccess,
} from './aiSpoilerAccess'

/** 记录主进程推给渲染端的事件，替代 webContents.send。 */
function makeSender() {
  const events: Array<{ channel: string; payload: any }> = []
  const send = (channel: string, payload: unknown) => {
    events.push({ channel, payload })
  }
  return { events, send }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('一次性越界授权门', () => {
  it('读者同意：先发请求卡片，再结算为 granted 并收起卡片', async () => {
    const { events, send } = makeSender()
    const pending = requestSpoilerAccess(
      { jobId: 'job-1', reason: '  需要看下一章的结局  ', chapterTitle: '第三章', boundaryChapterTitle: '第二章' },
      { send },
    )

    const request = events[0]
    expect(request?.channel).toBe('ai.spoilerRequest')
    expect(request?.payload).toMatchObject({
      jobId: 'job-1',
      reason: '需要看下一章的结局',
      chapterTitle: '第三章',
      boundaryChapterTitle: '第二章',
    })
    expect(request?.payload.requestId).toBeTruthy()

    expect(respondSpoilerAccess(request!.payload.requestId, true)).toBe(true)
    await expect(pending).resolves.toBe('granted')
    expect(events.at(-1)).toEqual({
      channel: 'ai.spoilerResolved',
      payload: { jobId: 'job-1', requestId: request!.payload.requestId, decision: 'granted' },
    })
    expect(pendingSpoilerRequestCount()).toBe(0)
  })

  it('读者拒绝：返回 denied，后续再点同一个 requestId 无效', async () => {
    const { events, send } = makeSender()
    const pending = requestSpoilerAccess({ jobId: 'job-2', reason: '想读后文' }, { send })
    const requestId = events[0]!.payload.requestId

    expect(respondSpoilerAccess(requestId, false)).toBe(true)
    await expect(pending).resolves.toBe('denied')
    expect(events.at(-1)?.payload.decision).toBe('denied')
    expect(respondSpoilerAccess(requestId, true)).toBe(false)
  })

  it('没人回应：超时按拒绝处理，卡片同样收到结算事件', async () => {
    const { events, send } = makeSender()
    const pending = requestSpoilerAccess({ jobId: 'job-3', reason: '想读后文' }, { send, timeoutMs: 5_000 })
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(pending).resolves.toBe('timeout')
    expect(events.at(-1)?.channel).toBe('ai.spoilerResolved')
    expect(events.at(-1)?.payload.decision).toBe('timeout')
    expect(pendingSpoilerRequestCount()).toBe(0)
  })

  it('默认超时是 90 秒：短于这个时间不会有结果', async () => {
    const { send } = makeSender()
    const pending = requestSpoilerAccess({ jobId: 'job-4', reason: '想读后文' }, { send })
    await vi.advanceTimersByTimeAsync(SPOILER_REQUEST_TIMEOUT_MS - 1)
    expect(pendingSpoilerRequestCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toBe('timeout')
  })

  it('作业被取消：立即结算为 cancelled，不再留悬挂请求', async () => {
    const { events, send } = makeSender()
    const controller = new AbortController()
    const pending = requestSpoilerAccess(
      { jobId: 'job-5', reason: '想读后文' },
      { send },
      { signal: controller.signal },
    )
    expect(events[0]?.channel).toBe('ai.spoilerRequest')

    controller.abort()
    await expect(pending).resolves.toBe('cancelled')
    expect(events.at(-1)?.payload.decision).toBe('cancelled')
    expect(pendingSpoilerRequestCount()).toBe(0)
  })

  it('调用前就取消的作业不再发卡片', async () => {
    const { events, send } = makeSender()
    const controller = new AbortController()
    controller.abort()
    await expect(
      requestSpoilerAccess({ jobId: 'job-6', reason: '想读后文' }, { send }, { signal: controller.signal }),
    ).resolves.toBe('cancelled')
    expect(events).toEqual([])
  })

  it('空白理由给一句兜底文案，未知 requestId 应答返回 false', async () => {
    const { events, send } = makeSender()
    void requestSpoilerAccess({ jobId: 'job-7', reason: '   ' }, { send })
    expect(events[0]?.payload.reason).toContain('已读范围之外')
    expect(respondSpoilerAccess('missing', true)).toBe(false)
    expect(respondSpoilerAccess('', true)).toBe(false)
  })

  it('理由与章节标题过长会截断，不把整段塞进卡片', async () => {
    const { events, send } = makeSender()
    void requestSpoilerAccess({ jobId: 'job-8', reason: '长'.repeat(900), chapterTitle: '章'.repeat(300) }, { send })
    const payload = events[0]!.payload
    expect(payload.reason.length).toBeLessThanOrEqual(500)
    expect(payload.chapterTitle.length).toBeLessThanOrEqual(120)
  })
})
