import { describe, expect, it } from 'vitest'
import { hitTestVerticalColumns } from './verticalColumns'
import { paginateVerticalPaper, type VerticalPaperGeometry } from './verticalPaperPagination'
import { findVerticalTextPage } from './verticalPagination'
import { type VerticalMetricsProvider } from './verticalTypography'

const metrics: VerticalMetricsProvider = {
  version: 'fixed',
  measure: (token, em) => ({ advance: em, ink: { x: 1, y: 1, width: 8, height: 8 }, carets: token.boundaries.map((offset, i) => ({ offset, x: token.orientation === 'tate-chu-yoko' ? i * 5 : 0, y: token.orientation === 'tate-chu-yoko' ? 5 : i * em })), draw: null }),
}
const paper: VerticalPaperGeometry = { width: 60, height: 40, margins: { inner: 10, outer: 5, top: 5, bottom: 5 }, firstPageSide: 'right' }
const config = { columnWidth: 10, columnGap: 5, indent: 0, hangLimit: 0, squeezeLimit: 0 }
const row = (paragraph: number, text: string) => ({ source: { chapterId: 'chapter', paragraph, start: 0, end: text.length }, text, noIndent: true })
const paginate = (rows: ReturnType<typeof row>[]) => paginateVerticalPaper(rows, metrics, 10, config, paper)

describe('竖排真实纸面轨道', () => {
  it('按版心尺寸断列装页，段落不重叠，换侧只改变水平偏移', () => {
    const result = paginate([row(0, '甲乙丙丁'), row(1, '天地玄黄宇宙')])
    expect(result.pages.map((p) => p.side)).toEqual(['right', 'left'])
    expect(result.pages.map((p) => p.body.left)).toEqual([10, 5])
    expect(result.pages[0]!.items.map((i) => i.column.box.x)).toEqual([45, 30, 15])
    expect(result.pages[1]!.items[0]!.column.box.x).toBe(40)
    expect(result.pages[0]!.items.map((i) => i.column.tokens.map((t) => t.token.text).join(''))).toEqual(['甲乙丙', '丁', '天地玄'])
    expect(result.pages[1]!.items[0]!.column.tokens.map((t) => t.token.text).join('')).toBe('黄宇宙')
    expect(findVerticalTextPage(result.index, { chapterId: 'chapter', paragraph: 1, offset: 3 })?.pageNumber).toBe(1)
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })
  it('字组、墨迹和纵中横 caret 随列平移并在每页命中真实源位置', () => {
    const result = paginate([row(0, '甲'), row(1, '12'), row(2, '天地玄黄宇宙')])
    const page = result.pages[0]!
    const item = page.items[1]!
    const token = item.column.tokens[0]!
    expect(token.box.x).toBe(30)
    expect(token.ink?.x).toBe(31)
    expect(token.carets.map((c) => c.x)).toEqual([30, 35, 40])
    const layout = { columns: page.items.map((i) => i.column), diagnostics: [] }
    expect(hitTestVerticalColumns(layout, 35, 10, undefined, page.pageNumber)?.source).toEqual({ chapterId: 'chapter', paragraph: 1, start: 1, end: 1 })
    const next = result.pages[1]!
    expect(hitTestVerticalColumns({ columns: next.items.map((i) => i.column), diagnostics: [] }, 41, 6, undefined, 1)?.source.paragraph).toBe(2)
  })
  it('拒绝无效版心与超出纸面的悬挂安全带', () => {
    expect(() => paginateVerticalPaper([], metrics, 10, config, { ...paper, width: 20 })).toThrow('版心')
    expect(() => paginateVerticalPaper([], metrics, 10, { ...config, hangLimit: 6 }, paper)).toThrow('安全带')
  })
  it('使用 640×920 纸面和左右页边距，按版心实际高度断列', () => {
    const geometry: VerticalPaperGeometry = { width: 640, height: 920, margins: { inner: 80, outer: 58, top: 78, bottom: 100 }, firstPageSide: 'right' }
    const result = paginateVerticalPaper([row(0, '甲'.repeat(800))], metrics, 20, { ...config, columnWidth: 20, columnGap: 10 }, geometry)
    expect(result.pages.length).toBeGreaterThan(1)
    expect(result.pages[0]!.body).toEqual({ left: 80, top: 78, width: 502, height: 742 })
    expect(result.pages[1]!.body.left).toBe(58)
    expect(result.pages[0]!.items[0]!.column.box).toEqual({ x: 562, y: 78, width: 20, height: 742 })
    expect(result.pages[1]!.items[0]!.column.box.x).toBe(540)
    expect(result.pages[0]!.items[0]!.source.end).toBe(37)
  })
  it('墨迹超出实际纸面安全域会产生诊断', () => {
    const overflow: VerticalMetricsProvider = { ...metrics, measure: (token, em) => ({ ...metrics.measure(token, em), ink: { x: -1, y: 0, width: 20, height: 10 } }) }
    const result = paginateVerticalPaper([row(0, '甲')], overflow, 10, config, paper)
    expect(result.diagnostics.some((d) => d.message.includes('墨迹超出'))).toBe(true)
  })
})


