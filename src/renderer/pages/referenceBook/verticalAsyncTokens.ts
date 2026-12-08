import { streamVerticalTokens, VERTICAL_MAX_GROUP_UNITS } from './verticalTokenStream'
import { readVerticalSourceChunk, type VerticalTextSource } from './verticalTextSource'
import type { VerticalToken } from './verticalTypography'

/**
 * 每次仅缓存有限的原文及尾部前瞻。保留超过最大字组的尾部，以免
 * 分片边界切开字素、URL 或拉丁字组；坐标始终是段内 UTF-16。
 */
export async function* streamVerticalSourceTokens(source: VerticalTextSource, chunkSize = 4096): AsyncGenerator<VerticalToken> {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 65536) throw new Error('竖排分词分片长度无效')
  const lookahead = VERTICAL_MAX_GROUP_UNITS * 2 + 16
  let buffer = '', base = 0, read = 0
  while (read < source.length || buffer.length) {
    if (read < source.length) {
      const chunk = await readVerticalSourceChunk(source, read, Math.min(chunkSize, 4096))
      buffer += chunk
      read += chunk.length
    }
    const done = read === source.length
    const safeEnd = done ? buffer.length : Math.max(0, buffer.length - lookahead)
    let consumed = 0
    if (safeEnd > 0 || done) {
      const pending: VerticalToken[] = []
      for (const token of streamVerticalTokens(buffer)) {
        if (token.url) {
          pending.push(token)
          continue
        }
        if (pending.length) {
          if (pending[pending.length - 1]!.end > safeEnd) break
          for (const part of pending) {
            consumed = part.end
            yield { ...part, start: part.start + base, end: part.end + base, boundaries: part.boundaries.map((offset) => offset + base) }
          }
          pending.length = 0
        }
        if (token.end > safeEnd) break
        consumed = token.end
        yield { ...token, start: token.start + base, end: token.end + base, boundaries: token.boundaries.map((offset) => offset + base) }
      }
      if (done && pending.length && pending[pending.length - 1]!.end <= safeEnd) {
        for (const part of pending) {
          consumed = part.end
          yield { ...part, start: part.start + base, end: part.end + base, boundaries: part.boundaries.map((offset) => offset + base) }
        }
      }
    }
    buffer = buffer.slice(consumed)
    base += consumed
    if (done && buffer.length && !consumed) throw new Error(`竖排分词无法推进：UTF-16 偏移 ${base}`)
  }
}
