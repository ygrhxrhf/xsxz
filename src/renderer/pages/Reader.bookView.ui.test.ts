// @vitest-environment jsdom
import { createApp, h, KeepAlive, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NMessageProvider } from 'naive-ui'
import Reader from './Reader.vue'

/**
 * 「经典模式 / 真实书籍」切换只改偏好，模板断言看不到 aria 状态与保存时序，
 * 所以这里真挂载一次：默认值、切换后的选中态、提示文案与 settings.set 落盘都要被钉住。
 */
class ResizeObserverStub { observe() {}; unobserve() {}; disconnect() {} }
Object.defineProperty(window, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
  configurable: true,
})
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true })
// jsdom 的 Range 没有几何信息，选区工具条定位需要 getBoundingClientRect
Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
  value: () => ({ top: 120, left: 40, bottom: 140, right: 200, width: 160, height: 20, x: 40, y: 120 }),
  configurable: true,
})

afterEach(() => {
  // 选区是全局的：残留的选区会让后续用例的「点纸面翻页」全部失灵（选字时本就不该翻页）。
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

/** 够长的正文：分页要能排出第二页，翻页才有得可翻。 */
const LONG_BODY = Array.from({ length: 60 }, (_, i) => `第${i + 1}段。`).join('\n\n')

/** 段落里最长的那个文本节点：段落可能被 <mark> 拆成多段，不能拿 firstChild。 */
function longestTextNode(el: HTMLElement): Text {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let best: Text | null = null
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!best || node.textContent!.length > best.textContent!.length) best = node
  }
  return best!
}

type BookView = 'classic' | 'sheet' | 'realbook'
type SheetColumns = 'single' | 'double'
type HandwritingFont = 'none' | 'kai' | 'xingshu'

function installReaderApi(initialBookView?: BookView, initialHandwritingFont: HandwritingFont = 'none', body?: string) {
  const settingsWrites: Array<{ reader?: { bookView?: BookView; sheetColumns?: SheetColumns; handwritingFont?: HandwritingFont } }> = []
  const chapters = [{ id: 'c1', index: 1, title: '第一章', file: '0001.json', status: 'ready' as const }]
  const book = {
    id: 'book-1', title: '模式书', author: '', tags: [] as string[], importType: 'txt' as const,
    createdAt: '', updatedAt: '', status: 'ready' as const, chapters, progress: null,
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      library: {
        get: async () => ({ book }),
        readChapter: async () => ({ chapter: { title: '第一章', body: body ?? '第一段。\n\n第二段。', status: 'ready' } }),
        setProgress: async () => ({ ok: true }),
      },
      settings: {
        get: async () => ({
          reader: {
            fontSize: 18, lineHeight: 1.8, theme: 'paper', fontFamily: 'serif', contentWidth: 'medium',
            paragraphSpacing: 'normal', paragraphIndent: true, focusMode: 'off', readingMode: 'scroll',
            // 不传就不再写 bookView：用来验证「设置文件缺字段」时的缺省阅读界面。
            ...(initialBookView ? { bookView: initialBookView } : {}), handwritingFont: initialHandwritingFont,
          },
          tts: { rate: 1, autoNextChapter: true }, baseUrl: '',
        }),
        set: async (patch: { reader?: { bookView?: BookView; sheetColumns?: SheetColumns; handwritingFont?: HandwritingFont } }) => {
          settingsWrites.push(patch)
          return {}
        },
      },
      annotations: {
        list: async () => ({ ok: true, items: [] }),
        add: async () => ({ ok: false, message: '测试桩：不新增' }),
        update: async () => ({ ok: false, message: '测试桩：不更新' }),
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
  return { settingsWrites }
}

async function mountReader() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(NMessageProvider, null, { default: () => h(Reader, { bookId: 'book-1' }) }) })
  app.mount(host)
  await nextTick(); await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
  return app
}

