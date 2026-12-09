import { paginateVerticalPaper, type VerticalPaperAnchor, type VerticalPaperDecoration, type VerticalPaperEvent, type VerticalPaperGeometry, type VerticalPaperOptions, type VerticalPaperPagination } from './referenceBook/verticalPaperPagination'
import { findVerticalTextPage } from './referenceBook/verticalPagination'
import { buildVerticalSource, type VerticalMetricsProvider, type VerticalSourceChapter } from './referenceBook/verticalTypography'
import type { VerticalColumnConfig } from './referenceBook/verticalColumns'
import type { RealBookAnchor, RealBookPage, RealBookPageItem, RealBookLine } from './realBookPager'
import type { RealBookNote } from './realBookNotes'

/** inputIndex 是分页输入下标；paragraph 是章内原段落；noteParagraph 是 Stage 批注使用的下标。 */
export interface VerticalRealBookChapter extends Omit<VerticalSourceChapter, 'paragraphs'> {
  paragraphs: readonly { paragraph: number; inputIndex: number; text: string; noIndent?: boolean; noteParagraph?: number }[]
}
export interface VerticalRealBookInput {
  chapters: readonly VerticalRealBookChapter[]
  /** 未指定 chapterId 时，paragraph 匹配行的 noteParagraph（缺省为 inputIndex）。 */
  notes: readonly (RealBookNote & { chapterId?: string })[]
  showNotes?: boolean
  measureHorizontal?: VerticalPaperOptions['measureHorizontal']
  provider: VerticalMetricsProvider
  em: number
  config: Omit<VerticalColumnConfig, 'body' | 'columnHeight'>
  paper: VerticalPaperGeometry
}
export interface VerticalRealBookObjectAnchor {
  id: string
  kind: VerticalPaperDecoration['kind']
  fragment: number
  anchor: VerticalPaperAnchor | null
}
export interface VerticalRealBookResult {
  pages: RealBookPage[]
  /** 纸面几何与源索引；与 pages 按相同下标对应。 */
  paper: VerticalPaperPagination
  /** Reader 输入锚点查页；段末归末页，页间断点默认下游，图片标记段归对象首片。 */
  pageForInput(anchor: { paragraph: number; offset: number }, affinity?: 'downstream' | 'upstream'): number | null
  /** 页首输入锚点明确区分章 ID；无可用原文的装饰页为 null。 */
  sourceAnchor(pageNumber: number): RealBookAnchor | null
  /** 可选按对象 ID 查询指定续片；省略 ID 时取本页第一件装饰。 */
  objectAnchor(pageNumber: number, id?: string): VerticalRealBookObjectAnchor | null
  pagesForObject(id: string): readonly number[]
}

const key = (chapterId: string, paragraph: number) => JSON.stringify([chapterId, paragraph])

