/**
 * 阅读 agent 的阅读坐标与防剧透围栏（纯逻辑，不读写磁盘、不碰 IPC）。
 *
 * 两类入口：
 * 1. `normalizeAiReadingContext`：把渲染端/外部调用传来的可选用 `readingContext` 收敛成安全形状。
 * 2. `resolveReadingFence`：根据当前阅读坐标 + 已读前沿算出每个章节能读到的正文，正文由调用方
 *    注入的 `loadBody` 读取并在本模块内按坐标裁剪（客户端摘录从不作为正文来源）。
 */
import { createHash } from 'node:crypto'
import { renderedParagraphs } from '../shared/aiText'
import type { AiReadingContext, ReadFrontier } from '../shared/types'

export interface ReadingChapterRef {
  id: string
  index: number
  title: string
  status: string
}

export interface NormalizedReadingSelection {
  chapterId?: string
  start?: number
  end?: number
  excerpt?: string
}

export type NormalizedAiReadingContext = Omit<AiReadingContext, 'selection'> & {
  selection?: NormalizedReadingSelection
}

function safeNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function boundedText(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxChars) : undefined
}

/** 只接受 JSON 形状的阅读坐标；脏值整段丢弃或丢对应字段，不抛错。 */
export function normalizeAiReadingContext(value: unknown): NormalizedAiReadingContext | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const chapterId = boundedText(raw.chapterId, 200)
  if (!chapterId) return undefined
  const paragraphIndex = safeNonNegativeInteger(raw.paragraphIndex)
  const characterOffset = safeNonNegativeInteger(raw.characterOffset)
  const bodyHash = boundedText(raw.bodyHash, 128)
  let selection: NormalizedReadingSelection | undefined
  if (raw.selection && typeof raw.selection === 'object' && !Array.isArray(raw.selection)) {
    const candidate = raw.selection as Record<string, unknown>
    const selectionChapterId = boundedText(candidate.chapterId, 200)
    const start = safeNonNegativeInteger(candidate.start)
    const end = safeNonNegativeInteger(candidate.end)
    const excerpt = boundedText(candidate.excerpt, 2000)
    const boundedSelection: NormalizedReadingSelection = {
      ...(selectionChapterId ? { chapterId: selectionChapterId } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(end !== undefined && (start === undefined || end >= start) ? { end } : {}),
      ...(excerpt ? { excerpt } : {}),
    }
    if (Object.keys(boundedSelection).length > 0) selection = boundedSelection
  }
  return {
    chapterId,
    ...(paragraphIndex !== undefined ? { paragraphIndex } : {}),
    ...(characterOffset !== undefined ? { characterOffset } : {}),
    ...(bodyHash ? { bodyHash } : {}),
    ...(selection ? { selection } : {}),
  }
}

function bodyHashOf(body: string): string {
  return createHash('sha256').update(body).digest('hex')
}

function clipBodyAt(body: string, paragraphIndex: number, characterOffset: number): { body: string; full: boolean } {
  const paragraphs = renderedParagraphs(body)
  if (!paragraphs.length) return { body: '', full: false }
  const index = Math.max(0, Math.min(paragraphs.length - 1, paragraphIndex))
  const offset = Math.max(0, Math.min(paragraphs[index]!.length, characterOffset))
  const clipped = [...paragraphs.slice(0, index), paragraphs[index]!.slice(0, offset)].filter(Boolean).join('\n\n')
  return {
    body: clipped,
    full: index === paragraphs.length - 1 && offset >= paragraphs[index]!.length,
  }
}

export interface ReadingBoundary {
  chapterId: string
  chapterIndex: number
  paragraphIndex: number
  characterOffset: number
  source: 'context' | 'frontier'
}

export interface ReadingFenceOptions {
  ordered: readonly ReadingChapterRef[]
  frontier: ReadFrontier
  recallScope: 'book' | 'progress'
  /** 没有阅读坐标时用于报错/兜底的当前章。 */
  fallbackChapterId: string
  readingContext?: NormalizedAiReadingContext
  loadBody: (chapterId: string) => Promise<string>
}

export interface ReadingFence {
  recallScope: 'book' | 'progress'
  /** progress 模式下的上界；book 模式或没有进度时为 null。 */
  boundary: ReadingBoundary | null
  /** 本模式允许读取的章节（按目录顺序）。 */
  readableChapterIds: string[]
  /** 请求元数据用的已读截止章：progress 为上界章，book 为最后一章可读章。 */
  lastReadableChapterId: string | null
  isReadable: (chapterId: string) => boolean
  /** 按围栏裁剪后的章节正文；不可读或正文版本对不上时返回空串。 */
  readBody: (chapterId: string) => Promise<{ title: string; body: string; full: boolean }>
}

function fartherThan(a: ReadingBoundary, b: ReadingBoundary): boolean {
  if (a.chapterIndex !== b.chapterIndex) return a.chapterIndex > b.chapterIndex
  if (a.paragraphIndex !== b.paragraphIndex) return a.paragraphIndex > b.paragraphIndex
  return a.characterOffset > b.characterOffset
}

