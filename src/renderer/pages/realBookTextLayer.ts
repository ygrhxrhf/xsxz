/**
 * WebGL 书页上的透明 DOM 文本层投影。
 *
 * Three.js 只认纹理，不认 DOM。选字、跨页选择、页内批注命中都需要 DOM 文本节点，
 * 所以这里把 4 个页角的屏幕投影换算成 CSS `matrix3d`，让透明文字层贴在弯曲纸面上。
 * 纯函数，不依赖 DOM，方便单测。
 */

import type { PageTextureLine, RealBookTexturePage, RealBookTextureStyle, RealBookTextureTextItem } from './realBookTexture'
import type { VerticalPlacedToken } from './referenceBook/verticalColumns'
import type { VerticalSourceSpan } from './referenceBook/verticalTypography'

export interface ScreenPoint {
  x: number
  y: number
}

export type PageScreenQuad = [ScreenPoint, ScreenPoint, ScreenPoint, ScreenPoint]

/** 解 8x8 线性方程组；失败时返回 null。 */
function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const size = rhs.length
  const a = matrix.map((row, rowIndex) => [...row, rhs[rowIndex]!])
  for (let col = 0; col < size; col += 1) {
    let pivot = col
    for (let row = col + 1; row < size; row += 1) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row
    }
    if (Math.abs(a[pivot]![col]!) < 1e-12) return null
    if (pivot !== col) {
      const tmp = a[col]!
      a[col] = a[pivot]!
      a[pivot] = tmp
    }
    for (let row = col + 1; row < size; row += 1) {
      const factor = a[row]![col]! / a[col]![col]!
      for (let k = col; k <= size; k += 1) a[row]![k] = a[row]![k]! - factor * a[col]![k]!
    }
  }
  const out = new Array<number>(size).fill(0)
  for (let row = size - 1; row >= 0; row -= 1) {
    let sum = a[row]![size]!
    for (let col = row + 1; col < size; col += 1) sum -= a[row]![col]! * out[col]!
    out[row] = sum / a[row]![row]!
  }
  return out
}

/**
 * 由 4 组对应点求 2D 单应（源点 logical page 0..W/0..H，目标点屏幕像素）。
 * 返回 `[h00,h01,h02,h10,h11,h12,h20,h21,h22]`，h22 归一为 1。
 */
export function homographyFromQuad(src: PageScreenQuad, dst: PageScreenQuad): number[] | null {
  if (!src || !dst || src.length < 4 || dst.length < 4) return null
  const matrix: number[][] = []
  const rhs: number[] = []
  for (let i = 0; i < 4; i += 1) {
    const [sx, sy] = [src[i]!.x, src[i]!.y]
    const [dx, dy] = [dst[i]!.x, dst[i]!.y]
    matrix.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy])
    rhs.push(dx)
    matrix.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy])
    rhs.push(dy)
  }
  const solved = solveLinearSystem(matrix, rhs)
  if (!solved) return null
  const h00 = solved[0]!
  const h01 = solved[1]!
  const h02 = solved[2]!
  const h10 = solved[3]!
  const h11 = solved[4]!
  const h12 = solved[5]!
  const h20 = solved[6]!
  const h21 = solved[7]!
  return [h00, h01, h02, h10, h11, h12, h20, h21, 1]
}

/** 把页角投影换算成 CSS matrix3d；点共线或不可逆时回退到单位矩阵。 */
export function quadToMatrix3d(src: PageScreenQuad, dst: PageScreenQuad): string {
  const h = homographyFromQuad(src, dst)
  if (!h) return 'matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)'
  const [h00, h01, h02, h10, h11, h12, h20, h21, h22] = h
  return `matrix3d(${h00},${h10},0,${h20},${h01},${h11},0,${h21},0,0,1,0,${h02},${h12},0,${h22})`
}

/** 一行里的一段划线底色（页面逻辑坐标）。 */
export interface PageMarkRect {
  x: number
  y: number
  width: number
  height: number
  color: string
}

/**
 * 划线与搜索高亮的底色块。
 *
 * 几何与 `drawPageTexture` 逐项一致：左右各外扩 1px，纵向取行盒的 18%–92%，
 * 半透明色块压在字下面。走 DOM 的页面用它画，纹理里不再重复。
 */
