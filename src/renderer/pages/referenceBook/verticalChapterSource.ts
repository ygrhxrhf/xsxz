import type { ChapterBodyChunkResult, ChapterBodyOpenResult, ChapterBodyField } from '@shared/types'
import { readVerticalSourceChunk, type VerticalTextSource } from './verticalTextSource'

/** 只依赖 preload 的公开接口，便于替换测试源。 */
export interface ChapterBodyApi {
  openChapterBody(bookId: string, chapterId: string): Promise<ChapterBodyOpenResult>
  readChapterBodyChunk(sessionId: string, field: ChapterBodyField, offset: number, length: number): Promise<ChapterBodyChunkResult>
  closeChapterBody(sessionId: string): Promise<{ ok: true } | { ok: false; message: string }>
}

export interface OpenVerticalChapter {
  source: VerticalTextSource
  close(): Promise<void>
}

/** 会话由调用方关闭；字段不存在时也立即关闭，避免泄漏有限的会话配额。 */
export async function openVerticalChapter(api: ChapterBodyApi, bookId: string, chapterId: string, field: ChapterBodyField = 'body'): Promise<OpenVerticalChapter> {
  const opened = await api.openChapterBody(bookId, chapterId)
  if (!opened.ok) throw new Error(opened.message)
  let closed = false
  const close = async () => {
    if (closed) return
    const result = await api.closeChapterBody(opened.sessionId)
    if (!result.ok) throw new Error(result.message)
    closed = true
  }
  const length = field === 'body' ? opened.bodyLength : opened.bodyRawLength
  if (length === null || !Number.isSafeInteger(length) || length < 0) {
    await close()
    throw new Error(`章节缺少有效的 ${field} 正文`)
  }
  return {
    source: {
      length,
      async read(offset, maxUnits) {
        if (closed) throw new Error('章节读取会话已关闭')
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > length || !Number.isSafeInteger(maxUnits) || maxUnits < 1) throw new Error('章节读取偏移或长度无效')
        if (offset === length) return ''
        const requested = Math.min(maxUnits, 65536, length - offset)
        const result = await api.readChapterBodyChunk(opened.sessionId, field, offset, requested)
        if (!result.ok) throw new Error(result.message)
        if (result.offset !== offset || result.totalLength !== length || result.nextOffset !== offset + result.text.length || !result.text.length || result.text.length > requested) throw new Error(`章节分片不连续：UTF-16 偏移 ${offset}`)
        return result.text
      },
    }, close,
  }
}

export interface VerticalParagraphRange { paragraph: number; start: number; end: number }

/** 与 splitIntoParagraphs 的 /\n{2,}/ 和 filter(Boolean) 一致；不物化段落。 */
export async function* scanVerticalParagraphs(source: VerticalTextSource, chunkSize = 16384): AsyncGenerator<VerticalParagraphRange> {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 65536) throw new Error('章节扫描分片长度无效')
  let position = 0, start = 0, paragraph = 0, newlineStart = -1, newlineCount = 0
  while (position < source.length) {
    const chunk = await readVerticalSourceChunk(source, position, chunkSize)
    for (let i = 0; i < chunk.length; i++) {
      const at = position + i
      if (chunk.charCodeAt(i) === 10) {
        if (!newlineCount) newlineStart = at
        newlineCount++
      } else {
        if (newlineCount >= 2) {
          if (newlineStart > start) yield { paragraph: paragraph++, start, end: newlineStart }
          start = at
        }
        newlineCount = 0
      }
    }
    position += chunk.length
  }
  const end = newlineCount >= 2 ? newlineStart : source.length
  if (end > start) yield { paragraph, start, end }
}

/** 段内偏移映射回章内 UTF-16 坐标，正文无需复制。 */
export function verticalParagraphSource(chapter: VerticalTextSource, range: VerticalParagraphRange): VerticalTextSource {
  if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 0 || range.end < range.start || range.end > chapter.length) throw new Error('章节段落范围无效')
  const length = range.end - range.start
  return { length, async read(offset, maxUnits) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > length || !Number.isSafeInteger(maxUnits) || maxUnits < 1) throw new Error('段落读取偏移或长度无效')
    if (offset === length) return ''
    return readVerticalSourceChunk(chapter, range.start + offset, Math.min(maxUnits, length - offset))
  } }
}
