import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWriteText } from './atomicFile'
import { quarantineCorruptFile, readJsonWithQuarantine } from './corruptJson'
import { getLibraryPath } from './library'
import { canonicalizeUrl } from '../shared/urlHash'
import type { WebAnnotation, WebAnnotationUpdate } from '../shared/types'

/**
 * 网页阅读模式的标注：按**规范化章节地址**存划线 / 书签 / 备注。
 *
 * 本地阅读器的标记挂在 `bookId` 上（书库条目），网页阅读模式没有书库条目，
 * 所以另立一份按 URL 归属的存储，沿用 `browse-state.json` 的先例（同用
 * `canonicalizeUrl` 归一地址）。坐标空间与本地一致：规范化正文。
 *
 * 文件落书库根目录，随书库备份/恢复走；旧版放在 userData 根目录，
 * 首次读盘时一次性迁移（见 load）。磁盘格式见 `docs/disk-schema.md` 的
 * 「web-annotations.json」。
 */
const FILE_VERSION = 1
export const WEB_ANNOTATION_LIMIT = 5000

interface WebAnnotationsFile {
  version: number
  items: WebAnnotation[]
}

let state: WebAnnotationsFile | null = null
let statePath: string | null = null
let pending: Promise<void> = Promise.resolve()
let loadGeneration = 0
let loading: { path: string; promise: Promise<WebAnnotationsFile> } | null = null
const dataPaths = new WeakMap<WebAnnotationsFile, string>()
let overrideDir: string | null = null
let overrideLegacyDir: string | null = null

export function setWebAnnotationsDirForTests(dir: string | null, legacyDir: string | null = dir): void {
  overrideDir = dir
  overrideLegacyDir = legacyDir
  state = null
  statePath = null
  pending = Promise.resolve()
  loading = null
  loadGeneration++
}

function filePath(): string {
  return join(overrideDir ?? getLibraryPath(), 'web-annotations.json')
}

/** 旧版文件位置：userData 根目录。迁移完成后这个位置不再使用。 */
function legacyFilePath(): string {
  return join(overrideLegacyDir ?? app.getPath('userData'), 'web-annotations.json')
}

/** 书库恢复整体替换了目录，内存态会指向旧书库的内容：恢复成功后清掉，下次读盘重读。 */
export async function resetWebAnnotationsCache(force = false): Promise<void> {
  // 先排空在途保存：保存入队时已捕获 {path, snapshot}，排空后旧库
  // 内容不会再被写进新库，更不会把 null 写进任何文件。
  let current: Promise<void>
  do {
    current = pending
    await current.catch(() => {})
  } while (current !== pending)
  // 同路径且非强制（恢复/搬迁整体替换内容才 force）：内存态仍有效，不重置。
  if (!force && state && statePath === filePath()) return
  state = null
  statePath = null
  loading = null
  loadGeneration++
}

/** 备份 / 首次访问前确保旧 userData 文件已迁到书库根目录：不迁就打进 zip 会漏掉所有旧标注。 */
export async function ensureWebAnnotationsMigrated(): Promise<void> {
  await load()
}

/** 书库根目录的 web-annotations.json 是否有内容（纯网页阅读的库也允许备份）。 */
export async function libraryHasWebAnnotations(): Promise<boolean> {
  try {
    const data = JSON.parse(await readFile(join(getLibraryPath(), 'web-annotations.json'), 'utf-8')) as unknown
    return !!(data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)
      && (data as { items: unknown[] }).items.length)
  } catch {
    return false
  }
}

/** 地址归一：与阅读位置同一个键，非法地址返回 null。 */
export function webAnnotationKey(url: string): string | null {
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) return null
    return canonicalizeUrl(url)
  } catch {
    return null
  }
}

function normalizeNoteSource(value: unknown): 'user' | 'ai' | undefined {
  return value === 'user' || value === 'ai' ? value : undefined
}

function isValidItem(value: unknown): value is WebAnnotation {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && typeof item.url === 'string' && webAnnotationKey(item.url) !== null
    && (item.kind === 'highlight' || item.kind === 'bookmark')
    && typeof item.start === 'number' && typeof item.end === 'number'
    && typeof item.excerpt === 'string' && typeof item.createdAt === 'string'
}

