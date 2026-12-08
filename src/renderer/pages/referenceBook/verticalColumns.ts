import { streamVerticalTokens } from './verticalTokenStream'
import { streamVerticalSourceTokens } from './verticalAsyncTokens'
import type { VerticalTextSource } from './verticalTextSource'
import {
  tokenizeVerticalText,
  type VerticalGroupMetrics,
  type VerticalMetricsProvider,
  type VerticalSourceSpan,
  type VerticalToken,
} from './verticalTypography'

export interface VerticalColumnConfig {
  /** 版心单列可用高度（逻辑像素）。 */
  columnHeight: number
  /** 单列宽度；正立字和命中盒共用此宽度。 */
  columnWidth: number
  /** 普通段首缩进，通常为两个字格。 */
  indent: number
  /** 相邻列之间的间距。 */
  columnGap: number
  /** 悬挂点号可占用的安全带高度。 */
  hangLimit: number
  /** 允许点号挤压的最大比例。 */
  squeezeLimit: number
  /** 纸面版心；省略时以原点为右上角，不限制列数。 */
  body?: { left: number; top: number; width: number; height: number }
}

export interface VerticalColumnParagraph {
  source: VerticalSourceSpan
  text: string
  noIndent?: boolean
}

export interface VerticalPlacedCaret {
  offset: number
  /** 纸面局部坐标：x 为横向，y 为竖向推进位置。 */
  x: number
  y: number
}

export interface VerticalPlacedToken {
  token: VerticalToken
  source: VerticalSourceSpan
  columnIndex: number
  /** 纸面绝对坐标的命中盒。 */
  box: { x: number; y: number; width: number; height: number }
  ink: { x: number; y: number; width: number; height: number } | null
  carets: readonly VerticalPlacedCaret[]
  advance: number
  /** 字体度量时得出的相对绘制坐标，纹理栅格化直接复用。 */
  draw?: VerticalGroupMetrics['draw']
  naturalAdvance?: number
  /** 仅在不得不打破字组时存在。 */
  forcedBreak?: boolean
}

export interface VerticalColumn {
  index: number
  /** index=0 是阅读顺序上的最右列。 */
  rightToLeftIndex: number
  /** 独立段落布局中的逻辑纸页序号和纸面列盒。 */
  pageIndex: number
  box: { x: number; y: number; width: number; height: number }
  tokens: VerticalPlacedToken[]
  used: number
  paragraphStarted: boolean
  continuation: boolean
  hardBreak: boolean
  /** 导致本列结束的原文硬换行；布局换列时为空。 */
  hardBreakSource: VerticalSourceSpan | null
}

export interface VerticalColumnLayout {
  columns: VerticalColumn[]
  diagnostics: readonly string[]
}

export interface VerticalHit {
  source: VerticalSourceSpan
  offset: number
  columnIndex: number
  token: VerticalPlacedToken
}

const NO_START = new Set(Array.from('，。、；：！？）」』》〉】〕］｝”’…—·ーゝゞ々！？．｡､,.;:!?)]}%‰ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ'))
const NO_END = new Set(Array.from('（「『《〈【〔［｛“‘(［[{·'))
const HANGABLE = new Set(Array.from('，。、；：！？．｡､'))

const firstChar = (text: string) => Array.from(text)[0] ?? ''
const lastChar = (text: string) => Array.from(text).at(-1) ?? ''

/** 断点是否会把闭合标点放到新列首、或把开放标点留在旧列末。 */
export function isVerticalBreakAllowed(previous: VerticalToken | undefined, next: VerticalToken | undefined): boolean {
  if (!previous || !next || previous.kind === 'hard-break' || next.kind === 'hard-break') return true
  return !NO_START.has(firstChar(next.text)) && !NO_END.has(lastChar(previous.text))
}

