/**
 * 真实书籍章内图片的解码缓存（纯逻辑，不碰 DOM）。
 *
 * 图片文件名只在单本书内唯一：不同书的插图都叫 `c0001-1.png` 是常态，
 * 所以缓存键必须带 bookId，只按文件名缓存必然跨书串图。失败标记与在途
 * 标记同理隔离：一本书的图坏了，不能让另一本同名图永远不再加载。
 *
 * 缓存有界：已解码图片按 LRU 淘汰，失败/在途标记同样封顶。淘汰时回调
 * onEvict 让调用方释放解码资源。当前窗口（可见页+飞页）引用的图由调用方
 * setPinned 钉住，淘汰一律跳过——一章插图超过上限时当前页的图不能被
 * 后加载的图挤掉（挤掉后纹理重画缺图、且 ensure 不会因 epoch 再触发）。
 * 钉住数超过上限时缓存临时放宽到钉住数，窗口移走后下一次落缓存再收回。
 */

/** 已解码图片条数上限：一章插图通常个位数，48 条足够跨章回看又不无限涨内存。 */
export const REAL_BOOK_IMAGE_CACHE_LIMIT = 48

/** 缓存键：bookId + 文件名。用 JSON 编码避免分隔符拼接的歧义碰撞。 */
export function bookImageCacheKey(bookId: string, file: string): string {
  return JSON.stringify([bookId, file])
}

interface ImageCacheEntry<T> {
  bookId: string
  file: string
  value: T
}

export class BookImageCache<T> {
  private readonly limit: number
  private readonly onEvict?: (value: T) => void
  /** Map 迭代序即 LRU 序：最旧在前，touch 时删后重插移到队尾。 */
  private readonly loaded = new Map<string, ImageCacheEntry<T>>()
  private readonly failed = new Set<string>()
  private readonly pending = new Set<string>()
  /** 当前窗口引用的键：淘汰跳过，见文件头注释。 */
  private pinned = new Set<string>()

  constructor(limit: number = REAL_BOOK_IMAGE_CACHE_LIMIT, onEvict?: (value: T) => void) {
    this.limit = Math.max(1, Math.floor(limit) || 1)
    this.onEvict = onEvict
  }

  get size(): number {
    return this.loaded.size
  }

  get failedSize(): number {
    return this.failed.size
  }

  /** 钉住当前窗口引用的图（整表替换）；窗口变化时由调用方在 ensure 前调用。 */
  setPinned(bookId: string, files: readonly string[]): void {
    this.pinned = new Set(files.map((file) => bookImageCacheKey(bookId, file)))
  }

  /**
   * 登记一次加载意图。已解码（顺带 touch 刷新 LRU）、已失败或正在加载
   * 都返回 false，调用方不要重复发请求；返回 true 表示这次由调用方加载。
   */
  beginLoad(bookId: string, file: string): boolean {
    const key = bookImageCacheKey(bookId, file)
    const hit = this.loaded.get(key)
    if (hit) {
      this.loaded.delete(key)
      this.loaded.set(key, hit)
      return false
    }
    if (this.failed.has(key) || this.pending.has(key)) return false
    this.pending.add(key)
    this.trimMarkers(this.pending)
    return true
  }

  /** 加载成功落缓存；超过上限淘汰最久未用的并回调释放。 */
  completeLoad(bookId: string, file: string, value: T): void {
    const key = bookImageCacheKey(bookId, file)
    this.pending.delete(key)
    this.failed.delete(key)
    const replaced = this.loaded.get(key)
    if (replaced && replaced.value !== value) this.onEvict?.(replaced.value)
    this.loaded.delete(key)
    this.loaded.set(key, { bookId, file, value })
    while (this.loaded.size > this.limit) {
      // 从最旧开始找第一个没被当前窗口钉住的；全钉住就临时超限保留，
      // 当前页的图绝不淘汰（窗口移走后下一次落缓存会收回上限）。
      let victimKey: string | undefined
      for (const candidate of this.loaded.keys()) {
        if (!this.pinned.has(candidate)) {
          victimKey = candidate
          break
        }
      }
      if (victimKey === undefined) break
      const victim = this.loaded.get(victimKey)!
      this.loaded.delete(victimKey)
      this.onEvict?.(victim.value)
    }
  }

  /** 加载失败打标记：本会话内不再重试同一本书的这张图；标记本身有界。 */
  failLoad(bookId: string, file: string): void {
    const key = bookImageCacheKey(bookId, file)
    this.pending.delete(key)
    this.failed.delete(key)
    this.failed.add(key)
    this.trimMarkers(this.failed)
  }

  /**
   * 给纹理层的视图：只含当前书的图片，按文件名索引（纹理层只认文件名）。
   * 换书后立刻调用即得到新书的图集，旧书同名图不会串进来。
   */
  snapshotForBook(bookId: string): Map<string, T> {
    const snapshot = new Map<string, T>()
    if (!bookId) return snapshot
    for (const entry of this.loaded.values()) {
      if (entry.bookId === bookId) snapshot.set(entry.file, entry.value)
    }
    return snapshot
  }

  /** 标记集合封顶：超限丢最旧的（在途标记丢了只是可能重复请求，落缓存仍有界）。 */
  private trimMarkers(markers: Set<string>): void {
    while (markers.size > this.limit) {
      markers.delete(markers.values().next().value as string)
    }
  }
}
