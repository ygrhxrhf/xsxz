import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AI_PREFS } from '../shared/types'

const mocks = vi.hoisted(() => ({ userDataPath: '' }))
vi.mock('electron', () => ({ app: { getPath: () => mocks.userDataPath } }))

import { setStateDirForTests } from './stateFiles'
import {
  assertAutomaticTasksAllowed,
  globalAutoTaskStatus,
  reserveGlobalAutoImage,
  reserveGlobalAutoTokens,
} from './autoTaskBudget'

let directory = ''

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'spbf-auto-budget-'))
  mocks.userDataPath = directory
  setStateDirForTests(null)
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('全库自动任务预算', () => {
  it('暂停开关一键阻止所有自动任务', () => {
    expect(() => assertAutomaticTasksAllowed({ ...DEFAULT_AI_PREFS, autoTasksPaused: true })).toThrow(
      '自动 AI 任务已暂停',
    )
  })

  it('token 预约超过全库月度上限时拒绝，并在释放后恢复额度', async () => {
    const ai = { ...DEFAULT_AI_PREFS, autoGlobalMonthlyTokenLimit: 10_000 }
    const first = await reserveGlobalAutoTokens(ai, 8_000)
    await expect(reserveGlobalAutoTokens(ai, 3_000)).rejects.toThrow('全库本月自动任务额度已到上限')
    await first.release()
    await expect(reserveGlobalAutoTokens(ai, 3_000)).resolves.toBeTruthy()
    const status = await globalAutoTaskStatus(ai)
    expect(status.tokens).toBe(3_000)
  })

  it('结算时用实际用量替换预约，未知用量保留估算，重复结算不重复扣', async () => {
    const ai = { ...DEFAULT_AI_PREFS, autoGlobalMonthlyTokenLimit: 100_000 }
    const first = await reserveGlobalAutoTokens(ai, 8_000)
    await first.settle(2_000)
    await first.settle(9_000)
    expect((await globalAutoTaskStatus(ai)).tokens).toBe(2_000)
    const second = await reserveGlobalAutoTokens(ai, 5_000)
    await second.settle()
    expect((await globalAutoTaskStatus(ai)).tokens).toBe(7_000)
    await second.release()
    expect((await globalAutoTaskStatus(ai)).tokens).toBe(7_000)
  })

  it('图片张数按全库累计，超过月上限后拒绝', async () => {
    const ai = { ...DEFAULT_AI_PREFS, autoMonthlyImageLimit: 2 }
    await reserveGlobalAutoImage(ai)
    await reserveGlobalAutoImage(ai)
    await expect(reserveGlobalAutoImage(ai)).rejects.toThrow('全库本月自动图片张数已到上限')
    expect((await globalAutoTaskStatus(ai)).images).toBe(2)
  })
})