function fragmentToken(token: VerticalToken, index: number): VerticalToken {
  const start = token.boundaries[index]!
  const end = token.boundaries[index + 1]!
  return {
    ...token,
    text: token.text.slice(start - token.start, end - token.start),
    start,
    end,
    boundaries: [start, end],
  }
}

function splitForCapacity(token: VerticalToken, metrics: VerticalMetricsProvider, em: number, capacity: number): VerticalToken[] {
  const measured = metrics.measure(token, em)
  if (measured.advance <= capacity || token.boundaries.length <= 2) return [token]
  return token.boundaries.slice(0, -1).map((_, index) => fragmentToken(token, index))
}

function canHang(token: VerticalToken, advance: number, config: VerticalColumnConfig): boolean {
  return token.kind === 'glyph' && token.text.length > 0 && HANGABLE.has(lastChar(token.text)) && advance <= config.hangLimit
}

function caretPositions(token: VerticalToken, x: number, y: number, advance: number, measured: ReturnType<VerticalMetricsProvider['measure']>): VerticalPlacedCaret[] {
  // 只接受 provider 明确提供的合法位置；不凭插值伪造复杂整形的组内位置。
  const raw = token.boundaries.flatMap((offset) => {
    const caret = measured.carets.find((entry) => entry.offset === offset && Number.isFinite(entry.x) && Number.isFinite(entry.y))
    return caret ? [caret] : []
  })
  const scaleY = measured.advance > 0 ? advance / measured.advance : 1
  if (raw.length > 0) return raw.map((caret) => ({ offset: caret.offset, x: x + caret.x, y: y + caret.y * scaleY }))
  return [{ offset: token.start, x, y }, { offset: token.end, x, y: y + advance }]
}

/**
 * 以阅读顺序输出竖列：columns[0] 为最右列，列内从上向下推进。
 * 断列只回看当前列的最近边界，不依赖 DOM 或 Canvas。
 */
