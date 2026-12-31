import type {
  Annotation,
  AnnotationColor,
  AnnotationNoteSource,
  ReadingProgress,
  SiteRule,
  SyncBookAnnotation,
  SyncBundle,
  SyncProgressEntry,
  SyncResult,
  SyncScopePrefs,
  SyncWebProgressEntry,
  WebAnnotation,
} from '../shared/types'
import { canonicalizeUrl } from '../shared/urlHash'
import { isCredentialShapedKey, sanitizeSiteRule } from './ruleMarket'
import { stripSensitiveSettingPaths } from './sensitiveSettings'

/**
 * 账号与云同步的纯函数层。
 *
 * 同步包的基础内容是设置白名单字段与站点规则；用户开启额外范围后，
 * 还会带上阅读进度、书签与批注。任何凭据形状的字段名（Key / token /
 * password / 密文等）在这一层被剔除，令牌本身从不下包。
 */

/**
 * 允许进同步包的设置字段。
 *
 * 白名单而不是黑名单：设置文件将来加字段时默认不上云，得显式写进这里。
 * 刻意不含 `libraryPath`（本机路径无同步意义）、`apiKeyConfigured` 一类的
 * 布尔位、`autoBackup`（本机路径）与 `sync`（同步范围是本机隐私选择）。
 * `proxy` 整字段不进同步：mode/host/订阅地址任一被云端改写都能把全部
 * 浏览与 AI 流量改道，云端写回不得静默改代理；旧同步包里残留的 proxy
 * 在 parseSyncBundle 时同样被这里挡掉，不会应用到本机。
 */
export const SYNC_SETTINGS_WHITELIST = [
  'reader',
  'tts',
  'appearance',
  'webReading',
  'downloadPace',
  'browseFavorites',
  'ai',
] as const

/** 用户开启的额外同步范围对应的数据。 */
export interface SyncExtras {
  progress?: SyncProgressEntry[]
  webProgress?: SyncWebProgressEntry[]
  annotations?: SyncBookAnnotation[]
  webAnnotations?: WebAnnotation[]
}

/** 深度剔除凭据形状的字段。 */
export function stripCredentialFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripCredentialFields(item)) as unknown as T
  }
  if (!value || typeof value !== 'object') return value
  const source = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(source)) {
    if (isCredentialShapedKey(key)) continue
    out[key] = stripCredentialFields(item)
  }
  return out as unknown as T
}

/**
 * 取设置里属于白名单的字段，再逐个剔凭据与敏感端点/信任字段。
 * 上传构造与云端解析共用这一道：旧包里的 proxy / onlineEndpoint /
 * trustedCustomOrigins 在写回本机之前就被剥掉。
 */
export function pickSyncSettings(settings: unknown): Record<string, unknown> {
  const source = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  const out: Record<string, unknown> = {}
  for (const field of SYNC_SETTINGS_WHITELIST) {
    if (!(field in source)) continue
    const value = source[field]
    if (value === undefined || value === null) continue
    out[field] = stripCredentialFields(value)
  }
  // 端点/信任字段与 agent 桥共用同一份敏感清单（sensitiveSettings），
  // 上传构造与云端解析都走这里，旧包残留字段写回前被剥掉。
  return stripSensitiveSettingPaths(out)
}

/** 站点规则按 host 去重：同 host 只留一条。 */
export function dedupeRulesByHost(rules: unknown): SiteRule[] {
  if (!Array.isArray(rules)) return []
  const byHost = new Map<string, SiteRule>()
  for (const item of rules) {
    const rule = sanitizeSiteRule(item)
    if (!rule) continue
    byHost.set(rule.host, rule)
  }
  return [...byHost.values()]
}

/* ───────────────────────── 额外同步范围：校验与合并 ───────────────────────── */

const BOOK_ID_RE = /^[A-Za-z0-9_-]{1,160}$/
const ANNOTATION_COLORS: readonly AnnotationColor[] = ['yellow', 'green', 'blue', 'red', 'purple']

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function stampOf(value: unknown): number {
  if (typeof value !== 'string') return 0
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}

function validWebUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return canonicalizeUrl(value)
  } catch {
    return null
  }
}

function finiteInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function ratio(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null
}

function noteSourceOf(value: unknown): AnnotationNoteSource | undefined {
  return value === 'user' || value === 'ai' ? value : undefined
}

function tagsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().replace(/^#+/, '').trim().toLowerCase().slice(0, 32)
    if (!tag) continue
    seen.add(tag)
    if (seen.size >= 50) break
  }
  return seen.size ? [...seen] : undefined
}

function colorOf(value: unknown): AnnotationColor | undefined {
  return ANNOTATION_COLORS.find((color) => color === value)
}

