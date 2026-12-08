import { parseChapterImage } from '@shared/chapterImages'
import { openVerticalChapter, scanVerticalParagraphs, verticalParagraphSource, type ChapterBodyApi } from './verticalChapterSource'
import { readVerticalSourceChunk } from './verticalTextSource'
import { streamVerticalPaper, type VerticalPaperStreamEvent } from './verticalPaperStream'
import { VerticalPageCache } from './verticalPageCache'
import type { VerticalColumnConfig } from './verticalColumns'
import type { VerticalPaperGeometry } from './verticalPaperPagination'
import type { VerticalMetricsProvider } from './verticalTypography'

export interface VerticalStreamChapter { id: string; title: string }
export interface VerticalChapterPageOptions {
  api: ChapterBodyApi
  bookId: string
  chapters: readonly VerticalStreamChapter[]
  provider: VerticalMetricsProvider
  em: number
  config: Omit<VerticalColumnConfig, 'body' | 'columnHeight'>
  paper: VerticalPaperGeometry
  capacity?: number
  hasAnnotations?: boolean
}

/** 创建可重放的有限页缓存。当前仅支持无标题、无批注、无图片的正文。 */
export function createVerticalChapterPageCache(options: VerticalChapterPageOptions): VerticalPageCache {
  if (!options.bookId || !options.chapters.length || options.chapters.some((c) => !c.id)) throw new Error('增量竖排缺少书或章节')
  if (options.chapters.some((c) => c.title)) throw new Error('增量竖排暂不支持章题，请使用原有排版')
  if (options.hasAnnotations) throw new Error('增量竖排暂不支持划线或批注，请使用原有排版')
  const chapters = options.chapters.map((chapter) => ({ ...chapter }))
  async function* events(): AsyncGenerator<VerticalPaperStreamEvent> {
    for (const chapter of chapters) {
      const opened = await openVerticalChapter(options.api, options.bookId, chapter.id)
      try {
        for await (const range of scanVerticalParagraphs(opened.source)) {
          const text = verticalParagraphSource(opened.source, range)
          const prefix = await readVerticalSourceChunk(text, 0, Math.min(text.length, 65536))
          // 标记前允许空格；超过检测窗口的前导空白须保守回退。
          if (text.length > prefix.length && !prefix.trim()) throw new Error('增量竖排无法确认超长空白段是否包含图片，请使用原有排版')
          const trimmed = prefix.trimStart()
          if (text.length > prefix.length && '[图]'.startsWith(trimmed)) throw new Error('增量竖排无法确认图片标记，请使用原有排版')
          if (trimmed.startsWith('[图]') && (text.length > prefix.length || parseChapterImage(prefix))) throw new Error('增量竖排暂不支持图片，请使用原有排版')
          yield { kind: 'paragraph', source: { chapterId: chapter.id, paragraph: range.paragraph, start: 0, end: text.length }, text }
        }
      } finally { await opened.close() }
    }
  }
  return new VerticalPageCache(() => streamVerticalPaper(events(), options.provider, options.em, options.config, options.paper), options.capacity)
}