export function layoutVerticalColumns(
  paragraph: VerticalColumnParagraph,
  provider: VerticalMetricsProvider,
  em: number,
  config: VerticalColumnConfig,
): VerticalColumnLayout {
  const { body } = config
  if (![config.columnHeight, config.columnWidth, em].every((v) => Number.isFinite(v) && v > 0) ||
    ![config.indent, config.columnGap, config.hangLimit, config.squeezeLimit].every((v) => Number.isFinite(v) && v >= 0) ||
    config.squeezeLimit > 1 || (body && (![body.left, body.top, body.width, body.height].every(Number.isFinite) || body.width < config.columnWidth || body.height < config.columnHeight))) throw new Error('竖排列尺寸或版心无效')
  if (paragraph.source.start !== 0 || paragraph.source.end !== paragraph.text.length) throw new Error('竖排列仅支持完整段落源范围')
  const diagnostics: string[] = []
  const columns: VerticalColumn[] = []
  const perPage = body ? Math.floor((body.width + config.columnGap) / (config.columnWidth + config.columnGap)) : Infinity
  const makeColumn = (index: number): VerticalColumn => {
    const track = body ? index % perPage : index
    return { index, rightToLeftIndex: track, pageIndex: body ? Math.floor(index / perPage) : 0,
      box: { x: (body ? body.left + body.width : config.columnWidth) - config.columnWidth - track * (config.columnWidth + config.columnGap), y: body?.top ?? 0, width: config.columnWidth, height: config.columnHeight },
      tokens: [], used: 0, paragraphStarted: false, continuation: index > 0, hardBreak: false, hardBreakSource: null }
  }
  let column: VerticalColumn = makeColumn(0)
  columns.push(column)
  const tokens = tokenizeVerticalText(paragraph.text)
  const expanded = tokens.flatMap((token) => splitForCapacity(token, provider, em, config.columnHeight))
  let pendingIndent = paragraph.noIndent ? 0 : Math.min(config.indent, Math.max(0, config.columnHeight - Math.min(em, config.columnHeight)))

  const newColumn = (hardBreakSource: VerticalSourceSpan | null = null) => {
    column.hardBreak = hardBreakSource !== null
    column.hardBreakSource = hardBreakSource
    column = makeColumn(columns.length)
    columns.push(column)
    pendingIndent = 0
  }

  for (let i = 0; i < expanded.length; i++) {
    const token = expanded[i]!
    if (token.kind === 'hard-break') {
      newColumn({ ...paragraph.source, start: token.start, end: token.end })
      continue
    }
    const metrics = provider.measure(token, em)
    if (!Number.isFinite(metrics.advance) || metrics.advance <= 0) throw new Error(`竖排字组推进量无效：${token.text}`)
    let advance = metrics.advance
    const indent = column.tokens.length === 0 ? pendingIndent : 0
    const available = config.columnHeight - column.used - indent
    if (advance > available && column.tokens.length > 0) {
      const previous = expanded[i - 1]
      const legal = isVerticalBreakAllowed(previous, token)
      const safeHang = body ? Math.min(config.hangLimit, body.height - config.columnHeight) : config.hangLimit
      const hang = canHang(token, advance, { ...config, hangLimit: safeHang }) && advance <= available + safeHang
      if (!legal && !hang && previous) {
        // 在当前列内逆向寻找最近的合法边界；至少留下一个字组，避免空列循环。
        let cut = column.tokens.length - 1
        while (cut > 0 && !isVerticalBreakAllowed(column.tokens[cut - 1]?.token, column.tokens[cut]?.token)) cut--
        if (cut > 0) {
          const moved = column.tokens.splice(cut)
          const last = column.tokens[column.tokens.length - 1]!
          column.used = last.box.y - column.box.y + last.advance
          diagnostics.push(`禁则回看：${previous.text}|${token.text}`)
          newColumn()
          // 重新排回收的字组，保持原文顺序并重新计算几何。
          i -= moved.length + 1
          continue
        }
        // 不存在合法边界时保留已排内容并强制换列，确保前进。
        diagnostics.push(`强制断列（无合法禁则边界）：${previous.text}|${token.text}`)
      } else if (hang) {
        const y = column.used
        const placed: VerticalPlacedToken = {
          token, source: { ...paragraph.source, start: token.start, end: token.end }, columnIndex: column.index,
          box: { x: column.box.x, y: column.box.y + y, width: config.columnWidth, height: advance },
          ink: metrics.ink ? { ...metrics.ink, x: column.box.x + metrics.ink.x, y: column.box.y + y + metrics.ink.y } : null,
          carets: caretPositions(token, column.box.x, column.box.y + y, advance, metrics), advance,
          draw: metrics.draw, naturalAdvance: metrics.advance,
        }
        column.tokens.push(placed)
        column.used += advance
        diagnostics.push(`悬挂点号：${token.text}`)
        continue
      }
      newColumn()
    }
    const activeIndent = column.tokens.length === 0 ? pendingIndent : 0
    if (advance > config.columnHeight - activeIndent && column.tokens.length === 0) {
      const squeezed = Math.min(advance, config.columnHeight - activeIndent)
      if (squeezed > 0 && advance > squeezed && token.kind === 'glyph') {
        const ratio = squeezed / advance
        if (ratio >= 1 - config.squeezeLimit) {
          advance = squeezed
          diagnostics.push(`点号/字组挤压：${token.text}`)
        }
      }
    }
    if (advance > config.columnHeight - activeIndent && column.tokens.length === 0) {
      diagnostics.push(`强制断列：${token.text}`)
      advance = Math.min(advance, config.columnHeight - activeIndent)
    }
    const y = column.used + activeIndent
    const placed: VerticalPlacedToken = {
      token, source: { ...paragraph.source, start: token.start, end: token.end }, columnIndex: column.index,
      box: { x: column.box.x, y: column.box.y + y, width: config.columnWidth, height: advance },
      ink: metrics.ink ? { ...metrics.ink, x: column.box.x + metrics.ink.x, y: column.box.y + y + metrics.ink.y * (metrics.advance > 0 ? advance / metrics.advance : 1), height: metrics.ink.height * (metrics.advance > 0 ? advance / metrics.advance : 1) } : null,
      carets: caretPositions(token, column.box.x, column.box.y + y, advance, metrics), advance,
      draw: metrics.draw, naturalAdvance: metrics.advance,
      forcedBreak: advance !== metrics.advance,
    }
    column.tokens.push(placed)
    column.used = y + advance
    column.paragraphStarted = true
    pendingIndent = 0
  }
  // 墨迹不等同于占位盒；真实字体可能越出安全域，明确报告，不能伪装成已裁切。
  for (const item of columns.flatMap((entry) => entry.tokens)) {
    if (item.ink && body && (item.ink.x < body.left || item.ink.x + item.ink.width > body.left + body.width || item.ink.y < body.top || item.ink.y + item.ink.height > body.top + body.height)) {
      diagnostics.push(`墨迹超出版心安全域：${item.token.text}`)
    }
  }
  return { columns, diagnostics }
}

