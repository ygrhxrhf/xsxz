import { globalShortcut } from 'electron'
import type { TtsMediaKeyAction } from '../shared/ttsMediaKey'

/**
 * 键盘上的三个媒体键。Electron 的 accelerator 名在 Windows / macOS 通用，
 * Linux 桌面不一定有这些键，注册失败按「没有媒体键」处理，不影响应用其余部分。
 */
const MEDIA_KEYS: ReadonlyArray<readonly [string, TtsMediaKeyAction]> = [
  ['MediaPlayPause', 'playPause'],
  ['MediaNextTrack', 'next'],
  ['MediaPreviousTrack', 'previous'],
]

export function registerTtsMediaKeys(send: (action: TtsMediaKeyAction) => void): void {
  for (const [accelerator, action] of MEDIA_KEYS) {
    try {
      globalShortcut.register(accelerator, () => send(action))
    } catch {
      // 被别的程序占着或平台不支持：听书仍可用鼠标操作
    }
  }
}

export function unregisterTtsMediaKeys(): void {
  for (const [accelerator] of MEDIA_KEYS) {
    try {
      globalShortcut.unregister(accelerator)
    } catch {
      // 没注册成功过的键，注销时也会抛
    }
  }
}
