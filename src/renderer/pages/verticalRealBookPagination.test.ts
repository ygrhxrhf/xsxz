import { describe, expect, it } from 'vitest'
import { paginateVerticalRealBook, type VerticalRealBookInput } from './verticalRealBookPagination'
import type { VerticalMetricsProvider } from './referenceBook/verticalTypography'

const provider: VerticalMetricsProvider = {
  version: 'test',
  measure: (token, em) => ({ advance: em, ink: null, carets: [{ offset: token.start, x: 0, y: 0 }, { offset: token.end, x: 0, y: em }], draw: null }),
}
const input: VerticalRealBookInput = {
  chapters: [
    { chapterId: 'a', title: '', paragraphs: [{ paragraph: 7, inputIndex: 0, text: '甲乙丙丁戊己庚辛' }] },
    { chapterId: 'b', title: '', paragraphs: [{ paragraph: 7, inputIndex: 1, text: '壬癸' }] },
  ], notes: [], provider, em: 10,
  config: { columnWidth: 10, columnGap: 0, indent: 0, hangLimit: 0, squeezeLimit: 0 },
  paper: { width: 20, height: 20, margins: { inner: 0, outer: 0, top: 0, bottom: 0 }, firstPageSide: 'right' },
}

const note = (paragraph: number) => ({ id: 'note-1', paragraph, offset: 2, text: '甲乙'.repeat(6), source: 'user' as const, createdAt: '' })

