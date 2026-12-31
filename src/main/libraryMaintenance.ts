import { AsyncLocalStorage } from 'node:async_hooks'

const restoreContext = new AsyncLocalStorage<boolean>()
let restoring = false
let activeWrites = 0
let libraryPathSwitches = 0
let libraryPathSwitchChain: Promise<unknown> = Promise.resolve()

export function isLibraryRestoring(): boolean {
  return restoring
}

function assertLibraryWritable(): void {
  if (restoring && !restoreContext.getStore()) throw new Error('书库正在恢复，请稍后再试')
}

export async function withLibraryWrite<T>(work: () => Promise<T>): Promise<T> {
  assertLibraryWritable()
  activeWrites++
  try {
    return await work()
  } finally {
    activeWrites--
  }
}

export function beginLibraryRestore(): () => void {
  if (libraryPathSwitches > 0) throw new Error('书库路径正在切换，请等待完成后再操作')
  if (restoring || activeWrites > 0) throw new Error('书库正在写入，请等待完成后再恢复')
  restoring = true
  return () => { restoring = false }
}

export function runAsLibraryRestore<T>(work: () => Promise<T>): Promise<T> {
  return restoreContext.run(true, work)
}

/**
 * 删除 / 还原 / 清空回收站的原子占位。
 *
 * 旧路径是 IPC 层先查 AI/导入忙、再 await deleteBook：检查与占位之间
 * 有 await 缝隙，AI/导入可以在缝隙里启动，导入随后 createBookFromBootstrap
 * 清墓碑把刚删的书复活。现在占位与忙判定在同一同步段完成（JS 单线程，
 * 中间不 await），AI/导入入口同步查 isBookMutationInProgress 后再登记
 * 自己的忙状态，两边谁先占谁赢，不存在 check-then-act 窗口。
 *
 * 占位期间 deleteBook 等内部再走 withBookMutationClaim 时靠上下文识别
 * 为同一占位的嵌套，不自等、不重复计数。
 */
const bookMutationContext = new AsyncLocalStorage<boolean>()
let bookMutations = 0

export function isBookMutationInProgress(): boolean {
  return bookMutations > 0
}

export type BookMutationClaim =
  | { ok: true; release: () => void }
  | { ok: false; message: string }

/**
 * 同步尝试占位：先看是否已有删除类操作在飞，再跑调用方的忙判定
 * （AI 在飞 / 导入计数），都空闲才登记占位。busyReason 必须同步返回。
 */
export function tryBeginBookMutation(busyReason?: () => string | null): BookMutationClaim {
  if (bookMutationContext.getStore()) return { ok: true, release: () => {} }
  if (bookMutations > 0) {
    return { ok: false, message: '书籍删除/还原进行中，请等待完成后再操作' }
  }
  if (libraryPathSwitches > 0) {
    return { ok: false, message: '书库路径正在切换，请等待完成后再操作' }
  }
  const busy = busyReason?.()
  if (busy) return { ok: false, message: busy }
  bookMutations++
  let released = false
  return {
    ok: true,
    release: () => {
      if (released) return
      released = true
      bookMutations--
    },
  }
}

/** 在已占位的上下文里跑删除类操作（内层占位识别为嵌套）。 */
export function runAsBookMutation<T>(work: () => Promise<T>): Promise<T> {
  return bookMutationContext.run(true, work)
}

/** 占位 + 上下文 + 释放一气呵成；占不到直接抛中文原因。 */
export async function withBookMutationClaim<T>(
  busyReason: (() => string | null) | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const claim = tryBeginBookMutation(busyReason)
  if (!claim.ok) throw new Error(claim.message)
  try {
    return await runAsBookMutation(work)
  } finally {
    claim.release()
  }
}

/**
 * 书库路径切换的同步占位 + 串行队列。
 *
 * 改路径是「查忙 → 验可写 → 落盘 → 切运行时路径 → 清缓存」的多步异步
 * 操作。旧实现查忙与真正切换之间有 await 空窗，下载/导入/AI 可以在
 * 空窗里启动，随后一半写旧库一半写新库。现在调用方一进来就同步登记
 * （计数在任何 await 之前 +1），各任务入口同步查 isLibraryPathSwitching
 * 拒绝启动；已经在飞的任务由切换方在占位后查忙判定并拒绝切换。
 * 并发两次改路径排队串行，占位计数覆盖排队期，中间不放行新任务。
 */
export function isLibraryPathSwitching(): boolean {
  return libraryPathSwitches > 0
}

export function withLibraryPathSwitch<T>(work: () => Promise<T>): Promise<T> {
  libraryPathSwitches++
  const run = libraryPathSwitchChain.then(work)
  libraryPathSwitchChain = run.catch(() => {})
  return run.finally(() => { libraryPathSwitches-- })
}
