import { describe, expect, it } from 'vitest'
import type { BookSearchHit } from '@shared/types'
import {
  chapterMatches,
  globalMatchOrdinal,
  nextMatchFrom,
  stepInChapter,
  totalMatchCount,
} from './readerSearchHits'

const hits: BookSearchHit[] = [
  { chapterId: 'c1', chapterIndex: 0, chapterTitle: '第一章', count: 3, excerpt: '…', paraIndex: 0 },
  { chapterId: 'c2', chapterIndex: 1, chapterTitle: '第二章', count: 2, excerpt: '…', paraIndex: 1 },
]

describe('chapterMatches 章内命中枚举', () => {
  const paras = ['天下大势，分久必合。', '合久必分，天下大势如常。', '无关段落。']

  it('大小写不敏感、逐处枚举（含同段多处）', () => {
    const m = chapterMatches(paras, '天下')
    expect(m).toEqual([
      { paraIndex: 0, paraOffset: 0 },
      { paraIndex: 1, paraOffset: 5 },
    ])
    expect(chapterMatches(paras, 'DASHI'.toLowerCase())).toEqual([])
    const en = chapterMatches(['Foo bar FOO', 'bar'], 'foo')
    expect(en).toEqual([
      { paraIndex: 0, paraOffset: 0 },
      { paraIndex: 0, paraOffset: 8 },
    ])
  })

  it('空查询与重复词不重不漏', () => {
    expect(chapterMatches(paras, '   ')).toEqual([])
    expect(chapterMatches(['aaaa'], 'aa')).toEqual([
      { paraIndex: 0, paraOffset: 0 },
      { paraIndex: 0, paraOffset: 2 },
    ])
  })
})

describe('globalMatchOrdinal 第 n / N 处', () => {
  it('全书序号 = 前面各章命中数 + 章内序号', () => {
    expect(globalMatchOrdinal(hits, { hitIndex: 0, matchIndex: 0 })).toBe(1)
    expect(globalMatchOrdinal(hits, { hitIndex: 0, matchIndex: 2 })).toBe(3)
    expect(globalMatchOrdinal(hits, { hitIndex: 1, matchIndex: 0 })).toBe(4)
    expect(totalMatchCount(hits)).toBe(5)
  })

  it('无状态、越界、零命中都返回 null', () => {
    expect(globalMatchOrdinal(hits, null)).toBeNull()
    expect(globalMatchOrdinal(hits, { hitIndex: 2, matchIndex: 0 })).toBeNull()
    expect(globalMatchOrdinal([], { hitIndex: 0, matchIndex: 0 })).toBeNull()
    expect(globalMatchOrdinal([{ ...hits[0]!, count: 0 }], { hitIndex: 0, matchIndex: 0 })).toBeNull()
  })
})

describe('nextMatchFrom 视口起点', () => {
  const matches = [
    { paraIndex: 2, paraOffset: 0 },
    { paraIndex: 5, paraOffset: 1 },
    { paraIndex: 5, paraOffset: 9 },
  ]

  it('向后取第一个不早于当前段的命中', () => {
    expect(nextMatchFrom(matches, 1, 1)).toEqual({ paraIndex: 2, paraOffset: 0 })
    expect(nextMatchFrom(matches, 5, 1)).toEqual({ paraIndex: 5, paraOffset: 1 })
    expect(nextMatchFrom(matches, 6, 1)).toBeNull()
  })

  it('向前取最后一个不晚于当前段的命中', () => {
    expect(nextMatchFrom(matches, 6, -1)).toEqual({ paraIndex: 5, paraOffset: 9 })
    expect(nextMatchFrom(matches, 2, -1)).toEqual({ paraIndex: 2, paraOffset: 0 })
    expect(nextMatchFrom(matches, 1, -1)).toBeNull()
  })
})

describe('stepInChapter 章内步进', () => {
  it('章内还有下一处/上一处就移动，到边界交还给调用方换章', () => {
    expect(stepInChapter(3, 0, 1)).toBe(1)
    expect(stepInChapter(3, 2, 1)).toBeNull()
    expect(stepInChapter(3, 2, -1)).toBe(1)
    expect(stepInChapter(3, 0, -1)).toBeNull()
  })
})