function distanceToCaret(token: VerticalPlacedToken, x: number, y: number): { offset: number; distance: number } {
  let best = token.carets[0]!
  // 纵中横的边界沿横轴，其余组使用实际 caret 坐标。
  const horizontal = token.token.orientation === 'tate-chu-yoko' && token.carets.some((caret) => caret.x !== best.x)
  const distanceOf = (caret: VerticalPlacedCaret) => horizontal ? Math.abs(x - caret.x) : Math.abs(y - caret.y)
  let distance = distanceOf(best)
  for (const caret of token.carets.slice(1)) {
    const next = distanceOf(caret)
    if (next < distance || (next === distance && caret.offset < best.offset)) { best = caret; distance = next }
  }
  return { offset: best.offset, distance }
}

/** 逐字命中：先选包含点的盒，再按 caret 最近距离；边界平局取源偏移较小者。 */
export function hitTestVerticalColumns(layout: VerticalColumnLayout, x: number, y: number, columnIndex?: number, pageIndex = 0): VerticalHit | null {
  const candidates = layout.columns
    .filter((column) => column.pageIndex === pageIndex && (columnIndex === undefined || column.index === columnIndex))
    .flatMap((column) => column.tokens.map((token) => ({ token, column })))
  const inside = candidates.filter(({ token }) => x >= token.box.x && x <= token.box.x + token.box.width && y >= token.box.y && y <= token.box.y + token.box.height)
  const pool = inside.length > 0 ? inside : candidates
  let chosen: { token: VerticalPlacedToken; column: VerticalColumn; distance: number } | null = null
  for (const item of pool) {
    const caret = distanceToCaret(item.token, x, y)
    const cross = Math.max(item.token.box.x - x, x - (item.token.box.x + item.token.box.width), 0)
    const distance = caret.distance + cross
    if (!chosen || distance < chosen.distance || (distance === chosen.distance && item.token.source.start < chosen.token.source.start)) chosen = { ...item, distance }
  }
  if (!chosen) return null
  const caret = distanceToCaret(chosen.token, x, y)
  return { source: { ...chosen.token.source, start: caret.offset, end: caret.offset }, offset: caret.offset, columnIndex: chosen.column.index, token: chosen.token }
}

/** 按列惰性断排；迭代器本身即续接状态，已产出的列不再保留。 */
type ColumnResult = { column: VerticalColumn; diagnostics: string[] }
const needToken = Symbol('need-token')
type TokenResult = IteratorResult<VerticalToken, void>

