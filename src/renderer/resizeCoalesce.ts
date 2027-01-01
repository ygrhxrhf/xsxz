/**
 * ResizeObserver 回调合并到帧：拖窗口边框/面板动画时 RO 一帧能连发多次，
 * 回调里若是重排分页、重算投影、IPC 报 bounds 这类活，逐发执行就是连续重排。
 * 这里把一帧内的多次触发合并成帧末一次执行；回调执行时读的是当下尺寸，
 * 所以最终值不丢，只是中间值不逐个处理。
 *
 * 用法：const resize = createResizeCoalescer(() => { ... })
 *       new ResizeObserver(resize.schedule)；卸载时 resize.cancel()。
 * 没有 rAF 的环境（单测/SSR）退回同步执行，不吞回调。
 */

/** 与 window.requestAnimationFrame 同形，便于测试注入。 */
export type FrameRequest = (callback: () => void) => number
/** 与 window.cancelAnimationFrame 同形。 */
export type FrameCancel = (handle: number) => void

export interface ResizeCoalescer {
  /** RO 回调入口：已排帧时只记一笔，不重复排。 */
  schedule: () => void
  /** 取消已排的帧（卸载/解绑时调用，之后 schedule 仍可重新排）。 */
  cancel: () => void
  /** 是否已排着一帧没跑。 */
  readonly pending: boolean
}

export function createResizeCoalescer(
  run: () => void,
  options?: { request?: FrameRequest; cancel?: FrameCancel },
): ResizeCoalescer {
  const request: FrameRequest | null =
    options?.request ?? (typeof requestAnimationFrame === 'function' ? (cb) => requestAnimationFrame(cb) : null)
  const cancelFrame: FrameCancel =
    options?.cancel ??
    ((handle) => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
    })
  let handle = 0
  return {
    schedule() {
      if (!request) {
        run()
        return
      }
      if (handle) return
      handle = request(() => {
        handle = 0
        run()
      })
    },
    cancel() {
      if (handle) cancelFrame(handle)
      handle = 0
    },
    get pending() {
      return handle !== 0
    },
  }
}
