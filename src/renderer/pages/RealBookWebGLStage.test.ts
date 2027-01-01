// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createApp, h, KeepAlive, nextTick, reactive, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RealBookTexturePage } from './realBookTexture'

/**
 * jsdom 没有 WebGL：真实场景建不起来，这里的 active 用例改用假场景类，
 * 断言的是宿主组件对可见性信号的处理——切出时不排 rAF、切回时恢复。
 */
const sceneLog = vi.hoisted(() => ({
  created: 0,
  active: [] as boolean[],
  disposed: 0,
}))

vi.mock('./realBookWebGLScene', () => ({
  RealBookWebGLScene: class FakeScene {
    onSettle?: (turned: number, open: boolean) => void
    onWake?: () => void
    busy = false
    animating = false
    settledTurned = 0
    constructor() { sceneLog.created += 1 }
    setActive(active: boolean): void { sceneLog.active.push(active) }
    dispose(): void { sceneLog.disposed += 1 }
    resize(): void {}
    noteInteraction(): void {}
    setPages(): void {}
    setPageSource(): void {}
    setView(): void {}
    setOpen(): void {}
    setProgress(): void {}
    setAppearance(): void {}
    setInkShowThrough(): void {}
    setSinglePage(): void {}
    setFlips(): void {}
    setHoverPeel(): void {}
    hoverZoneAt(): null { return null }
    beginDragAt(): boolean { return false }
    moveDragAt(): void {}
    endDrag(): void {}
    cancelDrag(): void {}
    turn(): boolean { return false }
    canTurn(): boolean { return false }
    probeFlipState(): [] { return [] }
    probeBook(): null { return null }
    sampleFlipPage(): boolean { return false }
    getBookScreenRect(): DOMRect {
      return { left: 0, top: 0, width: 640, height: 920, x: 0, y: 0, right: 640, bottom: 920, toJSON() {} } as DOMRect
    }
    getPageScreenQuad(): Array<{ x: number; y: number }> {
      return [{ x: 0, y: 0 }, { x: 640, y: 0 }, { x: 640, y: 920 }, { x: 0, y: 920 }]
    }
  },
}))

import RealBookWebGLStage from './RealBookWebGLStage.vue'

/**
 * 假场景的工厂：jsdom 没有 WebGL，真场景建不起来，所以把上下文探测与模块
 * 一起换掉。用例只关心宿主组件怎么处理可见性（要不要排 rAF）。
 */
let restoreGl: (() => void) | null = null
function fakeWebGL(): void {
  const gl = {} as unknown as WebGL2RenderingContext
  const originalGetContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
    return type === 'webgl2' || type === 'webgl' ? gl : null
  } as typeof originalGetContext
  vi.stubGlobal('WebGL2RenderingContext', class WebGL2RenderingContext {})
  restoreGl = () => { HTMLCanvasElement.prototype.getContext = originalGetContext }
}

/** 可手动推进的 rAF：只排队不自动跑，跑哪一帧由用例决定。 */
function fakeFrames() {
  const queue: Array<{ id: number; cb: FrameRequestCallback }> = []
  let nextId = 0
  const requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    nextId += 1
    queue.push({ id: nextId, cb })
    return nextId
  })
  const cancelAnimationFrame = vi.fn((id: number) => {
    const index = queue.findIndex((frame) => frame.id === id)
    if (index >= 0) queue.splice(index, 1)
  })
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame)
  /** 取走并执行最早排的那一帧。 */
  const runFrame = (): FrameRequestCallback | null => {
    const frame = queue.shift()
    frame?.cb(0)
    return frame?.cb ?? null
  }
  return { requestAnimationFrame, cancelAnimationFrame, queue, runFrame }
}

