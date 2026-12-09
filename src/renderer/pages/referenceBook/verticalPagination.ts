import { streamVerticalColumns, type VerticalColumn, type VerticalColumnConfig } from './verticalColumns'
import { type VerticalMetricsProvider, type VerticalParagraphId, type VerticalSourceSpan } from './verticalTypography'

/** 仅接收真实正文；调用方须先检查其他源事件，不得静默跳过。 */
export interface VerticalTextParagraph {
  source: VerticalSourceSpan
  text: string
  noIndent?: boolean
}

export interface VerticalTextPageItem {
  kind: 'column'
  /** 页内阅读顺序，从右向左；并非纸面坐标。 */
  track: number
  source: VerticalSourceSpan
  /** 断列器的段内临时几何，不是本页纸面坐标；禁止用于绘制和命中。 */
  column: VerticalColumn
}

export interface VerticalTextPage {
  pageKey: string
  pageNumber: number
  items: VerticalTextPageItem[]
  firstTextAnchor: VerticalSourceSpan | null
}

export interface VerticalPageIndexEntry extends VerticalSourceSpan {
  pageKey: string
  pageNumber: number
}

export interface VerticalTextPagination {
  pages: VerticalTextPage[]
  index: VerticalPageIndexEntry[]
  diagnostics: { source: VerticalParagraphId; message: string }[]
}

/** 明确拒绝本阶段尚不能保留语义的输入，避免误把正文分页当完整章分页。 */
export function requireVerticalTextEvents(events: readonly { kind: string }[]): void {
  const unsupported = [...new Set(events.filter((event) => event.kind !== 'paragraph').map((event) => event.kind))]
  if (unsupported.length) throw new Error(`竖排正文分页不支持的事件：${unsupported.join('、')}；标题、图片、图注和批注尚未支持`)
}

/** 完整段落一次断列，再逐列装页；输出仅供正文顺序和索引测试，不提供页纸面几何。 */
export function paginateVerticalText(
  paragraphs: readonly VerticalTextParagraph[],
  provider: VerticalMetricsProvider,
  em: number,
  config: VerticalColumnConfig,
  tracksPerPage: number,
): VerticalTextPagination {
  if (!Number.isSafeInteger(tracksPerPage) || tracksPerPage < 1) throw new Error('每页列数必须是正整数')
  const pages: VerticalTextPage[] = []
  const index: VerticalPageIndexEntry[] = []
  const diagnostics: VerticalTextPagination['diagnostics'] = []
  const seen = new Set<string>()
  let page: VerticalTextPage | undefined
  for (const paragraph of paragraphs) {
    const { source, text } = paragraph
    const id = JSON.stringify([source.chapterId, source.paragraph])
    if (!source.chapterId || !Number.isSafeInteger(source.paragraph) || source.paragraph < 0 || seen.has(id)) throw new Error(`竖排正文段落身份无效或重复：${id}`)
    if (source.start !== 0 || source.end !== text.length) throw new Error(`竖排分页只接受完整段落：${id}`)
    seen.add(id)
    let nextOffset = 0
    for (const part of streamVerticalColumns(paragraph, provider, em, config)) {
      const { column } = part
      diagnostics.push(...part.diagnostics.map((message) => ({ source: { chapterId: source.chapterId, paragraph: source.paragraph }, message })))
      if (!page || page.items.length === tracksPerPage) {
        const pageNumber = pages.length
        page = { pageKey: `vertical-text-${pageNumber}`, pageNumber, items: [], firstTextAnchor: null }
        pages.push(page)
      }
      const ranges = [...column.tokens.map((token) => token.source), ...(column.hardBreakSource ? [column.hardBreakSource] : [])]
      for (const range of ranges) {
        if (range.chapterId !== source.chapterId || range.paragraph !== source.paragraph || range.start !== nextOffset || range.end <= range.start || range.end > text.length) {
          throw new Error(`竖排断列源范围不连续：${id}/${nextOffset}`)
        }
        nextOffset = range.end
      }
      const span = { ...source, start: ranges[0]?.start ?? nextOffset, end: nextOffset }
      page.items.push({ kind: 'column', track: page.items.length, source: span, column })
      // 段末硬换行产生的空续列不是新源范围；空段本身仍保留零长度锚点。
      if (span.start !== span.end || text.length === 0) {
        if (!page.firstTextAnchor) page.firstTextAnchor = { ...span, end: span.start }
        const previous = index[index.length - 1]
        if (previous && previous.chapterId === source.chapterId && previous.paragraph === source.paragraph && previous.pageNumber === page.pageNumber && previous.end === span.start) previous.end = span.end
        else index.push({ ...span, pageKey: page.pageKey, pageNumber: page.pageNumber })
      }
    }
    if (nextOffset !== text.length) throw new Error(`竖排断列遗漏源文本：${id}/${nextOffset}`)
  }
  return { pages, index, diagnostics }
}

/** 只查询精确段落；页间断点默认下游，段末无后继时保留末页。 */
export function findVerticalTextPage(
  index: readonly VerticalPageIndexEntry[],
  anchor: VerticalParagraphId & { offset: number },
  affinity: 'downstream' | 'upstream' = 'downstream',
): VerticalPageIndexEntry | null {
  if (!Number.isSafeInteger(anchor.offset) || anchor.offset < 0) return null
  const entries = index.filter((entry) => entry.chapterId === anchor.chapterId && entry.paragraph === anchor.paragraph)
  if (!entries.length || anchor.offset > entries[entries.length - 1]!.end) return null
  let low = 0
  let high = entries.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (entries[mid]!.start <= anchor.offset) low = mid + 1
    else high = mid
  }
  let at = low - 1
  if (at < 0) return null
  if (affinity === 'upstream' && at > 0 && entries[at]!.start === anchor.offset && entries[at - 1]!.end === anchor.offset) at--
  const found = entries[at]!
  return anchor.offset <= found.end ? found : null
}
