/**
 * 全局媒体键 → 听书命令。主进程只负责把键按下这件事转成动作，播不播、往哪走由阅读页决定：
 * 没有书在播时这些键不该有任何效果。
 */
export type TtsMediaKeyAction = 'playPause' | 'next' | 'previous'

export function isTtsMediaKeyAction(value: unknown): value is TtsMediaKeyAction {
  return value === 'playPause' || value === 'next' || value === 'previous'
}
