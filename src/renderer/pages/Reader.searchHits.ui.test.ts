// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { NMessageProvider } from 'naive-ui'
import Reader from './Reader.vue'
import type { BookSearchHit } from '@shared/types'

/**
 * 命中导航（P2）的模板接线是 typecheck 看不出来的：搜索后浮层出现、
 * 计数正确、步进在章内移动且跨章换章。真挂载一次钉住。
 */
class ResizeObserverStub { observe() {}; unobserve() {}; disconnect() {} }
Object.defineProperty(window, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
  configurable: true,
})
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true })

afterEach(() => { document.body.innerHTML = '' })

const CHAPTER_BODIES: Record<string, string> = {
  c1: '第一段甲。\n\n第二段乙甲。\n\n第三段。',
  c2: '第四章甲。\n\n第五章。',
}

function hitsForQuery(): BookSearchHit[] {
  const build = (id: string, index: number, title: string): BookSearchHit | null => {
    const body = CHAPTER_BODIES[id]!
    const count = (body.match(/甲/g) ?? []).length
    if (!count) return null
    return { chapterId: id, chapterIndex: index, chapterTitle: title, count, excerpt: '…甲…', paraIndex: 0 }
  }
  return [build('c1', 1, '第一章'), build('c2', 2, '第二章')].filter((h): h is BookSearchHit => h !== null)
}

function installReaderApi() {
  const chapters = [
    { id: 'c1', index: 1, title: '第一章', file: '0001.json', status: 'ready' as const },
    { id: 'c2', index: 2, title: '第二章', file: '0002.json', status: 'ready' as const },
  ]
  const book = {
    id: 'book-1', title: '搜索书', author: '', tags: [] as string[], importType: 'txt' as const,
    createdAt: '', updatedAt: '', status: 'ready' as const, chapters, progress: null,
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      library: {
        get: async () => ({ book }),
        readChapter: async (_bookId: string, chapterId: string) => ({
          chapter: { title: chapters.find((c) => c.id === chapterId)!.title, body: CHAPTER_BODIES[chapterId]!, status: 'ready' },
        }),
        setProgress: async () => ({ ok: true }),
        searchInBook: async () => ({ ok: true, hits: hitsForQuery() }),
      },
      settings: {
        get: async () => ({
          reader: {
            fontSize: 18, lineHeight: 1.8, theme: 'paper', fontFamily: 'serif', contentWidth: 'medium',
            paragraphSpacing: 'normal', paragraphIndent: true, focusMode: 'off', readingMode: 'scroll',
            bookView: 'classic', handwritingFont: 'none',
          },
          tts: { rate: 1, autoNextChapter: true }, baseUrl: '',
        }),
        set: async () => ({}),
      },
      annotations: {
        list: async () => ({ ok: true, items: [] }),
        add: async () => ({ ok: false, message: '测试桩：不新增' }),
        update: async () => ({ ok: true, item: null }),
        remove: async () => ({ ok: true }),
      },
      download: { onProgress: () => () => {} },
      ai: {
        onChunk: () => () => {}, onStage: () => () => {}, onExternalSources: () => () => {}, onBudget: () => () => {}, onDone: () => () => {},
        getMaterialCoverage: async () => ({ ok: true, coverage: null }),
        getUsage: async () => ({ ok: true, usage: { calls: 0 } }),
        chapterFinished: async () => ({ ok: false, message: '测试桩：不追剧' }),
      },
    },
  })
}

async function mountReader() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(NMessageProvider, null, { default: () => h(Reader, { bookId: 'book-1' }) }) })
  app.mount(host)
  await nextTick(); await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
  return app
}

