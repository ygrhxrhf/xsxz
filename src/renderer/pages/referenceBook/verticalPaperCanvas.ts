import type { VerticalPaperPage } from './verticalPaperPagination'
import type { VerticalGroupMetrics, VerticalMetricsProvider, VerticalToken } from './verticalTypography'
import type { VerticalPlacedToken } from './verticalColumns'

type TextContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface VerticalCanvasFontOptions {
  family: string
  columnWidth: number
  weight?: string | number
  /** 字体迟到或替换后重建 provider；同一世代内量字结果不变。 */
  fontEpoch?: number
  minTateChuYokoScale?: number
}

// 用常用字形转换，不依赖字体一定覆盖 Unicode Vertical Forms 区块。
const replacement = new Map(Object.entries({
  '“': '「', '”': '」', '‘': '『', '’': '』', '｡': '。', '､': '、',
  ',': '，', '.': '。', ':': '：', ';': '；', '!': '！', '?': '？', '．': '。',
  '(': '（', ')': '）', '[': '［', ']': '］', '{': '｛', '}': '｝', '⋯': '…', '⋯⋯': '……',
}))
const cornerPoint = new Set(['，', '。', '、', '；', '：'])
const rotatedMark = /^[（）［］｛｝《》〈〉「」『』【】〔〕〖〗〘〙〚〛…—–]+$/u

/** 给调用方首屏 document.fonts.load 的样本补齐绘制用标点。 */
export function verticalFontSample(text: string): string {
  return text + [...new Set(replacement.values())].join('')
}

/** 量只用于组版；绘制直接回放布局保留的度量。 */
export function createVerticalCanvasMetricsProvider(ctx: TextContext, options: VerticalCanvasFontOptions): VerticalMetricsProvider {
  const { family, columnWidth, weight = 400, fontEpoch = 0, minTateChuYokoScale = 0.65 } = options
  if (!family || !Number.isFinite(columnWidth) || columnWidth <= 0 || !Number.isFinite(minTateChuYokoScale) || minTateChuYokoScale <= 0 || minTateChuYokoScale > 1) throw new Error('竖排字体参数无效')
  const shapes = new Map<string, VerticalGroupMetrics>()
  const position = (shape: VerticalGroupMetrics, token: VerticalToken): VerticalGroupMetrics => ({
    ...shape,
    carets: shape.carets.map((caret, i) => ({ ...caret, offset: token.boundaries[shape.carets.length === 2 && i === 1 ? token.boundaries.length - 1 : i]! })),
  })
  return {
    version: JSON.stringify(['canvas-vertical-v2', family, weight, columnWidth, minTateChuYokoScale, fontEpoch]),
    measure(token: VerticalToken, em: number): VerticalGroupMetrics {
      if (!Number.isFinite(em) || em <= 0) throw new Error('竖排字号无效')
      const key = JSON.stringify([em, token.kind, token.orientation, token.text])
      const cached = shapes.get(key)
      if (cached) return position(cached, token)
      const fontKey = `${weight} ${em}px ${family}`
      const text = token.kind === 'glyph' && token.orientation === 'upright' ? replacement.get(token.text) ?? token.text : token.text
      const mark = token.kind === 'glyph' && token.orientation === 'upright' && rotatedMark.test(text)
      const point = token.kind === 'glyph' && token.orientation === 'upright' && cornerPoint.has(text)
      ctx.save()
      let shape: VerticalGroupMetrics
      try {
        ctx.font = fontKey
        ctx.textAlign = 'left'
        ctx.textBaseline = 'alphabetic'
        ctx.direction = 'ltr'
        const m = ctx.measureText(text)
        const width = m.width
        const left = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0
        const right = Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : width
        const ascent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : em * 0.8
        const descent = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : em * 0.2
        const w = Math.max(0, left + right)
        const h = Math.max(0, ascent + descent)
        const tcyScale = Math.min(1, columnWidth / Math.max(width, w, 1))
        const sideways = mark || token.orientation === 'sideways' || (token.orientation === 'tate-chu-yoko' && tcyScale < minTateChuYokoScale)
        const verticalCells = mark ? token.boundaries.length - 1 : 1
        const advance = mark ? em * verticalCells : point ? em * 0.8 : sideways ? Math.max(width, w, em * 0.25) : em
        const scaleX = mark ? Math.min(1, advance / Math.max(w, 1))
          : sideways ? 1 : point ? Math.min(1, columnWidth * 0.42 / Math.max(w, 1)) : tcyScale
        const centerY = point ? Math.max(h / 2, advance * 0.27) : advance / 2
        const baseline = sideways
          ? { x: (columnWidth + ascent - descent) / 2, y: mark ? (advance - w * scaleX) / 2 + left * scaleX : Math.max(0, left) }
          : { x: (point ? columnWidth * 0.92 - w * scaleX : (columnWidth - w * scaleX) / 2) + left * scaleX,
              y: centerY + (ascent - descent) / 2 }
        const ink = token.kind !== 'glyph' ? null : sideways
          ? { x: baseline.x - descent, y: baseline.y - left * scaleX, width: h, height: w * scaleX }
          : { x: baseline.x - left * scaleX, y: baseline.y - ascent, width: w * scaleX, height: h }
        const inCell = token.orientation === 'tate-chu-yoko' && !sideways
        // 超长 URL/英文串将在布局拆分；避免为超长字组逐个测量所有前缀。
        const boundaries = token.boundaries.length > 65 ? [token.start, token.end] : token.boundaries
        const carets = boundaries.map((offset, index) => {
          const end = index === boundaries.length - 1
          // 西文组按前缀宽提供可用边界；竖向挤压由分页统一投影。
          const along = index === 0 ? 0 : end ? (inCell ? width : advance) : mark ? em * index
            : (sideways || inCell) ? Math.min(width, ctx.measureText(text.slice(0, offset - token.start)).width)
            : advance * index / (token.boundaries.length - 1)
          return { offset, x: inCell ? baseline.x + along * scaleX : columnWidth / 2,
            y: inCell ? em / 2 : (sideways && !mark && index > 0 && !end ? Math.min(advance, baseline.y + along) : along) }
        })
        shape = { advance, ink, carets, draw: token.kind === 'glyph' ? { text, fontKey, baseline, rotation: sideways ? 90 : 0, scaleX } : null }
      } finally { ctx.restore() }
      // 常用汉字和重复词共享度量，但长篇混排不能使缓存无上限。
      if (shapes.size >= 4096) shapes.delete(shapes.keys().next().value!)
      shapes.set(key, shape)
      return position(shape, token)
    },
  }
}

