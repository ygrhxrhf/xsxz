import { describe, expect, it, vi } from 'vitest'
import { isTtsMediaKeyAction } from '../shared/ttsMediaKey'

const registered = new Map<string, () => void>()

vi.mock('electron', () => ({
  globalShortcut: {
    register: (accelerator: string, handler: () => void) => { registered.set(accelerator, handler); return true },
    unregister: (accelerator: string) => { registered.delete(accelerator) },
  },
}))

const { disableTtsMediaKeys, enableTtsMediaKeys } = await import('./mediaKeys')

describe('听书媒体键', () => {
  it('开始听书时占住三个键，并把它们翻成播放命令', () => {
    const send = vi.fn()
    registered.clear()
    enableTtsMediaKeys(send)
    expect([...registered.keys()].sort()).toEqual(['MediaNextTrack', 'MediaPlayPause', 'MediaPreviousTrack'])
    registered.get('MediaPlayPause')?.()
    registered.get('MediaNextTrack')?.()
    registered.get('MediaPreviousTrack')?.()
    expect(send.mock.calls.map(([action]) => action)).toEqual(['playPause', 'next', 'previous'])
  })

  it('停播时把键还给系统，别的播放器能重新收到', () => {
    enableTtsMediaKeys(vi.fn())
    disableTtsMediaKeys()
    expect(registered.size).toBe(0)
  })

  it('只认三种动作名', () => {
    expect(isTtsMediaKeyAction('playPause')).toBe(true)
    expect(isTtsMediaKeyAction('next')).toBe(true)
    expect(isTtsMediaKeyAction('previous')).toBe(true)
    expect(isTtsMediaKeyAction('seek')).toBe(false)
    expect(isTtsMediaKeyAction(undefined)).toBe(false)
  })
})
