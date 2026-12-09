import { describe, expect, it } from 'vitest'
import { highlightRects, homographyFromQuad, noteDots, quadToMatrix3d, type PageScreenQuad } from './realBookTextLayer'
import type { PageTextureLine } from './realBookTexture'

const SRC: PageScreenQuad = [
  { x: 0, y: 0 },
  { x: 640, y: 0 },
  { x: 640, y: 920 },
  { x: 0, y: 920 },
]
const DST: PageScreenQuad = [
  { x: 120, y: 80 },
  { x: 760, y: 120 },
  { x: 780, y: 700 },
  { x: 90, y: 660 },
]

function apply(h: number[], x: number, y: number): { x: number; y: number } {
  const [h00, h01, h02, h10, h11, h12, h20, h21, h22] = h
  const w = h20 * x + h21 * y + h22
  return {
    x: (h00 * x + h01 * y + h02) / w,
    y: (h10 * x + h11 * y + h12) / w,
  }
}

describe('realBookTextLayer', () => {
  it('由 4 个页角解出单应，并把源四角投到目标四角', () => {
    const h = homographyFromQuad(SRC, DST)
    expect(h).not.toBeNull()
    for (let i = 0; i < 4; i += 1) {
      const point = apply(h!, SRC[i]!.x, SRC[i]!.y)
      expect(point.x).toBeCloseTo(DST[i]!.x, 6)
      expect(point.y).toBeCloseTo(DST[i]!.y, 6)
    }
  })

  it('quadToMatrix3d 输出 16 个分量的 CSS 3D 矩阵', () => {
    const matrix = quadToMatrix3d(SRC, DST)
    expect(matrix.startsWith('matrix3d(')).toBe(true)
    expect(matrix.slice(9, -1).split(',')).toHaveLength(16)
  })

  it('共线点回退到单位矩阵', () => {
    const bad: PageScreenQuad = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ]
    expect(quadToMatrix3d(SRC, bad)).toBe('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)')
  })
})

/** 固定字宽 20px/字，几何断言不依赖 canvas。 */
const measure = (text: string): number => text.length * 20

function line(partial: Partial<PageTextureLine> = {}): PageTextureLine {
  return {
    text: '一二三四五六',
    start: 0,
    end: 6,
    paragraphIndex: 0,
    x: 100,
    y: 200,
    height: 33,
    firstLine: true,
    continued: false,
    marks: [],
    noteMarks: [],
    ...partial,
  }
}

describe('highlightRects', () => {
  it('按字符区间量出底色块，左右各外扩 1px、纵向取行盒的 18%–92%', () => {
    const rects = highlightRects([line({
      marks: [
        { start: 1, end: 3, color: 'rgba(240,185,90,0.34)' },
        { start: 4, end: 6, color: 'rgba(206,82,82,0.3)' },
      ],
    })], measure)
    expect(rects).toHaveLength(2)
    expect(rects[0]!.x).toBeCloseTo(100 + 20 - 1)
    expect(rects[0]!.width).toBeCloseTo(40 + 2)
    expect(rects[0]!.y).toBeCloseTo(200 + 33 * 0.18)
    expect(rects[0]!.height).toBeCloseTo(33 * 0.74)
    expect(rects[0]!.color).toBe('rgba(240,185,90,0.34)')
    expect(rects[1]!.x).toBeCloseTo(100 + 80 - 1)
    expect(rects[1]!.color).toBe('rgba(206,82,82,0.3)')
  })

  it('没有划线时不给空盒子', () => {
    expect(highlightRects([line()], measure)).toEqual([])
  })
})

describe('noteDots', () => {
  it('「注」点落在锚点后的字缝里，圆心在基线上方 0.28em', () => {
    const dots = noteDots([line({ noteMarks: [2, 5] })], 22, measure)
    expect(dots).toHaveLength(2)
    expect(dots[0]!.x).toBeCloseTo(100 + 40 + 22 * 0.34)
    expect(dots[0]!.y).toBeCloseTo(200 + 33 * 0.76 - 22 * 0.28)
    expect(dots[0]!.diameter).toBeCloseTo(22 * 0.18 * 2)
    expect(dots[0]!.fontSize).toBeCloseTo(Math.max(5, 22 * 0.22))
    expect(dots[1]!.x).toBeCloseTo(100 + 100 + 22 * 0.34)
  })
})

import { screenToPaperTransform, verticalPageInteraction, verticalRunRangeBox } from './realBookTextLayer'
import type { RealBookTexturePage } from './realBookTexture'
import { paginateVerticalPaper } from './referenceBook/verticalPaperPagination'
import type { VerticalMetricsProvider } from './referenceBook/verticalTypography'

const testMetrics: VerticalMetricsProvider = {
  version: 'test', measure: (token) => ({ advance: 18, ink: null, carets: token.boundaries.map((offset, i) => ({ offset, x: 10, y: i * 18 })), draw: null }),
}

describe('竖排纸面交互模型', () => {
  it('使用页几何、原文顺序和纹理章身份，不把同段号的邻章串起来', () => {
    const source = { chapterId: '当前章', paragraph: 0, start: 0, end: 8 }
    const text = '「甲乙\n𠮷丙」'
    const paper = paginateVerticalPaper([{ source, text, noIndent: true }], testMetrics, 18,
      { columnWidth: 22, columnGap: 12, indent: 0, hangLimit: 0, squeezeLimit: 0 },
      { width: 200, height: 120, margins: { inner: 15, outer: 8, top: 12, bottom: 30 }, firstPageSide: 'left' }).pages[0]!
    const row = { kind: 'text' as const, text, chapterId: source.chapterId, originalIndex: 0, sourceParagraph: 0, inputIndex: 7,
      start: 0, end: text.length, continued: false, lines: [], highlights: [], noteMarks: [2], noteAnchors: [{ id: 'note-1', offset: 2 }] }
    const page: RealBookTexturePage = { pageNumber: 1, chapterTitle: '', items: [{ ...row, chapterId: '邻章', inputIndex: 6, text: '不是本章' }, row],
      vertical: { page: paper, em: 18, columnWidth: 22, family: 'serif' } }
    const result = verticalPageInteraction(page, { searchQuery: '甲乙' })!
    expect(result.runs.map((run) => run.text).join('')).toBe(text)
    expect(result.runs.every((run) => run.inputIndex === 7)).toBe(true)
    expect(result.marks).toHaveLength(2)
    expect(result.notes).toEqual([expect.objectContaining({ id: 'note-1', marker: true })])
    const supplementary = result.runs.find((run) => run.text === '𠮷')!
    expect(verticalRunRangeBox(supplementary, supplementary.source.start, supplementary.source.end - 1)).toEqual(supplementary.box)
    expect(result.runs.find((run) => run.text === '\n')?.hardBreak).toBe(true)
  })

  it('倾斜纸面从屏幕四角反解回同一逻辑页宽高', () => {
    const quad: PageScreenQuad = [{ x: 310, y: 50 }, { x: 500, y: 42 }, { x: 469, y: 340 }, { x: 330, y: 355 }]
    const project = screenToPaperTransform(quad, 200, 300)!
    expect(project(310, 50)?.x).toBeCloseTo(0)
    expect(project(500, 42)?.x).toBeCloseTo(200)
    expect(project(469, 340)?.y).toBeCloseTo(300)
    expect(project(330, 355)?.x).toBeCloseTo(0)
    expect(project(330, 355)?.y).toBeCloseTo(300)
  })
})