function sanitizeProgress(value: unknown): SyncProgressEntry | null {
  if (!isRecord(value)) return null
  const bookId = typeof value.bookId === 'string' ? value.bookId.trim() : ''
  if (!BOOK_ID_RE.test(bookId)) return null
  const raw = value.progress
  if (!isRecord(raw)) return null
  const chapterId = typeof raw.chapterId === 'string' ? raw.chapterId.trim() : ''
  if (!chapterId) return null
  const scroll = ratio(raw.scrollRatio)
  if (scroll === null) return null
  const updatedAt = typeof raw.updatedAt === 'string' && stampOf(raw.updatedAt) > 0 ? raw.updatedAt : ''
  if (!updatedAt) return null
  const progress: ReadingProgress = { chapterId, scrollRatio: scroll, updatedAt }
  const paragraphIndex = finiteInt(raw.paragraphIndex)
  if (paragraphIndex !== null) progress.paragraphIndex = paragraphIndex
  const paragraphOffset = finiteInt(raw.paragraphOffset)
  if (paragraphOffset !== null) progress.paragraphOffset = paragraphOffset
  if (typeof raw.bodyHash === 'string' && raw.bodyHash) progress.bodyHash = raw.bodyHash
  const rendered = ratio(raw.renderedRatio)
  if (rendered !== null) progress.renderedRatio = rendered
  return { bookId, progress }
}

function sanitizeWebProgress(value: unknown): SyncWebProgressEntry | null {
  if (!isRecord(value)) return null
  const url = validWebUrl(value.url)
  if (!url) return null
  const paragraphIndex = finiteInt(value.paragraphIndex) ?? 0
  const scroll = ratio(value.scrollRatio) ?? 0
  const updatedAt = typeof value.updatedAt === 'string' && stampOf(value.updatedAt) > 0 ? value.updatedAt : ''
  if (!updatedAt) return null
  return { url, paragraphIndex, scrollRatio: scroll, updatedAt }
}

function sanitizeAnnotationItem(raw: unknown): Annotation | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const bookId = typeof raw.bookId === 'string' ? raw.bookId.trim() : ''
  const chapterId = typeof raw.chapterId === 'string' ? raw.chapterId.trim() : ''
  if (!id || !BOOK_ID_RE.test(bookId) || !chapterId) return null
  const kind = raw.kind === 'highlight' || raw.kind === 'bookmark' ? raw.kind : null
  if (!kind) return null
  const start = finiteInt(raw.start)
  const end = finiteInt(raw.end)
  if (start === null || end === null || end < start) return null
  const excerpt = typeof raw.excerpt === 'string' ? raw.excerpt : ''
  if (kind === 'highlight' && (end <= start || !excerpt)) return null
  const createdAt = typeof raw.createdAt === 'string' && stampOf(raw.createdAt) > 0 ? raw.createdAt : ''
  if (!createdAt) return null
  const item: Annotation = {
    id,
    bookId,
    chapterId,
    kind,
    start,
    end,
    excerpt: kind === 'highlight' ? excerpt : '',
    createdAt,
  }
  if (typeof raw.updatedAt === 'string' && stampOf(raw.updatedAt) > 0) item.updatedAt = raw.updatedAt
  if (typeof raw.note === 'string' && raw.note.trim()) {
    item.note = raw.note.trim()
    const source = noteSourceOf(raw.noteSource)
    if (source) item.noteSource = source
  }
  const tags = tagsOf(raw.tags)
  if (tags) item.tags = tags
  const color = colorOf(raw.color)
  if (kind === 'highlight' && color) item.color = color
  return item
}

function sanitizeBookAnnotation(value: unknown): SyncBookAnnotation | null {
  if (!isRecord(value)) return null
  const bookId = typeof value.bookId === 'string' ? value.bookId.trim() : ''
  if (!BOOK_ID_RE.test(bookId)) return null
  const item = sanitizeAnnotationItem(value.item)
  if (!item || item.bookId !== bookId) return null
  return { bookId, item }
}

function sanitizeWebAnnotation(value: unknown): WebAnnotation | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim() : ''
  const url = validWebUrl(value.url)
  if (!id || !url) return null
  const kind = value.kind === 'highlight' || value.kind === 'bookmark' ? value.kind : null
  if (!kind) return null
  const start = finiteInt(value.start)
  const end = finiteInt(value.end)
  if (start === null || end === null || end < start) return null
  const excerpt = typeof value.excerpt === 'string' ? value.excerpt : ''
  if (kind === 'highlight' && (end <= start || !excerpt)) return null
  const createdAt = typeof value.createdAt === 'string' && stampOf(value.createdAt) > 0 ? value.createdAt : ''
  if (!createdAt) return null
  const item: WebAnnotation = {
    id,
    url,
    kind,
    start,
    end,
    excerpt: kind === 'highlight' ? excerpt : '',
    createdAt,
  }
  if (typeof value.updatedAt === 'string' && stampOf(value.updatedAt) > 0) item.updatedAt = value.updatedAt
  if (typeof value.note === 'string' && value.note.trim()) {
    item.note = value.note.trim()
    const source = noteSourceOf(value.noteSource)
    if (source) item.noteSource = source
  }
  return item
}

