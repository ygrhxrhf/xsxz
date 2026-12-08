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

/**
 * 只在真在听书时才占住系统媒体键：开个浏览器就把别人音乐播放器的媒体键吃掉，
 * 是比「暂停时释放」更严重的打扰。暂停仍算在听，所以由渲染层按「在播或暂停」发开关。
 */
export function enableTtsMediaKeys(send: (action: TtsMediaKeyAction) => void): void {
  for (const [accelerator, action] of MEDIA_KEYS) {
    try {
      globalShortcut.register(accelerator, () => send(action))
    } catch {
      // 被别的程序占着或平台不支持：听书仍可用鼠标操作
    }
  }
}

export function disableTtsMediaKeys(): void {
  for (const [accelerator] of MEDIA_KEYS) {
    try {
      globalShortcut.unregister(accelerator)
    } catch {
      // 没注册成功过的键，注销时也会抛
    }
  }
}