function* columnMachine(
  paragraph: { source: VerticalSourceSpan; noIndent?: boolean }, provider: VerticalMetricsProvider, em: number, config: VerticalColumnConfig,
): Generator<ColumnResult | typeof needToken, void, TokenResult | undefined> {
  const { body } = config
  if (![config.columnHeight, config.columnWidth, em].every((v) => Number.isFinite(v) && v > 0) ||
    ![config.indent, config.columnGap, config.hangLimit, config.squeezeLimit].every((v) => Number.isFinite(v) && v >= 0) ||
    config.squeezeLimit > 1 || (body && (![body.left, body.top, body.width, body.height].every(Number.isFinite) || body.width < config.columnWidth || body.height < config.columnHeight))) throw new Error('竖排列尺寸或版心无效')
  if (paragraph.source.start !== 0 || paragraph.source.end < 0) throw new Error('竖排列仅支持完整段落源范围')
  const perPage = body ? Math.floor((body.width + config.columnGap) / (config.columnWidth + config.columnGap)) : Infinity
  const makeColumn = (index: number): VerticalColumn => {
    const track = body ? index % perPage : index
    return { index, rightToLeftIndex: track, pageIndex: body ? Math.floor(index / perPage) : 0,
      box: { x: (body ? body.left + body.width : config.columnWidth) - config.columnWidth - track * (config.columnWidth + config.columnGap), y: body?.top ?? 0, width: config.columnWidth, height: config.columnHeight },
      tokens: [], used: 0, paragraphStarted: false, continuation: index > 0, hardBreak: false, hardBreakSource: null }
  }
  let queue: VerticalToken[] = []
  let column = makeColumn(0)
  let diagnostics: string[] = []
  let pendingIndent = paragraph.noIndent ? 0 : Math.min(config.indent, Math.max(0, config.columnHeight - Math.min(em, config.columnHeight)))
  const finish = (hardBreakSource: VerticalSourceSpan | null = null) => {
    column.hardBreak = hardBreakSource !== null
    column.hardBreakSource = hardBreakSource
    for (const item of column.tokens) {
      if (item.ink && body && (item.ink.x < body.left || item.ink.x + item.ink.width > body.left + body.width || item.ink.y < body.top || item.ink.y + item.ink.height > body.top + body.height)) diagnostics.push(`墨迹超出版心安全域：${item.token.text}`)
    }
    const result = { column, diagnostics }
    column = makeColumn(column.index + 1)
    diagnostics = []
    pendingIndent = 0
    return result
  }
  while (true) {
    if (!queue.length) {
      const next = yield needToken
      if (!next || next.done) break
      queue = splitForCapacity(next.value, provider, em, config.columnHeight)
    }
    const token = queue.shift()!
    if (token.kind === 'hard-break') {
      yield finish({ ...paragraph.source, start: token.start, end: token.end })
      continue
    }
    const metrics = provider.measure(token, em)
    if (!Number.isFinite(metrics.advance) || metrics.advance <= 0) throw new Error(`竖排字组推进量无效：${token.text}`)
    let advance = metrics.advance
    const indent = column.tokens.length === 0 ? pendingIndent : 0
    const available = config.columnHeight - column.used - indent
    if (advance > available && column.tokens.length > 0) {
      const previous = column.tokens.at(-1)!.token
      const legal = isVerticalBreakAllowed(previous, token)
      const safeHang = body ? Math.min(config.hangLimit, body.height - config.columnHeight) : config.hangLimit
      const hang = canHang(token, advance, { ...config, hangLimit: safeHang }) && advance <= available + safeHang
      if (!legal && !hang) {
        let cut = column.tokens.length - 1
        while (cut > 0 && !isVerticalBreakAllowed(column.tokens[cut - 1]?.token, column.tokens[cut]?.token)) cut--
        if (cut > 0) {
          const moved = column.tokens.splice(cut)
          const last = column.tokens.at(-1)!
          column.used = last.box.y - column.box.y + last.advance
          diagnostics.push(`禁则回看：${previous.text}|${token.text}`)
          queue = [...moved.map((item) => item.token), token, ...queue]
          yield finish()
          continue
        }
        diagnostics.push(`强制断列（无合法禁则边界）：${previous.text}|${token.text}`)
      } else if (hang) {
        const y = column.used
        column.tokens.push({ token, source: { ...paragraph.source, start: token.start, end: token.end }, columnIndex: column.index,
          box: { x: column.box.x, y: column.box.y + y, width: config.columnWidth, height: advance },
          ink: metrics.ink ? { ...metrics.ink, x: column.box.x + metrics.ink.x, y: column.box.y + y + metrics.ink.y } : null,
          carets: caretPositions(token, column.box.x, column.box.y + y, advance, metrics), advance, draw: metrics.draw, naturalAdvance: metrics.advance })
        column.used += advance
        diagnostics.push(`悬挂点号：${token.text}`)
        continue
      }
      yield finish()
    }
    const activeIndent = column.tokens.length === 0 ? pendingIndent : 0
    if (advance > config.columnHeight - activeIndent && column.tokens.length === 0) {
      const squeezed = Math.min(advance, config.columnHeight - activeIndent)
      if (squeezed > 0 && advance > squeezed && token.kind === 'glyph' && squeezed / advance >= 1 - config.squeezeLimit) {
        advance = squeezed
        diagnostics.push(`点号/字组挤压：${token.text}`)
      }
    }
    if (advance > config.columnHeight - activeIndent && column.tokens.length === 0) {
      diagnostics.push(`强制断列：${token.text}`)
      advance = Math.min(advance, config.columnHeight - activeIndent)
    }
    const y = column.used + activeIndent
    column.tokens.push({ token, source: { ...paragraph.source, start: token.start, end: token.end }, columnIndex: column.index,
      box: { x: column.box.x, y: column.box.y + y, width: config.columnWidth, height: advance },
      ink: metrics.ink ? { ...metrics.ink, x: column.box.x + metrics.ink.x, y: column.box.y + y + metrics.ink.y * (metrics.advance > 0 ? advance / metrics.advance : 1), height: metrics.ink.height * (metrics.advance > 0 ? advance / metrics.advance : 1) } : null,
      carets: caretPositions(token, column.box.x, column.box.y + y, advance, metrics), advance,
      draw: metrics.draw, naturalAdvance: metrics.advance, forcedBreak: advance !== metrics.advance })
    column.used = y + advance
    column.paragraphStarted = true
    pendingIndent = 0
  }
  yield finish()
}