async function openFontPanel() {
  const direct = document.querySelector<HTMLElement>('.bottom-button[aria-label="排版"]')
    ?? document.querySelector<HTMLElement>('.bottom-button[aria-label="字体"]')
  if (document.querySelector('.rb-appearance-tabs') || direct?.classList.contains('active')) return
  if (direct) {
    direct.click()
  } else {
    // 真实书籍不摆应用顶栏：字体面板从底栏「更多」进来。
    document.querySelector<HTMLElement>('.real-book-dock')?.click()
    await nextTick()
    const more = document.querySelector<HTMLElement>('.reader-bottombar [aria-label="更多"]')
    if (!document.querySelector('.bottom-panel') || !more?.classList.contains('active')) more?.click()
    await nextTick()
    ;[...document.querySelectorAll<HTMLElement>('.bottom-panel button')]
      .find((button) => (button.textContent ?? '').trim() === '排版')?.click()
  }
  await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
}

async function openMorePanel() {
  document.querySelector<HTMLElement>('.real-book-dock')?.click()
  await nextTick()
  const more = document.querySelector<HTMLElement>('.reader-bottombar [aria-label="更多"]')
  if (!document.querySelector('.bottom-panel') || !more?.classList.contains('active')) more?.click()
  await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
}

function modeButtons(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-label="阅读界面"] button')]
}

function handwritingButtons(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-label="批注手写体"] button')]
}

function columnButtons(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-label="排版"] button')]
}

