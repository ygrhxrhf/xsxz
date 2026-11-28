/**
 * 有界并发：把「几千个小文件都要碰一遍」的批处理从串行改成限定并行。
 *
 * 书库上千本时，串行读盘每次都要等一次完整的文件系统往返（Windows 上还要过杀毒软件），
 * 无上限并发又会让磁盘排队、反而更慢，所以统一走一个有上限的池子。
 */
export async function runLimited<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      const index = next++
      if (index >= items.length) return
      await worker(items[index]!)
    }
  })
  await Promise.all(runners)
}