function frontierBoundaryOf(ordered: readonly ReadingChapterRef[], frontier: ReadFrontier): ReadingBoundary | null {
  let found: ReadingBoundary | null = null
  for (const [position, chapter] of ordered.entries()) {
    const point = frontier.chapters[chapter.id]
    if (!point || chapter.status !== 'ready') continue
    const candidate: ReadingBoundary = {
      chapterId: chapter.id,
      chapterIndex: position,
      paragraphIndex: point.paragraphIndex,
      characterOffset: point.characterOffset,
      source: 'frontier',
    }
    if (!found || fartherThan(candidate, found)) found = candidate
  }
  return found
}

async function contextBoundaryOf(
  ordered: readonly ReadingChapterRef[],
  context: NormalizedAiReadingContext | undefined,
  loadBody: (chapterId: string) => Promise<string>,
): Promise<ReadingBoundary | null> {
  if (!context) return null
  const position = ordered.findIndex((chapter) => chapter.id === context.chapterId)
  if (position < 0 || ordered[position]!.status !== 'ready') return null
  const body = await loadBody(context.chapterId).catch(() => '')
  if (!body) return null
  if (context.bodyHash && context.bodyHash !== bodyHashOf(body)) return null
  const paragraphs = renderedParagraphs(body)
  if (!paragraphs.length) return null
  if (context.paragraphIndex === undefined) {
    return {
      chapterId: context.chapterId,
      chapterIndex: position,
      paragraphIndex: 0,
      characterOffset: 0,
      source: 'context',
    }
  }
  const paragraphIndex = Math.min(paragraphs.length - 1, context.paragraphIndex)
  const characterOffset = Math.min(paragraphs[paragraphIndex]!.length, context.characterOffset ?? 0)
  return {
    chapterId: context.chapterId,
    chapterIndex: position,
    paragraphIndex,
    characterOffset,
    source: 'context',
  }
}

export async function resolveReadingFence(options: ReadingFenceOptions): Promise<ReadingFence> {
  const ordered = [...options.ordered].sort(
    (left, right) => left.index - right.index || left.id.localeCompare(right.id),
  )
  const ready = ordered.filter((chapter) => chapter.status === 'ready')
  if (options.recallScope === 'book') {
    const readable = new Set(ready.map((chapter) => chapter.id))
    return {
      recallScope: 'book',
      boundary: null,
      readableChapterIds: [...readable],
      lastReadableChapterId: ready.at(-1)?.id ?? null,
      isReadable: (chapterId) => readable.has(chapterId),
      readBody: async (chapterId) => {
        const chapter = ordered.find((item) => item.id === chapterId)
        if (!chapter || !readable.has(chapterId)) return { title: chapter?.title ?? '', body: '', full: false }
        const body = await options.loadBody(chapterId).catch(() => '')
        return { title: chapter.title, body, full: Boolean(body) }
      },
    }
  }

  const frontierBoundary = frontierBoundaryOf(ordered, options.frontier)
  const contextBoundary = await contextBoundaryOf(ordered, options.readingContext, options.loadBody)
  let boundary: ReadingBoundary | null = frontierBoundary
  if (contextBoundary && (!boundary || fartherThan(contextBoundary, boundary))) {
    boundary = contextBoundary
  }
  if (!boundary) {
    const fallback = ordered.find((chapter) => chapter.id === options.fallbackChapterId)
    return {
      recallScope: 'progress',
      boundary: null,
      readableChapterIds: [],
      lastReadableChapterId: fallback?.id ?? null,
      isReadable: () => false,
      readBody: async (chapterId) => {
        const chapter = ordered.find((item) => item.id === chapterId)
        return { title: chapter?.title ?? '', body: '', full: false }
      },
    }
  }

  const resolvedBoundary = boundary
  const readable = new Set<string>()
  for (const [position, chapter] of ordered.entries()) {
    if (chapter.status !== 'ready') continue
    if (position < resolvedBoundary.chapterIndex) readable.add(chapter.id)
    else if (position === resolvedBoundary.chapterIndex) readable.add(chapter.id)
  }
  const readableIds = ordered.filter((chapter) => readable.has(chapter.id)).map((chapter) => chapter.id)
  const boundaryChapter = ordered[resolvedBoundary.chapterIndex]
  const boundaryBodyHash = await options
    .loadBody(resolvedBoundary.chapterId)
    .then(bodyHashOf)
    .catch(() => '')
  const boundaryIsFrontier = resolvedBoundary.source === 'frontier'

  return {
    recallScope: 'progress',
    boundary: resolvedBoundary,
    readableChapterIds: readableIds,
    lastReadableChapterId: boundaryChapter?.id ?? null,
    isReadable: (chapterId) => readable.has(chapterId),
    readBody: async (chapterId) => {
      const chapter = ordered.find((item) => item.id === chapterId)
      if (!chapter || !readable.has(chapterId)) return { title: chapter?.title ?? '', body: '', full: false }
      const body = await options.loadBody(chapterId).catch(() => '')
      if (!body) return { title: chapter.title, body: '', full: false }
      const position = ordered.findIndex((item) => item.id === chapterId)
      if (position < resolvedBoundary.chapterIndex) return { title: chapter.title, body, full: true }
      if (boundaryIsFrontier) {
        const point = options.frontier.chapters[chapterId]
        if (!point || point.bodyHash !== bodyHashOf(body)) return { title: chapter.title, body: '', full: false }
        const clipped = clipBodyAt(body, point.paragraphIndex, point.characterOffset)
        return { title: chapter.title, ...clipped }
      }
      // 当前阅读坐标来自渲染端：不信任其中的摘录，但仍然用正文 hash 校验它没和旧坐标串位。
      if (!boundaryBodyHash || boundaryBodyHash !== bodyHashOf(body)) {
        return { title: chapter.title, body: '', full: false }
      }
      const clipped = clipBodyAt(body, resolvedBoundary.paragraphIndex, resolvedBoundary.characterOffset)
      return { title: chapter.title, ...clipped }
    },
  }
}