export function highlightRects(
  lines: readonly PageTextureLine[],
  measure: (text: string) => number,
): PageMarkRect[] {
  const out: PageMarkRect[] = []
  for (const line of lines) {
    for (const mark of line.marks) {
      const before = measure(line.text.slice(0, mark.start))
      const width = measure(line.text.slice(mark.start, mark.end))
      out.push({
        x: line.x + before - 1,
        y: line.y + line.height * 0.18,
        width: Math.max(1, width + 2),
        height: line.height * 0.74,
        color: mark.color,
      })
    }
  }
  return out
}

/** 段内「注」点：圆心在行基线上方 0.28em，直径随字号。 */
export interface PageNoteDot {
  x: number
  y: number
  diameter: number
  fontSize: number
}

export function noteDots(
  lines: readonly PageTextureLine[],
  fontSize: number,
  measure: (text: string) => number,
): PageNoteDot[] {
  const base = Math.max(8, fontSize)
  const out: PageNoteDot[] = []
  for (const line of lines) {
    for (const offset of line.noteMarks) {
      const before = measure(line.text.slice(0, offset))
      out.push({
        x: line.x + before + Math.max(2, base * 0.34),
        y: line.y + line.height * 0.76 - base * 0.28,
        diameter: Math.max(3, base * 0.18) * 2,
        fontSize: Math.max(5, base * 0.22),
      })
    }
  }
  return out
}


export interface VerticalTextRun {
  source: VerticalSourceSpan
  paragraphIndex: number
  inputIndex: number
  /** 原文；不会使用可能替换过的直排标点字形。 */
  text: string
  box: VerticalPlacedToken['box']
  carets: VerticalPlacedToken['carets']
  orientation: VerticalPlacedToken['token']['orientation']
  /** 无墨迹硬换行保留原文范围，但不参与点击或绘制高亮。 */
  hardBreak?: boolean
}

export interface VerticalNoteHit {
  id: string
  box: VerticalTextRun['box']
  text?: string
  marker?: boolean
}

export interface VerticalPageInteraction {
  width: number
  height: number
  runs: VerticalTextRun[]
  marks: PageMarkRect[]
  notes: VerticalNoteHit[]
}

type VerticalTextureTextItem = RealBookTextureTextItem & {
  chapterId?: string
  sourceParagraph?: number
  inputIndex?: number
  noteAnchors?: readonly { offset: number; id: string }[]
}

const VERTICAL_MARK_COLORS: Readonly<Record<string, string>> = {
  yellow: 'rgba(240, 185, 90, 0.34)', pink: 'rgba(206, 110, 141, 0.28)',
  green: 'rgba(101, 156, 111, 0.28)', blue: 'rgba(97, 143, 193, 0.27)',
  orange: 'rgba(216, 132, 71, 0.28)', violet: 'rgba(143, 113, 193, 0.28)',
  red: 'rgba(206, 82, 82, 0.3)', purple: 'rgba(143, 113, 193, 0.3)',
}

/** 插入点由分页器给出。按字素向外取整，并裁剪在原字盒内。 */
export function verticalRunRangeBox(run: VerticalTextRun, start: number, end: number): VerticalTextRun['box'] | null {
  if (run.hardBreak || start >= run.source.end || end <= run.source.start || start >= end) return null
  if (start <= run.source.start && end >= run.source.end) return run.box
  // 部分纵中横选区沿横轴；度量退化为侧排时通常只有 y 变化。
  const horizontal = verticalCaretUsesX(run)
  const key = horizontal ? 'x' : 'y'
  const extent = horizontal ? 'width' : 'height'
  const lo = start <= run.source.start ? run.box[key] : (run.carets.findLast((caret) => caret.offset <= start)?.[key] ?? run.box[key])
  const hi = end >= run.source.end ? run.box[key] + run.box[extent] : (run.carets.find((caret) => caret.offset >= end)?.[key] ?? run.box[key] + run.box[extent])
  const from = Math.max(run.box[key], Math.min(lo, hi))
  const to = Math.min(run.box[key] + run.box[extent], Math.max(lo, hi))
  return to > from ? { ...run.box, [key]: from, [extent]: to - from } : null
}

export function verticalCaretUsesX(run: VerticalTextRun): boolean {
  return run.orientation === 'tate-chu-yoko' && run.carets.some((caret) => caret.x !== run.carets[0]?.x)
}

