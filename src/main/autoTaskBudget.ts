import { readFile } from 'node:fs/promises'
import type { AiPrefs } from '../shared/types'
import { atomicWriteText } from './atomicFile'
import { STATE_FILE, statePath } from './stateFiles'

/** 全库自动任务月度账本：token 和图片张数共用一个文件，进程内用串行锁。 */
interface GlobalAutoTaskFile {
  version: 1
  month: string
  tokens: number
  images: number
}

const locks = new Map<string, number>()
let sequence = 0

function currentMonth(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function empty(): GlobalAutoTaskFile {
  return { version: 1, month: currentMonth(), tokens: 0, images: 0 }
}

function filePath(): string {
  return statePath(STATE_FILE.autoTaskBudget)
}

async function read(): Promise<GlobalAutoTaskFile> {
  try {
    const value = JSON.parse(await readFile(filePath(), 'utf-8')) as Partial<GlobalAutoTaskFile>
    if (
      value.version !== 1 ||
      value.month !== currentMonth() ||
      !Number.isSafeInteger(value.tokens) ||
      value.tokens! < 0 ||
      !Number.isSafeInteger(value.images) ||
      value.images! < 0
    )
      return empty()
    return { version: 1, month: currentMonth(), tokens: value.tokens!, images: value.images! }
  } catch {
    return empty()
  }
}

async function save(file: GlobalAutoTaskFile): Promise<void> {
  await atomicWriteText(filePath(), JSON.stringify(file, null, 2))
}

/** 同一账号下自动任务可能跨多本书并发，用进程内互斥锁保证跨书检查与扣减原子。 */
async function serialize<T>(task: () => Promise<T>): Promise<T> {
  const id = `${Date.now()}-${++sequence}`
  while (locks.size > 0) await new Promise((resolve) => setTimeout(resolve, 5))
  locks.set(id, 1)
  try {
    return await task()
  } finally {
    locks.delete(id)
  }
}

export interface GlobalAutoTaskStatus {
  month: string
  tokens: number
  images: number
  tokenLimit: number
  imageLimit: number
}

function limits(ai: Pick<AiPrefs, 'autoGlobalMonthlyTokenLimit' | 'autoMonthlyImageLimit'>): {
  tokenLimit: number
  imageLimit: number
} {
  return {
    tokenLimit: Math.max(10_000, ai.autoGlobalMonthlyTokenLimit),
    imageLimit: Math.max(1, ai.autoMonthlyImageLimit),
  }
}

function tokenLimitOf(ai: Pick<AiPrefs, 'autoGlobalMonthlyTokenLimit'>): number {
  return Math.max(10_000, ai.autoGlobalMonthlyTokenLimit)
}

function imageLimitOf(ai: Pick<AiPrefs, 'autoMonthlyImageLimit'>): number {
  return Math.max(1, ai.autoMonthlyImageLimit)
}

export async function globalAutoTaskStatus(
  ai: Pick<AiPrefs, 'autoGlobalMonthlyTokenLimit' | 'autoMonthlyImageLimit'>,
): Promise<GlobalAutoTaskStatus> {
  const file = await read()
  const { tokenLimit, imageLimit } = limits(ai)
  return { month: file.month, tokens: file.tokens, images: file.images, tokenLimit, imageLimit }
}

/** 预约前的统一门禁：暂停开关、总 token 上限或图片张数上限任一触顶都抛错。 */
export function assertAutomaticTasksAllowed(ai: Pick<AiPrefs, 'autoTasksPaused'>): void {
  if (ai.autoTasksPaused) throw new Error('自动 AI 任务已暂停')
}

export async function reserveGlobalAutoTokens(
  ai: Pick<AiPrefs, 'autoGlobalMonthlyTokenLimit' | 'autoTasksPaused'>,
  estimate: number,
): Promise<{ settle: (used?: number) => Promise<void>; release: () => Promise<void> }> {
  assertAutomaticTasksAllowed(ai)
  if (!Number.isSafeInteger(estimate) || estimate < 1) throw new Error('自动任务额度估算无效')
  const tokenLimit = tokenLimitOf(ai)
  await serialize(async () => {
    const file = await read()
    if (file.tokens + estimate > tokenLimit) {
      throw new Error(`全库本月自动任务额度已到上限（${tokenLimit} tokens），自动任务已暂停`)
    }
    file.tokens += estimate
    await save(file)
  })
  let finished = false
  return {
    settle: async (used?: number) => {
      if (finished) return
      finished = true
      const reported = typeof used === 'number' && Number.isFinite(used) && used >= 0 ? Math.round(used) : 0
      await serialize(async () => {
        const file = await read()
        // 预约时已把 estimate 计入 tokens；结算时替换成实际用量，
        // 未知用量（reported=0）保留保守估算，不能重复累加。
        file.tokens = Math.max(0, file.tokens - estimate + (reported > 0 ? reported : estimate))
        await save(file)
      })
    },
    release: async () => {
      if (finished) return
      finished = true
      await serialize(async () => {
        const file = await read()
        file.tokens = Math.max(0, file.tokens - estimate)
        await save(file)
      })
    },
  }
}

export async function reserveGlobalAutoImage(
  ai: Pick<AiPrefs, 'autoMonthlyImageLimit' | 'autoTasksPaused'>,
  count = 1,
): Promise<void> {
  assertAutomaticTasksAllowed(ai)
  const imageLimit = imageLimitOf(ai)
  await serialize(async () => {
    const file = await read()
    if (file.images + count > imageLimit) {
      throw new Error(`全库本月自动图片张数已到上限（${imageLimit} 张），自动任务已暂停`)
    }
    file.images += count
    await save(file)
  })
}