/** 打开搜索抽屉，把查询词敲进去并按搜索，等浮层出现。 */
async function runQuery(query: string) {
  document.querySelector<HTMLElement>('[title="搜索"]')?.click()
  await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
  const input = document.querySelector<HTMLInputElement>('.n-drawer input')
  expect(input, '搜索抽屉应有输入框').toBeTruthy()
  input!.value = query
  input!.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  const searchButton = [...document.querySelectorAll<HTMLButtonElement>('.n-drawer button')].find((b) => (b.textContent ?? '').includes('搜索'))
  expect(searchButton, '搜索抽屉应有搜索按钮').toBeTruthy()
  searchButton!.click()
  for (let i = 0; i < 40; i++) {
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 20))
    if (document.querySelector('.search-nav-bar')) break
  }
}

const navLabel = () => document.querySelector('.search-nav-bar .search-nav-label')?.textContent ?? ''

describe('Reader 命中导航（模板 ↔ readerSearchHits 接线）', () => {
  it('搜索后自动落到第一处，浮层显示全书与本章计数', async () => {
    installReaderApi()
    const app = await mountReader()
    await runQuery('甲')
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(document.querySelector('.search-nav-bar'), '命中浮层应出现').toBeTruthy()
    expect(navLabel()).toContain('第 1 / 3 处')
    expect(navLabel()).toContain('本章第 1 处')
    app.unmount()
  })

  it('章内步进推进计数，跨章自动换章', async () => {
    installReaderApi()
    const app = await mountReader()
    await runQuery('甲')
    const next = document.querySelector<HTMLButtonElement>('[aria-label="下一处命中"]')
    next!.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(navLabel()).toContain('第 2 / 3 处')
    expect(navLabel()).toContain('本章第 2 处')
    // 再下一处：第一章只有两处，跨到第二章
    next!.click()
    for (let i = 0; i < 20; i++) {
      await nextTick(); await new Promise((resolve) => setTimeout(resolve, 20))
      if ((navLabel() ?? '').includes('第 3 / 3 处')) break
    }
    expect(navLabel()).toContain('第 3 / 3 处')
    expect(navLabel()).toContain('本章第 1 处')
    app.unmount()
  })

  it('上一处按钮反向步进，回到第一章', async () => {
    installReaderApi()
    const app = await mountReader()
    await runQuery('甲')
    // 直接跳到最后一处：两次下一处
    const next = document.querySelector<HTMLButtonElement>('[aria-label="下一处命中"]')
    next!.click(); await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    next!.click()
    for (let i = 0; i < 20; i++) {
      await nextTick(); await new Promise((resolve) => setTimeout(resolve, 20))
      if ((navLabel() ?? '').includes('第 3 / 3 处')) break
    }
    const prev = document.querySelector<HTMLButtonElement>('[aria-label="上一处命中"]')
    prev!.click()
    for (let i = 0; i < 20; i++) {
      await nextTick(); await new Promise((resolve) => setTimeout(resolve, 20))
      if ((navLabel() ?? '').includes('第 2 / 3 处')) break
    }
    expect(navLabel()).toContain('第 2 / 3 处')
    app.unmount()
  })

  it('关掉抽屉导航仍在：浮层接管计数，Esc 再按一次才收掉', async () => {
    installReaderApi()
    const app = await mountReader()
    await runQuery('甲')
    // 关闭抽屉（Esc 第一层）；naive-ui 有离场动画，jsdom 里等它走完
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    for (let i = 0; i < 20; i++) {
      await nextTick(); await new Promise((resolve) => setTimeout(resolve, 20))
      if (!document.querySelector('.n-drawer')) break
    }
    expect(document.querySelector('.n-drawer'), '搜索抽屉应已关闭').toBeNull()
    expect(document.querySelector('.search-nav-bar'), '浮层应仍在').toBeTruthy()
    expect(navLabel()).toContain('第 1 / 3 处')
    // 浮层上的下一处按钮可用
    document.querySelector<HTMLButtonElement>('[aria-label="下一处命中"]')!.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(navLabel()).toContain('第 2 / 3 处')
    // Esc 第二层：收掉导航
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(document.querySelector('.search-nav-bar')).toBeNull()
    app.unmount()
  })
})
