/**
 * 真实书籍「整本连排」窗口：把包含当前章的一段连续已下载（ready）章节合成一本物理书，
 * 翻页时跨章节边界无缝，不再每章重建、不再每章插 title/blank 空页。
 *
 * 纯函数层，方便单测。窗口装配（哪些章进来、怎么按页数封顶裁剪）在这里；
 * 正文获取（readChapter）与合并段落数组的拼装放在 Reader，避免把 IO 掺进来。
 */
import type { ChapterMeta } from '@shared/types'

/** 窗口里的一章：正文段落 + 这些段落相对「原始正文」的下标 + 在合并数组里的起点。 */
export interface RealBookWindowChapter {
  meta: ChapterMeta
  /** 该章的可见段落文本（已过滤尾巴，与 Reader 喂给书页模式的段落同源） */
  paragraphs: string[]
  /** 与 paragraphs 等长：每段在原始正文里的下标 */
  paragraphIndexes: number[]
  /** 在合并段落数组（所有窗口章首尾相接）里，本章段落的起始下标 */
  start: number
  /** 本章段落数 */
  total: number
}

export interface RealBookWindow {
  chapters: RealBookWindowChapter[]
  /** 当前章在窗口里的下标（找不到就是 null） */
  currentIndex: number | null
  /** 合并段落数组总长 */
  length: number
}

export interface RealBookWindowOptions {
  /** 窗口最多塞多少章（含当前章）。缺省不限，只受 maxParagraphs / maxBodyBytes 管。 */
  maxChapters?: number
  /** 窗口合并段落总数上限（页数代理）：超长时优先保留当前章及之后的前向空间。缺省 2400。 */
  maxParagraphs?: number
  /**
   * 窗口正文 UTF-8 字节上限：段落数封顶挡不住「段少但每段极长」的章，
   * 几十章连排能把几十 MB 正文常驻内存。当前章永远进（哪怕自己就超预算，
   * 否则锚点无处落），其余章按前向优先、近者先塞，塞不下就在该方向收住
   * （不跳过近章装远章，保持连续）。缺省不限。
   */
  maxBodyBytes?: number
  /** 某章正文是否可用（已下载/已缓存）。缺省视为全部可用。 */
  bodyAvailable?: (meta: ChapterMeta) => boolean
}

/** 连排预载半径：当前章前后各最多预读多少章（合计至多 60 章）。 */
export const REALBOOK_PRELOAD_RADIUS = 30
/**
 * 连排窗口正文字节预算（4 MiB）。普通章 3 千字上下约 9 KB、60 章约 0.5 MB，
 * 预算对正常书等于不存在；只在超长段落/合集章把窗口撑到几十 MB 时收住，
 * 少预载远章，当前章与邻近章不受影响。
 */
export const REALBOOK_WINDOW_MAX_BODY_BYTES = 4 * 1024 * 1024
/** 预载每批并发读几章：批间复核预算，超预算最多多读一批就停。 */
export const REALBOOK_PRELOAD_BATCH = 6

/** UTF-8 字节数（不分配编码副本；孤代理按替换字符 3 字节计，与 TextEncoder 一致）。 */
export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
  }
  return bytes
}

interface ResolvedOptions {
  maxChapters: number | null
  maxParagraphs: number
  maxBodyBytes: number | null
  bodyAvailable: (meta: ChapterMeta) => boolean
}

function resolveOptions(options?: RealBookWindowOptions): ResolvedOptions {
  return {
    maxChapters: options?.maxChapters ?? null,
    maxParagraphs: options?.maxParagraphs ?? 2400,
    maxBodyBytes: options?.maxBodyBytes ?? null,
    bodyAvailable: options?.bodyAvailable ?? (() => true),
  }
}