/** 既有同步段落入口。 */
export function* streamVerticalColumns(paragraph: VerticalColumnParagraph, provider: VerticalMetricsProvider, em: number, config: VerticalColumnConfig): Generator<ColumnResult> {
  if (paragraph.source.start !== 0 || paragraph.source.end !== paragraph.text.length) throw new Error('竖排列仅支持完整段落源范围')
  const tokens = streamVerticalTokens(paragraph.text)
  const machine = columnMachine(paragraph, provider, em, config)
  let step = machine.next()
  while (!step.done) {
    if (step.value === needToken) step = machine.next(tokens.next())
    else { yield step.value; step = machine.next() }
  }
}

/** 直接从异步段落读源续排，布局状态与同步入口共用。 */
export async function* streamVerticalSourceColumns(
  paragraph: { source: VerticalSourceSpan; text: VerticalTextSource; noIndent?: boolean },
  provider: VerticalMetricsProvider, em: number, config: VerticalColumnConfig,
): AsyncGenerator<ColumnResult> {
  if (paragraph.source.start !== 0 || paragraph.source.end !== paragraph.text.length) throw new Error('竖排列仅支持完整段落源范围')
  const tokens = streamVerticalSourceTokens(paragraph.text)
  const machine = columnMachine(paragraph, provider, em, config)
  try {
    let step = machine.next()
    while (!step.done) {
      if (step.value === needToken) step = machine.next(await tokens.next())
      else { yield step.value; step = machine.next() }
    }
  } finally { await tokens.return(undefined) }
}