export function paginateVerticalRealBook(input: VerticalRealBookInput): VerticalRealBookResult {
  const events = buildVerticalSource(input.chapters)
  type Row = VerticalRealBookChapter['paragraphs'][number] & { chapterId: string }
  const bySource = new Map<string, Row>()
  const byInput = new Map<number, Row>()
  const byNote = new Map<number, Row[]>()
  const firstByChapter = new Map<string, VerticalPaperAnchor>()
  for (const chapter of input.chapters) for (const row of chapter.paragraphs) {
    if (!Number.isSafeInteger(row.inputIndex) || row.inputIndex < 0 || byInput.has(row.inputIndex)) throw new Error('竖排输入段落下标无效或重复')
    const resolved = { ...row, chapterId: chapter.chapterId }
    byInput.set(row.inputIndex, resolved)
    bySource.set(key(chapter.chapterId, row.paragraph), resolved)
    const noteIndex = row.noteParagraph ?? row.inputIndex
    const candidates = byNote.get(noteIndex)
    if (candidates) candidates.push(resolved)
    else byNote.set(noteIndex, [resolved])
    if (!firstByChapter.has(chapter.chapterId)) firstByChapter.set(chapter.chapterId, { chapterId: chapter.chapterId, paragraph: row.paragraph, offset: 0 })
  }
  const pictureIds = new Map<string, string>()
  const paperEvents: VerticalPaperEvent[] = events.map((event) => {
    if (event.kind === 'heading') return { ...event, anchor: firstByChapter.get(event.chapterId) ?? null }
    if (event.kind === 'image') {
      pictureIds.set(key(event.anchor.chapterId, event.anchor.paragraph), event.id)
      return { ...event, anchor: { ...event.anchor, offset: 0 } }
    }
    return event
  })
  const notes = (input.showNotes === false ? [] : input.notes).map((note) => {
    const candidates = byNote.get(note.paragraph)
    const row = note.chapterId !== undefined ? bySource.get(key(note.chapterId, note.paragraph)) : candidates?.length === 1 ? candidates[0] : undefined
    if (!row || !Number.isSafeInteger(note.offset)) throw new Error(`竖排批注找不到唯一有效锚点：${note.id}`)
    const offset = Math.max(0, Math.min(note.offset, row.text.length))
    return { anchor: { chapterId: row.chapterId, paragraph: row.paragraph, offset }, note: note.tags ? { ...note, tags: [...note.tags] } : { ...note } }
  })
  const paper = paginateVerticalPaper(paperEvents, input.provider, input.em, input.config, input.paper, { notes, measureHorizontal: input.measureHorizontal })
  const objects = new Map(paper.objects.map(({ id, pageNumbers }) => [id, pageNumbers]))
  const spansByInput = new Map<number, typeof paper.index>()
  for (const span of paper.index) {
    const row = bySource.get(key(span.chapterId, span.paragraph))!
    const group = spansByInput.get(row.inputIndex)
    if (group) group.push(span)
    else spansByInput.set(row.inputIndex, [span])
  }
  const sourceAnchors: (VerticalPaperAnchor | null)[] = []
  const pages: RealBookPage[] = paper.pages.map((page) => {
    const items: RealBookPageItem[] = []
    // 横排 Stage 兼容项仅用于逻辑页、批注 ID 和图片入口；竖排绘制始终以 decorations 为准。
    const flow = [...page.items, ...page.decorations].sort((a, b) => a.track - b.track)
    let previousLines: RealBookLine[] | null = null
    for (const item of flow) {
      if (item.kind === 'column') {
        const paragraph = bySource.get(key(item.source.chapterId, item.source.paragraph))!.inputIndex
        const previous = items.at(-1)
        const line = { start: item.source.start, end: item.source.end }
        if (previousLines && previous?.kind === 'text' && previous.paragraph === paragraph && previous.end === line.start) {
          previous.end = line.end
          previousLines.push(line)
        } else {
          previousLines = [line]
          items.push({ kind: 'text', paragraph, start: line.start, end: line.end, continued: line.start > 0, lines: previousLines })
        }
        continue
      }
      previousLines = null
      const row = item.anchor && bySource.get(key(item.anchor.chapterId, item.anchor.paragraph))
      if (!row) continue
      if (item.kind === 'image' && item.imageBox) {
        items.push({ ...item.image, kind: 'image', paragraph: row.inputIndex, anchorOffset: item.anchor!.offset, displayHeight: item.imageBox.height })
      } else if (item.kind === 'note') {
        items.push({ kind: 'note', noteId: item.id, paragraph: row.inputIndex, anchorOffset: item.anchor!.offset,
          height: item.box.height, continued: item.continued, continues: item.continues, textColor: 'default', lines: [] })
      }
    }
    const first = flow[0]
    const firstText = page.firstTextAnchor
    const anchor = first?.kind === 'column' && firstText
      ? { chapterId: firstText.chapterId, paragraph: firstText.paragraph, offset: firstText.start }
      : (first?.kind === 'column' ? { chapterId: first.source.chapterId, paragraph: first.source.paragraph, offset: first.source.start } : first?.anchor ?? null)
    sourceAnchors.push(anchor)
    return { items, paragraph: anchor ? bySource.get(key(anchor.chapterId, anchor.paragraph))!.inputIndex : -1, offset: anchor?.offset ?? 0 }
  })
  return {
    pages, paper,
    pageForInput(anchor, affinity = 'downstream') {
      const source = byInput.get(anchor.paragraph)
      if (!source || !Number.isSafeInteger(anchor.offset) || anchor.offset < 0 || anchor.offset > source.text.length) return null
      const pictureId = pictureIds.get(key(source.chapterId, source.paragraph))
      if (pictureId) return objects.get(pictureId)?.[0] ?? null
      return findVerticalTextPage(spansByInput.get(anchor.paragraph) ?? [], { chapterId: source.chapterId, paragraph: source.paragraph, offset: anchor.offset }, affinity)?.pageNumber ?? null
    },
    sourceAnchor(pageNumber) {
      return Number.isSafeInteger(pageNumber) ? sourceAnchors[pageNumber] ?? null : null
    },
    objectAnchor(pageNumber, id) {
      const decorations = Number.isSafeInteger(pageNumber) ? paper.pages[pageNumber]?.decorations : undefined
      const item = id === undefined ? decorations?.[0] : decorations?.find((entry) => entry.id === id)
      return item ? { id: item.id, kind: item.kind, fragment: item.fragment, anchor: item.anchor } : null
    },
    pagesForObject(id) { return objects.get(id) ?? [] },
  }
}
