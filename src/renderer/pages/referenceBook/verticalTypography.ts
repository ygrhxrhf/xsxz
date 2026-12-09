import { parseChapterImage, type ChapterImageRef } from '@shared/chapterImages'

export interface VerticalParagraphId {
  chapterId: string
  paragraph: number
}

/** 段内 UTF-16，左闭右开；仅用于真实原文。 */
export interface VerticalSourceSpan extends VerticalParagraphId {
  start: number
  end: number
}

export interface VerticalSourceChapter {
  chapterId: string
  title: string
  paragraphs: readonly { paragraph: number; text: string; noIndent?: boolean }[]
}

type VerticalSourceEvent =
  | { kind: 'heading'; id: string; chapterId: string; text: string; source: VerticalSourceSpan | null }
  | { kind: 'paragraph'; text: string; source: VerticalSourceSpan; noIndent: boolean }
  | { kind: 'image'; id: string; anchor: VerticalParagraphId; image: ChapterImageRef }

/** 竖排专用输入。章按阅读顺序、段按章内顺序；原下标无需连续。 */
export function buildVerticalSource(chapters: readonly VerticalSourceChapter[]): VerticalSourceEvent[] {
  const result: VerticalSourceEvent[] = []
  const chaptersSeen = new Set<string>()
  for (const { chapterId, title, paragraphs } of chapters) {
    if (chaptersSeen.has(chapterId)) throw new Error(`重复的竖排章 ID：${chapterId}`)
    chaptersSeen.add(chapterId)
    const headingId = JSON.stringify(['heading', chapterId])
    // 仅用去空白的形式比对重复标题；真正输出的正文保持逐个 UTF-16 单元不变。
    const titleKey = title.replace(/\s+/gu, '')
    const sourceHeading = Boolean(titleKey && paragraphs[0]?.text.replace(/\s+/gu, '') === titleKey)
    if (titleKey && !sourceHeading) {
      result.push({ kind: 'heading', id: headingId, chapterId, text: title, source: null })
    }
    let previousParagraph = -1
    for (const [index, row] of paragraphs.entries()) {
      const { paragraph, text, noIndent = false } = row
      if (!Number.isSafeInteger(paragraph) || paragraph <= previousParagraph) {
        throw new Error(`竖排原段落下标无效或未按升序：${chapterId}/${paragraph}`)
      }
      previousParagraph = paragraph
      const anchor = { chapterId, paragraph }
      const source = { ...anchor, start: 0, end: text.length }
      if (index === 0 && sourceHeading) {
        result.push({ kind: 'heading', id: headingId, chapterId, text, source })
        continue
      }
      const image = parseChapterImage(text)
      result.push(image
        ? { kind: 'image', id: JSON.stringify(['image', chapterId, paragraph]), anchor, image }
        : { kind: 'paragraph', text, source, noIndent })
    }
  }
  return result
}

interface Grapheme {
  text: string
  start: number
  end: number
}

export type VerticalOrientation = 'upright' | 'sideways' | 'tate-chu-yoko'

export type VerticalToken = Readonly<{
  kind: 'glyph' | 'space' | 'hard-break'
  text: string
  start: number
  end: number
  /** 绝对段内偏移；一个字组保留其内部的每个合法字素边界。 */
  boundaries: readonly number[]
  orientation: VerticalOrientation
  url: boolean
}>

/** 墨迹与插入点使用字组局部坐标，单位为逻辑像素；布局器统一转换到纸面。 */
export interface VerticalGroupMetrics {
  advance: number
  ink: { x: number; y: number; width: number; height: number } | null
  /** 与请求的字素边界一一对应；拿不到可靠组内整形位置时只提供两端。 */
  carets: readonly { offset: number; x: number; y: number }[]
  /** 只用于绘制；选取和复制始终以 token.text 对应的源范围为准。 */
  draw: {
    text: string
    fontKey: string
    baseline: { x: number; y: number }
    rotation: 0 | 90
    scaleX: number
  } | null
}

export interface VerticalMetricsProvider {
  version: string
  /** provider 可在纵中横不可读时返回侧排的度量及绘制变换。 */
  measure(token: VerticalToken, em: number): VerticalGroupMetrics
}

const graphemeSegmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const hardBreak = /^(?:\r\n|[\r\n\u0085\u2028\u2029])$/u
const spacing = /^\p{White_Space}+$/u
const latin = /^\p{Script=Latin}\p{Mark}*$/u
const asciiDigit = /^[0-9]$/u
const pairedMarks = new Set(['……', '——', '⋯⋯'])

/** URL 尾标点保留给中文断列；长串先在路由、查询分隔符后产生候选边界。 */
function urlTokens(raw: string, graphemes: readonly Grapheme[], start: number, end: number, emit: (from: number, to: number) => void): void {
  let from = start
  for (let i = start; i < end; i++) {
    const g = graphemes[i]
    if (g.start >= graphemes[start].start + raw.indexOf('://') + 3 && /^[/?&#=]$/u.test(g.text)) {
      emit(from, i + 1)
      from = i + 1
    }
  }
  if (from < end) emit(from, end)
}

export function tokenizeVerticalText(text: string): VerticalToken[] {
  const graphemes = Array.from(graphemeSegmenter.segment(text), ({ index, segment }) => ({
    text: segment, start: index, end: index + segment.length,
  }))
  const result: VerticalToken[] = []
  const emit = (from: number, to: number, kind: VerticalToken['kind'], orientation: VerticalOrientation, url = false) => {
    const start = graphemes[from].start
    const end = graphemes[to - 1].end
    result.push({ kind, text: text.slice(start, end), start, end,
      boundaries: [start, ...graphemes.slice(from, to).map((g) => g.end)], orientation, url })
  }
  const urlAt = /https?:\/\/[A-Z0-9._~:/?#[\]@!$&'()*+,;=%-]+/iyu
  for (let i = 0; i < graphemes.length;) {
    const g = graphemes[i]
    let end = i + 1
    if (hardBreak.test(g.text) || spacing.test(g.text)) {
      emit(i, end, hardBreak.test(g.text) ? 'hard-break' : 'space', 'upright')
      i = end
      continue
    }
    if (/^[hH]$/u.test(g.text)) {
      urlAt.lastIndex = g.start
      const raw = urlAt.exec(text)?.[0].replace(/[.,;!?)}\]']+$/u, '')
      if (raw && raw.length > raw.indexOf('://') + 3) {
        const urlEnd = g.start + raw.length
        while (end < graphemes.length && graphemes[end].end <= urlEnd) end++
        if (graphemes[end - 1].end === urlEnd) {
          urlTokens(raw, graphemes, i, end, (a, b) => emit(a, b, 'glyph', 'sideways', true))
          i = end
          continue
        }
        end = i + 1
      }
    }
    let orientation: VerticalOrientation = 'upright'
    if (asciiDigit.test(g.text)) {
      while (end < graphemes.length && asciiDigit.test(graphemes[end].text)) end++
      orientation = end - i === 2 ? 'tate-chu-yoko' : end - i > 2 ? 'sideways' : 'upright'
    } else if (latin.test(g.text)) {
      while (end < graphemes.length && latin.test(graphemes[end].text)) end++
      if (end - i > 1) orientation = 'sideways'
    } else if (end < graphemes.length && pairedMarks.has(g.text + graphemes[end].text)) {
      end++
    }
    emit(i, end, 'glyph', orientation)
    i = end
  }
  return result
}
