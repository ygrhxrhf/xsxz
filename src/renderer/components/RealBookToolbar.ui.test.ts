// @vitest-environment jsdom
import { createApp, h, nextTick, reactive } from 'vue'
import { describe, expect, it } from 'vitest'
import RealBookToolbar from './RealBookToolbar.vue'

describe('真实书籍工具坞', () => {
  it('常显中文入口并把导航、功能与阅读状态分开', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const actions: string[] = []
    const state = reactive({ chapterTitle: '很长的章节标题', page: 11, pageCount: 260, percent: 23, active: null as string | null, listening: false, paused: false })
    const app = createApp({ render: () => h(RealBookToolbar, { ...state, onAction: (action: string) => actions.push(action) }) })
    app.mount(host)
    expect(host.querySelector('.rb-navigation')?.textContent).toContain('第 12 / 260 页')
    expect(host.querySelector('.rb-progress-entry')?.textContent).toContain('进度 23%')
    expect([...host.querySelectorAll('.rb-tool')].map((button) => button.textContent?.trim()))
      .toEqual(['目录', '搜索', '标记', '听书', 'AI 助手', '外观', '视角', '更多'])
    for (const button of host.querySelectorAll<HTMLButtonElement>('.rb-tool')) button.click()
    expect(actions).toEqual(['catalog', 'search', 'marks', 'tts', 'ai', 'font', 'view', 'more'])
    state.active = 'font'
    state.listening = true
    await nextTick()
    expect(host.querySelector('[aria-label="外观"]')?.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('[aria-label="视角"]')?.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[aria-label="播放中"]')).not.toBeNull()
    state.paused = true
    await nextTick()
    expect(host.querySelector('[aria-label="已暂停"]')).not.toBeNull()
    host.querySelector<HTMLButtonElement>('[aria-label="收起工具栏"]')?.click()
    expect(actions.at(-1)).toBe('collapse')
    app.unmount()
    host.remove()
  })
})
