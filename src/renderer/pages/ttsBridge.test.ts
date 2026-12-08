import { describe, expect, it, vi } from 'vitest'
import { ttsBridge, type TtsBridgeCommands } from './ttsBridge'

function commands(): TtsBridgeCommands {
  return { toggle: vi.fn(), next: vi.fn(), previous: vi.fn(), stop: vi.fn() }
}

describe('听书桥', () => {
  it('把状态发布给浮层，reset 收干净', () => {
    ttsBridge.publish({ active: true, bookTitle: '验收书', chapterTitle: '第二章', playing: true })
    expect(ttsBridge.state.active).toBe(true)
    expect(ttsBridge.state.bookTitle).toBe('验收书')
    ttsBridge.reset()
    expect(ttsBridge.state.active).toBe(false)
    expect(ttsBridge.state.bookTitle).toBe('')
    expect(ttsBridge.state.chapterTitle).toBe('')
  })

  it('命令只转给已注册的阅读页', () => {
    const own = commands()
    ttsBridge.register(own)
    ttsBridge.toggle()
    ttsBridge.next()
    ttsBridge.previous()
    ttsBridge.stop()
    expect(own.toggle).toHaveBeenCalledTimes(1)
    expect(own.next).toHaveBeenCalledTimes(1)
    expect(own.previous).toHaveBeenCalledTimes(1)
    expect(own.stop).toHaveBeenCalledTimes(1)
  })

  it('没有注册时按键无事发生，旧页面卸载不会摘掉新页面的命令', () => {
    ttsBridge.reset()
    expect(() => ttsBridge.toggle()).not.toThrow()
    const older = commands()
    const newer = commands()
    ttsBridge.register(older)
    ttsBridge.register(newer)
    ttsBridge.unregister(older)
    ttsBridge.toggle()
    expect(newer.toggle).toHaveBeenCalledTimes(1)
    ttsBridge.reset()
  })
})
