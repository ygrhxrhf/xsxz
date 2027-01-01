// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { NMessageProvider } from 'naive-ui'
import Reader from './Reader.vue'
import { readerSurface } from '../testSupport/readerSurface'
import type { Annotation } from '@shared/types'

/**
 * 标注导出的接线只有真挂载能证明：模板按钮 → 目录选择 → 主进程导出这条链
 * `tsc` 看不见（typecheck 不检查 .vue 模板）。金句卡片的入口同理只做接线断言，
 * 排版与绘制由 quoteCard.test.ts 覆盖。
 */
class ResizeObserverStub { observe() {}; unobserve() {}; disconnect() {} }
Object.defineProperty(window, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
  configurable: true,
})
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => {}, configurable: true })

afterEach(() => { document.body.innerHTML = '' })

const ANNOTATIONS: Annotation[] = [
  {
    id: 'a1', bookId: 'book-1', chapterId: 'c1', kind: 'highlight',
    start: 0, end: 3, excerpt: '第一段', note: '记一笔',
    createdAt: '2026-11-16T00:00:00.000Z',
  },
]

function installReaderApi(items: Annotation[] = ANNOTATIONS) {
  const exportCalls: Array<{ bookId: string; destDir: string }> = []
  const directoryTitles: string[] = []
  const chapters = [{ id: 'c1', index: 1, title: '第一章', file: '0001.json', status: 'ready' as const }]
  const book = {
    id: 'book-1', title: '导出书', author: '作者甲', tags: [] as string[], importType: 'txt' as const,
    createdAt: '', updatedAt: '', status: 'ready' as const, chapters, progress: null,
  }
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      library: {
        get: async () => ({ book }),
        readChapter: async () => ({ chapter: { title: '第一章', body: '第一段。\n\n第二段。', status: 'ready' } }),
        setProgress: async () => ({ ok: true }),
      },
      settings: {
        get: async () => ({
          reader: {
            fontSize: 18, lineHeight: 1.8, theme: 'paper', fontFamily: 'serif', contentWidth: 'medium',
            paragraphSpacing: 'normal', paragraphIndent: true, focusMode: 'off', readingMode: 'scroll',
            bookView: 'classic',
          },
          tts: { rate: 1, autoNextChapter: true }, baseUrl: '',
        }),
        set: async () => ({}),
      },
      annotations: {
        list: async () => ({ ok: true, items }),
        add: async () => ({ ok: false, message: '测试桩：不新增' }),
        update: async () => ({ ok: false, message: '测试桩：不改' }),
        remove: async () => ({ ok: true }),
        exportMarkdown: async (bookId: string, destDir: string) => {
          exportCalls.push({ bookId, destDir })
          return { ok: true, path: `${destDir}/导出书-标注.md`, count: items.length }
        },
      },
      dialog: {
        openDirectory: async (title?: string) => {
          directoryTitles.push(title ?? '')
          return { filePaths: ['/tmp/out'] }
        },
        saveImage: async () => ({ ok: true, path: '/tmp/out/card.png' }),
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
  return { exportCalls, directoryTitles }
}

async function mountReader() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(NMessageProvider, null, { default: () => h(Reader, { bookId: 'book-1' }) }) })
  app.mount(host)
  await nextTick(); await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))
  return app
}

function findExportButton(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => (button.textContent ?? '').includes('导出标注'))
}

describe('Reader 标注导出与金句卡片（模板接线）', () => {
  it('标记抽屉提供「导出标注」：选目录后把 bookId 与目录交给主进程', async () => {
    const { exportCalls, directoryTitles } = installReaderApi()
    const app = await mountReader()

    document.querySelector<HTMLElement>('[title="标记"]')?.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))

    const button = findExportButton()
    expect(button, '标记抽屉应有导出标注入口').toBeTruthy()
    expect(button!.disabled).toBe(false)
    button!.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))

    expect(directoryTitles[0]).toContain('标注导出')
    expect(exportCalls).toEqual([{ bookId: 'book-1', destDir: '/tmp/out' }])
    // 成功后给反馈文案，而不是静默
    expect(document.body.textContent ?? '').toContain('已导出 1 条标注')
    app.unmount()
  })

  it('没有标记时导出按钮是禁用的，不给空导出', async () => {
    installReaderApi([])
    const app = await mountReader()

    document.querySelector<HTMLElement>('[title="标记"]')?.click()
    await nextTick(); await new Promise((resolve) => setTimeout(resolve, 0))

    expect(findExportButton()?.disabled).toBe(true)
    app.unmount()
  })

  it('划词菜单登记「生成金句卡片」，并接到保存图片的 IPC', async () => {
    const source = await readerSurface()
    // 选区面板搬到 readerSelectionPanel.ts 后经 Prettier 排版，case 改为多行；断言同一接线。
    expect(source).toContain("case 'card':\n        void exportQuoteCard()\n        return")
    expect(source).toContain('window.api.dialog.saveImage(')
    expect(source).toContain('renderQuoteCardPng(')
    // 卡片配色跟随当前阅读主题，不是写死浅色
    expect(source).toContain('colors: { paper: colors.paper, text: colors.text }')
  })
})
