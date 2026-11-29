/**
 * 真实书籍 WebGL 场景的出帧泵：按需唤醒，静止就停。
 *
 * 场景以前每帧无脑 requestAnimationFrame：书合着、页翻完了、手上也没动作，
 * 它照样每帧 updateCamera + renderer.render，渲染进程常年挂着一个核空转，
 * 顺着 v-show 常驻的 Reader 一直转到后台去。这里把「什么时候该出帧」收进一个
 * 可单测的小泵：
 *
 * - `wake()`：状态变了，画一帧。可见时才排帧，不可见时只记一笔，等 `setActive(true)` 补。
 * - 每帧画完由 `shouldContinue()` 决定要不要接着排；书体和缓动都停了就彻底停帧，
 *   不再有永久 rAF。
 * - `setActive(false)` 立刻取消已排的帧并拒绝新帧（切出阅读页/切到别的页签），
 *   `setActive(true)` 恢复出帧。
 *
 * rAF 句柄、dt 夹取、帧内重入 wake 都在这里处理，场景只负责画。
 */

/** 与 window.requestAnimationFrame 同形，便于测试注入。 */
export type FrameRequest = (callback: (now: number) => void) => number
/** 与 window.cancelAnimationFrame 同形。 */
export type FrameCancel = (handle: number) => void

export interface FramePumpOptions {
  /** 一帧的工作；dt 是距上一帧的秒数，已夹在 0…maxDt。 */
  onFrame: (dt: number) => void
  /** 这一帧画完之后还需要继续出帧吗（书在飞、弹簧没停、还有脏状态）。 */
  shouldContinue: () => boolean
  /** 注入用；缺省走 window.requestAnimationFrame，环境没有 rAF 时排帧变成空操作。 */
  request?: FrameRequest
  cancel?: FrameCancel
  /** 注入用：缺省 performance.now()。 */
  now?: () => number
  /** 单帧最大 dt（秒）：从休眠唤醒时不让一帧吃掉一大段时间。 */
  maxDt?: number
}

const defaultRequest: FrameRequest = (callback) => {
  if (typeof requestAnimationFrame !== 'function') return 0
  return requestAnimationFrame(callback)
}

const defaultCancel: FrameCancel = (handle) => {
  if (typeof cancelAnimationFrame !== 'function') return
  cancelAnimationFrame(handle)
}

const defaultNow = (): number => (typeof performance !== 'undefined' ? performance.now() : 0)

export class RealBookFramePump {
  private readonly onFrame: (dt: number) => void
  private readonly shouldContinue: () => boolean
  private readonly request: FrameRequest
  private readonly cancel: FrameCancel
  private readonly now: () => number
  private readonly maxDt: number

  private handle = 0
  private last = 0
  private activeState = true
  private disposed = false

  constructor(options: FramePumpOptions) {
    this.onFrame = options.onFrame
    this.shouldContinue = options.shouldContinue
    this.request = options.request ?? defaultRequest
    this.cancel = options.cancel ?? defaultCancel
    this.now = options.now ?? defaultNow
    this.maxDt = options.maxDt ?? 0.05
  }

  /** 是否处于可见（可出帧）状态。 */
  get active(): boolean {
    return this.activeState
  }

  /** 是否已经排着一帧没跑。 */
  get running(): boolean {
    return this.handle !== 0
  }

  /**
   * 状态变了：画一帧。
   *
   * 已经排着帧时什么都不做（帧内重入也安全）；不可见时只留待 `setActive(true)` 补上。
   */
  wake(): void {
    if (this.disposed || !this.activeState || this.handle) return
    this.schedule()
  }

  /** 切出/切回页面：false 立刻停帧且不再排新帧，true 恢复出帧。 */
  setActive(active: boolean): void {
    if (this.disposed || active === this.activeState) return
    this.activeState = active
    // 醒来时 dt 从零算：休眠期间的时间不该一帧补上。
    this.last = 0
    if (!active) {
      if (this.handle) {
        this.cancel(this.handle)
        this.handle = 0
      }
      return
    }
    this.schedule()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.activeState = false
    if (this.handle) {
      this.cancel(this.handle)
      this.handle = 0
    }
  }

  private schedule(): void {
    if (this.disposed || !this.activeState || this.handle) return
    this.handle = this.request(this.frame)
  }

  private readonly frame = (now: number): void => {
    this.handle = 0
    if (this.disposed) return
    if (!this.activeState) {
      // 排帧之后才被切出去：这一帧直接丢掉，唤醒时重排。
      this.last = 0
      return
    }
    const dt = this.last ? Math.min(this.maxDt, Math.max(0, (now - this.last) / 1000)) : 1 / 60
    this.last = now
    this.onFrame(dt)
    // onFrame 里可能又 wake（换页、贴图到货…）：schedule 对已排的帧幂等，这里不会排两次。
    if (this.shouldContinue()) this.schedule()
  }
}