/** 解析不可信的额外同步范围数据（云端返回或本地读取）：丢弃形状不对的条目。 */
export function parseSyncExtras(raw: unknown): SyncExtras {
  if (!isRecord(raw)) return {}
  const out: SyncExtras = {}
  if (Array.isArray(raw.progress)) {
    const progress = raw.progress.map(sanitizeProgress).filter((item): item is SyncProgressEntry => !!item)
    if (progress.length) out.progress = progress
  }
  if (Array.isArray(raw.webProgress)) {
    const webProgress = raw.webProgress
      .map(sanitizeWebProgress)
      .filter((item): item is SyncWebProgressEntry => !!item)
    if (webProgress.length) out.webProgress = webProgress
  }
  if (Array.isArray(raw.annotations)) {
    const annotations = raw.annotations
      .map(sanitizeBookAnnotation)
      .filter((item): item is SyncBookAnnotation => !!item)
    if (annotations.length) out.annotations = annotations
  }
  if (Array.isArray(raw.webAnnotations)) {
    const webAnnotations = raw.webAnnotations
      .map(sanitizeWebAnnotation)
      .filter((item): item is WebAnnotation => !!item)
    if (webAnnotations.length) out.webAnnotations = webAnnotations
  }
  return out
}

/** 按用户开启的范围过滤额外数据；关闭的范围既不上传也不写回。 */
export function filterExtrasByScope(extras: SyncExtras, scope: SyncScopePrefs): SyncExtras {
  const out: SyncExtras = {}
  if (scope.progress) {
    if (extras.progress?.length) out.progress = extras.progress
    if (extras.webProgress?.length) out.webProgress = extras.webProgress
  }
  const keep = (kind: Annotation['kind']): boolean => (kind === 'bookmark' ? scope.bookmarks : scope.annotations)
  const annotations = (extras.annotations ?? []).filter((entry) => keep(entry.item.kind))
  if (annotations.length) out.annotations = annotations
  const webAnnotations = (extras.webAnnotations ?? []).filter((item) => keep(item.kind))
  if (webAnnotations.length) out.webAnnotations = webAnnotations
  return out
}

function newerOrKeep<T>(localMap: Map<string, T>, key: string, candidate: T, stamp: (item: T) => number): void {
  const current = localMap.get(key)
  if (current && stamp(current) >= stamp(candidate)) return
  localMap.set(key, candidate)
}

/** 合并本机与云端的额外数据：同一本书/地址/标注取更新时间较新的一份。 */
export function mergeSyncExtras(local: SyncExtras, remote: SyncExtras | null | undefined): SyncExtras {
  const progress = new Map<string, SyncProgressEntry>()
  const webProgress = new Map<string, SyncWebProgressEntry>()
  const annotations = new Map<string, SyncBookAnnotation>()
  const webAnnotations = new Map<string, WebAnnotation>()
  for (const source of [local, remote ?? {}]) {
    for (const entry of source.progress ?? []) {
      newerOrKeep(progress, entry.bookId, entry, (item) => stampOf(item.progress.updatedAt))
    }
    for (const entry of source.webProgress ?? []) {
      newerOrKeep(webProgress, entry.url, entry, (item) => stampOf(item.updatedAt))
    }
    for (const entry of source.annotations ?? []) {
      newerOrKeep(
        annotations,
        `${entry.bookId}\u0000${entry.item.id}`,
        entry,
        (item) => stampOf(item.item.updatedAt || item.item.createdAt),
      )
    }
    for (const item of source.webAnnotations ?? []) {
      newerOrKeep(
        webAnnotations,
        `${item.url}\u0000${item.id}`,
        item,
        (entry) => stampOf(entry.updatedAt || entry.createdAt),
      )
    }
  }
  const out: SyncExtras = {}
  if (progress.size) out.progress = [...progress.values()].sort((a, b) => a.bookId.localeCompare(b.bookId))
  if (webProgress.size) {
    out.webProgress = [...webProgress.values()].sort((a, b) => a.url.localeCompare(b.url))
  }
  if (annotations.size) {
    out.annotations = [...annotations.values()].sort(
      (a, b) => a.bookId.localeCompare(b.bookId) || a.item.id.localeCompare(b.item.id),
    )
  }
  if (webAnnotations.size) {
    out.webAnnotations = [...webAnnotations.values()].sort(
      (a, b) => a.url.localeCompare(b.url) || a.id.localeCompare(b.id),
    )
  }
  return out
}

