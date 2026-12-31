import { describe, expect, it, vi } from 'vitest'
import { BookImageCache, REAL_BOOK_IMAGE_CACHE_LIMIT, bookImageCacheKey } from './realBookImageCache'

describe('BookImageCache（WebGL 章内图片缓存）', () => {
  it('跨书同名图互不串：键带 bookId，快照只含当前书', () => {
    expect(bookImageCacheKey('book-1', 'c0001-1.png')).not.toBe(bookImageCacheKey('book-2', 'c0001-1.png'))
    const cache = new BookImageCache<string>()
    expect(cache.beginLoad('book-1', 'c0001-1.png')).toBe(true)
    cache.completeLoad('book-1', 'c0001-1.png', '甲书的图')
    // 乙书同名图不能命中甲书缓存，必须自己加载。
    expect(cache.beginLoad('book-2', 'c0001-1.png')).toBe(true)
    expect(cache.snapshotForBook('book-2').size).toBe(0)
    cache.completeLoad('book-2', 'c0001-1.png', '乙书的图')
    expect(cache.snapshotForBook('book-1').get('c0001-1.png')).toBe('甲书的图')
    expect(cache.snapshotForBook('book-2').get('c0001-1.png')).toBe('乙书的图')
    expect(cache.snapshotForBook('').size).toBe(0)
  })

  it('失败标记按书隔离：一本书图坏了不挡另一本同名图', () => {
    const cache = new BookImageCache<string>()
    expect(cache.beginLoad('book-1', 'c0001-1.png')).toBe(true)
    cache.failLoad('book-1', 'c0001-1.png')
    expect(cache.beginLoad('book-1', 'c0001-1.png')).toBe(false)
    expect(cache.beginLoad('book-2', 'c0001-1.png')).toBe(true)
  })

  it('在途加载不重复发请求，完成后命中缓存', () => {
    const cache = new BookImageCache<string>()
    expect(cache.beginLoad('book-1', 'a.png')).toBe(true)
    expect(cache.beginLoad('book-1', 'a.png')).toBe(false)
    cache.completeLoad('book-1', 'a.png', '图A')
    expect(cache.beginLoad('book-1', 'a.png')).toBe(false)
    expect(cache.snapshotForBook('book-1').get('a.png')).toBe('图A')
  })

  it('超过上限按 LRU 淘汰并回调释放，touch 过的图留下', () => {
    const evicted: string[] = []
    const cache = new BookImageCache<string>(3, (value) => evicted.push(value))
    for (const file of ['a.png', 'b.png', 'c.png']) {
      expect(cache.beginLoad('book-1', file)).toBe(true)
      cache.completeLoad('book-1', file, `图-${file}`)
    }
    // a.png 还在当前页：ensure 时 touch，淘汰顺序里它就不是最旧了。
    expect(cache.beginLoad('book-1', 'a.png')).toBe(false)
    expect(cache.beginLoad('book-1', 'd.png')).toBe(true)
    cache.completeLoad('book-1', 'd.png', '图-d.png')
    expect(cache.size).toBe(3)
    expect(evicted).toEqual(['图-b.png'])
    expect([...cache.snapshotForBook('book-1').keys()].sort()).toEqual(['a.png', 'c.png', 'd.png'])
    // 被淘汰的图下次需要时可以重新加载。
    expect(cache.beginLoad('book-1', 'b.png')).toBe(true)
  })

  it('失败标记同样有界，不随翻书无限增长', () => {
    const cache = new BookImageCache<string>(2)
    for (const file of ['a.png', 'b.png', 'c.png']) {
      expect(cache.beginLoad('book-1', file)).toBe(true)
      cache.failLoad('book-1', file)
    }
    expect(cache.failedSize).toBe(2)
    // 最旧的失败标记被丢弃后允许重试，新的仍被挡住。
    expect(cache.beginLoad('book-1', 'a.png')).toBe(true)
    expect(cache.beginLoad('book-1', 'c.png')).toBe(false)
  })

  it('同键重复落缓存时释放被替换的旧图', () => {
    const onEvict = vi.fn()
    const cache = new BookImageCache<string>(4, onEvict)
    cache.completeLoad('book-1', 'a.png', '旧图')
    cache.completeLoad('book-1', 'a.png', '新图')
    expect(onEvict).toHaveBeenCalledWith('旧图')
    expect(cache.size).toBe(1)
    expect(cache.snapshotForBook('book-1').get('a.png')).toBe('新图')
  })

  it('当前窗口图超过上限也不淘汰：钉住的图全保留，窗口移走后收回上限', () => {
    const evicted: string[] = []
    const cache = new BookImageCache<string>(undefined, (value) => evicted.push(value))
    const files = Array.from({ length: REAL_BOOK_IMAGE_CACHE_LIMIT + 12 }, (_, i) => `c0001-${i + 1}.png`)
    // 当前窗口引用全部 60 张（>48 上限）：逐张加载完成，早期图不许被挤掉。
    cache.setPinned('book-1', files)
    for (const file of files) {
      expect(cache.beginLoad('book-1', file)).toBe(true)
      cache.completeLoad('book-1', file, `图-${file}`)
    }
    expect(cache.size).toBe(files.length)
    expect(evicted).toEqual([])
    expect(cache.snapshotForBook('book-1').size).toBe(files.length)
    // 窗口移走只剩一张：下一次落缓存把超限部分按 LRU 收回上限，钉住的留下。
    cache.setPinned('book-1', [files[0]!])
    expect(cache.beginLoad('book-1', 'next.png')).toBe(true)
    cache.completeLoad('book-1', 'next.png', '图-next.png')
    expect(cache.size).toBe(REAL_BOOK_IMAGE_CACHE_LIMIT)
    expect(cache.snapshotForBook('book-1').get(files[0]!)).toBe(`图-${files[0]}`)
    expect(cache.snapshotForBook('book-1').get('next.png')).toBe('图-next.png')
    expect(evicted.length).toBe(files.length + 1 - REAL_BOOK_IMAGE_CACHE_LIMIT)
    expect(evicted).not.toContain(`图-${files[0]}`)
  })
})
