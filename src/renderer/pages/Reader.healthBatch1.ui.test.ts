// @vitest-environment jsdom
import { createApp, h, nextTick, reactive } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { NMessageProvider } from 'naive-ui'
import Reader from './Reader.vue'
import type { BookSearchHit } from '@shared/types'

/**
 * 体检第一批 Reader 面：失活键盘门控与全书搜索竞态。
 * 两本书共用同一套章节 id（c0001/c0002）——迟到结果串书正是靠同名 id 发生的，
 * 夹具必须复刻这个形状，断言才有意义。
 */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(window, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  value: () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }),
  configurable: true,
})
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true })

afterEach(() => {
  document.body.innerHTML = ''
})

const BODIES: Record<string, Record<string, string>> = {
  'book-1': {
    c0001: '甲书第一章正文，关键词在这里。\n\n甲书第一章第二段。',
    c0002: '甲书第二章正文。\n\n甲书第二章第二段。',
  },
  'book-2': {
    c0001: '乙书第一章正文。\n\n乙书第一章第二段。',
    c0002: '乙书第二章正文，关键词也在这里。\n\n乙书第二章第二段。',
  },
}

interface SearchCall {
  bookId: string
  query: string
  resolve: (hits: BookSearchHit[]) => void
}

function installReaderApi() {
  const chaptersOf = (bookId: string) => [
    {
      id: 'c0001',
      index: 1,
      title: bookId === 'book-1' ? '甲一' : '乙一',
      file: '0001.json',
      status: 'ready' as const,
    },
    {
      id: 'c0002',
      index: 2,
      title: bookId === 'book-1' ? '甲二' : '乙二',
      file: '0002.json',
      status: 'ready' as const,
    },
  ]
  const searchCalls: SearchCall[] = []
  const readChapterCalls: Array<[string, string]> = []
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      library: {
        get: async (bookId: string) => ({
          book: {
            id: bookId,
            title: bookId === 'book-1' ? '甲书' : '乙书',
            author: '',
            tags: [] as string[],
            importType: 'txt' as const,
            createdAt: '',
            updatedAt: '',
            status: 'ready' as const,
            chapters: chaptersOf(bookId),
            progress: null,
          },
        }),
        readChapter: async (bookId: string, chapterId: string) => {
          readChapterCalls.push([bookId, chapterId])
          return {
            chapter: {
              title: chaptersOf(bookId).find((c) => c.id === chapterId)!.title,
              body: BODIES[bookId]![chapterId]!,
              status: 'ready',
            },
          }
        },
        setProgress: async () => ({ ok: true }),
        // 搜索结果由用例手动放行，专门制造「迟到」。
        searchInBook: (bookId: string, query: string) =>
          new Promise((resolve) => {
            searchCalls.push({ bookId, query, resolve: (hits) => resolve({ ok: true, hits }) })
          }),
      },
      settings: {
        get: async () => ({
          reader: {
            fontSize: 18,
            lineHeight: 1.8,
            theme: 'paper',
            fontFamily: 'serif',
            contentWidth: 'medium',
            paragraphSpacing: 'normal',
            paragraphIndent: true,
            focusMode: 'off',
            readingMode: 'scroll',
            bookView: 'classic',
            handwritingFont: 'none',
          },
          tts: { rate: 1, autoNextChapter: true },
          baseUrl: '',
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
        onChunk: () => () => {},
        onStage: () => () => {},
        onExternalSources: () => () => {},
        onBudget: () => () => {},
        onDone: () => () => {},
        getMaterialCoverage: async () => ({ ok: true, coverage: null }),
        getUsage: async () => ({ ok: true, usage: { calls: 0 } }),
        chapterFinished: async () => ({ ok: false, message: '测试桩：不追剧' }),
      },
    },
  })
  return { searchCalls, readChapterCalls }
}

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

async function waitFor(predicate: () => boolean, label: string) {
  for (let i = 0; i < 60; i++) {
    if (predicate()) return
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`等待超时：${label}`)
}

function mountReader() {
  const state = reactive({ bookId: 'book-1', active: true })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({
    render: () =>
      h(NMessageProvider, null, { default: () => h(Reader, { bookId: state.bookId, active: state.active }) }),
  })
  app.mount(host)
  return { app, state }
}

const bodyText = () => document.body.textContent ?? ''

function pressKey(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  window.dispatchEvent(event)
  return event
}