export interface ReadingWindowOptions {
  before?: number
  after?: number
  maxChars?: number
  /** 目标段内的字符偏移：超长单段被截断时尽量把窗口放在这个位置附近。 */
  centerOffset?: number
}

export interface ReadingWindow {
  startParagraph: number
  endParagraph: number
  centerParagraph: number
  text: string
  truncated: boolean
  hasBefore: boolean
  hasAfter: boolean
}

/** 以目标段为中心取前后若干段，带总字符上限；返回带段号的正文，模型可以直接续读。 */
export function buildReadingWindow(
  body: string,
  paragraphIndex: number,
  options: ReadingWindowOptions = {},
): ReadingWindow {
  const paragraphs = renderedParagraphs(body)
  if (!paragraphs.length) {
    return {
      startParagraph: 0,
      endParagraph: -1,
      centerParagraph: 0,
      text: '',
      truncated: false,
      hasBefore: false,
      hasAfter: false,
    }
  }
  const center = Math.max(0, Math.min(paragraphs.length - 1, Math.trunc(paragraphIndex)))
  const before = Math.max(0, Math.min(20, Math.trunc(options.before ?? 2)))
  const after = Math.max(0, Math.min(20, Math.trunc(options.after ?? 2)))
  const maxChars = Math.max(500, Math.min(8000, Math.trunc(options.maxChars ?? 4000)))
  const centerParagraph = paragraphs[center]!
  if (centerParagraph.length > maxChars) {
    const offset = Math.max(0, Math.min(centerParagraph.length, Math.trunc(options.centerOffset ?? 0)))
    const start = Math.max(0, Math.min(centerParagraph.length - maxChars, offset - Math.floor(maxChars / 2)))
    const end = Math.min(centerParagraph.length, start + maxChars)
    const sliced = `${start > 0 ? '…' : ''}${centerParagraph.slice(start, end)}${end < centerParagraph.length ? '…' : ''}`
    return {
      startParagraph: center,
      endParagraph: center,
      centerParagraph: center,
      text: `〔第${center + 1}段〕${sliced}`,
      truncated: true,
      hasBefore: center > 0 || start > 0,
      hasAfter: center < paragraphs.length - 1 || end < centerParagraph.length,
    }
  }
  let start = center
  let end = center
  let used = centerParagraph.length
  let beforeLeft = before
  let afterLeft = after
  while (beforeLeft > 0 || afterLeft > 0) {
    let advanced = false
    if (beforeLeft > 0 && start > 0) {
      const length = paragraphs[start - 1]!.length
      if (used + length <= maxChars) {
        start -= 1
        used += length
        advanced = true
      }
      beforeLeft -= 1
    }
    if (afterLeft > 0 && end < paragraphs.length - 1) {
      const length = paragraphs[end + 1]!.length
      if (used + length <= maxChars) {
        end += 1
        used += length
        advanced = true
      }
      afterLeft -= 1
    }
    if (!advanced) break
  }
  const lines: string[] = []
  for (let index = start; index <= end; index += 1) {
    lines.push(`〔第${index + 1}段〕${paragraphs[index]!}`)
  }
  return {
    startParagraph: start,
    endParagraph: end,
    centerParagraph: center,
    text: lines.join('\n\n'),
    truncated: start > 0 || end < paragraphs.length - 1,
    hasBefore: start > 0,
    hasAfter: end < paragraphs.length - 1,
  }
}

export interface ChapterSlice {
  text: string
  offset: number
  totalChars: number
  nextOffset?: number
  maxChars: number
}

/** `read_chapter` 分页：按字符切片并给出下一次续读的 offset，超长章不再一刀切丢后半段。 */
export function sliceChapterText(body: string, offset = 0, maxChars = 12000): ChapterSlice {
  const totalChars = body.length
  const limit = Math.max(1000, Math.min(16000, Math.trunc(maxChars)))
  const start = Math.max(0, Math.min(totalChars, Math.trunc(offset)))
  const end = Math.min(totalChars, start + limit)
  return {
    text: body.slice(start, end),
    offset: start,
    totalChars,
    ...(end < totalChars ? { nextOffset: end } : {}),
    maxChars: limit,
  }
}