interface PaperRect { x: number; y: number; width: number; height: number }
interface AttachmentLine { text: string; x: number; baseline: number }
interface VerticalPaintOptions {
  muted?: string
  family?: string
  images?: ReadonlyMap<string, CanvasImageSource>
}

function paintImage(ctx: TextContext, box: PaperRect, image: CanvasImageSource | undefined): void {
  const source = image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number } | undefined
  const width = source?.naturalWidth ?? source?.width ?? 0
  const height = source?.naturalHeight ?? source?.height ?? 0
  if (image && width > 0 && height > 0) {
    const scale = Math.min(box.width / width, box.height / height)
    ctx.drawImage(image, box.x + (box.width - width * scale) / 2, box.y + (box.height - height * scale) / 2, width * scale, height * scale)
  } else {
    ctx.fillStyle = 'rgba(126,109,84,0.12)'
    ctx.fillRect(box.x, box.y, box.width, box.height)
    ctx.strokeStyle = 'rgba(126,109,84,0.32)'
    ctx.lineWidth = 1
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, Math.max(0, box.width - 1), Math.max(0, box.height - 1))
  }
}

/** 读同一张纸的绝对几何。不清画布、不铺纸色；调用方控制纹理倍率、背景和合成。 */
export function drawVerticalPaperPage(ctx: TextContext, page: VerticalPaperPage, provider: VerticalMetricsProvider | undefined, em: number, ink = '#241c15', options: VerticalPaintOptions = {}): void {
  const muted = options.muted || ink
  const family = options.family || 'serif'
  const paintTokens = (tokens: readonly VerticalPlacedToken[], fontSize: number, color: string) => {
    ctx.fillStyle = color
    for (const placed of tokens) {
      const { draw, naturalAdvance } = placed as VerticalPlacedToken & { draw?: VerticalGroupMetrics['draw']; naturalAdvance?: number }
      const original = draw === undefined ? provider?.measure(placed.token, fontSize) : undefined
      const paint = draw === undefined ? original?.draw : draw
      if (!paint) continue
      const advance = naturalAdvance ?? original?.advance ?? placed.advance
      const scaleY = advance > 0 ? placed.advance / advance : 1
      ctx.font = paint.fontKey
      const x = placed.box.x + paint.baseline.x
      const y = placed.box.y + paint.baseline.y * scaleY
      if (scaleY === 1 && paint.rotation === 0 && paint.scaleX === 1) {
        ctx.fillText(paint.text, x, y)
      } else {
        ctx.save()
        try {
          ctx.translate(x, y)
          if (scaleY !== 1) ctx.scale(1, scaleY)
          if (paint.rotation) ctx.rotate(paint.rotation * Math.PI / 180)
          if (paint.scaleX !== 1) ctx.scale(paint.scaleX, 1)
          ctx.fillText(paint.text, 0, 0)
        } finally { ctx.restore() }
      }
    }
  }
  const paintLines = (lines: readonly AttachmentLine[], size: number, color: string) => {
    ctx.fillStyle = color
    ctx.font = `400 ${size}px ${family}`
    for (const line of lines) ctx.fillText(line.text, line.x, line.baseline)
  }
  ctx.save()
  try {
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.direction = 'ltr'
    for (const item of page.items) paintTokens(item.column.tokens, em, ink)
    for (const item of verticalPaperDecorations(page)) {
      if (item.kind === 'heading') {
        for (const column of item.columns) paintTokens(column.tokens, item.em, ink)
      } else if (item.kind === 'image') {
        if (item.imageBox) paintImage(ctx, item.imageBox, options.images?.get(item.image.file))
        paintLines(item.lines, item.fontSize, muted)
      } else {
        ctx.fillStyle = 'rgba(153,125,83,0.12)'
        ctx.fillRect(item.box.x, item.box.y, item.box.width, item.box.height)
        paintLines(item.lines, item.fontSize, ink)
      }
    }
  } finally { ctx.restore() }
}