describe('Reader 失活键盘门控（P1-8）', () => {
  it('失活时方向键不换章、Ctrl+F 不抢、Esc 不吞；激活后恢复', async () => {
    installReaderApi()
    const { app, state } = mountReader()
    await waitFor(() => bodyText().includes('甲书第一章正文'), '甲书第一章打开')

    // 切到别的页签：Reader 常驻但失活。
    state.active = false
    await settle()
    pressKey({ key: 'ArrowRight' })
    await settle()
    expect(bodyText(), '失活方向键不得后台换章').toContain('甲书第一章正文')
    expect(bodyText()).not.toContain('甲书第二章正文')

    const findEvent = pressKey({ key: 'f', ctrlKey: true })
    await settle()
    expect(findEvent.defaultPrevented, '失活 Ctrl+F 不得被抢').toBe(false)
    expect(document.querySelector('.n-drawer'), '失活 Ctrl+F 不得打开搜索抽屉').toBeNull()

    // 激活后 Ctrl+F 正常打开搜索抽屉；再失活，Esc 不得被捕获处理吞掉。
    state.active = true
    await settle()
    pressKey({ key: 'f', ctrlKey: true })
    await waitFor(() => Boolean(document.querySelector('.n-drawer input')), '搜索抽屉打开')
    state.active = false
    await settle()
    const escEvent = pressKey({ key: 'Escape' })
    await settle()
    expect(escEvent.defaultPrevented, '失活 Esc 不得被吞').toBe(false)
    expect(document.querySelector('.n-drawer'), '失活 Esc 不得关掉抽屉').toBeTruthy()

    // 回到本页：Esc 关抽屉，方向键恢复换章。
    state.active = true
    await settle()
    pressKey({ key: 'Escape' })
    await waitFor(() => !document.querySelector('.n-drawer'), '激活 Esc 关闭抽屉')
    pressKey({ key: 'ArrowRight' })
    await waitFor(() => bodyText().includes('甲书第二章正文'), '激活方向键换章')
    app.unmount()
  })
})

describe('Reader 全书搜索竞态', () => {
  it('旧书迟到结果不赋值、不跳到新书同名章；新书搜索仍可正常跳转', async () => {
    const { searchCalls } = installReaderApi()
    const { app, state } = mountReader()
    await waitFor(() => bodyText().includes('甲书第一章正文'), '甲书第一章打开')

    // 在甲书发起搜索，结果先不回来。
    pressKey({ key: 'f', ctrlKey: true })
    await waitFor(() => Boolean(document.querySelector('.n-drawer input')), '搜索抽屉打开')
    const input = document.querySelector<HTMLInputElement>('.n-drawer input')!
    input.value = '关键词'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const clickSearch = () => {
      const button = [...document.querySelectorAll<HTMLButtonElement>('.n-drawer button')].find((b) =>
        (b.textContent ?? '').includes('搜索'),
      )
      expect(button, '搜索抽屉应有搜索按钮').toBeTruthy()
      button!.click()
    }
    clickSearch()
    await settle()
    expect(searchCalls.map((call) => call.bookId)).toEqual(['book-1'])

    // 搜索回来之前换到乙书（章节 id 与甲书同名），再放行甲书的迟到结果。
    state.bookId = 'book-2'
    await waitFor(() => bodyText().includes('乙书第一章正文'), '乙书第一章打开')
    searchCalls[0]!.resolve([
      {
        chapterId: 'c0002',
        chapterIndex: 2,
        chapterTitle: '甲二',
        count: 1,
        excerpt: '甲书命中摘录',
        paraIndex: 0,
      },
    ])
    await settle(10)
    expect(bodyText(), '迟到结果不得把读者拽到乙书同名章').toContain('乙书第一章正文')
    expect(bodyText()).not.toContain('乙书第二章正文')
    expect(bodyText(), '迟到结果不得赋值进命中列表').not.toContain('甲书命中摘录')
    expect(document.querySelector('.search-nav-bar'), '迟到结果不得建立命中导航').toBeNull()

    // 在乙书重新搜索：结果正常赋值并跳到乙书第二章。
    clickSearch()
    await settle()
    expect(searchCalls.map((call) => call.bookId)).toEqual(['book-1', 'book-2'])
    searchCalls[1]!.resolve([
      {
        chapterId: 'c0002',
        chapterIndex: 2,
        chapterTitle: '乙二',
        count: 1,
        excerpt: '乙书命中摘录',
        paraIndex: 0,
      },
    ])
    await waitFor(() => bodyText().includes('乙书第二章正文'), '乙书搜索跳到命中章')
    expect(bodyText()).toContain('乙书命中摘录')
    app.unmount()
  })
})
