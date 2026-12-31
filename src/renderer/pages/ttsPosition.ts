import type { TtsPosition } from '../../shared/types'

/** 正文变更检测用稳定指纹；语音缓存另用 SHA-256。 */
export function ttsBodyHash(body: string): string {
  let hash = 2166136261
  for (let i = 0; i < body.length; i++) {
    hash ^= body.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/**
 * 单条正文指纹缓存：同一章正文反复 capture 进度时不重复逐字哈希整章。
 * 只留最近一份（正文引用相同或内容相等都命中），换章后旧正文随下一次
 * 计算被顶掉，不会把读过的每一章都攒在内存里。
 */
export function createTtsBodyHashCache(
  compute: (body: string) => string = ttsBodyHash,
): (body: string) => string {
  let cachedBody: string | null = null
  let cachedHash = ''
  return (body: string): string => {
    if (body !== cachedBody) {
      cachedBody = body
      cachedHash = compute(body)
    }
    return cachedHash
  }
}

export function validTtsPosition(position: TtsPosition | null, chapterId: string, body: string): boolean {
  if (!position || position.chapterId !== chapterId || position.bodyHash !== ttsBodyHash(body)) return false
  const count = body.split(/\n{2,}/).filter(Boolean).length
  return position.paragraphIndex >= 0 && position.paragraphIndex < count
}