/**
 * 取包含 `current` 的「最大连续 ready 章段」，再按上限裁剪。
 *
 * 裁剪策略：前向优先。先把当前章之后的 ready 章尽量塞满，再回头补当前章之前的；
 * 这样读者站在某章时，翻向未来的空间始终比翻向过去的大，几乎不会「翻两下就撞墙」。
 *
 * 只有连续 `status==='ready'` 且正文可用的章才进窗口；中间一旦断（未下载/正文取不到），
 * 窗口就在那章之前收住——保持「连续」这个不变式。
 */
export function buildRealBookWindow(
  chapters: readonly ChapterMeta[],
  current: Pick<ChapterMeta, 'id'> | null,
  inputOf: (meta: ChapterMeta) => { paragraphs: string[]; paragraphIndexes: number[]; bodyBytes?: number },
  options?: RealBookWindowOptions,
): RealBookWindow | null {
  if (!current) return null
  const currentId = current.id
  const currentPos = chapters.findIndex((chapter) => chapter.id === currentId)
  if (currentPos < 0) return null

  const opts = resolveOptions(options)
  // 当前章自己必须 ready 且正文可用，否则没有「包含当前章的窗口」可言。
  const currentMeta = chapters[currentPos]
  if (currentMeta.status !== 'ready' || !opts.bodyAvailable(currentMeta)) return null

  // 从当前章向外扩到最大连续 ready+正文可用段。
  const forward: ChapterMeta[] = []
  for (
    let i = currentPos + 1;
    i < chapters.length && (opts.maxChapters == null || forward.length < Math.max(0, opts.maxChapters - 1));
    i += 1
  ) {
    const meta = chapters[i]
    if (meta.status !== 'ready' || !opts.bodyAvailable(meta)) break
    forward.push(meta)
    // forward 是「当前章之后」：最多留 maxChapters-1 章（给当前章留 1 个名额）；不设则不限。
    if (opts.maxChapters != null && forward.length >= opts.maxChapters - 1) break
  }
  let backward: ChapterMeta[] = []
  const room = opts.maxChapters == null ? chapters.length : Math.max(0, opts.maxChapters - forward.length - 1)
  for (let i = currentPos - 1; i >= 0 && backward.length < room; i -= 1) {
    const meta = chapters[i]
    if (meta.status !== 'ready' || !opts.bodyAvailable(meta)) break
    backward.unshift(meta)
  }

  // 合并段落总数封顶：前向优先。先保留当前章 + 尽量多的后向章，再补前向。
  // 累计：先放当前章，再按「前向优先」顺序塞：当前章后 → 当前章前。
  const order = [currentMeta, ...forward, ...backward]
  const counts = new Map<string, number>()
  const bytesOf = new Map<string, number>()
  for (const meta of order) {
    const input = inputOf(meta)
    counts.set(meta.id, input.paragraphs.length)
    // 调用方给了整章正文字节就按它算（含被过滤的尾巴，常驻内存的是整章）；
    // 没给就按可见段落估（段间分隔按 2 字节计）。
    bytesOf.set(meta.id, input.bodyBytes ?? input.paragraphs.reduce((sum, text) => sum + utf8ByteLength(text) + 2, 0))
  }

  const chosen: ChapterMeta[] = []
  let used = 0
  let usedBytes = 0
  const fits = (meta: ChapterMeta): boolean =>
    used + (counts.get(meta.id) ?? 0) <= opts.maxParagraphs &&
    (opts.maxBodyBytes == null || usedBytes + (bytesOf.get(meta.id) ?? 0) <= opts.maxBodyBytes)
  const take = (meta: ChapterMeta): void => {
    chosen.push(meta)
    used += counts.get(meta.id) ?? 0
    usedBytes += bytesOf.get(meta.id) ?? 0
  }
  // 第一遍：当前章（必须进，哪怕自己就超预算）+ 前向，直到撞上段落/字节上限。
  for (const meta of [currentMeta, ...forward]) {
    if (chosen.length > 0 && !fits(meta)) break
    take(meta)
  }
  // 第二遍：回头补当前章之前的，近者先、塞得下就塞，塞不下就在该方向收住。
  for (const meta of [...backward].reverse()) {
    if (chosen.includes(meta)) continue
    if (!fits(meta)) break
    take(meta)
  }

  // 把「乱序选出来」的章重排回目录顺序，只保留仍在 chosen 里的章。
  const chosenIds = new Set(chosen.map((meta) => meta.id))
  const ordered = chapters.filter((meta) => chosenIds.has(meta.id))

  let cursor = 0
  const chaptersOut: RealBookWindowChapter[] = ordered.map((meta) => {
    const input = inputOf(meta)
    const chapter: RealBookWindowChapter = {
      meta,
      paragraphs: input.paragraphs,
      paragraphIndexes: input.paragraphIndexes,
      start: cursor,
      total: input.paragraphs.length,
    }
    cursor += input.paragraphs.length
    return chapter
  })

  return {
    chapters: chaptersOut,
    currentIndex: chaptersOut.findIndex((chapter) => chapter.meta.id === currentId),
    length: cursor,
  }
}

