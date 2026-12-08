import { streamVerticalSourceColumns, type VerticalColumnConfig } from './verticalColumns'
import { placeVerticalPaperColumn, type VerticalPaperGeometry, type VerticalPaperPage } from './verticalPaperPagination'
import type { VerticalTextSource } from './verticalTextSource'
import type { VerticalMetricsProvider, VerticalSourceSpan } from './verticalTypography'
import type { VerticalPageIndexEntry } from './verticalPagination'

export type VerticalPaperStreamEvent =
  | { kind: 'paragraph'; source: VerticalSourceSpan; text: VerticalTextSource; noIndent?: boolean }
  | { kind: 'heading' | 'image' | 'note' }
export interface VerticalPaperStreamBatch {
  page: VerticalPaperPage
  index: VerticalPageIndexEntry[]
  diagnostics: { source: { chapterId: string; paragraph: number }; message: string }[]
}

/** 正文纸面页流；暂不处理附件，遇附件立即报错，由调用方显式提示并回退。 */
export async function* streamVerticalPaper(
  events: AsyncIterable<VerticalPaperStreamEvent> | Iterable<VerticalPaperStreamEvent>,
  provider: VerticalMetricsProvider, em: number, config: Omit<VerticalColumnConfig, 'body' | 'columnHeight'>,
  paper: VerticalPaperGeometry,
): AsyncGenerator<VerticalPaperStreamBatch> {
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
  const pitch = config.columnWidth + config.columnGap
  let number = 0
  let batch: VerticalPaperStreamBatch | undefined
  const create = (): VerticalPaperStreamBatch => {
    const pageNumber = number++
    const side = pageNumber % 2 === 0 ? firstPageSide : firstPageSide === 'right' ? 'left' : 'right'
    const body = { left: side === 'right' ? margins.inner : margins.outer, top: margins.top, width: bodyWidth, height: bodyHeight }
    return { page: { pageNumber, pageKey: `vertical-text-${pageNumber}`, items: [], decorations: [], firstTextAnchor: null, side, paper: { width, height }, body }, index: [], diagnostics: [] }
  }
  let previousChapter = '', previousParagraph = -1
  for await (const event of events) {
    if (event.kind !== 'paragraph') throw new Error(`增量竖排暂不支持${event.kind === 'heading' ? '章题' : event.kind === 'image' ? '图片' : '批注'}，请回退原有排版`)
    const { source, text } = event
    if (!source.chapterId || !Number.isSafeInteger(source.paragraph) || source.paragraph < 0 || source.start !== 0 || source.end !== text.length ||
      (source.chapterId === previousChapter && source.paragraph <= previousParagraph)) throw new Error('竖排段落身份或源范围无效')
    if (source.chapterId !== previousChapter) previousParagraph = -1
    previousChapter = source.chapterId; previousParagraph = source.paragraph
    let offset = 0
    for await (const part of streamVerticalSourceColumns(event, provider, em, { ...config, columnHeight: bodyHeight })) {
      if (batch && batch.page.items.length === tracks) { yield batch; batch = undefined }
      batch ??= create()
      const { page, index, diagnostics } = batch
      const ranges = [...part.column.tokens.map((token) => token.source), ...(part.column.hardBreakSource ? [part.column.hardBreakSource] : [])]
      for (const range of ranges) {
        if (range.start !== offset || range.end <= range.start || range.end > text.length) throw new Error(`竖排断列源范围不连续：${source.chapterId}/${source.paragraph}/${offset}`)
        offset = range.end
      }
      const span = { ...source, start: ranges[0]?.start ?? offset, end: offset }
      const track = page.items.length
      const x = page.body.left + bodyWidth - track * pitch - config.columnWidth
      const column = placeVerticalPaperColumn(part.column, x, page.body.top, track, page.pageNumber)
      page.items.push({ kind: 'column', track, source: span, column })
      diagnostics.push(...part.diagnostics.map((message) => ({ source: { chapterId: source.chapterId, paragraph: source.paragraph }, message })))
      for (const { ink, token } of column.tokens) if (ink && (ink.x < page.body.left || ink.x + ink.width > page.body.left + bodyWidth || ink.y < page.body.top || ink.y + ink.height > page.body.top + bodyHeight + config.hangLimit)) diagnostics.push({ source: { chapterId: source.chapterId, paragraph: source.paragraph }, message: `墨迹超出版心安全域：${token.text}` })
      if (span.start !== span.end || text.length === 0) {
        page.firstTextAnchor ??= { ...span, end: span.start }
        const previous = index.at(-1)
        if (previous && previous.chapterId === span.chapterId && previous.paragraph === span.paragraph && previous.end === span.start) previous.end = span.end
        else index.push({ ...span, pageKey: page.pageKey, pageNumber: page.pageNumber })
      }
    }
    if (offset !== text.length) throw new Error(`竖排断列遗漏源文本：${source.chapterId}/${source.paragraph}/${offset}`)
  }
  if (batch) yield batch
}