/** 输入必须已定位到实际纸面侧；此处不平移、不量字、不再排版。 */
export function verticalPageInteraction(
  page: RealBookTexturePage | null,
  style?: Pick<RealBookTextureStyle, 'searchQuery' | 'highlightColors'>,
): VerticalPageInteraction | null {
  const paper = page?.vertical?.page
  if (!page || !paper) return null
  const runs: VerticalTextRun[] = []
  const marks: PageMarkRect[] = []
  const notes: VerticalNoteHit[] = []
  const decorationPage: typeof paper & { decorations?: readonly { kind: string; box: VerticalTextRun['box']; note?: { id: string; text: string } }[] } = paper
  for (const decoration of decorationPage.decorations ?? []) {
    if (decoration.kind === 'note' && decoration.note) {
      notes.push({ id: decoration.note.id, text: decoration.note.text, box: decoration.box })
    }
  }
  const textItems = page.items.filter((item): item is VerticalTextureTextItem => item.kind === 'text')
  const query = style?.searchQuery?.trim()
  const search = query && query.length <= 80 ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu') : null
  const ranges = new Map<VerticalTextureTextItem, Array<{ start: number; end: number; color: string }>>()
  for (const item of textItems) {
    const marked = item.highlights.map(({ start, end, color }) => ({ start, end,
      color: style?.highlightColors?.[color ?? ''] ?? VERTICAL_MARK_COLORS[color ?? ''] ?? VERTICAL_MARK_COLORS.yellow!,
    }))
    if (search) for (const hit of item.text.matchAll(search)) {
      marked.push({ start: hit.index, end: hit.index + hit[0].length, color: 'rgba(240, 185, 90, 0.42)' })
    }
    ranges.set(item, marked)
  }
  const markedNotes = new Set<string>()
  for (const entry of paper.items) {
    const item = textItems.find((row) => (row.chapterId === undefined || row.chapterId === entry.source.chapterId)
      && (row.sourceParagraph ?? row.originalIndex) === entry.source.paragraph
      && row.start <= entry.source.start && row.end >= entry.source.end)
    // 正文关联不明时不可把章节局部下标伪装成窗口段下标。
    if (!item) continue
    for (const placed of entry.column.tokens) {
      const { source, box, carets } = placed
      const run: VerticalTextRun = { source, box, carets, text: item.text.slice(source.start, source.end), paragraphIndex: item.originalIndex, inputIndex: item.inputIndex ?? item.originalIndex, orientation: placed.token.orientation }
      runs.push(run)
      for (const mark of ranges.get(item) ?? []) {
        const rect = verticalRunRangeBox(run, mark.start, mark.end)
        if (rect) marks.push({ ...rect, color: mark.color })
      }
      for (const anchor of item.noteAnchors ?? []) {
        if (markedNotes.has(anchor.id) || anchor.offset <= source.start || anchor.offset > source.end) continue
        const caret = carets.find((stop) => stop.offset >= anchor.offset) ?? carets.at(-1)
        const size = Math.min(12, Math.max(6, box.width * 0.36))
        // 优先放在字格右侧的列间留白内；留白过窄时交给内嵌批注卡。
        const right = entry.column.box.x + entry.column.box.width
        const room = Math.min(paper.paper.width, ...paper.items.map(({ column }) => column.box.x).filter((x) => x >= right)) - right
        if (room < size) continue
        notes.push({ id: anchor.id, box: { x: right, y: Math.max(0, (caret?.y ?? box.y) - size / 2), width: size, height: size }, marker: true })
        markedNotes.add(anchor.id)
      }
    }
    if (entry.column.hardBreakSource) {
      const { hardBreakSource: source, box } = entry.column
      runs.push({ source, box, carets: [], text: item.text.slice(source.start, source.end), paragraphIndex: item.originalIndex, inputIndex: item.inputIndex ?? item.originalIndex, orientation: 'upright', hardBreak: true })
    }
  }
  return { ...paper.paper, runs, marks, notes }
}

/** 画布对应的四角投影反解到纸面坐标，选择不依浏览器字宽或 writing-mode。 */
export function screenToPaperTransform(screen: PageScreenQuad, width: number, height: number): ((x: number, y: number) => ScreenPoint | null) | null {
  const logical: PageScreenQuad = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]
  const h = homographyFromQuad(screen, logical)
  if (!h) return null
  return (x, y) => {
    const w = h[6]! * x + h[7]! * y + 1
    if (!Number.isFinite(w) || Math.abs(w) < 1e-12) return null
    return { x: (h[0]! * x + h[1]! * y + h[2]!) / w, y: (h[3]! * x + h[4]! * y + h[5]!) / w }
  }
}
