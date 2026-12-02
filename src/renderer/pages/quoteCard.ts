/**
 * 金句卡片：把选中的句子画成一张可保存的 PNG。
 *
 * 拆成「排版计算」与「绘制」两步：排版是纯函数（可单测换行、截断、脚注），
 * 绘制只吃排版结果，渲染端在 `document.createElement('canvas')` 上落笔，零新依赖。
 * 配色跟随当前阅读主题（调用方传纸色与文字色），所以深色主题导出的也是深色卡片。
 */

export interface QuoteCardColors {
  paper: string
  text: string
}

export interface QuoteCardInput {
  /** 高亮的那句话 */
  quote: string
  bookTitle: string
  author?: string
  chapterTitle?: string
  colors: QuoteCardColors
  /** 卡片宽高（px）；缺省竖版 3:4 */
  width?: number
  height?: number
}

export interface QuoteCardLayout {
  width: number
  height: number
  padding: number
  fontSize: number
  lineHeight: number
  /** 折好行、已按上限截断的正文行 */
  lines: string[]
  truncated: boolean
  quoteTop: number
  footerTop: number
  bookLines: string[]
  /** 引号装饰的字号（左上角大引号） */
  quoteMarkSize: number
  colors: QuoteCardColors
}

export const QUOTE_CARD_DEFAULT_WIDTH = 1080
export const QUOTE_CARD_DEFAULT_HEIGHT = 1440
/** 卡面正文最多这么多行，超出按最后一行加省略号。 */
const MAX_LINES = 12

/**
 * 单个字符的宽度估算（以字号为 1 单位）：西文与数字半宽，CJK / 全角标点全宽。
 * 绘制阶段不做二次量测，所以排版与出图共用这一套宽度，行数永远一致。
 */
function charWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  if (code < 0x2e80) return 0.55
  return 1
}

function measureLine(text: string, fontSize: number): number {
  let width = 0
  for (const ch of text) width += charWidth(ch) * fontSize
  return width
}

/** 按可用宽度折行；已存在的换行保留为强制断行。 */
export function wrapQuoteLines(quote: string, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of quote.split(/\r?\n/)) {
    const text = paragraph.trim()
    if (!text) continue
    let current = ''
    for (const ch of text) {
      const candidate = current + ch
      if (current && measureLine(candidate, fontSize) > maxWidth) {
        lines.push(current.trimEnd())
        current = ch === ' ' ? '' : ch
      } else {
        current = candidate
      }
    }
    if (current.trim()) lines.push(current.trimEnd())
  }
  return lines
}

export function layoutQuoteCard(input: QuoteCardInput): QuoteCardLayout {
  const width = Math.max(320, Math.round(input.width ?? QUOTE_CARD_DEFAULT_WIDTH))
  const height = Math.max(320, Math.round(input.height ?? QUOTE_CARD_DEFAULT_HEIGHT))
  const padding = Math.round(width * 0.09)
  const fontSize = Math.round(width * 0.052)
  const lineHeight = Math.round(fontSize * 1.75)
  const contentWidth = width - padding * 2

  const quote = input.quote.trim() || '（无内容）'
  // 先算页脚位置，再用它反推正文能放几行——固定 12 行在长句下会压到书名/章节上。
  const bookLabel = `《${input.bookTitle.trim() || '未知书名'}》`
  const bookLines = [input.author?.trim() ? `${bookLabel} · ${input.author.trim()}` : bookLabel]
  if (input.chapterTitle?.trim()) bookLines.push(input.chapterTitle.trim())
  for (let i = 0; i < bookLines.length; i += 1) {
    while (bookLines[i]!.length > 1 && measureLine(bookLines[i]!, fontSize * 0.7) > contentWidth) {
      bookLines[i] = `${bookLines[i]!.slice(0, -2)}…`
    }
  }

  const quoteMarkSize = Math.round(fontSize * 2.4)
  const quoteTop = padding + Math.round(fontSize * 1.4)
  const footerTop = height - padding - Math.round(fontSize * 1.2) * bookLines.length
  const bodyGap = Math.round(fontSize * 0.9)
  const maxLines = Math.max(1, Math.min(MAX_LINES, Math.floor((footerTop - quoteTop - bodyGap) / lineHeight)))

  const wrapped = wrapQuoteLines(quote, fontSize, contentWidth)
  const truncated = wrapped.length > maxLines
  const lines = truncated
    ? wrapped.slice(0, maxLines).map((line, index) =>
      index === maxLines - 1 ? `${line.slice(0, Math.max(1, line.length - 1))}…` : line,
    )
    : wrapped

  return {
    width,
    height,
    padding,
    fontSize,
    lineHeight,
    lines,
    truncated,
    quoteTop,
    footerTop,
    bookLines,
    quoteMarkSize,
    colors: input.colors,
  }
}

/** 具体的地面绘制；`ctx` 由调用方提供（渲染端 canvas，测试里可以是假对象）。 */
export function drawQuoteCard(ctx: CanvasRenderingContext2D, layout: QuoteCardLayout): void {
  const { width, height, padding, fontSize, lineHeight, colors } = layout

  ctx.save()
  ctx.fillStyle = colors.paper
  ctx.fillRect(0, 0, width, height)

  // 左上角大引号：装饰性、低对比，不参与可读性判断。
  ctx.globalAlpha = 0.16
  ctx.fillStyle = colors.text
  ctx.textBaseline = 'top'
  ctx.font = `700 ${layout.quoteMarkSize}px "Songti SC", "SimSun", serif`
  ctx.fillText('“', padding - Math.round(fontSize * 0.2), layout.quoteTop - Math.round(fontSize * 1.5))
  ctx.globalAlpha = 1

  // 正文
  ctx.fillStyle = colors.text
  ctx.textBaseline = 'top'
  ctx.font = `${fontSize}px "Songti SC", "SimSun", serif`
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, padding, layout.quoteTop + index * lineHeight)
  })

  // 页脚：书名 + 作者 / 章节
  ctx.globalAlpha = 0.62
  ctx.font = `${Math.round(fontSize * 0.7)}px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`
  layout.bookLines.forEach((line, index) => {
    ctx.fillText(line, padding, layout.footerTop + index * Math.round(fontSize * 1.2))
  })
  ctx.restore()
}

/**
 * 渲染成 PNG data URL；拿不到 canvas（jsdom / 无 2d 上下文）时返回 null，
 * 调用方据此提示失败而不是抛异常。
 */
export function renderQuoteCardPng(input: QuoteCardInput): string | null {
  if (typeof document === 'undefined') return null
  try {
    const layout = layoutQuoteCard(input)
    const canvas = document.createElement('canvas')
    canvas.width = layout.width
    canvas.height = layout.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    drawQuoteCard(ctx, layout)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}