describe('Reader 阅读界面切换（经典模式 / 书页模式 / 真实书籍）', () => {
  it('applies reading aids in scroll and screen, without mounting them in the real book view', async () => {
    const { settingsWrites } = installReaderApi('classic')
    const app = await mountReader()
    try {
      await openFontPanel()
      expect(document.querySelector('.reading-line-aid')).toBeNull()
      const before = document.querySelector('p[data-p="0"]')?.firstChild?.textContent
      document.querySelector<HTMLElement>('[aria-label="当前行引导"] button:nth-child(2)')!.click()
      document.querySelector<HTMLElement>('[aria-label="专注模式"] button:nth-child(2)')!.click()
      document.querySelector<HTMLElement>('[role="switch"][aria-label="段落边缘色条"]')!.click()
      await nextTick()
      expect(document.querySelector('.reader-content .reading-line-band.is-guide.is-focus')).not.toBeNull()
      const decorated = document.querySelector('p.reading-aid-gutter-0[data-p="0"]')
      expect(decorated).not.toBeNull()
      expect(decorated?.firstChild?.textContent).toBe(before)
      expect(document.querySelector('p.para-unfocused')).toBeNull()
      document.querySelector<HTMLElement>('[aria-label="阅读方式"] button:nth-child(2)')!.click()
      await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
      expect(document.querySelector('.rb-sheet .reading-line-band.is-guide.is-focus')).not.toBeNull()
      expect(document.querySelector('.rb-sheet .reading-aid-gutter-0[data-p="0"]')).not.toBeNull()
      modeButtons()[1]!.click()
      await nextTick(); await new Promise((resolve) => setTimeout(resolve, 350))
      expect(document.querySelector('.reading-line-aid')).toBeNull()
      expect(document.querySelector('[aria-label="当前行引导"]')).toBeNull()
      expect(settingsWrites.at(-1)?.reader).toMatchObject({ lineGuide: 'pointer', gutterBar: true, focusMode: 'line' })
    } finally {
      app.unmount()
    }
  })

  it('KeepAlive 切走时暂停自动滚屏，切回保留阅读器实例', async () => {
    installReaderApi('classic', 'none', LONG_BODY)
    const getBook = vi.spyOn(window.api.library, 'get')
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 12345))
    const cancelFrame = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    const visible = ref(true)
    const otherPage = { render: () => h('div', '其他页面') }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(NMessageProvider, null, {
      default: () => h(KeepAlive, null, { default: () => visible.value
        ? h(Reader, { bookId: 'book-1' }) : h(otherPage) }),
    }) })
    app.mount(host)
    try {
      await nextTick(); await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
      await openFontPanel()
      const start = [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === '开始自动滚屏')
      expect(start).toBeDefined()
      start!.click()
      await nextTick()
      expect(document.body.textContent).toContain('暂停自动滚屏')
      const loadsBefore = getBook.mock.calls.length
      cancelFrame.mockClear()
      visible.value = false
      await nextTick(); await nextTick()
      expect(cancelFrame).toHaveBeenCalledWith(12345)
      visible.value = true
      await nextTick(); await nextTick()
      expect(getBook).toHaveBeenCalledTimes(loadsBefore)
      expect(document.body.textContent).toContain('开始自动滚屏')
    } finally { app.unmount() }
  })

  it('默认经典模式：经典按钮选中、真实书籍未选中，且不显示占位提示', async () => {
    installReaderApi('classic')
    const app = await mountReader()
    await openFontPanel()

    const buttons = modeButtons()
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['经典阅读', '真实书籍'])
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('false')
    expect(buttons).toHaveLength(2)
    // 滚动阅读不出现分页栏数。
    expect(columnButtons()).toEqual([])
    expect(document.querySelector('[role="status"]')).toBeNull()
    app.unmount()
  })

  it('切到真实书籍：选中态翻转、书台渲染出来，并按 bookView 落盘偏好', async () => {
    const { settingsWrites } = installReaderApi('classic')
    const app = await mountReader()
    await openFontPanel()

    modeButtons()[1]?.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    await openMorePanel()

    const buttons = modeButtons()
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true')
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('false')
    // 真实书籍已接入渲染层：经典正文容器让位给双页书台。
    expect(document.querySelector('.real-book-stage')).not.toBeNull()
    expect(document.querySelector('.reader-content')).toBeNull()

    // 偏好保存走 300ms 防抖，等它落一次再断言
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(settingsWrites.some((patch) => patch.reader?.bookView === 'realbook')).toBe(true)
    app.unmount()
  })

  it('手写体选择器默认跟随正文字体，切换行书后写入 handwritingFont 偏好', async () => {
    const { settingsWrites } = installReaderApi('classic', 'none')
    const app = await mountReader()
    await openFontPanel()

    const buttons = handwritingButtons()
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['跟随正文字体', '楷体', '行书'])
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('false')
    expect(buttons[2]?.getAttribute('aria-pressed')).toBe('false')

    buttons[2]?.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(buttons[2]?.getAttribute('aria-pressed')).toBe('true')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(settingsWrites.some((patch) => patch.reader?.handwritingFont === 'xingshu')).toBe(true)
    app.unmount()
  })

  it('已保存楷体偏好时重开面板恢复选中态', async () => {
    installReaderApi('classic', 'kai')
    const app = await mountReader()
    await openFontPanel()

    const buttons = handwritingButtons()
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true')
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('false')
    expect(buttons[2]?.getAttribute('aria-pressed')).toBe('false')
    app.unmount()
  })

  it('设置里已是真实书籍时，打开面板即显示该模式并渲染书台', async () => {
    installReaderApi('realbook')
    const app = await mountReader()
    await openMorePanel()

    const buttons = modeButtons()
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true')
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('.real-book-stage')).not.toBeNull()
    app.unmount()
  })

  it('设置文件缺 bookView 时默认经典模式，连续滚动渲染正文', async () => {
    installReaderApi(undefined)
    const app = await mountReader()
    await openFontPanel()

    const buttons = modeButtons()
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['经典阅读', '真实书籍'])
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('false')
    // 默认不再分页：正文直接进滚动容器，不做书页舞台
    expect(document.querySelector('.real-book-stage')).toBeNull()
    expect(document.querySelector('.reader-content')).not.toBeNull()
    app.unmount()
  })

  it('经典模式图片标记渲染为真图而非字面文本，段落锚点下标不变', async () => {
    const body = '第一段。\n\n[图]c0001-1.png|640|360|图 1 示意\n\n[图]../evil.png|10|20\n\n第三段。'
    installReaderApi('classic', 'none', body)
    const app = await mountReader()

    const paras = [...document.querySelectorAll<HTMLElement>('.reader-content .para[data-p]')]
    expect(paras.map((para) => para.dataset.p)).toEqual(['0', '1', '2', '3'])
    const img = paras[1]!.querySelector<HTMLImageElement>('.classic-chapter-image img')
    expect(img?.getAttribute('src')).toBe('spbf-image://i/book-1/c0001-1.png')
    expect(img?.getAttribute('alt')).toBe('图 1 示意')
    expect(paras[1]!.classList.contains('para-image')).toBe(true)
    expect(paras[1]!.textContent).not.toContain('[图]')
    expect(paras[1]!.querySelector('figcaption')?.textContent).toBe('图 1 示意')
    // 非法标记（路径穿越）不认作图片段，按普通纯文本段落原样显示
    expect(paras[2]!.querySelector('img')).toBeNull()
    expect(paras[2]!.textContent).toContain('[图]../evil.png|10|20')
    app.unmount()
  })

  it('书页模式：一张纸的书页舞台，默认双栏，可切单栏并落盘 sheetColumns', async () => {
    const { settingsWrites } = installReaderApi('classic')
    const app = await mountReader()
    await openFontPanel()

    document.querySelector<HTMLElement>('[aria-label="阅读方式"] button:nth-child(2)')?.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))

    expect(modeButtons()[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.reader-content')).toBeNull()
    const stage = document.querySelector<HTMLElement>('.real-book-stage')
    expect(stage).not.toBeNull()
    expect(stage?.classList.contains('is-sheet')).toBe(true)
    expect(document.querySelector('.real-book-book')).toBeNull()
    // 缺省双栏：舞台按两栏下发栏数
    expect(stage?.getAttribute('style')).toContain('--rb-columns: 2')
    // 正文确实落在书页里（段落仍在 DOM 上，划线与选区照旧可用）
    expect(document.querySelector('.rb-sheet [data-p="0"]')).not.toBeNull()
    expect(document.querySelectorAll('.rb-sheet .rb-sheet-column').length).toBe(2)

    const columns = columnButtons()
    expect(columns.map((button) => button.textContent?.trim())).toEqual(['单栏', '双栏'])
    expect(columns[1]?.getAttribute('aria-pressed')).toBe('true')

    columns[0]?.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(columnButtons()[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(stage?.getAttribute('style')).toContain('--rb-columns: 1')

    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(settingsWrites.some((patch) => patch.reader?.sheetColumns === 'single')).toBe(true)
    expect(settingsWrites.some((patch) => patch.reader?.bookView === 'classic')).toBe(true)
    app.unmount()
  })

  it('书页模式：点纸面显隐顶栏与工具条，再点一次收起', async () => {
    installReaderApi('sheet')
    const app = await mountReader()
    await openFontPanel()
    const toolbar = () => document.querySelector('.reader-toolbar')
    // 打开过面板，工具此刻是显式的
    expect(toolbar()?.getAttribute('aria-hidden')).toBe('false')

    const host = document.querySelector<HTMLElement>('.real-book-host')!
    expect(host).not.toBeNull()

    host.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await nextTick()
    expect(toolbar()?.getAttribute('aria-hidden')).toBe('true')
    expect(toolbar()?.classList.contains('reader-tools-hidden')).toBe(true)

    host.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await nextTick()
    expect(toolbar()?.getAttribute('aria-hidden')).toBe('false')
    app.unmount()
  })

  it('书页模式：点纸面左右两侧翻页，点中间显隐工具条', async () => {
    installReaderApi('sheet', 'none', LONG_BODY)
    const app = await mountReader()

    // 书页版式的纸面是那张纸本身（不是整个舞台）。
    const paper = document.querySelector<HTMLElement>('.rb-sheet')!
    expect(paper).not.toBeNull()
    Object.defineProperty(paper, 'clientWidth', { configurable: true, value: 600 })
    paper.getBoundingClientRect = () => ({ left: 0, width: 600 } as DOMRect)

    const label = () => document.querySelector('.rb-sheet-page-label')?.textContent ?? ''
    // 只看当前页号：页表惰性排版，总页数会往下长。
    const pageNo = () => Number(label().match(/第 (\d+)/)?.[1] ?? '0')
    const before = pageNo()
    expect(before).toBe(1)

    // 右侧三分之一：翻下一页。
    paper.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 500 }))
    await nextTick()
    expect(pageNo()).toBe(before + 1)

    // 左侧三分之一：回上一页。
    paper.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 100 }))
    await nextTick()
    expect(pageNo()).toBe(before)

    // 中间三分之一：只显隐工具条，不翻页。
    const afterPage = pageNo()
    const toolbar = () => document.querySelector('.reader-toolbar')
    const hiddenBefore = toolbar()?.getAttribute('aria-hidden')
    paper.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 300 }))
    await nextTick()
    expect(toolbar()?.getAttribute('aria-hidden')).not.toBe(hiddenBefore)
    expect(pageNo()).toBe(afterPage)
    app.unmount()
  })

  it('书页模式：在纸面拖选文字后松手不翻页', async () => {
    installReaderApi('sheet', 'none', LONG_BODY)
    const app = await mountReader()

    const paper = document.querySelector<HTMLElement>('.rb-sheet')!
    Object.defineProperty(paper, 'clientWidth', { configurable: true, value: 600 })
    paper.getBoundingClientRect = () => ({ left: 0, width: 600 } as DOMRect)

    const label = () => document.querySelector('.rb-sheet-page-label')?.textContent ?? ''
    const pageNo = () => Number(label().match(/第 (\d+)/)?.[1] ?? '0')
    const before = pageNo()

    // 拖选：选区在松手那一刻已确定且非折叠。
    const para = document.querySelector<HTMLElement>('.rb-sheet .real-book-para')!
    const text = longestTextNode(para)
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(3, text.textContent!.length))
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    expect(selection.isCollapsed).toBe(false)

    // 松手落在右区（会翻页的位置）：选字的那一下不能翻页。
    para.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 500 }))
    // 选区工具条是在 setTimeout(0) 里读的选区，等它落地。
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    expect(pageNo()).toBe(before)
    // 选区工具条照常出现：这一下仍然是「选字」，不是「翻页」。
    expect(document.querySelector('.sel-popup')).not.toBeNull()
    app.unmount()
  })

  it('旧书页偏好迁移为经典分页，重开与保存不再使用 sheet 界面', async () => {
    const { settingsWrites } = installReaderApi('sheet')
    const app = await mountReader()
    await openFontPanel()
    expect(modeButtons().map((b) => b.textContent?.trim())).toEqual(['经典阅读', '真实书籍'])
    expect(modeButtons()[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.reader-wrap.is-classic .rb-sheet')).not.toBeNull()
    expect(document.querySelector('[aria-label="阅读方式"] button:nth-child(2)')?.getAttribute('aria-pressed')).toBe('true')
    columnButtons()[0]?.click()
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(settingsWrites.some((p) => p.reader?.bookView === 'classic')).toBe(true)
    expect(settingsWrites.every((p) => p.reader?.bookView !== 'sheet')).toBe(true)
    app.unmount()
  })

  it('经典分页：窄窗口自动单栏，变宽恢复双栏偏好', async () => {
    const width = window.innerWidth
    installReaderApi('sheet', 'none', LONG_BODY)
    const app = await mountReader()
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700 })
    window.dispatchEvent(new Event('resize'))
    await nextTick(); await nextTick()
    expect(document.querySelector('.real-book-stage')?.getAttribute('style')).toContain('--rb-columns: 1')
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 })
    window.dispatchEvent(new Event('resize'))
    await nextTick(); await nextTick()
    expect(document.querySelector('.real-book-stage')?.getAttribute('style')).toContain('--rb-columns: 2')
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    app.unmount()
  })

  it('经典分页：翻页后切滚动再切回，恢复段落而非回到第一页', async () => {
    installReaderApi('sheet', 'none', LONG_BODY)
    const app = await mountReader()
    const paper = document.querySelector<HTMLElement>('.rb-sheet')!
    Object.defineProperty(paper, 'clientWidth', { configurable: true, value: 600 })
    paper.getBoundingClientRect = () => ({ left: 0, width: 600 } as DOMRect)
    paper.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 500 }))
    await nextTick(); await nextTick()
    const before = document.querySelector('.rb-sheet .real-book-para')?.getAttribute('data-p')
    expect(Number(before)).toBeGreaterThan(0)
    // jsdom 没有布局，给滚动正文提供可测量的段落与字符位置。
    const rect = (index: number) => {
      const scroll = document.querySelector('.reader-content')?.scrollTop ?? 0
      return { top: index * 40 - scroll, bottom: index * 40 + 36 - scroll, height: 36 } as DOMRect
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.matches('.reader-content [data-p]') ? rect(Number(this.dataset.p)) : { top: 0, bottom: 600, height: 600 } as DOMRect
    })
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
      return rect(Number(this.startContainer.parentElement?.closest('[data-p]')?.getAttribute('data-p') ?? 0))
    })
    await openFontPanel()
    const readingModes = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="阅读方式"] button')]
    readingModes[0]?.click()
    await nextTick(); await nextTick()
    expect(document.querySelector('.reader-content')).not.toBeNull()
    await vi.waitFor(() => expect(document.querySelector('.reader-content')!.scrollTop).toBeGreaterThan(0))
    await openFontPanel()
    ;[...document.querySelectorAll<HTMLButtonElement>('[aria-label="阅读方式"] button')][1]?.click()
    await vi.waitFor(() => expect(document.querySelector('.rb-sheet .real-book-para')?.getAttribute('data-p')).toBe(before))
    app.unmount()
  })

  it('经典模式：右侧悬浮栏日/夜快切；翻页与单双栏收进「排版」面板', async () => {
    installReaderApi('classic')
    const app = await mountReader()

    expect(document.querySelector('.reader-wrap.is-classic')).not.toBeNull()
    expect(document.querySelector('.reader-bottombar.is-classic')).not.toBeNull()
    expect(document.querySelector('.classic-chapter-subtitle')?.textContent?.trim()).toBe('第一章')

    const themeBtn = document.querySelector<HTMLButtonElement>('.classic-rail-theme')
    expect(themeBtn?.getAttribute('aria-pressed')).toBe('false')
    themeBtn?.click()
    await nextTick()
    expect(themeBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.reader-wrap.is-classic.is-night')).not.toBeNull()

    // 再次点击切回浅色模式
    themeBtn?.click()
    await nextTick()
    expect(themeBtn?.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('.reader-wrap.is-classic.is-night')).toBeNull()

    // 默认启用微信读书式波浪线划线样式；翻页方式与单双栏的真源在「排版」面板
    expect(document.querySelector('.reader-content.classic-mark-wavy')).not.toBeNull()
    document.querySelector<HTMLElement>('.bottom-button[aria-label="排版"]')?.click()
    await nextTick()
    const modeBtn = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="阅读方式"] button')][1]
    expect(modeBtn?.getAttribute('aria-pressed')).toBe('false')
    modeBtn?.click()
    await nextTick()
    expect(modeBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.rb-sheet')).not.toBeNull()

    const columns = columnButtons()
    expect(columns.map((button) => button.textContent?.trim())).toEqual(['单栏', '双栏'])
    expect(columns[1]?.getAttribute('aria-pressed')).toBe('true')
    columns[0]?.click()
    await nextTick()
    expect(columns[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.real-book-stage')?.getAttribute('style')).toContain('--rb-columns: 1')
    columns[1]?.click()
    await nextTick()
    expect(columns[1]?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.real-book-stage')?.getAttribute('style')).toContain('--rb-columns: 2')

    // 划线样式从面板选也要落盘，重启不丢
    const markStyleBtn = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="划线样式"] button')][1]
    markStyleBtn?.click()
    await nextTick()
    expect(localStorage.getItem('xsxz.classic.markStyle')).toBe('line')

    // 单章测试书无上下章：章末导航区不应误渲染上一章或下一章按钮
    expect(document.querySelector('.classic-chapter-footer')).toBeNull()
    expect(document.querySelector('.classic-chapter-prev')).toBeNull()
    app.unmount()
  })
})

