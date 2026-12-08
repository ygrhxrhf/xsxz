import { reactive, readonly } from 'vue'

/**
 * 听书浮层与阅读页之间的桥：阅读页持有真正的播放器，这里只放「给别人看的最小状态」
 * 和「别人能触发的几条命令」。离开阅读页后阅读页实例还在（KeepAlive），
 * 所以命令直接转给它的同一套 start/pause/next，不需要第二份播放状态。
 */
export interface TtsBridgeState {
  /** 有书在播或暂停中；改到别的页面才显示浮层。 */
  active: boolean
  bookTitle: string
  chapterTitle: string
  playing: boolean
  paused: boolean
  error: string
}

export interface TtsBridgeCommands {
  toggle: () => void
  next: () => void
  previous: () => void
  stop: () => void
}

const state = reactive<TtsBridgeState>({
  active: false,
  bookTitle: '',
  chapterTitle: '',
  playing: false,
  paused: false,
  error: '',
})

let commands: TtsBridgeCommands | null = null

export const ttsBridge = {
  state: readonly(state),
  publish(patch: Partial<TtsBridgeState>): void {
    Object.assign(state, patch)
  },
  /** 阅读页卸载时调用：状态收掉，免得浮层停在最后一次的假播放上。 */
  reset(): void {
    Object.assign(state, { active: false, bookTitle: '', chapterTitle: '', playing: false, paused: false, error: '' })
    commands = null
  },
  register(next: TtsBridgeCommands): void {
    commands = next
  },
  unregister(next: TtsBridgeCommands): void {
    // 只在仍是自己注册的那份时才清，避免后挂的页面被前一个页面的卸载清掉。
    if (commands === next) commands = null
  },
  toggle(): void {
    commands?.toggle()
  },
  next(): void {
    commands?.next()
  },
  previous(): void {
    commands?.previous()
  },
  stop(): void {
    commands?.stop()
  },
}
