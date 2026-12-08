/** 原段落的 UTF-16 读源；偏移与返回长度均以 UTF-16 单元计。 */
export interface VerticalTextSource {
  readonly length: number
  read(offset: number, maxUnits: number): Promise<string>
}

/** 现有整章 IPC 返回值的适配器；此适配器本身不会降低章节加载峰值。 */
export function verticalStringSource(text: string): VerticalTextSource {
  return {
    length: text.length,
    async read(offset, maxUnits) {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length ||
        !Number.isSafeInteger(maxUnits) || maxUnits < 1) throw new Error('竖排读源偏移或长度无效')
      return text.slice(offset, Math.min(text.length, offset + maxUnits))
    },
  }
}

/** 对外部读源的结果做校验，避免缺页被当成正常结束。 */
export async function readVerticalSourceChunk(source: VerticalTextSource, offset: number, maxUnits: number): Promise<string> {
  if (!Number.isSafeInteger(source.length) || source.length < 0 || !Number.isSafeInteger(offset) || offset < 0 || offset > source.length || !Number.isSafeInteger(maxUnits) || maxUnits < 1) throw new Error('竖排读源偏移或长度无效')
  const chunk = await source.read(offset, maxUnits)
  if (typeof chunk !== 'string' || chunk.length > maxUnits || chunk.length > source.length - offset || (offset < source.length && chunk.length === 0)) throw new Error(`竖排读源返回了无效分片：UTF-16 偏移 ${offset}`)
  return chunk
}
