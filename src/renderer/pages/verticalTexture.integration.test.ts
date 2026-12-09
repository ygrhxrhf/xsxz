import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { createVerticalCanvasMetricsProvider } from './referenceBook/verticalPaperCanvas'
import { paginateVerticalRealBook } from './verticalRealBookPagination'
import { buildPageTexturePlan, drawPageTexture, textureImageFiles, textureStyleSignature, type RealBookTexturePage, type RealBookTextureStyle } from './realBookTexture'
import { RealBookTextureRasterizer } from './realBookTextureRasterizer'

afterEach(() => vi.unstubAllGlobals())

const style: RealBookTextureStyle = { fontSize: 20, lineHeight: 30, fontFamily: 'serif', paragraphGap: 0, paper: '#f4ecd8', ink: '#241c15', muted: '#777' }
function setup() {
  const ctx = {
    font: '', fillStyle: '', textAlign: '', textBaseline: '',
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(), rotate: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), drawImage: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  }
  const canvas = { width: 0, height: 0, getContext: () => ctx }
  vi.stubGlobal('document', { createElement: () => canvas, styleSheets: [] })
  const provider = createVerticalCanvasMetricsProvider(ctx as unknown as CanvasRenderingContext2D, { family: 'serif', columnWidth: 20 })
  const result = paginateVerticalRealBook({
    chapters: [{ chapterId: 'c', title: '', paragraphs: [{ paragraph: 0, inputIndex: 0, text: '中AB12”' }] }],
    notes: [], provider, em: 20,
    config: { columnWidth: 20, columnGap: 5, indent: 0, hangLimit: 0, squeezeLimit: 0 },
    paper: { width: 640, height: 920, margins: { inner: 80, outer: 58, top: 78, bottom: 100 }, firstPageSide: 'right' },
  })
  const paper = result.paper.pages[0]!
  const column = paper.items[0]!.column
  const tokens = column.tokens.map((placed) => {
    const measured = provider.measure(placed.token, 20)
    return { ...placed, draw: measured.draw, naturalAdvance: measured.advance }
  })
  // 明确构造可结构化克隆的装饰首片与续片；不从兼容横排 items 提取。
  const imageBox = { x: 350, y: 150, width: 100, height: 100 }
  const line = { text: '图注片段', x: 350, y: 251, width: 100, height: 15, baseline: 263 }
  const note = { text: '笔记续片', x: 170, y: 95, width: 100, height: 15, baseline: 107 }
  const decorations = [
    { kind: 'heading', em: 20, columns: [{ ...column, tokens: [{ ...tokens[0]!, draw: { ...tokens[0]!.draw!, text: '题' }, box: { ...tokens[0]!.box, x: 470 } }] }] },
    { kind: 'image', image: { file: 'a.png' }, imageBox, fontSize: 12, lines: [line] },
    { kind: 'image', image: { file: 'on-previous-page.png' }, imageBox: null, fontSize: 12, lines: [{ ...line, text: '图注续片' }] },
    { kind: 'note', box: { x: 160, y: 82, width: 160, height: 70 }, lines: [note], fontSize: 13 },
  ]
  const readyPaper = { ...paper, items: [{ ...paper.items[0]!, column: { ...column, tokens } }], decorations } as unknown as typeof paper
  const page: RealBookTexturePage = { pageNumber: 1, chapterTitle: '', items: [], vertical: { page: readyPaper, em: 20, columnWidth: 20, family: 'serif', fontEpoch: 1 } }
  ctx.measureText.mockClear()
  return { ctx, canvas, page, tokens }
}

describe('竖排分页到真实书籍纹理', () => {
  it('复用排位、绘制各类片段并按物理页侧落页码', () => {
    const { ctx, canvas, page, tokens } = setup()
    const image = { width: 200, height: 100 } as unknown as CanvasImageSource
    const plan = structuredClone(buildPageTexturePlan(page, style))
    expect(plan.side).toBe('right')
    expect(textureImageFiles(plan)).toEqual(['a.png'])
    expect(plan.lines).toEqual([])
    expect(drawPageTexture(plan, { ...style, images: new Map([['a.png', image]]) })).toBe(canvas)
    expect([canvas.width, canvas.height]).toEqual([1280, 1840])
    expect(ctx.measureText).not.toHaveBeenCalled()
    expect(ctx.fillText.mock.calls.map((call) => call[0])).toEqual(['1', '中', 'AB', '12', '」', '题', '图注片段', '图注续片', '笔记续片'])
    expect(ctx.fillText).toHaveBeenCalledWith('1', 582, plan.footerBaseline)
    expect(ctx.fillText).toHaveBeenCalledWith('中', tokens[0]!.box.x + 5, tokens[0]!.box.y + 13)
    expect(ctx.fillText).toHaveBeenCalledWith('笔记续片', 170, 107)
    expect(ctx.drawImage).toHaveBeenCalledWith(image, 350, 175, 100, 50)
    expect(tokens.map((t) => t.token.text).join('')).toBe('中AB12”')
    const signature = textureStyleSignature(page, style)
    expect(signature).not.toBe(textureStyleSignature({ ...page, vertical: { ...page.vertical!, fontEpoch: 2 } }, style))
    expect(signature).not.toBe(textureStyleSignature(page, { ...style, imageEpoch: 1 }))
  })

  it('Worker 收到可克隆几何和图附件，倍率分别缓存；自定义字体留在主线程', async () => {
    const { ctx, page } = setup()
    const workers: FakeWorker[] = []
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null
      postMessage = vi.fn()
      terminate = vi.fn()
      constructor() { workers.push(this) }
    }
    vi.stubGlobal('Worker', FakeWorker)
    vi.stubGlobal('OffscreenCanvas', class {})
    const image = {} as CanvasImageSource
    const imageBitmap = { close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn(async () => imageBitmap))
    const photoStyle = { ...style, images: new Map([['a.png', image]]) }
    const rasterizer = new RealBookTextureRasterizer()
    const placeholder = new THREE.Texture()
    const plan = buildPageTexturePlan(page, style)
    expect(rasterizer.get('paper', plan, photoStyle, 2, placeholder)).toBe(placeholder)
    await vi.waitFor(() => expect(workers[0]!.postMessage).toHaveBeenCalledTimes(1))
    const [message, transfers] = workers[0]!.postMessage.mock.calls[0]!
    expect(structuredClone({ ...message, images: undefined }).plan.vertical.page.items).toHaveLength(1)
    expect(transfers).toEqual([imageBitmap])
    const outputBitmap = { close: vi.fn() }
    workers[0]!.onmessage?.({ data: { t: 'done', id: message.id, bitmap: outputBitmap } })
    expect(rasterizer.get('paper', plan, photoStyle, 2, placeholder)).not.toBe(placeholder)
    expect(rasterizer.get('paper', plan, photoStyle, 1, placeholder)).toBe(placeholder)
    await vi.waitFor(() => expect(workers[0]!.postMessage).toHaveBeenCalledTimes(2))
    const customPlan = { ...plan, vertical: { ...plan.vertical!, family: '"spbf-custom", serif' } }
    rasterizer.get('custom', customPlan, style, 2, placeholder)
    expect(workers[0]!.postMessage).toHaveBeenCalledTimes(2)
    expect(ctx.measureText).not.toHaveBeenCalled()
    expect(ctx.strokeRect).toHaveBeenCalled()
    rasterizer.dispose()
    expect(outputBitmap.close).toHaveBeenCalledOnce()
  })
})
