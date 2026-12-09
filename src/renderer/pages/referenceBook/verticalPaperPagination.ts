import type { ChapterImageRef } from '@shared/chapterImages'
import type { RealBookNote } from '../realBookNotes'
import { paginateVerticalText, type VerticalTextPage, type VerticalTextPagination, type VerticalTextParagraph, type VerticalTextPageItem } from './verticalPagination'
import { type VerticalColumn, type VerticalColumnConfig } from './verticalColumns'
import { type VerticalMetricsProvider, type VerticalParagraphId, type VerticalSourceSpan } from './verticalTypography'

export interface VerticalPaperGeometry {
  width: number
  height: number
  /** 每页左、右、上、下留白；页侧变化只平移版心，不影响断页。 */
  margins: { inner: number; outer: number; top: number; bottom: number }
  firstPageSide: 'right' | 'left'
}

export type VerticalPaperAnchor = VerticalParagraphId & { offset: number }
export type VerticalPaperBox = { x: number; y: number; width: number; height: number }
export type VerticalPaperLine = VerticalPaperBox & { text: string; baseline: number }

type DecorationBase = {
  id: string
  fragment: number
  anchor: VerticalPaperAnchor | null
  track: number
  tracks: number
  box: VerticalPaperBox
  continued: boolean
  continues: boolean
}
export type VerticalPaperDecoration = DecorationBase & (
  | { kind: 'heading'; text: string; source: VerticalSourceSpan | null; columns: VerticalColumn[]; em: number }
  | { kind: 'image'; image: ChapterImageRef; imageBox: VerticalPaperBox | null; lines: VerticalPaperLine[]; fontSize: number }
  | { kind: 'note'; note: RealBookNote; lines: VerticalPaperLine[]; fontSize: number }
)

export type VerticalPaperEvent = (VerticalTextParagraph & { kind?: 'paragraph' })
  | { kind: 'heading'; id: string; chapterId: string; text: string; source: VerticalSourceSpan | null; anchor: VerticalPaperAnchor | null }
  | { kind: 'image'; id: string; anchor: VerticalPaperAnchor; image: ChapterImageRef }

export interface VerticalPaperOptions {
  notes?: readonly { anchor: VerticalPaperAnchor; note: RealBookNote }[]
  /** 同纹理附件字体的横排测量；未提供时使用按字素的近似字宽。 */
  measureHorizontal?: (text: string, fontSize: number) => number
}

export interface VerticalPaperPage extends VerticalTextPage {
  decorations: VerticalPaperDecoration[]
  side: 'left' | 'right'
  paper: { width: number; height: number }
  body: { left: number; top: number; width: number; height: number }
}

export interface VerticalPaperPagination extends Omit<VerticalTextPagination, 'pages'> {
  pages: VerticalPaperPage[]
  /** 可序列化的对象页表，续片按阅读顺序排列。 */
  objects: { id: string; kind: VerticalPaperDecoration['kind']; pageNumbers: number[] }[]
}

/** 将一个段内列的全部几何平移到分页分配的纸面轨道；不改变源偏移。 */
export function placeVerticalPaperColumn(column: VerticalColumn, x: number, y: number, track: number, pageNumber: number): VerticalColumn {
  const dx = x - column.box.x
  const dy = y - column.box.y
  const move = <T extends { x: number; y: number }>(box: T): T => ({ ...box, x: box.x + dx, y: box.y + dy })
  return {
    ...column, index: track, rightToLeftIndex: track, pageIndex: pageNumber,
    box: move(column.box),
    tokens: column.tokens.map((token) => ({
      ...token, columnIndex: track, box: move(token.box), ink: token.ink ? move(token.ink) : null,
      carets: token.carets.map(move),
    })),
  }
}

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const sourceKey = (source: VerticalParagraphId) => JSON.stringify([source.chapterId, source.paragraph])

function horizontalLines(text: string, width: number, em: number, measure?: VerticalPaperOptions['measureHorizontal']): string[] {
  const lines: string[] = []
  let line = ''
  let used = 0
  for (const { segment } of graphemes.segment(text)) {
    if (/^[\r\n\u0085\u2028\u2029]+$/u.test(segment)) {
      lines.push(line)
      line = ''
      used = 0
      continue
    }
    const measured = measure?.(segment, em)
    const advance = measured !== undefined && Number.isFinite(measured) && measured >= 0
      ? measured : (/^[\x20-\x7e]$/u.test(segment) ? 0.75 : 1.15) * em
    if (line && used + advance > width + 1e-6) {
      lines.push(line)
      line = ''
      used = 0
    }
    line += segment
    used += advance
  }
  lines.push(line)
  return lines
}

