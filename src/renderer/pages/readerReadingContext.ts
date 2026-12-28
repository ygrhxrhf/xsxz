import type { AiChatContextAnchor, AiReadingContext, Book, ChapterMeta } from '@shared/types'

/**
 * 把渲染端此刻的阅读位置/选区组装成 `ai.agentChat` 的可选 `readingContext`。
 *
 * 只带坐标，不带正文：主进程会用书库正文重新切片，客户端摘录只用于让模型知道「这一问
 * 指的是哪段话」。`bodyHash` 故意不传：阅读进度里的指纹是渲染端 FNV 哈希，与主进程
 * SHA-256 校验口径不同；主进程会重新夹紧段落与偏移，传了反而会让坐标被整体忽略。
 */
export function buildAgentReadingContext(input: {
  chapter: Pick<ChapterMeta, 'id'>
  progress?: Book['progress'] | null
  readingContext?: AiReadingContext | null
  selection?: AiChatContextAnchor | null
}): AiReadingContext {
  const chapterId = input.chapter.id
  const provided = input.readingContext?.chapterId === chapterId ? input.readingContext : null
  const progress = input.progress?.chapterId === chapterId ? input.progress : null
  const paragraphIndex = provided?.paragraphIndex ?? progress?.paragraphIndex
  const characterOffset = provided?.characterOffset ?? progress?.paragraphOffset
  const selection = input.selection
    ? {
        chapterId: input.selection.chapterId,
        ...(input.selection.start !== undefined ? { start: input.selection.start } : {}),
        ...(input.selection.end !== undefined ? { end: input.selection.end } : {}),
        excerpt: input.selection.excerpt,
      }
    : provided?.selection
  return {
    chapterId,
    ...(paragraphIndex !== undefined ? { paragraphIndex } : {}),
    ...(characterOffset !== undefined ? { characterOffset } : {}),
    ...(selection ? { selection } : {}),
  }
}