/** 合并段落下标 → 窗口里的哪一章（按 start 边界二分）。 */
export function windowIndexOf(window: RealBookWindow, mergedIndex: number): number {
  const { chapters } = window
  if (chapters.length === 0) return -1
  if (mergedIndex < 0) return 0
  for (let i = chapters.length - 1; i >= 0; i -= 1) {
    if (mergedIndex >= chapters[i].start) return i
  }
  return 0
}

/** 合并段落下标 → 该页在其所属章里的局部段落下标。 */
export function localOfMerged(window: RealBookWindow, mergedIndex: number): { win: number; local: number } {
  const win = windowIndexOf(window, mergedIndex)
  const chapter = window.chapters[win]
  // 负下标等越界输入夹到 0；正常输入落在 [start, start+total) 内。
  const local = win < 0 || !chapter ? 0 : Math.max(0, mergedIndex - chapter.start)
  return { win, local }
}

/** 把窗口各章的段落首尾相接成一条扁平数组（段落文本 / 原始下标 / 章内批注）。 */
export function mergedWindowParagraphs(window: RealBookWindow): {
  paragraphs: string[]
  paragraphIndexes: number[]
} {
  const paragraphs: string[] = []
  const paragraphIndexes: number[] = []
  for (const chapter of window.chapters) {
    for (let i = 0; i < chapter.paragraphs.length; i += 1) {
      paragraphs.push(chapter.paragraphs[i] ?? '')
      paragraphIndexes.push(chapter.paragraphIndexes[i] ?? -1)
    }
  }
  return { paragraphs, paragraphIndexes }
}

/**
 * 预载候选分组：[前向（近→远）, 后向（近→远）]，与窗口裁剪同序（前向优先）。
 * 每方向只取连续 ready 章，断章之后的不预读（窗口到不了那里，读了也白占内存）。
 */
export function realBookPreloadGroups(
  chapters: readonly ChapterMeta[],
  currentId: string,
  radius = REALBOOK_PRELOAD_RADIUS,
): [ChapterMeta[], ChapterMeta[]] {
  const idx = chapters.findIndex((chapter) => chapter.id === currentId)
  if (idx < 0) return [[], []]
  const groups: [ChapterMeta[], ChapterMeta[]] = [[], []]
  for (const [group, direction] of [
    [0, 1],
    [1, -1],
  ] as const) {
    for (let i = idx + direction; i >= 0 && i < chapters.length && groups[group].length < radius; i += direction) {
      const meta = chapters[i]!
      if (meta.status !== 'ready') break
      groups[group].push(meta)
    }
  }
  return groups
}

export interface PreloadBudgetResult {
  /** 保留下来的正文字节（含 reservedBytes，当前章单独超预算时可大于预算）。 */
  usedBytes: number
  /** 应淘汰的章 id：超预算/方向已断的已缓存或刚读到的章，调用方立即释放。 */
  evictIds: string[]
}

