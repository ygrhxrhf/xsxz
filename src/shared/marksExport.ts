import type { Annotation } from './types'

/**
 * 书级标注导出 Markdown：划线 + 书签 + 备注，按章节分组，含书名/章节/时间。
 *
 * 纯函数，零 IO：主进程拿到书目与标注后直接调用，渲染进程与测试都走同一份实现。
 * 与网页侧 `exportAllWebAnnotations` 的输出语言一致（同样按归属分组、组内按时间排序），
 * 差别只是这里的归属键是章节 `chapterId`，并且区分划线/书签。
 */

export interface MarksExportChapter {
  id: string
  title: string
}

export interface MarksExportInput {
  bookTitle: string
  author?: string
  /** 目录顺序即输出顺序；不在目录里的章节排到最后。 */
  chapters: readonly MarksExportChapter[]
  annotations: readonly Annotation[]
  /** 导出时刻，缺省当前时间；测试注入固定值。 */
  exportedAt?: Date
}

/** Markdown 里会被当成语法的字符：注释与摘录都是读者原文，必须原样可读又要不破格式。 */
function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([*_`[\]<>])/g, '\\$1')
    .replace(/\r?\n+/g, ' ')
    .trim()
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 正文摘录：折行压成一行、按 Unicode 字符截断，再整体转义——先截原文，
 *  否则 150 个 `*` 转义成 300 个字符会被误判超长，`slice` 还可能切断代理对。 */
function excerptLine(excerpt: string, limit = 200): string {
  const flat = excerpt.replace(/\r?\n+/g, ' ').trim()
  const chars = [...flat]
  const clipped = chars.length <= limit ? flat : `${chars.slice(0, limit).join('')}…`
  return escapeMarkdown(clipped)
}

export function formatBookMarksMarkdown(input: MarksExportInput): string {
  const { bookTitle, author, chapters, annotations } = input
  const at = input.exportedAt ?? new Date()

  const order = new Map<string, number>()
  chapters.forEach((chapter, index) => order.set(chapter.id, index))
  const titleOf = new Map<string, string>()
  for (const chapter of chapters) titleOf.set(chapter.id, chapter.title)

  const groups = new Map<string, Annotation[]>()
  for (const item of annotations) {
    const bucket = groups.get(item.chapterId)
    if (bucket) bucket.push(item)
    else groups.set(item.chapterId, [item])
  }

  const chapterIds = [...groups.keys()].sort((a, b) => {
    const oa = order.get(a) ?? Number.MAX_SAFE_INTEGER
    const ob = order.get(b) ?? Number.MAX_SAFE_INTEGER
    return oa - ob || a.localeCompare(b)
  })

  const highlights = annotations.filter((item) => item.kind === 'highlight').length
  const bookmarks = annotations.length - highlights
  const noted = annotations.filter((item) => item.note?.trim()).length

  const lines: string[] = [
    `# 《${escapeMarkdown(bookTitle)}》标注导出`,
    '',
    `- 书名：${escapeMarkdown(bookTitle)}`,
  ]
  if (author?.trim()) lines.push(`- 作者：${escapeMarkdown(author)}`)
  lines.push(
    `- 导出时间：${formatTime(at.toISOString())}`,
    `- 共 ${annotations.length} 条（划线 ${highlights} / 书签 ${bookmarks}，其中 ${noted} 条带批注），覆盖 ${chapterIds.length} 章`,
    '',
  )

  for (const chapterId of chapterIds) {
    const items = groups.get(chapterId)!
    const title = titleOf.get(chapterId)?.trim() || '未命名章节'
    lines.push(`## ${escapeMarkdown(title)}`, '')
    const sorted = [...items].sort((a, b) => {
      const ta = Date.parse(a.createdAt)
      const tb = Date.parse(b.createdAt)
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb
      return a.start - b.start
    })
    for (const item of sorted) {
      const time = formatTime(item.createdAt)
      if (item.kind === 'bookmark') {
        lines.push(`- 书签（${time}）`)
      } else {
        lines.push(`- 「${excerptLine(item.excerpt)}」（${time}）`)
      }
      const note = item.note?.trim()
      if (note) lines.push(`  - 批注：${escapeMarkdown(note)}`)
      const tags = item.tags?.filter(Boolean) ?? []
      if (tags.length) lines.push(`  - 标签：${tags.map((tag) => `#${escapeMarkdown(tag)}`).join(' ')}`)
    }
    lines.push('')
  }

  return lines.join('\n')
}