/** 挂载后等动态 import 的场景建好（onMounted 里是 await import）。 */
async function settle(): Promise<void> {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

afterEach(() => {
  document.body.innerHTML = ''
  sceneLog.created = 0
  sceneLog.active = []
  sceneLog.disposed = 0
  restoreGl?.()
  restoreGl = null
  vi.unstubAllGlobals()
})

describe('RealBookWebGLStage', () => {
  it('没有 WebGL 时明确回退，而不是留下空白舞台', async () => {
    const events: string[] = []
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        leftPage: null,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
        onUnsupported: () => events.push('unsupported'),
      }),
    })
    app.mount(host)
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
    expect(events).toContain('unsupported')
    expect(document.querySelector('.real-book-webgl-fallback')?.textContent).toContain('WebGL 不可用')
    app.unmount()
  })

  it('暴露 paperEl 给父组件的三分区翻页', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let stageRef: unknown = null
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        ref: (value: unknown) => { stageRef = value },
        leftPage: null,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
      }),
    })
    app.mount(host)
    await nextTick()
    expect((stageRef as { paperEl?: HTMLElement | null } | null)?.paperEl).toBeInstanceOf(HTMLElement)
    app.unmount()
  })

  it('透明文本层按段落挂 data-p，供 WebGL 下选字换算坐标', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 1,
      chapterTitle: '',
      items: [{
        kind: 'text',
        text: '测试段落',
        originalIndex: 3,
        start: 0,
        end: 4,
        continued: false,
        lines: [{ start: 0, end: 4 }],
        highlights: [],
        noteMarks: [],
      }],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, { leftPage: page, rightPage: null, flipFrontPage: null, flipBackPage: null }),
    })
    app.mount(host)
    await nextTick()
    const para = document.querySelector('.real-book-text-para[data-p="3"]')
    expect(para).not.toBeNull()
    expect(para?.querySelector('.real-book-text-line')?.textContent).toBe('测试段落')
    app.unmount()
  })

  it('页眉页脚也由 DOM 文本层显示：页眉在上、页码在下，字号小于正文', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 12,
      chapterTitle: '第一章',
      header: '智人之后',
      items: [],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, { leftPage: page, rightPage: null, flipFrontPage: null, flipBackPage: null }),
    })
    app.mount(host)
    await nextTick()
    const chrome = [...document.querySelectorAll<HTMLElement>('.real-book-chrome-line')]
    expect(chrome.map((el) => el.textContent)).toEqual(['智人之后', '12'])
    const headerTop = Number.parseFloat(chrome[0]!.style.top)
    const footerTop = Number.parseFloat(chrome[1]!.style.top)
    expect(headerTop).toBeLessThan(footerTop)
    // 18px 正文的页眉页脚是 0.62 倍。
    expect(Number.parseFloat(chrome[0]!.style.fontSize)).toBeCloseTo(18 * 0.62)
    app.unmount()
  })

  it('页内批注贴出书口标签，点标签上报 edit-note', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 2,
      chapterTitle: '第一章',
      items: [{
        kind: 'note',
        note: {
          id: 'n1',
          paragraph: 0,
          offset: 4,
          text: '这是一条批注',
          source: 'user',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        height: 80,
        continued: false,
        continues: false,
        lines: [],
        textColor: 'default',
      }],
    }
    const clicked: string[] = []
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        leftPage: page,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
        onEditNote: (id: string) => clicked.push(id),
      }),
    })
    app.mount(host)
    await nextTick()
    const tab = document.querySelector('.real-book-note-tab.is-left') as HTMLElement | null
    expect(tab?.textContent).toBe('注')
    expect(tab?.getAttribute('title')).toBe('这是一条批注')
    tab?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(clicked).toEqual(['n1'])
    app.unmount()
  })

  it('无障碍：正文层不整层 aria-hidden，批注按钮可聚焦且正文可被读屏感知', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 2,
      chapterTitle: '第一章',
      items: [
        {
          kind: 'text', text: '测试段落', originalIndex: 0, start: 0, end: 4,
          continued: false, lines: [{ start: 0, end: 4 }], highlights: [], noteMarks: [],
        },
        {
          kind: 'note',
          note: {
            id: 'n1', paragraph: 0, offset: 4, text: '这是一条批注', source: 'user',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          height: 80, continued: false, continues: false, lines: [], textColor: 'default',
        },
      ],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, { leftPage: page, rightPage: null, flipFrontPage: null, flipBackPage: null }),
    })
    app.mount(host)
    await nextTick()
    // 整层不再 aria-hidden：透明文本层就是读屏的正文替代。
    expect(document.querySelector('.real-book-webgl-hit')?.getAttribute('aria-hidden')).toBeNull()
    const group = document.querySelector('[role="group"][aria-label="左页正文"]')
    expect(group?.textContent).toContain('测试段落')
    // 不变量：aria-hidden 容器内不得有可聚焦元素（批注按钮曾中招）。
    const focusable = [...document.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]:not([tabindex="-1"])')]
    expect(focusable.length).toBeGreaterThan(0)
    for (const el of focusable) {
      expect(el.closest('[aria-hidden="true"]')).toBeNull()
    }
    const tab = document.querySelector<HTMLButtonElement>('.real-book-note-tab.is-left')
    expect(tab?.getAttribute('aria-label')).toContain('查看批注')
    tab?.focus()
    expect(document.activeElement).toBe(tab)
    app.unmount()
  })

  it('翻页后焦点恢复：旧批注按钮消失时落到新页批注按钮/舞台容器，不丢回 body', async () => {
    const pageWithNote = (id: string): RealBookTexturePage => ({
      pageNumber: 2,
      chapterTitle: '第一章',
      items: [{
        kind: 'note',
        note: { id, paragraph: 0, offset: 0, text: `批注${id}`, source: 'user', createdAt: '2026-01-01T00:00:00.000Z' },
        height: 80, continued: false, continues: false, lines: [], textColor: 'default',
      }],
    })
    const state = reactive({ leftPage: pageWithNote('n1') as RealBookTexturePage | null, turned: 0 })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, { leftPage: state.leftPage, rightPage: null, turned: state.turned }),
    })
    app.mount(host)
    await nextTick()
    const tab = document.querySelector<HTMLButtonElement>('.real-book-note-tab.is-left')!
    tab.focus()
    expect(document.activeElement).toBe(tab)
    state.leftPage = pageWithNote('n2')
    state.turned = 1
    await nextTick(); await nextTick()
    const newTab = document.querySelector<HTMLButtonElement>('.real-book-note-tab.is-left')!
    expect(document.activeElement).toBe(newTab)
    state.leftPage = { pageNumber: 4, chapterTitle: '第一章', items: [] }
    state.turned = 2
    await nextTick(); await nextTick()
    expect(document.activeElement).toBe(document.querySelector('.real-book-webgl-stage'))
    app.unmount()
  })

  it('翻页时只藏被翻走那一页的正文，落位前把另一页也收掉', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 1,
      chapterTitle: '',
      items: [{
        kind: 'text',
        text: '测试段落',
        originalIndex: 0,
        start: 0,
        end: 4,
        continued: false,
        lines: [{ start: 0, end: 4 }],
        highlights: [],
        noteMarks: [],
      }],
    }
    const mountWithFlip = async (direction: 1 | -1, progress: number) => {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const app = createApp({
        render: () => h(RealBookWebGLStage, {
          leftPage: page,
          rightPage: page,
          flipFrontPage: null,
          flipBackPage: null,
          flips: [{ id: 1, front: page, back: page, direction, progress, follow: false }],
        }),
      })
      app.mount(host)
      await nextTick()
      const displays = [...document.querySelectorAll<HTMLElement>('.real-book-webgl-text-page')]
        .map((el) => el.style.display)
      app.unmount()
      host.remove()
      return displays
    }
    // 正向 30%：右页在翻走，左页的字要看得见。
    expect(await mountWithFlip(1, 0.3)).toEqual(['', 'none'])
    // 正向 80%：飞页快落到左页上了，左侧 DOM 正文收掉，交给飞页纸背。
    expect(await mountWithFlip(1, 0.8)).toEqual(['none', 'none'])
    // 反向：藏左页、右页可见。
    expect(await mountWithFlip(-1, 0.3)).toEqual(['none', ''])
  })

  it('页内图片走 DOM（图片走协议、图注贴在页面上）；便签只由纹理内联绘制，不再有 DOM 卡片或文字行', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 2,
      chapterTitle: '第一章',
      items: [
        {
          kind: 'note',
          note: {
            id: 'n1',
            paragraph: 0,
            offset: 4,
            text: '这是一条批注',
            source: 'user',
            tags: ['人物'],
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          height: 80,
          continued: false,
          continues: false,
          lines: [],
          textColor: 'default',
        },
        { kind: 'image', file: 'pic.png', width: 100, height: 50, caption: '插图一', displayHeight: 120 },
      ],
    }
    const clicked: string[] = []
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        leftPage: page,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
        bookId: 'b1',
        onEditNote: (id: string) => clicked.push(id),
      }),
    })
    app.mount(host)
    await nextTick()
    // 旧的 DOM 便签卡片与逐行文字已删除：便签统一由纹理里的上游 renderPage 内联绘制。
    expect(document.querySelector('.real-book-note-card')).toBeNull()
    expect(clicked).toEqual([])
    const image = document.querySelector('.real-book-webgl-image img') as HTMLImageElement | null
    expect(image?.getAttribute('src')).toBe('spbf-image://i/b1/pic.png')
    const runs = [...document.querySelectorAll('.real-book-page-run')].map((el) => el.textContent)
    expect(runs).toEqual(['插图一'])
    app.unmount()
  })

  it('跨书同名图不串缓存：换书后同名图重新按新书加载，失败标记也不跨书', async () => {
    const requested: FakeImage[] = []
    class FakeImage {
      crossOrigin = ''
      decoding = ''
      src = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor() { requested.push(this) }
      removeAttribute() { this.src = '' }
    }
    vi.stubGlobal('Image', FakeImage)
    const page: RealBookTexturePage = {
      pageNumber: 2,
      chapterTitle: '第一章',
      items: [{ kind: 'image', file: 'c0001-1.png', width: 100, height: 50, caption: '插图', displayHeight: 120 }],
    }
    const bookId = ref('book-1')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, { leftPage: page, rightPage: null, bookId: bookId.value }),
    })
    app.mount(host)
    await nextTick()
    expect(requested.map((image) => image.src)).toEqual(['spbf-image://i/book-1/c0001-1.png'])
    // 甲书的图加载失败；换到乙书，同名图不能被甲书的失败标记挡住。
    requested[0]!.onerror?.()
    bookId.value = 'book-2'
    await nextTick()
    expect(requested.map((image) => image.src)).toEqual([
      'spbf-image://i/book-1/c0001-1.png',
      'spbf-image://i/book-2/c0001-1.png',
    ])
    // 乙书的图加载成功后切回甲书：甲书仍是失败态，不重复请求；再切乙书命中缓存也不请求。
    requested[1]!.onload?.()
    bookId.value = 'book-1'
    await nextTick()
    bookId.value = 'book-2'
    await nextTick()
    expect(requested).toHaveLength(2)
    app.unmount()
  })

  it('段内划线底色与「注」点也走 DOM：底色在正文下、注点在正文上', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 3,
      chapterTitle: '',
      items: [{
        kind: 'text',
        text: '一二三四五六',
        originalIndex: 0,
        start: 0,
        end: 6,
        continued: false,
        lines: [{ start: 0, end: 6 }],
        highlights: [{ start: 1, end: 4, color: 'red' }],
        noteMarks: [5],
      }],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, { leftPage: page, rightPage: null, flipFrontPage: null, flipBackPage: null }),
    })
    app.mount(host)
    await nextTick()
    const mark = document.querySelector('.real-book-mark') as HTMLElement | null
    expect(mark).not.toBeNull()
    expect(mark?.style.background).toContain('206, 82, 82')
    const dot = document.querySelector('.real-book-note-dot') as HTMLElement | null
    expect(dot?.textContent).toBe('注')
    const pageEl = document.querySelector('.real-book-webgl-text-page') as HTMLElement
    const nodes = [...pageEl.children]
    const paragraphAt = nodes.findIndex((el) => el.classList.contains('real-book-text-para'))
    expect(nodes.indexOf(mark!)).toBeLessThan(paragraphAt)
    expect(nodes.indexOf(dot!)).toBeGreaterThan(paragraphAt)
    app.unmount()
  })

  it('向父层暴露 nextPage/prevPage（WebGL 翻页由 BookModel 接管）', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    let stageRef: unknown = null
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        ref: (value: unknown) => { stageRef = value },
        leftPage: null,
        rightPage: null,
        pageAt: () => null,
        turned: 0,
      }),
    })
    app.mount(host)
    await nextTick()
    const stage = stageRef as { nextPage?: unknown; prevPage?: unknown; paperEl?: unknown } | null
    expect(typeof stage?.nextPage).toBe('function')
    expect(typeof stage?.prevPage).toBe('function')
    expect(stage?.paperEl).toBeInstanceOf(HTMLElement)
    app.unmount()
  })

  it('开合交给 BookModel 落定回报；俯仰立即上报', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const opens: boolean[] = []
    const pitches: number[] = []
    let stageRef: unknown = null
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        ref: (value: unknown) => { stageRef = value },
        leftPage: null,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
        'onUpdate:open': (value: boolean) => opens.push(value),
        'onUpdate:pitch': (value: number) => pitches.push(value),
      }),
    })
    app.mount(host)
    await nextTick()
    const stage = stageRef as { setOpen: (open: boolean) => void; setPitch: (value: number) => void }
    // jsdom 没有 WebGL 场景：setOpen 只把目标交给 BookModel，不提前回报；
    // 真正的 update:open 由 BookModel 的 onSettle 在开合弹簧落定后发出。
    expect(typeof stage.setOpen).toBe('function')
    stage.setOpen(false)
    stage.setOpen(true)
    expect(opens).toEqual([])
    stage.setPitch(-10)
    expect(pitches).toEqual([0])
    app.unmount()
  })

  it('文本层里选中文字后松手会转发 select，划词工具条才有机会抬起', async () => {
    const page: RealBookTexturePage = {
      pageNumber: 1,
      chapterTitle: '',
      items: [{
        kind: 'text',
        text: '测试段落',
        originalIndex: 0,
        start: 0,
        end: 4,
        continued: false,
        lines: [{ start: 0, end: 4 }],
        highlights: [],
        noteMarks: [],
      }],
    }
    const selected: MouseEvent[] = []
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        leftPage: page,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
        onSelect: (event: MouseEvent) => selected.push(event),
      }),
    })
    app.mount(host)
    await nextTick()
    const line = document.querySelector('.real-book-text-line')!
    const text = line.firstChild!
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 2)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    line.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await nextTick()
    // 事件必须被转发一次：文本层停冒泡拦住宿主的翻页判定，但 select 不能丢。
    expect(selected).toHaveLength(1)
    window.getSelection()!.removeAllRanges()
    app.unmount()
  })

  it('选字命中交给行盒子，段落盒子不吃指针事件', () => {
    // 段落盒子按整页铺满，行是绝对定位的。段落盒子一旦自己吃指针事件，
    // 光标落在任何位置都先命中最后一个段落，落点被吸到那一行——上半页拖选就会选到下半页的字。
    const source = readFileSync(join(import.meta.dirname, 'RealBookWebGLStage.vue'), 'utf-8')

    const paraRule = /\.real-book-text-para \{([^}]*)\}/.exec(source)?.[1] ?? ''
    expect(paraRule).toContain('pointer-events: none')

    const lineRule = /\.real-book-text-line \{([^}]*)\}/.exec(source)?.[1] ?? ''
    expect(lineRule).toContain('pointer-events: auto')
  })

  it('KeepAlive 切出暂停场景和命中帧，切回复用同一个 WebGL 场景', async () => {
    fakeWebGL()
    const frames = fakeFrames()
    const visible = ref(true)
    const otherPage = { render: () => h('div', '其他页面') }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(KeepAlive, null, {
      default: () => visible.value ? h(RealBookWebGLStage, {
        leftPage: null, rightPage: null, flipFrontPage: null, flipBackPage: null,
      }) : h(otherPage),
    }) })
    app.mount(host)
    try {
      await settle()
      expect(sceneLog.created).toBe(1)
      expect(frames.queue.length).toBeGreaterThan(0)
      visible.value = false
      await settle()
      expect(sceneLog.active.at(-1)).toBe(false)
      expect(frames.queue).toHaveLength(0)
      expect(sceneLog.disposed).toBe(0)
      visible.value = true
      await settle()
      expect(sceneLog.active.at(-1)).toBe(true)
      expect(frames.queue.length).toBeGreaterThan(0)
      expect(sceneLog.created).toBe(1)
    } finally { app.unmount() }
    expect(sceneLog.disposed).toBe(1)
  })

  it('active=false 时不排命中层 rAF，切回 true 后恢复', async () => {
    fakeWebGL()
    const frames = fakeFrames()
    const active = ref(false)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h(RealBookWebGLStage, {
        leftPage: null,
        rightPage: null,
        flipFrontPage: null,
        flipBackPage: null,
        active: active.value,
      }),
    })
    app.mount(host)
    await settle()
    expect(sceneLog.created).toBe(1)
    // 切出状态：场景收到 setActive(false)，且一帧 rAF 也不排。
    expect(sceneLog.active).toEqual([false])
    expect(frames.requestAnimationFrame).not.toHaveBeenCalled()
    expect(frames.queue).toHaveLength(0)

    // 切回：恢复出帧并立刻补一帧。
    active.value = true
    await settle()
    expect(sceneLog.active).toEqual([false, true])
    expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1)
    expect(frames.queue).toHaveLength(1)

    // 帧还排着的时候切出：已排的帧必须取消，之后不再排新的。
    active.value = false
    await settle()
    expect(sceneLog.active).toEqual([false, true, false])
    expect(frames.cancelAnimationFrame).toHaveBeenCalledTimes(1)
    expect(frames.queue).toHaveLength(0)
    const whileHidden = frames.requestAnimationFrame.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(frames.requestAnimationFrame.mock.calls.length).toBe(whileHidden)

    // 再切回仍然能恢复调度（切出不是单向的）。
    active.value = true
    await settle()
    expect(sceneLog.active).toEqual([false, true, false, true])
    expect(frames.requestAnimationFrame.mock.calls.length).toBe(whileHidden + 1)
    expect(frames.queue).toHaveLength(1)

    // 书体静止：只跑宽限帧，跑完就不再排，不留永久 rAF。
    for (let i = 0; i < 10 && frames.queue.length; i += 1) frames.runFrame()
    expect(frames.queue).toHaveLength(0)
    const afterGrace = frames.requestAnimationFrame.mock.calls.length
    expect(afterGrace).toBeGreaterThan(whileHidden + 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(frames.requestAnimationFrame.mock.calls.length).toBe(afterGrace)

    app.unmount()
    expect(sceneLog.disposed).toBe(1)
  })
})