// 兼容旧版只含正文的纸面；装饰遵循布局约定的绝对坐标，不在光栅阶段换行。
type Decoration =
  | { kind: 'heading'; columns: readonly { tokens: readonly VerticalPlacedToken[] }[]; em: number }
  | { kind: 'image'; image: { file: string }; imageBox: PaperRect | null; lines: readonly AttachmentLine[]; fontSize: number }
  | { kind: 'note'; box: PaperRect; lines: readonly AttachmentLine[]; fontSize: number }

export function verticalPaperDecorations(page: VerticalPaperPage): readonly Decoration[] {
  return (page as VerticalPaperPage & { decorations?: readonly Decoration[] }).decorations ?? []
}

/** 过渡适配：若布局未保留 draw，将同一个排版 provider 的度量固定到纸面，再交给 Worker。 */
export function withVerticalPaintGeometry(page: VerticalPaperPage, provider: VerticalMetricsProvider, em: number): VerticalPaperPage {
  if (hasVerticalPaintGeometry(page)) return page
  const finish = <T extends { tokens: readonly VerticalPlacedToken[] }>(column: T, fontSize: number): T => ({
    ...column, tokens: column.tokens.map((placed) => {
      const measured = provider.measure(placed.token, fontSize)
      return { ...placed, draw: measured.draw, naturalAdvance: measured.advance }
    }),
  })
  return {
    ...page,
    items: page.items.map((item) => ({ ...item, column: finish(item.column, em) })),
    decorations: verticalPaperDecorations(page).map((item) => item.kind === 'heading'
      ? { ...item, columns: item.columns.map((column) => finish(column, item.em)) } : item),
  } as VerticalPaperPage
}

export function hasVerticalPaintGeometry(page: VerticalPaperPage): boolean {
  const ready = (token: VerticalPlacedToken) => Object.hasOwn(token, 'draw')
  return page.items.every((item) => item.column.tokens.every(ready)) &&
    verticalPaperDecorations(page).every((item) => item.kind !== 'heading' || item.columns.every((column) => column.tokens.every(ready)))
}