/**
 * 按字节预算预载连排候选章：分组按优先级（前向近→远，再后向近→远）小批并发读，
 * 批间复核预算。超预算就少预载——远章根本不发 readChapter；已缓存的远章超预算
 * 则点名淘汰。某章读失败/无正文或塞不进预算，该方向就此收住（窗口连续性要求
 * 不能跳过它装更远的），但另一方向仍可继续用剩余预算。当前章字节由
 * reservedBytes 预占、永远保留。shouldStop（请求过期）时不再发新批。
 */
export async function preloadWithinByteBudget(
  groups: readonly (readonly ChapterMeta[])[],
  options: {
    budgetBytes: number
    reservedBytes: number
    batchSize?: number
    /** 已缓存返回其正文字节，未缓存返回 undefined。 */
    cachedBytes: (meta: ChapterMeta) => number | undefined
    /** 读取一章并返回正文字节；失败/无正文返回 undefined。 */
    load: (meta: ChapterMeta) => Promise<number | undefined>
    shouldStop?: () => boolean
  },
): Promise<PreloadBudgetResult> {
  const batchSize = Math.max(1, options.batchSize ?? REALBOOK_PRELOAD_BATCH)
  const flat = groups.flatMap((group, groupIndex) => group.map((meta) => ({ meta, groupIndex })))
  const blocked = new Set<number>()
  const evictIds: string[] = []
  let usedBytes = options.reservedBytes
  let cursor = 0
  // 把一章计入预算：塞得下保留，塞不下淘汰并封住该方向。
  const retain = (meta: ChapterMeta, groupIndex: number, bytes: number): void => {
    if (blocked.has(groupIndex) || usedBytes + bytes > options.budgetBytes) {
      blocked.add(groupIndex)
      evictIds.push(meta.id)
      return
    }
    usedBytes += bytes
  }
  while (cursor < flat.length) {
    if (options.shouldStop?.()) break
    // 预算开轮前已满：不再发新读，剩余已缓存章一并点名淘汰（顺序不影响结果，
    // 谁都塞不下）。
    if (usedBytes >= options.budgetBytes) {
      for (; cursor < flat.length; cursor += 1) {
        const entry = flat[cursor]!
        if (options.cachedBytes(entry.meta) !== undefined) evictIds.push(entry.meta.id)
      }
      break
    }
    // 严格按 flat 顺序结算：扫描只登记本轮条目（已缓存的也不抢先 retain），
    // 未缓存的凑满一批并发读，结果回来后按登记顺序逐个 retain。
    // 否则排在未缓存大章之后的已缓存小章会先占预算，把优先级更高的近章挤掉。
    const round: Array<{ entry: (typeof flat)[number]; cached: number | undefined }> = []
    let loads = 0
    while (cursor < flat.length && loads < batchSize) {
      const entry = flat[cursor]!
      cursor += 1
      const cached = options.cachedBytes(entry.meta)
      round.push({ entry, cached })
      if (cached === undefined && !blocked.has(entry.groupIndex)) loads += 1
    }
    const toLoad = round.filter((item) => item.cached === undefined && !blocked.has(item.entry.groupIndex))
    const results = new Map<string, number | undefined>()
    if (toLoad.length > 0) {
      const loaded = await Promise.all(toLoad.map((item) => options.load(item.entry.meta)))
      toLoad.forEach((item, i) => results.set(item.entry.meta.id, loaded[i]))
    }
    for (const { entry, cached } of round) {
      if (blocked.has(entry.groupIndex)) {
        if (cached !== undefined) evictIds.push(entry.meta.id)
        continue
      }
      const bytes = cached ?? results.get(entry.meta.id)
      if (bytes === undefined) {
        blocked.add(entry.groupIndex)
        continue
      }
      retain(entry.meta, entry.groupIndex, bytes)
    }
  }
  return { usedBytes, evictIds }
}
