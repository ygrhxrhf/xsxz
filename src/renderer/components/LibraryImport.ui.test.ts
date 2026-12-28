// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NMessageProvider } from 'naive-ui'
import LibraryImport from './LibraryImport.vue'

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

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

function installApi() {
  const api = {
    dialog: { openFile: vi.fn() },
    library: { import: vi.fn() },
  }
  Object.defineProperty(window, 'api', { configurable: true, value: api })
  return api
}

function mount() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const onRefresh = vi.fn()
  const onOpen = vi.fn()
  const app = createApp({
    render: () =>
      h(NMessageProvider, null, {
        default: () => h(LibraryImport, { onRefresh, onOpen }),
      }),
  })
  app.mount(host)
  return { app, onRefresh, onOpen }
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === text)
}

function clickButton(text: string): void {
  const button = buttonByText(text)
  expect(button, `找不到按钮「${text}」`).toBeTruthy()
  button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

function clickFile(name: string): void {
  const button = [...document.querySelectorAll('.file button')].find((item) => item.textContent?.includes(name))
  expect(button, `找不到文件「${name}」`).toBeTruthy()
  ;(button as HTMLButtonElement).dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('LibraryImport（批量导入与预览）', () => {
  it('previews the picked file, then imports it and opens the reader', async () => {
    const api = installApi()
    api.dialog.openFile.mockResolvedValue({ filePaths: ['/books/一.txt'], message: '' })
    api.library.import.mockImplementation(async (_path: string, options?: { previewOnly?: boolean }) =>
      options?.previewOnly
        ? {
            ok: true,
            bookId: 'book1',
            preview: { title: '一', encoding: 'utf-8', count: 2, titles: ['第一章', '第二章'], sample: '正文样本' },
          }
        : { ok: true, bookId: 'book1' },
    )
    const { app, onRefresh, onOpen } = mount()

    clickButton('导入 txt / epub')
    await flush()

    expect(api.dialog.openFile).toHaveBeenCalledWith('books')
    expect(api.library.import).toHaveBeenCalledWith('/books/一.txt', {
      expectedId: undefined,
      previewOnly: true,
    })
    const text = document.body.textContent ?? ''
    expect(text).toContain('一.txt')
    expect(text).toContain('共 2 章')
    expect(text).toContain('第一章')
    expect(text).toContain('正文样本')

    clickButton('导入所选 1 本')
    await flush()

    expect(api.library.import).toHaveBeenLastCalledWith('/books/一.txt', { expectedId: 'book1', skipAi: false })
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith('book1')
    app.unmount()
  })

  it('keeps a file already in the library out of the batch', async () => {
    const api = installApi()
    api.dialog.openFile.mockResolvedValue({ filePaths: ['/books/新.txt', '/books/旧.txt'], message: '' })
    api.library.import.mockImplementation(async (path: string, options?: { previewOnly?: boolean }) => {
      if (path.endsWith('旧.txt')) return { ok: true, bookId: 'old', existing: true }
      if (options?.previewOnly) {
        return {
          ok: true,
          bookId: 'new',
          preview: { title: '新', encoding: 'gb18030', count: 1, titles: ['全本'], sample: '样本' },
        }
      }
      return { ok: true, bookId: 'new' }
    })
    const { app, onRefresh, onOpen } = mount()

    clickButton('导入 txt / epub')
    await flush()
    clickFile('旧.txt')
    await flush()

    expect(document.body.textContent).toContain('已在书库')
    expect(buttonByText('导入所选 1 本')).toBeTruthy()

    clickButton('导入所选 1 本')
    await flush()

    const realImports = api.library.import.mock.calls.filter(([, options]) => !options?.previewOnly)
    expect(realImports).toEqual([['/books/新.txt', { expectedId: 'new', skipAi: true }]])
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
    app.unmount()
  })

  it('shows the preview error and does not import a file that cannot be read', async () => {
    const api = installApi()
    api.dialog.openFile.mockResolvedValue({ filePaths: ['/books/空.txt'], message: '' })
    api.library.import.mockResolvedValue({ ok: false, message: 'TXT 文件没有正文' })
    const { app } = mount()

    clickButton('导入 txt / epub')
    await flush()

    expect(document.body.textContent).toContain('TXT 文件没有正文')
    clickButton('导入所选 1 本')
    await flush()

    // 预览失败后仍允许用户重试，但这次导入同样失败；错误逐个文件显示，不弹成功。
    expect(document.body.textContent).toContain('TXT 文件没有正文')
    expect(api.library.import).toHaveBeenCalledTimes(2)
    app.unmount()
  })
})