/** 额外数据的条目总数（同步结果摘要用）。 */
export function countSyncExtras(extras: SyncExtras): number {
  return (
    (extras.progress?.length ?? 0) +
    (extras.webProgress?.length ?? 0) +
    (extras.annotations?.length ?? 0) +
    (extras.webAnnotations?.length ?? 0)
  )
}

function attachExtras(target: SyncBundle, extras: SyncExtras): void {
  if (extras.progress?.length) target.progress = extras.progress
  if (extras.webProgress?.length) target.webProgress = extras.webProgress
  if (extras.annotations?.length) target.annotations = extras.annotations
  if (extras.webAnnotations?.length) target.webAnnotations = extras.webAnnotations
}

/** 从同步包里取出额外数据部分；没有就是空对象。 */
export function getSyncExtras(
  bundle: Pick<SyncBundle, 'progress' | 'webProgress' | 'annotations' | 'webAnnotations'>,
): SyncExtras {
  const out: SyncExtras = {}
  if (bundle.progress?.length) out.progress = bundle.progress
  if (bundle.webProgress?.length) out.webProgress = bundle.webProgress
  if (bundle.annotations?.length) out.annotations = bundle.annotations
  if (bundle.webAnnotations?.length) out.webAnnotations = bundle.webAnnotations
  return out
}

/**
 * 构造同步数据包。
 *
 * 规则先过一遍 `sanitizeSiteRule`（只留 CSS 选择器与开关），额外范围再过一遍
 * 校验与范围过滤，所以从云端拉回的包里即便混进了别的东西，也写不进本机。
 */
export function buildSyncBundle(
  settings: unknown,
  rules: unknown,
  updatedAt: string = new Date().toISOString(),
  extras: SyncExtras = {},
): SyncBundle {
  const bundle: SyncBundle = {
    version: 1,
    updatedAt,
    settings: pickSyncSettings(settings),
    rules: dedupeRulesByHost(rules),
  }
  attachExtras(bundle, parseSyncExtras(extras))
  return bundle
}

/** 解析不可信的同步包（云端返回）：形状不对就返回 null。 */
export function parseSyncBundle(raw: unknown): SyncBundle | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  if (source.version !== 1) return null
  const settings = source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings)
    ? (source.settings as Record<string, unknown>)
    : {}
  const updatedAt = typeof source.updatedAt === 'string' ? source.updatedAt : new Date().toISOString()
  const bundle: SyncBundle = {
    version: 1,
    updatedAt,
    // 云端是不可信输入：只接受白名单设置，连 baseUrl / model / libraryPath 这类
    // 不在同步范围里的字段也不让它写回本机。
    settings: pickSyncSettings(settings),
    rules: dedupeRulesByHost(source.rules),
  }
  attachExtras(bundle, parseSyncExtras(source))
  return bundle
}

/**
 * 合并云端与本机。
 *
 * 云端比本机新时以云端为准（整份替换设置快照），否则保留本机；
 * 规则按 host 合并，同 host 以云端返回的版本为准（传输层拿到的是服务端
 * 合并后的结果，本机上传的规则已经在里面）；额外数据逐条按更新时间取新。
 */
export function mergeSyncBundles(local: SyncBundle, remote: SyncBundle | null): SyncBundle {
  if (!remote) return local
  const remoteNewer = Date.parse(remote.updatedAt) > Date.parse(local.updatedAt)
  const settings = remoteNewer ? remote.settings : local.settings
  const rules = new Map<string, SiteRule>()
  for (const rule of local.rules) rules.set(rule.host, rule)
  for (const rule of remote.rules) {
    rules.set(rule.host, rule)
  }
  const bundle: SyncBundle = {
    version: 1,
    updatedAt: remoteNewer ? remote.updatedAt : local.updatedAt,
    settings,
    rules: [...rules.values()],
  }
  attachExtras(bundle, mergeSyncExtras(getSyncExtras(local), getSyncExtras(remote)))
  return bundle
}

/** 一次同步的结果摘要。 */
export function summarizeSyncResult(input: {
  ok: boolean
  pushed: number
  pulled: number
  message?: string
  updatedAt?: string
}): SyncResult {
  return {
    ok: input.ok,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
    pushed: Math.max(0, Math.floor(input.pushed) || 0),
    pulled: Math.max(0, Math.floor(input.pulled) || 0),
    message: input.ok ? '' : input.message ?? '同步失败',
  }
}