describe('竖排纸面与真实书籍页模型适配', () => {
  it('投影非连续章内段号到输入下标，保留列和纸面几何', () => {
    const result = paginateVerticalRealBook(input)
    expect(result.pages).toHaveLength(3)
    expect(result.pages[0]!.items[0]).toMatchObject({ paragraph: 0, start: 0, end: 4, lines: [{ start: 0, end: 2 }, { start: 2, end: 4 }] })
    expect(result.pages[1]!.items[0]).toMatchObject({ paragraph: 0, start: 4, continued: true })
    expect(result.sourceAnchor(2)).toEqual({ chapterId: 'b', paragraph: 7, offset: 0 })
    expect(result.paper.pages[0]!.items[0]!.column.box.x).toBe(10)
    expect(result.pageForInput({ paragraph: 0, offset: 4 })).toBe(1)
    expect(result.pageForInput({ paragraph: 0, offset: 4 }, 'upstream')).toBe(0)
    expect(result.pageForInput({ paragraph: 0, offset: 8 })).toBe(1)
    expect(result.pageForInput({ paragraph: 0, offset: 9 })).toBeNull()
    expect(result.pageForInput({ paragraph: 9, offset: 0 })).toBeNull()
  })
  it('重复输入行和无法定位的批注明确报错', () => {
    expect(() => paginateVerticalRealBook({ ...input, notes: [note(99)] })).toThrow('批注')
    expect(() => paginateVerticalRealBook({ ...input, chapters: [{ ...input.chapters[0]!, paragraphs: [{ paragraph: 7, inputIndex: 0, text: '甲' }, { paragraph: 8, inputIndex: 0, text: '乙' }] }] })).toThrow('重复')
  })
  it('重复标题只渲染一次却保留原段落索引；合成标题无正文源字符', () => {
    const result = paginateVerticalRealBook({ ...input, chapters: [{ chapterId: 'a', title: '章题', paragraphs: [
      { paragraph: 5, inputIndex: 2, text: '章题' }, { paragraph: 8, inputIndex: 3, text: '正文' },
    ] }] })
    const first = result.paper.pages[0]!
    expect(first.decorations[0]).toMatchObject({ kind: 'heading', source: { chapterId: 'a', paragraph: 5, start: 0, end: 2 } })
    expect(first.items.map(({ source }) => source.paragraph)).toEqual([8])
    expect(result.pageForInput({ paragraph: 2, offset: 2 })).toBe(0)
    expect(result.pageForInput({ paragraph: 3, offset: 0 })).toBe(0)
    expect(result.sourceAnchor(0)).toEqual({ chapterId: 'a', paragraph: 5, offset: 0 })
    const generated = paginateVerticalRealBook({ ...input, chapters: [{ ...input.chapters[0]!, title: '章题' }] })
    expect(generated.paper.pages[0]!.decorations[0]).toMatchObject({ kind: 'heading', source: null })
    expect(generated.paper.index[0]).toMatchObject({ paragraph: 7, start: 0, end: 2 })
    const titleOnly = paginateVerticalRealBook({ ...input, chapters: [{ chapterId: 'empty', title: '章题', paragraphs: [] }] })
    expect(titleOnly.paper.pages[0]!.decorations[0]?.kind).toBe('heading')
    expect(titleOnly.sourceAnchor(0)).toBeNull()
  })
  it('图片标记和图注续页定位到对象，不把编码加入正文索引', () => {
    const marker = '[图]a.png|20|30|' + '图注'.repeat(10)
    const result = paginateVerticalRealBook({ ...input, chapters: [{ ...input.chapters[0]!, title: '图题', paragraphs: [
      { paragraph: 7, inputIndex: 0, text: marker }, { paragraph: 8, inputIndex: 1, text: '正文' },
    ] }] })
    expect(result.paper.pages[0]!.decorations.map(({ kind }) => kind)).toEqual(['heading', 'image'])
    const image = result.paper.pages[0]!.decorations[1]!
    const pages = result.pagesForObject(image.id)
    expect(pages.length).toBeGreaterThan(1)
    expect(result.pageForInput({ paragraph: 0, offset: marker.length })).toBe(pages[0])
    expect(result.sourceAnchor(pages[1]!)).toEqual({ chapterId: 'a', paragraph: 7, offset: 0 })
    expect(result.objectAnchor(pages[1]!, image.id)).toMatchObject({ kind: 'image', fragment: 1 })
    expect(result.paper.index.every((span) => span.paragraph === 8)).toBe(true)
    expect(result.pages[0]!.items[0]?.kind).toBe('image')
  })
  it('兼容 Stage 的批注段号，定位续页并且不抢占正文偏移', () => {
    const config = { ...input, chapters: [{ ...input.chapters[0]!, paragraphs: [{ paragraph: 7, inputIndex: 0, noteParagraph: 12, text: '甲乙丙丁' }] }], notes: [note(12)] }
    const result = paginateVerticalRealBook(config)
    const notes = result.pagesForObject('note-1')
    expect(notes.length).toBeGreaterThan(1)
    expect(result.pageForInput({ paragraph: 0, offset: 2 })).toBeGreaterThanOrEqual(notes.at(-1)!)
    expect(result.sourceAnchor(notes[1]!)).toEqual({ chapterId: 'a', paragraph: 7, offset: 2 })
    expect(result.pages[notes[1]!]!.items[0]).toMatchObject({ kind: 'note', paragraph: 0, noteId: 'note-1', continued: true })
    expect(paginateVerticalRealBook({ ...config, showNotes: false }).pagesForObject('note-1')).toEqual([])
    expect(paginateVerticalRealBook({ ...config, notes: [{ ...note(7), chapterId: 'a' }] }).pagesForObject('note-1')).toEqual(notes)
    const narrow = paginateVerticalRealBook({ ...config, paper: { ...config.paper, width: 10 } })
    const notePage = narrow.pagesForObject('note-1')[0]!
    expect(notePage).toBe(1)
    expect(narrow.pageForInput({ paragraph: 0, offset: 2 }, 'upstream')).toBe(0)
    expect(narrow.pageForInput({ paragraph: 0, offset: 2 }, 'downstream')).toBeGreaterThan(notePage)
    expect(narrow.objectAnchor(notePage, 'note-1')?.anchor).toEqual({ chapterId: 'a', paragraph: 7, offset: 2 })
  })
  it('空段保留锚点，空章节返回空页', () => {
    const empty = paginateVerticalRealBook({ ...input, chapters: [{ chapterId: 'a', title: '', paragraphs: [{ paragraph: 2, inputIndex: 4, text: '' }] }] })
    expect(empty.pageForInput({ paragraph: 4, offset: 0 })).toBe(0)
    expect(empty.sourceAnchor(0)).toEqual({ chapterId: 'a', paragraph: 2, offset: 0 })
    expect(paginateVerticalRealBook({ ...input, chapters: [] }).pages).toEqual([])
  })
})