import { paginateVerticalPaper } from './referenceBook/verticalPaperPagination'
import type { CrossSelectionRange } from './realBookCrossSelection'

it('竖排用物理左外口续选、按原文复制，并在上下文丢失时报告回退', async () => {
  fakeWebGL()
  fakeFrames()
  const chapterId = '章-a'
  const strings = ['「甲」', '乙𠮷']
  const logicalPage = (pageNumber: number): RealBookTexturePage => {
    const originalIndex = pageNumber - 1
    const text = strings[originalIndex]!
    const paper = paginateVerticalPaper([{ source: { chapterId, paragraph: originalIndex, start: 0, end: text.length }, text, noIndent: true }],
      { version: 'test', measure: (token) => ({ advance: 20, ink: null, carets: token.boundaries.map((offset, i) => ({ offset, x: 10, y: i * 20 })), draw: null }) }, 20,
      { columnWidth: 24, columnGap: 8, indent: 0, hangLimit: 0, squeezeLimit: 0 },
      { width: 640, height: 920, margins: { inner: 80, outer: 58, top: 78, bottom: 100 }, firstPageSide: 'left' }).pages[0]!
    const item = { kind: 'text' as const, chapterId, originalIndex, inputIndex: originalIndex, text, start: 0, end: text.length,
      continued: false, lines: [], highlights: [], noteMarks: [] }
    return { pageNumber, chapterTitle: '', vertical: { page: paper, em: 20, columnWidth: 24, family: 'serif' }, items: [item] }
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const current = ref(logicalPage(1))
  const turns: number[] = []
  const ranges: CrossSelectionRange[] = []
  const unsupported = vi.fn()
  const app = createApp({
    render: () => h(RealBookWebGLStage, {
      rightBound: true, leftPage: null, rightPage: current.value, paragraphText: (index: number) => strings[index],
      onCrossTurn: (direction: number) => {
        turns.push(direction)
        current.value = logicalPage(2)
      },
      onSelectRange: (range: CrossSelectionRange) => ranges.push(range), onUnsupported: unsupported,
    }),
  })
  app.mount(host)
  await settle()
  const stage = host.querySelector<HTMLElement>('.real-book-webgl-stage')!
  const hit = stage.querySelector<HTMLElement>('.real-book-webgl-hit')!
  hit.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 920 }) as DOMRect
  const pointer = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    stage.dispatchEvent(event)
  }
  expect(stage.querySelector('.real-book-text-line')).toBeNull()
  expect([...stage.querySelectorAll('.rb-vertical-source-run')].map((node) => node.textContent).join('')).toBe('「甲」')
  pointer('pointerdown', 548, 79)
  pointer('pointermove', 548, 130)
  pointer('pointermove', 15, 450)
  await vi.waitFor(() => expect(turns).toEqual([1]), { timeout: 800 })
  await nextTick()
  pointer('pointermove', 548, 116)
  pointer('pointerup', 548, 116)
  expect(ranges).toHaveLength(1)
  expect(ranges[0]).toMatchObject({ startChapterId: chapterId, endChapterId: chapterId, startParagraph: 0, startOffset: 0, endParagraph: 1, endOffset: 3 })
  const clipboard = { setData: vi.fn() }
  const copy = new Event('copy', { bubbles: true, cancelable: true })
  Object.defineProperty(copy, 'clipboardData', { value: clipboard })
  stage.dispatchEvent(copy)
  expect(clipboard.setData).toHaveBeenCalledWith('text/plain', '「甲」\n\n乙𠮷')
  const canvas = document.createElement('canvas')
  stage.appendChild(canvas)
  canvas.dispatchEvent(new Event('webglcontextlost'))
  expect(unsupported).toHaveBeenCalledOnce()
  app.unmount()
})