async function load(): Promise<WebAnnotationsFile> {
  const path = filePath()
  if (state && statePath === path) return state
  if (loading?.path === path) return loading.promise
  const generation = loadGeneration
  const promise = loadFrom(path, generation)
  loading = { path, promise }
  try {
    return await promise
  } finally {
    if (loading?.promise === promise) loading = null
  }
}

async function loadFrom(path: string, generation: number): Promise<WebAnnotationsFile> {
  let raw: unknown
  let migrated = false
  try {
    const result = await readJsonWithQuarantine(path, '网页标注')
    if (result.status === 'ok') {
      const value = result.value as { items?: unknown } | null
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.items)) {
        await quarantineCorruptFile(path, undefined, {}, '网页标注')
        raw = {}
      } else {
        raw = result.value
      }
    } else if (result.status === 'missing') {
      raw = await readLegacyRaw()
      migrated = raw !== null
    } else {
      // 损坏文件已隔离改名保留，按空标注运行，后续保存不覆盖原内容。
      raw = {}
    }
  } catch {
    raw = {}
  }
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const items = Array.isArray(input.items) ? input.items.filter(isValidItem) : []
  items.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const data: WebAnnotationsFile = { version: FILE_VERSION, items: items.slice(-WEB_ANNOTATION_LIMIT) }
  dataPaths.set(data, path)
  // 读盘期间换了库或被强制重置：这份旧数据不进缓存，后续保存仍按
  // 它自己的路径落盘，不串进新库。
  if (generation === loadGeneration && filePath() === path) {
    state = data
    statePath = path
  }
  if (migrated) {
    // 一次性迁移：先写进书库根目录，成功后才清掉 userData 的旧文件；写失败则旧文件保留，下次再迁。
    try {
      await save(data)
      await rm(legacyFilePath())
    } catch { /* 写失败保留旧文件，下次读盘再迁 */ }
  }
  return data
}

async function readLegacyRaw(): Promise<unknown> {
  try {
    const result = await readJsonWithQuarantine(legacyFilePath(), '网页标注')
    if (result.status !== 'ok') return null
    const value = result.value as { items?: unknown } | null
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.items)) {
      await quarantineCorruptFile(legacyFilePath(), undefined, {}, '网页标注')
      return null
    }
    return result.value
  } catch {
    return null
  }
}

function save(data: WebAnnotationsFile): Promise<void> {
  // 入队即捕获路径与内容快照：之后换库/重置清空 state，在途保存仍把
  // 当时的数据写回当时所属的库，绝不写 null、不串库。
  const path = dataPaths.get(data) ?? filePath()
  const snapshot = JSON.stringify(data, null, 2)
  pending = pending.catch(() => {}).then(async () => {
    await mkdir(join(path, '..'), { recursive: true })
    await atomicWriteText(path, snapshot)
  })
  return pending
}

export async function listWebAnnotations(url: string): Promise<WebAnnotation[]> {
  const key = webAnnotationKey(url)
  if (!key) return []
  return (await load()).items.filter((item) => item.url === key)
}

export async function addWebAnnotation(
  draft: Omit<WebAnnotation, 'id' | 'createdAt'>,
): Promise<WebAnnotation> {
  const key = webAnnotationKey(draft.url)
  if (!key) throw new Error('地址不合法，无法保存标记')
  if (draft.kind !== 'highlight' && draft.kind !== 'bookmark') throw new Error('标记类型不合法')
  if (draft.kind === 'highlight') {
    if (!(Number.isInteger(draft.start) && Number.isInteger(draft.end) && draft.end > draft.start)) {
      throw new Error('划线位置不合法')
    }
    if (!draft.excerpt) throw new Error('划线缺少原文摘录')
  }
  const now = new Date().toISOString()
  const annotation: WebAnnotation = {
    ...draft,
    url: key,
    start: Math.max(0, draft.start),
    end: Math.max(0, draft.end),
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
  }
  const source = normalizeNoteSource(draft.noteSource)
  if (!annotation.note || !source) delete annotation.noteSource
  else annotation.noteSource = source
  const data = await load()
  data.items.push(annotation)
  if (data.items.length > WEB_ANNOTATION_LIMIT) data.items = data.items.slice(-WEB_ANNOTATION_LIMIT)
  await save(data)
  return annotation
}

