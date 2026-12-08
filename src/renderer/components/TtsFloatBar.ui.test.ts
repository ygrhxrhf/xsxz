// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TtsFloatBar from './TtsFloatBar.vue'
import { ttsBridge, type TtsBridgeCommands } from '../pages/ttsBridge'

class ResizeObserverStub { observe() {}; unobserve() {}; disconnect() {} }
Object.defineProperty(window, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
  configurable: true,
})

afterEach(() => { document.body.innerHTML = ''; ttsBridge.reset() })

function mount(open = vi.fn()) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(TtsFloatBar, { onOpen: open })
  app.mount(host)
  return { app, open }
}

describe('听书浮动控制条', () => {
  it('显示书名与章节，播放态决定按钮文案', async () => {
    ttsBridge.publish({ active: true, bookTitle: '验收书', chapterTitle: '第二章', playing: true })
    const { app } = mount()
    await nextTick()
    expect(document.body.textContent).toContain('验收书')
    expect(document.body.textContent).toContain('第二章')
    expect(document.querySelector('[aria-label="暂停朗读"]')).not.toBeNull()
    ttsBridge.publish({ playing: false, paused: true })
    await nextTick()
    expect(document.querySelector('[aria-label="继续朗读"]')).not.toBeNull()
    app.unmount()
  })

  it('四个按钮与标题都走同一个桥', async () => {
    const own: TtsBridgeCommands = { toggle: vi.fn(), next: vi.fn(), previous: vi.fn(), stop: vi.fn() }
    ttsBridge.register(own)
    ttsBridge.publish({ active: true, bookTitle: '验收书', chapterTitle: '第二章', playing: true })
    const { app, open } = mount()
    await nextTick()
    document.querySelector<HTMLButtonElement>('[aria-label="上一段"]')?.click()
    document.querySelector<HTMLButtonElement>('[aria-label="暂停朗读"]')?.click()
    document.querySelector<HTMLButtonElement>('[aria-label="下一段"]')?.click()
    document.querySelector<HTMLButtonElement>('[aria-label="停止朗读"]')?.click()
    document.querySelector<HTMLButtonElement>('.tts-bar-title')?.click()
    expect(own.previous).toHaveBeenCalledTimes(1)
    expect(own.toggle).toHaveBeenCalledTimes(1)
    expect(own.next).toHaveBeenCalledTimes(1)
    expect(own.stop).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)
    app.unmount()
  })
})
