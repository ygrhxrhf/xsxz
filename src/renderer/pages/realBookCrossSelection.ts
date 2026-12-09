/**
 * 跨页选择的纯逻辑：坐标排序、跨页高亮盒子。
 *
 * WebGL 书页的正文是逐行绝对定位的，原生选区一旦翻页就会被重建的文本层清掉，
 * 所以跨页选择不能继续依赖 `window.getSelection()`，而是把两端记成
 * 「段落下标 + 段内偏移」，再按当前可见页的行表画伪选区。
 */

import { verticalCaretUsesX, verticalRunRangeBox, type VerticalTextRun } from './realBookTextLayer'

/** 选区一端：段落原始下标 + 段内字符偏移。 */
export interface SelectionPoint {
  paragraph: number
  /** 竖排连排跨章时排序用；paragraph 仍是原章段号。 */
  inputIndex?: number
  /** 段内偏移 */
  offset: number
}

/** 交给 Reader 的跨页选区：两端坐标 + 松手位置（工具条落点用）。 */
export interface CrossSelectionRange {
  startParagraph: number
  startOffset: number
  endParagraph: number
  endOffset: number
  startChapterId?: string
  endChapterId?: string
  startSourceParagraph?: number
  endSourceParagraph?: number
  /** 视口坐标：松手时的指针位置 */
  x: number
  y: number
}

/** 选区两端按「段落 → 段内偏移」排序；反选时也返回从前往后的一对。 */
export function orderSelection(a: SelectionPoint, b: SelectionPoint): [SelectionPoint, SelectionPoint] {
  return compareSelectionPoints(a, b) <= 0 ? [a, b] : [b, a]
}

export function compareSelectionPoints(a: SelectionPoint, b: SelectionPoint): number {
  return (a.inputIndex ?? a.paragraph) - (b.inputIndex ?? b.paragraph) || a.offset - b.offset
}

export interface CrossSelectionLine {
  /** 段落原始下标 */
  paragraphIndex: number
  /** 行首在段内的偏移 */
  start: number
  /** 行尾在段内的偏移 */
  end: number
  /** 行文字 */
  text: string
  x: number
  y: number
  height: number
}

export interface CrossLineBox {
  left: number
  top: number
  width: number
  height: number
}

/**
 * 一页里被跨页选区覆盖的高亮盒子。
 *
 * `measure` 量的是「同一字体下一段文字的宽度」，由调用方注入（画布 measureText），
 * 这样盒子与纹理里画出来的字共用一套字宽，不会错位。
 */
export function crossSelectionBoxes(
  lines: readonly CrossSelectionLine[],
  a: SelectionPoint,
  b: SelectionPoint,
  measure: (text: string) => number,
): CrossLineBox[] {
  const [from, to] = orderSelection(a, b)
  const boxes: CrossLineBox[] = []
  for (const line of lines) {
    const paragraph = line.paragraphIndex
    if (paragraph < from.paragraph || paragraph > to.paragraph) continue
    const start = paragraph === from.paragraph ? Math.max(from.offset, line.start) : line.start
    const end = paragraph === to.paragraph ? Math.min(to.offset, line.end) : line.end
    if (end <= start) continue
    const localStart = Math.max(0, Math.min(line.text.length, start - line.start))
    const localEnd = Math.max(localStart, Math.min(line.text.length, end - line.start))
    const prefix = line.text.slice(0, localStart)
    const picked = line.text.slice(localStart, localEnd)
    if (!picked) continue
    const width = Math.max(1, measure(picked))
    boxes.push({
      left: line.x + measure(prefix),
      top: line.y,
      width,
      height: line.height,
    })
  }
  return boxes
}


export interface VerticalSelectionPoint extends SelectionPoint {
  chapterId: string
  sourceParagraph: number
}

/** 严格模式只从字格起选；拖过列距和缺字区域时吸附到最近字格。 */
export function verticalCaretAt(runs: readonly VerticalTextRun[], x: number, y: number, strict = false): VerticalSelectionPoint | null {
  let best: VerticalSelectionPoint | null = null
  let boxDistance = Infinity
  let caretDistance = Infinity
  for (const run of runs) {
    if (run.hardBreak || !run.carets.length) continue
    const { box, source } = run
    const dx = Math.max(0, box.x - x, x - (box.x + box.width))
    const dy = Math.max(0, box.y - y, y - (box.y + box.height))
    const distance = dx * dx + dy * dy
    if ((strict && distance > 0) || distance > boxDistance) continue
    const horizontal = verticalCaretUsesX(run)
    for (const stop of run.carets) {
      const along = Math.abs(horizontal ? x - stop.x : y - stop.y)
      if (distance === boxDistance && along >= caretDistance) continue
      boxDistance = distance
      caretDistance = along
      best = { paragraph: run.paragraphIndex, offset: stop.offset, inputIndex: run.inputIndex, chapterId: source.chapterId, sourceParagraph: source.paragraph }
    }
  }
  return best
}

export function verticalSelectionBoxes(runs: readonly VerticalTextRun[], a: SelectionPoint, b: SelectionPoint): CrossLineBox[] {
  const [from, to] = orderSelection(a, b)
  const boxes: CrossLineBox[] = []
  const lo = from.inputIndex ?? from.paragraph
  const hi = to.inputIndex ?? to.paragraph
  for (const run of runs) {
    if (run.inputIndex < lo || run.inputIndex > hi) continue
    const box = verticalRunRangeBox(run, run.inputIndex === lo ? from.offset : run.source.start,
      run.inputIndex === hi ? to.offset : run.source.end)
    if (box) boxes.push({ left: box.x, top: box.y, width: box.width, height: box.height })
  }
  return boxes
}

/** 同 Reader 批注锚点一样以两个换行连接各原段落；同段跨列、跨页没有人为换行。 */
export function verticalSelectionText(a: SelectionPoint, b: SelectionPoint, paragraphText: (paragraph: number) => string | undefined): string | null {
  const [from, to] = orderSelection(a, b)
  if (!compareSelectionPoints(from, to)) return null
  const lo = from.inputIndex ?? from.paragraph
  const hi = to.inputIndex ?? to.paragraph
  const parts: string[] = []
  for (let i = lo; i <= hi; i += 1) {
    const text = paragraphText(i)
    if (text === undefined) return null
    parts.push(text.slice(i === lo ? from.offset : 0, i === hi ? to.offset : text.length))
  }
  return parts.join('\n\n')
}
