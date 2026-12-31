type ProgressWriteOutcome = 'saved' | 'failed' | 'skipped'

/** 捕获那一刻抓好的写入动作，落盘时机由状态机决定。 */
export type CapturedProgressWrite = () => Promise<unknown>

export interface ReaderProgressWriterOptions {
  /** 滚动停稳多久后才 capture + 落盘；期间再滚只重置计时，不跑 capture。 */
  delayMs?: number
  /** 连续滚动最长多久必须 capture 一次：自动滚屏不停时防抖永不触发，进度不能整段悬空。 */
  maxWaitMs?: number
  /**
   * 当前进度上下文的廉价标识（书 / 章 / 渲染层）。
   * schedule 只登记脏标记时记下它；capture 真正执行时上下文已换（切章 / 切书 /
   * 换渲染层且没走 flush），这份脏标记属于旧上下文，直接丢弃，绝不能拿新章的
   * DOM 位置顶替旧章进度写出去。
   */
  contextKey?: () => string
}

interface ReaderProgressWriter {
  /** 滚动：只登记脏标记并重置防抖计时；capture 延迟到滚动停稳后跑一次。 */
  schedule(): void
  /** 换章 / 切书 / 关窗 / 失活：撤掉防抖，立刻 capture 待捕获进度并排队写出去。 */
  writeNow(): Promise<ProgressWriteOutcome>
  /** 是否还有一份已登记、尚未 capture 的进度（失活时没抓成，回来再排期）。 */
  pending(): boolean
}

/**
 * 阅读进度只有一个写入口。
 * 之前排期和落盘在 4 处各写一遍，换章时待触发的定时器会跑到新章的 DOM 上重抓位置，
 * 上一章的滚动比例就被写成「新章已读完」；两次写入还可能并发，谁先落盘没有保证。
 *
 * capture 本身是重活（querySelectorAll + Range 二分 + 整章哈希），不能在每个
 * scroll 事件里同步跑：schedule 只登记脏标记，capture 延迟到滚动停稳
 * （防抖 delayMs）或 writeNow flush 时才跑一次，连续滚动合并成一次捕获。
 * 防串章靠两条：切章 / 关书 / 失活等上下文切换前调用方先 writeNow flush；
 * 万一漏了，contextKey 在 capture 时对不上就丢弃旧脏标记。
 * 写盘一律串到上一条之后；capture 抓不到位置（如正文容器已隐藏、几何全零）
 * 时保留脏标记，等下一次 schedule / writeNow 再抓，不把进度写成假的章首。
 */
export function createReaderProgressWriter(
  capture: () => CapturedProgressWrite | null,
  options: ReaderProgressWriterOptions = {},
): ReaderProgressWriter {
  const delayMs = options.delayMs ?? 250
  const maxWaitMs = options.maxWaitMs ?? 2000
  const contextKey = options.contextKey
  let timer: ReturnType<typeof setTimeout> | null = null
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null
  let dirty = false
  let dirtyKey = ''
  let chain: Promise<unknown> = Promise.resolve()
  let inFlight: Promise<ProgressWriteOutcome> | null = null

  function enqueue(write: CapturedProgressWrite): Promise<ProgressWriteOutcome> {
    const run: Promise<ProgressWriteOutcome> = chain.then(async () => {
      try {
        await write()
        return 'saved'
      } catch {
        return 'failed'
      }
    })
    chain = run
    inFlight = run
    void run.then(() => {
      if (inFlight === run) inFlight = null
    })
    return run
  }

  function clearTimers() {
    if (timer) clearTimeout(timer)
    if (maxWaitTimer) clearTimeout(maxWaitTimer)
    timer = null
    maxWaitTimer = null
  }

  function commit(explicit: boolean): Promise<ProgressWriteOutcome> {
    if (dirty) {
      if (contextKey && dirtyKey !== contextKey()) {
        // 脏标记属于旧书 / 旧章 / 旧渲染层：丢弃。显式 flush 则继续抓当前上下文。
        dirty = false
        if (!explicit) return inFlight ?? Promise.resolve<ProgressWriteOutcome>('skipped')
      } else {
        const next = capture()
        if (!next) return inFlight ?? Promise.resolve<ProgressWriteOutcome>('skipped')
        dirty = false
        return enqueue(next)
      }
    }
    if (!explicit) return inFlight ?? Promise.resolve<ProgressWriteOutcome>('skipped')
    const next = capture()
    if (next) return enqueue(next)
    return inFlight ?? Promise.resolve<ProgressWriteOutcome>('skipped')
  }

  return {
    schedule() {
      dirty = true
      dirtyKey = contextKey ? contextKey() : ''
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        if (maxWaitTimer) clearTimeout(maxWaitTimer)
        maxWaitTimer = null
        void commit(false)
      }, delayMs)
      // maxWait 只在脏标记首次出现时起表，连续 schedule 不顺延：
      // 自动滚屏/长滚动期间至少每 maxWaitMs 落一次盘，关窗/切书架最多丢这一小段。
      if (!maxWaitTimer && maxWaitMs > 0) {
        maxWaitTimer = setTimeout(() => {
          maxWaitTimer = null
          if (timer) clearTimeout(timer)
          timer = null
          void commit(false)
        }, maxWaitMs)
      }
    },
    writeNow() {
      clearTimers()
      return commit(true)
    },
    pending() {
      return dirty
    },
  }
}
