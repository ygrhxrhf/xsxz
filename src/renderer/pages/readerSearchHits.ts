import type { BookSearchHit } from '@shared/types'

/**
 * 本章内的一处命中：段落下标 + 段内字符偏移。
 * 坐标与划线/高亮同一套（渲染端段落坐标，`paras[i]` 里的字符下标）。
 */
export interface SearchMatch {
  paraIndex: number
  paraOffset: number
}

/** 命中导航在某一刻的落点：第几章命中（章级列表下标）+ 本章内第几处。 */
export interface SearchNavPosition {
  hitIndex: number
  matchIndex: number
}

/**
 * 在章正文（段落列表）里枚举全部命中。大小写不敏感，与主进程 searchInBook
 * 和渲染端 `decorateTextWithNotes` 同一口径；空查询返回空列表。
 */
export function chapterMatches(paras: readonly string[], rawQuery: string): SearchMatch[] {
  const q = rawQuery.trim().toLowerCase()
  const out: SearchMatch[] = []
  if (!q) return out
  for (let i = 0; i < paras.length; i++) {
    const lower = paras[i]!.toLowerCase()
    for (let pos = lower.indexOf(q); pos >= 0; pos = lower.indexOf(q, pos + Math.max(1, q.length))) {
      out.push({ paraIndex: i, paraOffset: pos })
    }
  }
  return out
}

/** 全书命中总数：主进程章级命中列表的 count 之和。 */
export function totalMatchCount(hits: readonly BookSearchHit[]): number {
  return (hits ?? []).reduce((sum, hit) => sum + Math.max(0, hit.count), 0)
}

/**
 * 第 n / N 处的全书序号（1-based）：
 * n = 当前命中章之前的所有章命中数之和 + 本章内序号。
 * 状态越界或无命中时返回 null，调用方隐藏浮层。
 */
export function globalMatchOrdinal(
  hits: readonly BookSearchHit[],
  position: SearchNavPosition | null,
): number | null {
  if (!position || position.hitIndex < 0 || position.hitIndex >= hits.length) return null
  const hit = hits[position.hitIndex]!
  const before = hits.slice(0, position.hitIndex).reduce((sum, h) => sum + Math.max(0, h.count), 0)
  const ordinal = before + position.matchIndex + 1
  const total = totalMatchCount(hits)
  if (total <= 0 || ordinal < 1 || ordinal > total) return null
  return ordinal
}

/**
 * 从当前视口所在段开始，往后（dir=1）或往前（dir=-1）找第一处命中。
 * 找不到返回 null，调用方决定是换章还是提示。
 */
export function nextMatchFrom(
  matches: readonly SearchMatch[],
  fromPara: number,
  dir: 1 | -1,
): SearchMatch | null {
  if (dir === 1) {
    for (const m of matches) {
      if (m.paraIndex >= fromPara) return m
    }
    return null
  }
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i]!
    if (m.paraIndex <= fromPara) return m
  }
  return null
}

/**
 * 步进后的章内落点：本章内还有则就地移动；到章边界返回 null 让调用方换章。
 * 返回新的 matchIndex（未换章）。
 */
export function stepInChapter(matchCount: number, matchIndex: number, dir: 1 | -1): number | null {
  const next = matchIndex + dir
  if (next < 0 || next >= matchCount) return null
  return next
}