/** 在断列后按源流组版。正文列、标题及横排岛共同消费右到左的纸面轨道。 */
export function paginateVerticalPaper(
  events: readonly VerticalPaperEvent[], provider: VerticalMetricsProvider, em: number,
  config: Omit<VerticalColumnConfig, 'body' | 'columnHeight'>, paper: VerticalPaperGeometry,
  options: VerticalPaperOptions = {},
): VerticalPaperPagination {
  const { width, height, margins, firstPageSide } = paper
  if (![width, height].every((v) => Number.isFinite(v) && v > 0) ||
    ![margins.inner, margins.outer, margins.top, margins.bottom].every((v) => Number.isFinite(v) && v >= 0) ||
    (firstPageSide !== 'left' && firstPageSide !== 'right')) throw new Error('竖排纸面尺寸或留白无效')
  const bodyWidth = width - margins.inner - margins.outer
  const bodyHeight = height - margins.top - margins.bottom
  if (!Number.isFinite(em) || em <= 0 || !Number.isFinite(config.columnWidth) || config.columnWidth <= 0 ||
    ![config.columnGap, config.indent, config.hangLimit, config.squeezeLimit].every((v) => Number.isFinite(v) && v >= 0) || config.squeezeLimit > 1 ||
    bodyWidth < config.columnWidth || bodyHeight <= 0 || config.hangLimit > margins.bottom) throw new Error('竖排版心或悬挂安全带无效')
  const tracks = Math.floor((bodyWidth + config.columnGap) / (config.columnWidth + config.columnGap))
  const columnConfig = { ...config, columnHeight: bodyHeight }
  const bodyEvents = events.filter((event): event is VerticalTextParagraph => event.kind === undefined || event.kind === 'paragraph')
  const textResult = paginateVerticalText(bodyEvents, provider, em, columnConfig, tracks)
  const diagnostics = [...textResult.diagnostics]
  const columnsBySource = new Map<string, VerticalTextPageItem[]>()
  for (const { items } of textResult.pages) for (const item of items) {
    const id = sourceKey(item.source)
    const itemsBySource = columnsBySource.get(id)
    if (itemsBySource) itemsBySource.push(item)
    else columnsBySource.set(id, [item])
  }
  const pages: VerticalPaperPage[] = []
  const index: VerticalPaperPagination['index'] = []
  const objects = new Map<string, VerticalPaperPagination['objects'][number]>()
  let page: VerticalPaperPage
  let occupied = tracks
  function available(count: number): VerticalPaperPage {
    if (occupied + count <= tracks) return page
    const pageNumber = pages.length
    const side = pageNumber % 2 === 0 ? firstPageSide : firstPageSide === 'right' ? 'left' : 'right'
    const body = { left: side === 'right' ? margins.inner : margins.outer, top: margins.top, width: bodyWidth, height: bodyHeight }
    page = { pageNumber, pageKey: `vertical-text-${pageNumber}`, items: [], decorations: [], firstTextAnchor: null, side, paper: { width, height }, body }
    pages.push(page)
    occupied = 0
    return page
  }
  const pitch = config.columnWidth + config.columnGap
  const widthOf = (count: number) => count * pitch - config.columnGap
  const boxOf = (track: number, count: number): VerticalPaperBox => {
    const width = widthOf(count)
    return { x: page.body.left + bodyWidth - track * pitch - width, y: page.body.top, width, height: bodyHeight }
  }
  function addIndex(span: VerticalSourceSpan): void {
    const { pageKey, pageNumber } = page
    const previous = index.at(-1)
    if (previous && previous.pageNumber === pageNumber && previous.chapterId === span.chapterId && previous.paragraph === span.paragraph && previous.end === span.start) previous.end = span.end
    else index.push({ ...span, pageKey, pageNumber })
  }
  function place(item: VerticalTextPageItem, track: number): VerticalColumn {
    const { x, y } = boxOf(track, 1)
    const column = placeVerticalPaperColumn(item.column, x, y, track, page.pageNumber)
    for (const { ink, token } of column.tokens) {
      if (ink && (ink.x < page.body.left || ink.x + ink.width > page.body.left + page.body.width || ink.y < y || ink.y + ink.height > y + bodyHeight + config.hangLimit)) {
        const { chapterId, paragraph } = item.source
        diagnostics.push({ source: { chapterId, paragraph }, message: `墨迹超出版心安全域：${token.text}` })
      }
    }
    return column
  }
  function addDecoration(decoration: VerticalPaperDecoration): void {
    page.decorations.push(decoration)
    const known = objects.get(decoration.id)
    if (known && (known.kind !== decoration.kind || decoration.fragment === 0)) throw new Error(`竖排附件 ID 冲突：${decoration.id}`)
    if (!known) objects.set(decoration.id, { id: decoration.id, kind: decoration.kind, pageNumbers: [page.pageNumber] })
    else if (known.pageNumbers.at(-1) !== page.pageNumber) known.pageNumbers.push(page.pageNumber)
  }

  type ResolvedNote = NonNullable<VerticalPaperOptions['notes']>[number]
  const notesBySource = new Map<string, ResolvedNote[]>()
  const noteIds = new Set<string>()
  const notesSeen = new Set<string>()
  for (const entry of options.notes ?? []) {
    const { note, anchor } = entry
    if (!note.id || noteIds.has(note.id)) throw new Error(`竖排批注 ID 无效或重复：${note.id}`)
    noteIds.add(note.id)
    const key = sourceKey(anchor)
    const group = notesBySource.get(key)
    if (group) group.push(entry)
    else notesBySource.set(key, [entry])
  }
  for (const group of notesBySource.values()) group.sort((a, b) => a.anchor.offset - b.anchor.offset || (a.note.id < b.note.id ? -1 : a.note.id === b.note.id ? 0 : 1))

  // 横排岛的宽度在整页内固定，不能被本页剩下的几列挤窄。
  const imageTracks = Math.max(1, Math.ceil(tracks * 0.45))
  const noteTracks = Math.max(1, Math.ceil(tracks * 0.55))
  type Island = Extract<VerticalPaperEvent, { kind: 'image' }> | ({ kind: 'note'; id: string } & ResolvedNote)
  function placeIsland(island: Island): void {
    const count = island.kind === 'image' ? imageTracks : noteTracks
    const width = widthOf(count)
    const padding = Math.min(em * 0.35, bodyHeight * 0.08, width * 0.08)
    const innerWidth = width - 2 * padding
    const innerHeight = bodyHeight - 2 * padding
    const fontSize = Math.min(em * 0.8, innerWidth / 1.15, innerHeight / (island.kind === 'image' ? 2.8 : 1.4))
    const lineHeight = fontSize * 1.4
    const gap = Math.min(padding, innerHeight * 0.06)
    const raw = island.kind === 'image' ? island.image.caption : island.note.text
    const lines = raw || island.kind === 'note' ? horizontalLines(raw, innerWidth, fontSize, options.measureHorizontal) : []
    let cursor = 0
    let fragment = 0
    do {
      available(count)
      const box = boxOf(occupied, count)
      let imageBox: VerticalPaperBox | null = null
      let used = 0
      if (island.kind === 'image' && fragment === 0) {
        const targetHeight = Math.min(innerHeight * 0.7, innerHeight - (lines.length ? lineHeight + gap : 0))
        const ratio = island.image.width / island.image.height
        const w = Math.min(innerWidth, targetHeight * ratio)
        const h = ratio >= innerWidth / targetHeight ? innerWidth / ratio : targetHeight
        imageBox = { x: box.x + (box.width - w) / 2, y: box.y + padding, width: w, height: h }
        used = h + (lines.length ? gap : 0)
      }
      const capacity = Math.max(1, Math.floor((innerHeight - used + 1e-9) / lineHeight))
      const fragmentLines = lines.slice(cursor, cursor + capacity).map((text, row) => {
        const y = box.y + padding + used + row * lineHeight
        return { text, x: box.x + padding, y, width: innerWidth, height: lineHeight, baseline: y + fontSize }
      })
      cursor += fragmentLines.length
      box.height = 2 * padding + used + fragmentLines.length * lineHeight
      const common = { id: island.id, anchor: island.anchor, fragment, track: occupied, tracks: count, box, continued: fragment > 0, continues: cursor < lines.length, lines: fragmentLines, fontSize }
      addDecoration(island.kind === 'image' ? { ...common, kind: 'image', image: island.image, imageBox } : { ...common, kind: 'note', note: island.note })
      occupied += count
      fragment++
      // 续片从下一纸页开始，不把剩下的几列当作另一张续卡。
      if (common.continues) occupied = tracks
    } while (cursor < lines.length)
  }

  function placeNotes(anchor: VerticalParagraphId, through = Infinity): void {
    const key = sourceKey(anchor)
    const group = notesBySource.get(key)
    if (!group) return
    let used = 0
    for (const entry of group) {
      if (entry.anchor.offset > through) break
      placeIsland({ kind: 'note', id: entry.note.id, ...entry })
      notesSeen.add(entry.note.id)
      used++
    }
    if (used === group.length) notesBySource.delete(key)
    else if (used) notesBySource.set(key, group.slice(used))
  }

  function placeHeading(heading: Extract<VerticalPaperEvent, { kind: 'heading' }>, following: number): void {
    const source = heading.source ?? { chapterId: heading.chapterId, paragraph: 0, start: 0, end: heading.text.length }
    const layout = (size: number) => paginateVerticalText([{ source, text: heading.text, noIndent: true }], provider, size, columnConfig, tracks)
    let headingEm = Math.min(config.columnWidth, em * 1.14)
    let laidOut = layout(headingEm)
    let columns = laidOut.pages.flatMap(({ items }) => items)
    let gap = tracks >= 4 && following ? 1 : 0
    if (occupied + columns.length + gap + following > tracks) occupied = tracks
    if (columns.length + gap + following > tracks) gap = 0
    if (columns.length + following > tracks && headingEm > em * 0.86) {
      headingEm = em * 0.86
      laidOut = layout(headingEm)
      columns = laidOut.pages.flatMap(({ items }) => items)
    }
    diagnostics.push(...laidOut.diagnostics)
    if (following >= tracks) {
      const { chapterId, paragraph } = source
      diagnostics.push({ source: { chapterId, paragraph }, message: '章题与首组内容无法同页，已按阅读顺序紧接下一页' })
    }
    let cursor = 0
    let fragment = 0
    const reserved = following < tracks ? following + gap : 0
    const tailCapacity = tracks - reserved
    while (cursor < columns.length) {
      const left = columns.length - cursor
      // 先用整页承接长章题，留最后一小段和开篇同页。
      const count = left <= tailCapacity ? left : Math.min(tracks, left - tailCapacity)
      available(count === left ? count + reserved : count)
      const selected = columns.slice(cursor, cursor + count)
      const sourceSpan = heading.source ? { ...heading.source, start: selected[0]!.source.start, end: selected.at(-1)!.source.end } : null
      if (sourceSpan) addIndex(sourceSpan)
      const box = boxOf(occupied, count)
      const placed = selected.map((item, i) => place(item, occupied + i))
      const text = heading.text.slice(selected[0]!.source.start, selected.at(-1)!.source.end)
      const anchor = sourceSpan ? { chapterId: sourceSpan.chapterId, paragraph: sourceSpan.paragraph, offset: sourceSpan.start } : heading.anchor
      cursor += count
      addDecoration({ kind: 'heading', id: heading.id, fragment, anchor, track: occupied, tracks: count, box,
        text, source: sourceSpan, columns: placed, em: headingEm, continued: fragment > 0, continues: cursor < columns.length })
      occupied += count + (cursor === columns.length ? gap : 0)
      if (cursor < columns.length) occupied = tracks
      fragment++
    }
    if (heading.source) placeNotes(heading.source)
  }

  for (const [eventIndex, event] of events.entries()) {
    if (event.kind === 'heading') {
      const next = events[eventIndex + 1]
      const following = next?.kind === 'image' && next.anchor.chapterId === event.chapterId ? imageTracks
        : next && (next.kind === 'paragraph' || next.kind === undefined) && next.source.chapterId === event.chapterId ? 1 : 0
      placeHeading(event, following)
    } else if (event.kind === 'image') {
      placeIsland(event)
      placeNotes(event.anchor)
    } else {
      for (const item of columnsBySource.get(sourceKey(event.source)) ?? []) {
        const target = available(1)
        target.items.push({ ...item, track: occupied, column: place(item, occupied) })
        occupied++
        const { start, end } = item.source
        if (start !== end || event.text.length === 0) {
          target.firstTextAnchor ??= { ...item.source, end: start }
          addIndex(item.source)
        }
        placeNotes(item.source, end)
      }
    }
  }
  for (const id of noteIds) if (!notesSeen.has(id)) throw new Error(`竖排批注找不到锚点：${id}`)
  return { pages, index, diagnostics, objects: [...objects.values()] }
}

