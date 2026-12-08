import { describe, expect, it } from 'vitest'
import { crossSelectionBoxes, orderSelection, type CrossSelectionLine } from './realBookCrossSelection'

const measure = (text: string): number => text.length * 10

const lines: CrossSelectionLine[] = [
  { paragraphIndex: 4, start: 0, end: 20, text: '零一二三四五六七八九十一二三四五六七八九', x: 80, y: 100, height: 33 },
  { paragraphIndex: 4, start: 20, end: 40, text: '二十一二三四五六七八九十一二三四五六七八', x: 80, y: 133, height: 33 },
  { paragraphIndex: 5, start: 0, end: 20, text: '丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙', x: 80, y: 166, height: 33 },
  { paragraphIndex: 5, start: 20, end: 40, text: '丁丁丁丁丁丁丁丁丁丁丁丁丁丁丁丁丁丁丁丁', x: 80, y: 199, height: 33 },
]

describe('orderSelection', () => {
  it('正选与反选都排成从前往后', () => {
    expect(orderSelection({ paragraph: 1, offset: 5 }, { paragraph: 3, offset: 2 }))
      .toEqual([{ paragraph: 1, offset: 5 }, { paragraph: 3, offset: 2 }])
    expect(orderSelection({ paragraph: 3, offset: 2 }, { paragraph: 1, offset: 5 }))
      .toEqual([{ paragraph: 1, offset: 5 }, { paragraph: 3, offset: 2 }])
    expect(orderSelection({ paragraph: 2, offset: 9 }, { paragraph: 2, offset: 3 }))
      .toEqual([{ paragraph: 2, offset: 3 }, { paragraph: 2, offset: 9 }])
  })
})

describe('crossSelectionBoxes', () => {
  it('首行从选区起点开始、末行到终点结束，中间整行高亮', () => {
    const boxes = crossSelectionBoxes(lines, { paragraph: 4, offset: 5 }, { paragraph: 5, offset: 12 }, measure)
    expect(boxes).toHaveLength(3)
    // 首行：偏移 5 → 行尾 20，左边 80 + 5×10，宽 15×10。
    expect(boxes[0]).toMatchObject({ left: 130, top: 100, width: 150, height: 33 })
    // 第二行整行。
    expect(boxes[1]).toMatchObject({ left: 80, top: 133, width: 200 })
    // 末行：0 → 12。
    expect(boxes[2]).toMatchObject({ left: 80, top: 166, width: 120 })
  })

  it('只覆盖段落在选区内的行，范围外的段落不画', () => {
    const boxes = crossSelectionBoxes(lines, { paragraph: 5, offset: 0 }, { paragraph: 5, offset: 1 }, measure)
    expect(boxes).toHaveLength(1)
    expect(boxes[0]).toMatchObject({ left: 80, top: 166, width: 10 })
  })

  it('反选与正选得到同一组盒子', () => {
    const forward = crossSelectionBoxes(lines, { paragraph: 4, offset: 5 }, { paragraph: 5, offset: 12 }, measure)
    const backward = crossSelectionBoxes(lines, { paragraph: 5, offset: 12 }, { paragraph: 4, offset: 5 }, measure)
    expect(backward).toEqual(forward)
  })
})

import { verticalCaretAt, verticalSelectionBoxes, verticalSelectionText } from './realBookCrossSelection'
import type { VerticalTextRun } from './realBookTextLayer'

describe('竖排命中和原文选区', () => {
  const digits: VerticalTextRun = {
    source: { chapterId: '前章', paragraph: 9, start: 0, end: 2 }, paragraphIndex: 9, inputIndex: 0,
    text: '12', orientation: 'tate-chu-yoko', box: { x: 80, y: 12, width: 20, height: 20 },
    carets: [{ offset: 0, x: 81, y: 22 }, { offset: 1, x: 90, y: 22 }, { offset: 2, x: 99, y: 22 }],
  }
  const sideways: VerticalTextRun = {
    source: { chapterId: '后章', paragraph: 0, start: 0, end: 2 }, paragraphIndex: 0, inputIndex: 1,
    text: 'AI', orientation: 'sideways', box: { x: 40, y: 12, width: 20, height: 25 },
    carets: [{ offset: 0, x: 50, y: 12 }, { offset: 1, x: 50, y: 22 }, { offset: 2, x: 50, y: 37 }],
  }

  it('纵中横横向取插入点、侧排纵向取插入点，列距不允许起选', () => {
    expect(verticalCaretAt([digits, sideways], 91, 15, true)).toMatchObject({ paragraph: 9, chapterId: '前章', offset: 1 })
    expect(verticalCaretAt([digits, sideways], 56, 34, true)).toMatchObject({ paragraph: 0, inputIndex: 1, offset: 2 })
    expect(verticalCaretAt([digits, sideways], 61, 34, true)).toBeNull()
    expect(verticalCaretAt([digits, sideways], 61, 34)?.chapterId).toBe('后章')
  })

  it('跨章按窗口次序而不是各章自己的段号反选，保留源文字与空白', () => {
    const a = verticalCaretAt([digits], 90, 22)!
    const b = verticalCaretAt([sideways], 50, 22)!
    expect(verticalSelectionBoxes([digits, sideways], b, a)).toEqual([
      { left: 90, top: 12, width: 10, height: 20 }, { left: 40, top: 12, width: 20, height: 10 },
    ])
    expect(verticalSelectionText(b, a, (i) => ['12\r\n𠮷', 'AI'][i])).toBe('2\r\n𠮷\n\nA')
    expect(verticalSelectionText(b, a, () => undefined)).toBeNull()
  })
})