describe('竖排章题与横排岛组版', () => {
  const anchor = { chapterId: 'chapter', paragraph: 1, offset: 0 }
  const heading = (text: string) => ({ kind: 'heading' as const, id: 'head', chapterId: 'chapter', text, source: null, anchor })
  it('剩余轨道不足时整组换页；长标题尾片与同章正文成组', () => {
    const first = { ...row(0, '甲乙丙丁'), source: { ...row(0, '甲乙丙丁').source, chapterId: 'previous' } }
    const result = paginateVerticalPaper([first, heading('章题'), row(1, '正文')], metrics, 10, config, paper)
    expect(result.pages).toHaveLength(2)
    expect(result.pages[0]!.decorations).toEqual([])
    expect(result.pages[1]!.decorations[0]).toMatchObject({ kind: 'heading', track: 0, box: { x: 40, y: 5 }, columns: [{ box: { x: 40, y: 5 } }] })
    expect(result.pages[1]!.items[0]!.track).toBe(1)
    const title = '长章题'.repeat(9)
    const long = paginateVerticalPaper([heading(title), row(1, '正文')], metrics, 10, config, paper)
    const titles = long.pages.flatMap((p) => p.decorations)
    expect(titles.map((d) => d.kind === 'heading' && d.text).join('')).toBe(title)
    expect(long.pages.at(-1)!.items[0]?.source.paragraph).toBe(1)
    expect(long.pages.at(-1)!.decorations[0]).toMatchObject({ continued: true, continues: false })
  })
  it('等比插图与首行同页，图注及批注逐片消费且不越过后续正文', () => {
    const image = { file: 'a.png', width: 75, height: 300, caption: '👩‍👩‍👧图注'.repeat(25) }
    const note = { id: 'note', paragraph: 2, offset: 2, text: '批注'.repeat(55), source: 'user' as const, createdAt: '' }
    const result = paginateVerticalPaper([{ kind: 'image', id: 'image', anchor, image }, row(2, '甲乙丙丁戊己'), row(3, '尾')], metrics, 10, config, paper,
      { notes: [{ anchor: { ...anchor, paragraph: 2, offset: 2 }, note }] })
    const imagePieces = result.pages.flatMap((p) => p.decorations).filter((d) => d.kind === 'image')
    const notePieces = result.pages.flatMap((p) => p.decorations).filter((d) => d.kind === 'note')
    expect(imagePieces[0]!.lines.length).toBeGreaterThan(0)
    expect(imagePieces[0]!.imageBox!.width / imagePieces[0]!.imageBox!.height).toBeCloseTo(0.25)
    expect(imagePieces.slice(1).every((d) => d.imageBox === null)).toBe(true)
    expect(imagePieces.flatMap((d) => d.lines).map((l) => l.text).join('')).toBe(image.caption)
    expect(notePieces.flatMap((d) => d.lines).map((l) => l.text).join('')).toBe(note.text)
    expect(notePieces.length).toBeGreaterThan(1)
    expect(notePieces.map((d) => d.fragment)).toEqual(notePieces.map((_, i) => i))
    expect(notePieces.at(-1)).toMatchObject({ continued: true, continues: false })
    const before = findVerticalTextPage(result.index, { chapterId: 'chapter', paragraph: 2, offset: 2 })!.pageNumber
    const after = findVerticalTextPage(result.index, { chapterId: 'chapter', paragraph: 2, offset: 3 })!.pageNumber
    const notePages = result.objects.find((obj) => obj.id === note.id)!.pageNumbers
    expect(before).toBeLessThanOrEqual(notePages[0]!)
    expect(after).toBeGreaterThanOrEqual(notePages.at(-1)!)
    for (const page of result.pages) {
      const tracks = new Set(page.items.map((item) => item.track))
      for (const d of page.decorations) {
        for (let track = d.track; track < d.track + d.tracks; track++) {
          expect(tracks.has(track)).toBe(false)
          tracks.add(track)
        }
        expect(d.box.y + d.box.height).toBeLessThanOrEqual(page.body.top + page.body.height + 1e-6)
      }
    }
  })
  it('仅一列的纸面也能前进，不推空页或吞掉超长内容', () => {
    const tiny: VerticalPaperGeometry = { width: 10, height: 10, margins: { inner: 0, outer: 0, top: 0, bottom: 0 }, firstPageSide: 'left' }
    const result = paginateVerticalPaper([heading('长标题'), row(1, '正文')], metrics, 10, config, tiny)
    expect(result.pages).toHaveLength(5)
    expect(result.pages.every((p) => p.items.length + p.decorations.length > 0)).toBe(true)
    expect(result.diagnostics.some((d) => d.message.includes('无法同页'))).toBe(true)
  })
})
