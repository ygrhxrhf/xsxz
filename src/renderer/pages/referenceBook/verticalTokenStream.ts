import { tokenizeVerticalText, type VerticalToken } from './verticalTypography'

/** 上限针对单个字素或不可拆分字组，而不是整段正文。 */
export const VERTICAL_MAX_GROUP_UNITS = 4096

/**
 * 从原段落按 UTF-16 坐标惰性产生字组。游标持有原始字符串，不复制整段。
 * 每次调用只推进到下一个组；异常巨型字素或拉丁、数字、URL 字组明确报错。
 */
export function* streamVerticalTokens(text: string): Generator<VerticalToken> {
  const segments = new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(text)[Symbol.iterator]()
  type G = { segment: string; index: number }
  let held: G | undefined
  const take = (): G | undefined => {
    const value = held ?? segments.next().value
    held = undefined
    if (value && value.segment.length > VERTICAL_MAX_GROUP_UNITS) throw new Error(`竖排字素过长：UTF-16 偏移 ${value.index}，上限 ${VERTICAL_MAX_GROUP_UNITS}`)
    return value
  }
  const put = (g: G | undefined) => { held = g }
  const latin = /^\p{Script=Latin}\p{Mark}*$/u
  const digit = /^[0-9]$/u
  const urlChar = /^[A-Z0-9._~:/?#[\]@!$&'()*+,;=%-]$/iu
  const pair = new Set(['……', '——', '⋯⋯'])
  let g: G | undefined
  while ((g = take())) {
    const start = g.index
    let raw = g.segment
    const add = (next: G) => {
      raw += next.segment
      if (raw.length > VERTICAL_MAX_GROUP_UNITS) throw new Error(`竖排字组过长：UTF-16 偏移 ${start}，上限 ${VERTICAL_MAX_GROUP_UNITS}`)
    }
    // URL 用完整候选交给现有规则处理，以保留尾标点、分隔符和字组边界。
    const prefix = text.slice(start, start + 8).toLowerCase()
    if ((prefix.startsWith('http://') || prefix.startsWith('https://')) && /^[hH]$/u.test(raw)) {
      let next: G | undefined
      while ((next = take()) && urlChar.test(next.segment)) add(next)
      put(next)
    } else if (latin.test(raw) || digit.test(raw)) {
      const pattern = latin.test(raw) ? latin : digit
      let next: G | undefined
      while ((next = take()) && pattern.test(next.segment)) add(next)
      put(next)
    } else {
      const next = take()
      if (next && pair.has(raw + next.segment)) add(next)
      else put(next)
    }
    for (const token of tokenizeVerticalText(raw)) {
      yield { ...token, start: token.start + start, end: token.end + start, boundaries: token.boundaries.map((offset) => offset + start) }
    }
  }
}