export async function updateWebAnnotation(
  url: string,
  annotationId: string,
  patch: WebAnnotationUpdate,
): Promise<WebAnnotation | null> {
  const key = webAnnotationKey(url)
  if (!key) return null
  const data = await load()
  const item = data.items.find((a) => a.id === annotationId && a.url === key)
  if (!item) return null
  if (typeof patch.note === 'string' && patch.note.trim()) {
    item.note = patch.note.trim()
    item.noteSource = normalizeNoteSource(patch.noteSource) ?? 'user'
  } else if (patch.note !== undefined) {
    delete item.note
    delete item.noteSource
  }
  if (
    typeof patch.start === 'number' && typeof patch.end === 'number'
    && Number.isInteger(patch.start) && Number.isInteger(patch.end) && patch.end >= patch.start
  ) {
    item.start = patch.start
    item.end = patch.end
    // 归位时坐标换到新位置：摘录必须同步换成新选区文本，否则漂移校正按旧摘录找不到会再判丢失。
    if (typeof patch.excerpt === 'string' && patch.excerpt.trim()) item.excerpt = patch.excerpt.trim()
  }
  item.updatedAt = new Date().toISOString()
  await save(data)
  return item
}

export async function removeWebAnnotation(url: string, annotationId: string): Promise<boolean> {
  const key = webAnnotationKey(url)
  if (!key) return false
  const data = await load()
  const next = data.items.filter((a) => !(a.id === annotationId && a.url === key))
  if (next.length === data.items.length) return false
  data.items = next
  await save(data)
  return true
}

/** 把全部网页标注导出成一个 Markdown 文件：按页面分组、组内按创建时间排序。 */
/** 全部网页标注（同步用）。 */
export async function listAllWebAnnotations(): Promise<WebAnnotation[]> {
  return [...(await load()).items]
}

/** 同步用时间戳：新数据带 updatedAt，旧数据回退 createdAt。 */
function webAnnotationStamp(item: Pick<WebAnnotation, 'createdAt' | 'updatedAt'>): number {
  const time = Date.parse(item.updatedAt || item.createdAt)
  return Number.isFinite(time) ? time : 0
}

/**
 * 合并云端拉回的网页标注（按 id 去重，较新的一份覆盖旧的一份）。
 * 调用方负责校验条目形状（url 必须合法）；返回实际写入的条数。
 */
export async function mergeWebAnnotations(incoming: WebAnnotation[]): Promise<number> {
  if (incoming.length === 0) return 0
  const data = await load()
  const byId = new Map(data.items.map((item) => [item.id, item]))
  let changed = 0
  for (const candidate of incoming) {
    const current = byId.get(candidate.id)
    if (current && webAnnotationStamp(current) >= webAnnotationStamp(candidate)) continue
    byId.set(candidate.id, { ...candidate })
    changed += 1
  }
  if (changed === 0) return 0
  const items = [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  data.items = items.slice(-WEB_ANNOTATION_LIMIT)
  await save(data)
  return changed
}

export async function exportAllWebAnnotations(destDir: string): Promise<{ path: string; count: number }> {
  if (typeof destDir !== 'string' || !destDir.trim()) throw new Error('未选择导出目录')
  const data = await load()
  if (!data.items.length) throw new Error('还没有可导出的标注')
  const groups = new Map<string, WebAnnotation[]>()
  for (const item of data.items) {
    const bucket = groups.get(item.url)
    if (bucket) bucket.push(item)
    else groups.set(item.url, [item])
  }
  const lines: string[] = [
    '# 网页标注导出',
    '',
    `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
    `- 共 ${data.items.length} 条标注，覆盖 ${groups.size} 个页面`,
    '',
  ]
  for (const [url, items] of groups) {
    lines.push(`## ${url}`, '')
    for (const item of items) {
      const label = item.kind === 'bookmark' ? '书签' : '划线'
      const body = item.kind === 'highlight' ? `「${item.excerpt}」` : '（本章位置）'
      lines.push(`- **${label}** ${body}（${item.createdAt}）`)
      if (item.note) lines.push(`  - 备注：${item.note.replace(/\n+/g, ' ')}`)
    }
    lines.push('')
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const path = join(destDir, `web-annotations-${stamp}.md`)
  await mkdir(destDir, { recursive: true })
  await atomicWriteText(path, lines.join('\n'))
  return { path, count: data.items.length }
}
