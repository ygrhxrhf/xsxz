import { streamVerticalColumns, type VerticalColumnConfig } from './verticalColumns'
import type { VerticalMetricsProvider } from './verticalTypography'
import type { VerticalTextParagraph, VerticalTextPage, VerticalPageIndexEntry } from './verticalPagination'

export interface VerticalTextPageBatch {
  page: VerticalTextPage
  index: VerticalPageIndexEntry[]
  diagnostics: { source: { chapterId: string; paragraph: number }; message: string }[]
}

/** 有状态迭代器；每次 next 至多生成一页，调用方丢弃旧页即可控制输出驻留量。 */
export function* streamVerticalTextPages(
  paragraphs: Iterable<VerticalTextParagraph>, provider: VerticalMetricsProvider, em: number,
  config: VerticalColumnConfig, tracksPerPage: number,
): Generator<VerticalTextPageBatch> {
  if (!Number.isSafeInteger(tracksPerPage) || tracksPerPage < 1) throw new Error('每页列数必须是正整数')
  const seen = new Set<string>()
  let number = 0
  let batch: VerticalTextPageBatch | undefined
  const create = (): VerticalTextPageBatch => ({ page: { pageKey: `vertical-text-${number}`, pageNumber: number++, items: [], firstTextAnchor: null }, index: [], diagnostics: [] })
  for (const paragraph of paragraphs) {
    const { source, text } = paragraph
    const id = JSON.stringify([source.chapterId, source.paragraph])
    if (!source.chapterId || !Number.isSafeInteger(source.paragraph) || source.paragraph < 0 || seen.has(id)) throw new Error(`竖排正文段落身份无效或重复：${id}`)
    if (source.start !== 0 || source.end !== text.length) throw new Error(`竖排分页只接受完整段落：${id}`)
    seen.add(id)
    let offset = 0
    for (const part of streamVerticalColumns(paragraph, provider, em, config)) {
      if (batch && batch.page.items.length === tracksPerPage) { yield batch; batch = undefined }
      batch ??= create()
      const { column } = part
      batch.diagnostics.push(...part.diagnostics.map((message) => ({ source: { chapterId: source.chapterId, paragraph: source.paragraph }, message })))
      const ranges = [...column.tokens.map((token) => token.source), ...(column.hardBreakSource ? [column.hardBreakSource] : [])]
      for (const range of ranges) {
        if (range.start !== offset || range.end <= range.start || range.end > text.length) throw new Error(`竖排断列源范围不连续：${id}/${offset}`)
        offset = range.end
      }
      const span = { ...source, start: ranges[0]?.start ?? offset, end: offset }
      const page = batch.page
      page.items.push({ kind: 'column', track: page.items.length, source: span, column })
      if (span.start !== span.end || text.length === 0) {
        page.firstTextAnchor ??= { ...span, end: span.start }
        const previous = batch.index.at(-1)
        if (previous && previous.chapterId === source.chapterId && previous.paragraph === source.paragraph && previous.end === span.start) previous.end = span.end
        else batch.index.push({ ...span, pageKey: page.pageKey, pageNumber: page.pageNumber })
      }
    }
    if (offset !== text.length) throw new Error(`竖排断列遗漏源文本：${id}/${offset}`)
  }
  if (batch) yield batch
}
