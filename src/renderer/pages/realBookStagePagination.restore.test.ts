import { describe, expect, it } from 'vitest'
import type { ChapterMeta } from '@shared/types'
import { continuousRestoreAnchor } from './realBookStagePagination'
import type { RealBookWindow } from './realBookWindow'

function meta(id: string, index: number): ChapterMeta {
  return { id, index, title: id, status: 'ready', file: `${id}.txt` }
}

/** 第一章 900 段分批、第二章 2 段：连排窗口合并后当前章=第二章。 */
const win: RealBookWindow = {
  chapters: [
    {
      meta: meta('c1', 0),
      paragraphs: Array.from({ length: 900 }, (_, i) => `一.${i}`),
      paragraphIndexes: Array.from({ length: 900 }, (_, i) => i),
      start: 0,
      total: 900,
    },
    {
      meta: meta('c2', 1),
      paragraphs: ['二.0', '二.1'],
      paragraphIndexes: [0, 1],
      start: 900,
      total: 2,
    },
  ],
  currentIndex: 1,
  length: 902,
}

describe('continuousRestoreAnchor（连排换章落位锚点）', () => {
  it('比例 0 落到当前章首段，而不是合并书第 0 页（上一章章首）', () => {
    expect(continuousRestoreAnchor(win, 'c2', 0)).toEqual({ paragraph: 0, offset: 0, chapterId: 'c2' })
  })

  it('比例 1 落到当前章末段，而不是合并书末页（可能已越过当前章）', () => {
    expect(continuousRestoreAnchor(win, 'c1', 1)).toEqual({ paragraph: 899, offset: 5, chapterId: 'c1' })
  })

  it('中间比例不接管（沿用页表比例落位）', () => {
    expect(continuousRestoreAnchor(win, 'c2', 0.5)).toBeNull()
  })

  it('当前章不在窗口或窗口为空时不接管', () => {
    expect(continuousRestoreAnchor(win, 'c9', 0)).toBeNull()
    expect(continuousRestoreAnchor(null, 'c2', 0)).toBeNull()
    expect(continuousRestoreAnchor(win, 'c2', Number.NaN)).toBeNull()
  })
})
