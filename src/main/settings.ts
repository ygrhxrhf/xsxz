import { app, safeStorage } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWriteText } from './atomicFile'
import { quarantineCorruptFile, readJsonWithQuarantine } from './corruptJson'
import { normalizeClockText } from '../shared/readerSchedule'
import type {
  AiPrefs,
  AtlasVisionPrefs,
  AutoUpdateCheckPrefs,
  CoverGenPrefs,
  ProxyPrefs,
  AiPromptKind,
  AiProvider,
  AppearancePrefs,
  BrowseFavorite,
  DownloadPace,
  ReaderBookView,
  ReaderContentWidth,
  ReaderFocusMode,
  ReaderLineGuide,
  ReaderFontFamily,
  ReaderHandwritingFont,
  ReaderReadingMode,
  ReaderParagraphSpacing,
  ReaderSheetColumns,
  ReaderTextOrientation,
  ReaderPrefs,
  ReaderTheme,
  Settings,
  SettingsUpdate,
  Skin,
  SyncScopePrefs,
  TierSensePrefs,
  TtsPrefs,
  WebReadingPageMargin,
  WebReadingPrefs,
} from '../shared/types'
import {
  AI_PROMPT_KINDS,
  DEFAULT_AI_PREFS,
  DEFAULT_APPEARANCE_PREFS,
  DEFAULT_READER_PREFS,
  DEFAULT_TTS_PREFS,
  DEFAULT_WEB_READING_PREFS,
  DEFAULT_AI_PLACEHOLDER,
  DEFAULT_SYNC_SCOPE_PREFS,
  DEFAULT_TIER_SENSE_PREFS,
  DEFAULT_PROXY_PREFS,
  COVER_GEN_SIZES,
  DEFAULT_ATLAS_VISION_PREFS,
  DEFAULT_COVER_GEN_PREFS,
} from '../shared/types'
import { defaultLibraryPath } from './libraryPath'
import { normalizeProxyPrefs } from './proxy'

const SKINS: readonly Skin[] = ['light', 'dark']
const DOWNLOAD_PACES: readonly DownloadPace[] = ['slow', 'standard', 'fast']
const READER_THEMES: readonly ReaderTheme[] = ['paper', 'sepia', 'gray', 'night', 'weread-light', 'weread-night']
const READER_FONT_FAMILIES: readonly ReaderFontFamily[] = ['serif', 'system', 'mono', 'wenkai']
const READER_CONTENT_WIDTHS: readonly ReaderContentWidth[] = ['narrow', 'medium', 'wide']
const READER_PARAGRAPH_SPACINGS: readonly ReaderParagraphSpacing[] = ['compact', 'normal', 'relaxed']
const READER_FOCUS_MODES: readonly ReaderFocusMode[] = ['off', 'line', 'one', 'three', 'five']
const READER_LINE_GUIDES: readonly ReaderLineGuide[] = ['off', 'pointer', 'center']
const READER_TEXT_ORIENTATIONS: readonly ReaderTextOrientation[] = ['horizontal', 'vertical']
const READER_READING_MODES: readonly ReaderReadingMode[] = ['scroll', 'screen']
const WEB_READING_PAGE_MARGINS: readonly WebReadingPageMargin[] = ['narrow', 'normal', 'wide']
const READER_BOOK_VIEWS: readonly ReaderBookView[] = ['classic', 'sheet', 'realbook']
const READER_SHEET_COLUMNS: readonly ReaderSheetColumns[] = ['single', 'double']
const READER_HANDWRITING_FONTS: readonly ReaderHandwritingFont[] = ['none', 'kai', 'xingshu']
const READER_PAGE_MARGINS: readonly NonNullable<ReaderPrefs['pageMargin']>[] = ['narrow', 'normal', 'wide']
const AI_PROVIDERS: readonly AiPrefs['provider'][] = ['deepseek', 'custom']
const AI_RECAP_LENGTHS: readonly AiPrefs['recapLength'][] = ['short', 'standard', 'detailed']
const AI_PROMPT_MODES: readonly AiPrefs['promptMode'][AiPromptKind][] = ['builtin', 'custom']
const LEGACY_DEEPSEEK_MODELS = new Set(['deepseek-chat', 'deepseek-reasoner'])
/** 每书每月自动任务估算 token 上限的硬顶；设置页输入框的 :max 必须与之一致。 */
const AUTO_MONTHLY_TOKEN_LIMIT_MAX = 3_000_000
const AUTO_GLOBAL_TOKEN_LIMIT_MAX = 100_000_000
const AUTO_MONTHLY_IMAGE_LIMIT_MAX = 10_000

/** 旧界面外观迁移到明暗两套；阅读正文偏好不受影响。 */
export function normalizeSkin(value: unknown): Skin {
  if (value === 'paper' || value === 'white' || value === 'sakura' || value === 'minimal') return 'light'
  if (value === 'night') return 'dark'
  return SKINS.includes(value as Skin) ? (value as Skin) : DEFAULT_APPEARANCE_PREFS.skin
}

/** 缺省、空串与非法值一律回退 standard。 */
function readDownloadPace(value: unknown): DownloadPace {
  return readEnum(value, DOWNLOAD_PACES, 'standard')
}
function readRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function readEnum<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return values.includes(value as T) ? (value as T) : fallback
}

function readFiniteClamped(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

export function normalizeCustomOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password || url.origin === 'null') return null
    return url.origin
  } catch {
    return null
  }
}

export function normalizeTrustedCustomOrigins(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const normalized = value.map(normalizeCustomOrigin).filter((origin): origin is string => Boolean(origin))
  return [...new Set(normalized)]
}

export function isLegacyDeepSeekModel(value: unknown): boolean {
  return typeof value === 'string' && LEGACY_DEEPSEEK_MODELS.has(value.trim().toLowerCase())
}

export const AI_CUSTOM_SERVICE_NOTICE = 'API Key 和你主动选择的正文内容将发送到此接口地址。请只使用你信任的服务。'

export function resolveEffectiveAiProvider(baseUrl: string, requested: AiProvider): AiProvider {
  const origin = normalizeCustomOrigin(baseUrl)
  return origin === 'https://api.deepseek.com' && requested !== 'custom' ? 'deepseek' : 'custom'
}

export function assertTrustedAiEndpoint(baseUrl: string, ai: AiPrefs): void {
  const origin = normalizeCustomOrigin(baseUrl)
  if (!origin) throw new Error(AI_CUSTOM_SERVICE_NOTICE)
  const usesCustomTransport = resolveEffectiveAiProvider(baseUrl, ai.provider) === 'custom'
  if (usesCustomTransport && !ai.trustedCustomOrigins.includes(origin)) {
    throw new Error(AI_CUSTOM_SERVICE_NOTICE)
  }
}

export function normalizeTierSensePrefs(value: unknown): TierSensePrefs {
  const ts = readRecord(value)
  return {
    enabled: ts.enabled === true,
    baseUrl: typeof ts.baseUrl === 'string' ? ts.baseUrl.trim() : '',
    difficultyEnabled: ts.difficultyEnabled !== false,
    compressionEnabled: ts.compressionEnabled !== false,
    memoryDecideEnabled: ts.memoryDecideEnabled !== false,
    compressionMinTokens: typeof ts.compressionMinTokens === 'number' && Number.isSafeInteger(ts.compressionMinTokens)
      ? Math.max(1000, Math.min(30000, ts.compressionMinTokens))
      : DEFAULT_TIER_SENSE_PREFS.compressionMinTokens,
    difficultyThreshold: typeof ts.difficultyThreshold === 'number' && Number.isFinite(ts.difficultyThreshold)
      ? Math.max(0, Math.min(1, ts.difficultyThreshold))
      : DEFAULT_TIER_SENSE_PREFS.difficultyThreshold,
  }
}

export function normalizeAiPrefs(value: unknown): AiPrefs {
  const ai = readRecord(value)
  const rawPrompts = readRecord(ai.customPrompts)
  const customPrompts: AiPrefs['customPrompts'] = {}
  for (const kind of AI_PROMPT_KINDS) {
    const prompt = rawPrompts[kind]
    if (typeof prompt === 'string' && prompt.trim()) customPrompts[kind] = prompt
  }

  const rawModes = readRecord(ai.promptMode)
  const promptMode = { ...DEFAULT_AI_PREFS.promptMode }
  for (const kind of AI_PROMPT_KINDS) {
    const requested = readEnum(rawModes[kind], AI_PROMPT_MODES, DEFAULT_AI_PREFS.promptMode[kind])
    promptMode[kind] = requested === 'custom' && customPrompts[kind] ? 'custom' : 'builtin'
  }

  return {
    provider: readEnum(ai.provider, AI_PROVIDERS, DEFAULT_AI_PREFS.provider),
    thinkingEnabled:
      typeof ai.thinkingEnabled === 'boolean' ? ai.thinkingEnabled : DEFAULT_AI_PREFS.thinkingEnabled,
    // 核验开关：只认真正的布尔。缺字段的老设置文件、被手改成字符串或数字的脏值一律按开启处理——
    // 这里默认值选错的方向不是「省钱」而是「静默关掉安全网」，所以只允许显式 false 关掉。
    verifyEvidenceAnswers:
      typeof ai.verifyEvidenceAnswers === 'boolean'
        ? ai.verifyEvidenceAnswers
        : DEFAULT_AI_PREFS.verifyEvidenceAnswers,
    recapLength: readEnum(ai.recapLength, AI_RECAP_LENGTHS, DEFAULT_AI_PREFS.recapLength),
    budgetWarningTokens: typeof ai.budgetWarningTokens === 'number' && Number.isSafeInteger(ai.budgetWarningTokens)
      ? Math.max(1000, Math.min(50000, ai.budgetWarningTokens))
      : DEFAULT_AI_PREFS.budgetWarningTokens,
    trustedCustomOrigins: normalizeTrustedCustomOrigins(ai.trustedCustomOrigins),
    // 默认开启：只有用户显式保存过 false 才关掉。
    autoBookOverview: ai.autoBookOverview !== false,
    autoReadingFollow: ai.autoReadingFollow === true,
    followMaxChaptersPerRun: typeof ai.followMaxChaptersPerRun === 'number' &&
      Number.isSafeInteger(ai.followMaxChaptersPerRun)
      ? Math.max(1, Math.min(50, ai.followMaxChaptersPerRun))
      : DEFAULT_AI_PREFS.followMaxChaptersPerRun,
    autoMonthlyTokenLimit: typeof ai.autoMonthlyTokenLimit === 'number' && Number.isSafeInteger(ai.autoMonthlyTokenLimit)
      ? Math.max(10_000, Math.min(AUTO_MONTHLY_TOKEN_LIMIT_MAX, ai.autoMonthlyTokenLimit))
      : DEFAULT_AI_PREFS.autoMonthlyTokenLimit,
    autoGlobalMonthlyTokenLimit:
      typeof ai.autoGlobalMonthlyTokenLimit === 'number' && Number.isSafeInteger(ai.autoGlobalMonthlyTokenLimit)
        ? Math.max(10_000, Math.min(AUTO_GLOBAL_TOKEN_LIMIT_MAX, ai.autoGlobalMonthlyTokenLimit))
        : DEFAULT_AI_PREFS.autoGlobalMonthlyTokenLimit,
    autoMonthlyImageLimit:
      typeof ai.autoMonthlyImageLimit === 'number' && Number.isSafeInteger(ai.autoMonthlyImageLimit)
        ? Math.max(1, Math.min(AUTO_MONTHLY_IMAGE_LIMIT_MAX, ai.autoMonthlyImageLimit))
        : DEFAULT_AI_PREFS.autoMonthlyImageLimit,
    autoTasksPaused: ai.autoTasksPaused === true,
    overviewModel: typeof ai.overviewModel === 'string' ? ai.overviewModel.trim().slice(0, 120) : DEFAULT_AI_PREFS.overviewModel,
    promptMode,
    customPrompts,
    tierSense: normalizeTierSensePrefs(ai.tierSense),
  }
}

function mergeAiPrefs(current: unknown, patch: unknown): AiPrefs {
  const previous = readRecord(current)
  const update = readRecord(patch)
  return normalizeAiPrefs({
    ...previous,
    ...update,
    promptMode: { ...readRecord(previous.promptMode), ...readRecord(update.promptMode) },
    customPrompts: { ...readRecord(previous.customPrompts), ...readRecord(update.customPrompts) },
    tierSense: { ...readRecord(previous.tierSense), ...readRecord(update.tierSense) },
  })
}

export const DEFAULT_AUTO_UPDATE_CHECK: AutoUpdateCheckPrefs = {
  enabled: true,
  intervalHours: 24,
  lastCheckedAt: '',
  lastSummary: '',
}

/** 自动追更偏好：缺字段逐项补默认，间隔夹在 1–720 小时。 */
export function normalizeAutoUpdateCheckPrefs(value: unknown): AutoUpdateCheckPrefs {
  const prefs = readRecord(value)
  return {
    enabled: typeof prefs.enabled === 'boolean' ? prefs.enabled : DEFAULT_AUTO_UPDATE_CHECK.enabled,
    intervalHours: Math.round(
      readFiniteClamped(prefs.intervalHours, 1, 720, DEFAULT_AUTO_UPDATE_CHECK.intervalHours),
    ),
    lastCheckedAt: typeof prefs.lastCheckedAt === 'string' ? prefs.lastCheckedAt : '',
    lastSummary: typeof prefs.lastSummary === 'string' ? prefs.lastSummary : '',
  }
}

/**
 * 封面生成偏好：缺字段逐项补默认；模型名与风格长度夹住，尺寸只认白名单，
 * 图片地址只收 http(s)，非法或留空都算「沿用 AI 的地址」。
 */
export function normalizeCoverGenBaseUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    if (url.username || url.password) return ''
    return trimmed
  } catch {
    return ''
  }
}

export function normalizeCoverGenPrefs(value: unknown): CoverGenPrefs {
  const prefs = readRecord(value)
  return {
    enabled: typeof prefs.enabled === 'boolean' ? prefs.enabled : DEFAULT_COVER_GEN_PREFS.enabled,
    autoOnImport:
      typeof prefs.autoOnImport === 'boolean' ? prefs.autoOnImport : DEFAULT_COVER_GEN_PREFS.autoOnImport,
    baseUrl: normalizeCoverGenBaseUrl(prefs.baseUrl),
    model:
      typeof prefs.model === 'string' && prefs.model.trim()
        ? prefs.model.trim().slice(0, 100)
        : DEFAULT_COVER_GEN_PREFS.model,
    size: COVER_GEN_SIZES.includes(prefs.size as (typeof COVER_GEN_SIZES)[number])
      ? String(prefs.size)
      : DEFAULT_COVER_GEN_PREFS.size,
    style:
      typeof prefs.style === 'string' && prefs.style.trim()
        ? prefs.style.trim().slice(0, 200)
        : DEFAULT_COVER_GEN_PREFS.style,
  }
}

export function normalizeAtlasVisionPrefs(value: unknown): AtlasVisionPrefs {
  const prefs = readRecord(value)
  // 从没写过这项配置时用本机 magpie；显式写空串才是「回退聊天 AI」。
  const configured = Object.prototype.hasOwnProperty.call(prefs, 'baseUrl')
  return {
    baseUrl: configured ? normalizeCoverGenBaseUrl(prefs.baseUrl) : DEFAULT_ATLAS_VISION_PREFS.baseUrl,
    model:
      typeof prefs.model === 'string' && prefs.model.trim()
        ? prefs.model.trim().slice(0, 100)
        : DEFAULT_ATLAS_VISION_PREFS.model,
  }
}

export function normalizeReaderPrefs(value: unknown): ReaderPrefs {
  const reader = readRecord(value)
  const theme = READER_THEMES.includes(reader.theme as ReaderTheme)
    ? (reader.theme as ReaderTheme)
    : typeof reader.nightMode === 'boolean'
      ? reader.nightMode
        ? 'night'
        : 'paper'
      : DEFAULT_READER_PREFS.theme

  return {
    fontSize: readFiniteClamped(reader.fontSize, 12, 36, DEFAULT_READER_PREFS.fontSize),
    lineHeight: readFiniteClamped(reader.lineHeight, 1.2, 3, DEFAULT_READER_PREFS.lineHeight),
    theme,
    fontFamily: readEnum(
      reader.fontFamily,
      READER_FONT_FAMILIES,
      DEFAULT_READER_PREFS.fontFamily,
    ),
    bookFontFamily: readEnum(
      reader.bookFontFamily,
      READER_FONT_FAMILIES,
      DEFAULT_READER_PREFS.bookFontFamily ?? 'wenkai',
    ),
    realBookFontSize: Math.round(
      readFiniteClamped(reader.realBookFontSize, 12, 40, DEFAULT_READER_PREFS.realBookFontSize ?? 22),
    ),
    realBookTextOrientation: readEnum(
      reader.realBookTextOrientation,
      READER_TEXT_ORIENTATIONS,
      DEFAULT_READER_PREFS.realBookTextOrientation ?? 'horizontal',
    ),
    realBookLineHeight: readFiniteClamped(
      reader.realBookLineHeight,
      1.2,
      2.5,
      DEFAULT_READER_PREFS.realBookLineHeight ?? 1.5,
    ),
    contentWidth: readEnum(
      reader.contentWidth,
      READER_CONTENT_WIDTHS,
      DEFAULT_READER_PREFS.contentWidth,
    ),
    paragraphSpacing: readEnum(
      reader.paragraphSpacing,
      READER_PARAGRAPH_SPACINGS,
      DEFAULT_READER_PREFS.paragraphSpacing,
    ),
    paragraphIndent:
      typeof reader.paragraphIndent === 'boolean'
        ? reader.paragraphIndent
        : DEFAULT_READER_PREFS.paragraphIndent,
    focusMode: readEnum(reader.focusMode, READER_FOCUS_MODES, DEFAULT_READER_PREFS.focusMode),
    lineGuide: readEnum(reader.lineGuide, READER_LINE_GUIDES, DEFAULT_READER_PREFS.lineGuide ?? 'off'),
    gutterBar: typeof reader.gutterBar === 'boolean' ? reader.gutterBar : DEFAULT_READER_PREFS.gutterBar ?? false,
    textOrientation: readEnum(
      reader.textOrientation,
      READER_TEXT_ORIENTATIONS,
      DEFAULT_READER_PREFS.textOrientation ?? 'horizontal',
    ),
    readingMode: readEnum(reader.readingMode, READER_READING_MODES, DEFAULT_READER_PREFS.readingMode),
    bookView: readEnum(reader.bookView, READER_BOOK_VIEWS, DEFAULT_READER_PREFS.bookView ?? 'classic'),
    sheetColumns: readEnum(
      reader.sheetColumns,
      READER_SHEET_COLUMNS,
      DEFAULT_READER_PREFS.sheetColumns ?? 'double',
    ),
    handwritingFont: readEnum(
      reader.handwritingFont,
      READER_HANDWRITING_FONTS,
      DEFAULT_READER_PREFS.handwritingFont ?? 'none',
    ),
    showInlineNotes:
      typeof reader.showInlineNotes === 'boolean'
        ? reader.showInlineNotes
        : DEFAULT_READER_PREFS.showInlineNotes ?? true,
    autoScrollSpeed: Math.round(readFiniteClamped(reader.autoScrollSpeed, 1, 5, DEFAULT_READER_PREFS.autoScrollSpeed!)),
    autoNextChapter: typeof reader.autoNextChapter === 'boolean' ? reader.autoNextChapter : DEFAULT_READER_PREFS.autoNextChapter!,
    dim: Math.round(readFiniteClamped(reader.dim, 0, 70, DEFAULT_READER_PREFS.dim!)),
    hideSiteTail:
      typeof reader.hideSiteTail === 'boolean' ? reader.hideSiteTail : DEFAULT_READER_PREFS.hideSiteTail!,
    hideReaderChrome:
      typeof reader.hideReaderChrome === 'boolean'
        ? reader.hideReaderChrome
        : DEFAULT_READER_PREFS.hideReaderChrome!,
    highlightColor:
      typeof reader.highlightColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(reader.highlightColor)
        ? reader.highlightColor
        : DEFAULT_READER_PREFS.highlightColor!,
    highlightOpacity: Math.round(readFiniteClamped(reader.highlightOpacity, 0, 100, DEFAULT_READER_PREFS.highlightOpacity!)),
    pageMargin: readEnum(reader.pageMargin, READER_PAGE_MARGINS, DEFAULT_READER_PREFS.pageMargin!),
    // 0.5 步进：字号±键与滑块都给半档，旧文件的浮点噪声四舍五入到半像素。
    letterSpacing: Math.round(readFiniteClamped(reader.letterSpacing, 0, 6, DEFAULT_READER_PREFS.letterSpacing!) * 2) / 2,
    customBackground: normalizeReaderBackground(reader.customBackground),
    customFontName: isSafeAssetName(reader.customFontName) ? reader.customFontName : undefined,
    nightSchedule: normalizeNightSchedule(reader.nightSchedule),
    restReminderMinutes: normalizeRestReminder(reader.restReminderMinutes),
  }
}

/** 定时夜间：缺字段或非对象时回落到「不启用 + 默认窗口」，单项非法只修那一项。 */
function normalizeNightSchedule(value: unknown): ReaderPrefs['nightSchedule'] {
  const fallback = DEFAULT_READER_PREFS.nightSchedule!
  if (!value || typeof value !== 'object') return { ...fallback }
  const plan = value as { enabled?: unknown; start?: unknown; end?: unknown }
  return {
    enabled: typeof plan.enabled === 'boolean' ? plan.enabled : fallback.enabled,
    start: normalizeClockText(plan.start, fallback.start),
    end: normalizeClockText(plan.end, fallback.end),
  }
}

/** 久坐提醒：0 表示关闭，其余夹到 5–120 分钟。 */
function normalizeRestReminder(value: unknown): number {
  const fallback = DEFAULT_READER_PREFS.restReminderMinutes ?? 0
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  if (value <= 0) return 0
  return Math.round(Math.min(120, Math.max(5, value)))
}

/** 书库资产文件名白名单：字体与背景图都按这个口径校验，防止路径穿越。 */
export function isSafeAssetName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value) && !value.startsWith('.')
}

/** 自定义背景只认两种形态：纯色（#rrggbb）或书库背景图（安全文件名）；其余丢弃回缺省。 */
function normalizeReaderBackground(value: unknown): ReaderPrefs['customBackground'] {
  if (!value || typeof value !== 'object') return undefined
  const bg = value as { kind?: unknown; color?: unknown; image?: unknown }
  if (bg.kind === 'color' && typeof bg.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(bg.color)) {
    return { kind: 'color', color: bg.color }
  }
  if (bg.kind === 'image' && isSafeAssetName(bg.image)) {
    return { kind: 'image', image: bg.image }
  }
  return undefined
}


/** 分角色音色：只收「短角色名 → 音色 id」，坏键坏值整条丢弃，最多 40 条。 */
export function normalizeRoleVoices(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: Record<string, string> = {}
  let count = 0
  for (const [speaker, voice] of Object.entries(value as Record<string, unknown>)) {
    if (count >= 40) break
    const name = speaker.trim()
    if (!name || name.length > 12 || typeof voice !== 'string') continue
    const id = voice.trim()
    if (!id || id.length > 120) continue
    out[name] = id
    count += 1
  }
  return count ? out : undefined
}

/** 云同步额外范围：三项各自按布尔值读取，缺失或非法回退缺省（都开）。 */
export function normalizeSyncScopePrefs(value: unknown): SyncScopePrefs {
  const prefs = readRecord(value)
  return {
    progress: typeof prefs.progress === 'boolean' ? prefs.progress : DEFAULT_SYNC_SCOPE_PREFS.progress,
    bookmarks: typeof prefs.bookmarks === 'boolean' ? prefs.bookmarks : DEFAULT_SYNC_SCOPE_PREFS.bookmarks,
    annotations: typeof prefs.annotations === 'boolean' ? prefs.annotations : DEFAULT_SYNC_SCOPE_PREFS.annotations,
  }
}

/** 网页阅读模式偏好：只做夹紧与默认，不因为单项非法丢弃其他设置。 */
export function normalizeWebReadingPrefs(value: unknown): WebReadingPrefs {  const prefs = readRecord(value)
  return {
    autoPage: typeof prefs.autoPage === 'boolean' ? prefs.autoPage : DEFAULT_WEB_READING_PREFS.autoPage,
    autoSpeed: Math.round(readFiniteClamped(prefs.autoSpeed, 1, 5, DEFAULT_WEB_READING_PREFS.autoSpeed)),
    // 只认 1 / 2：旧文件没有这个字段时按单栏，未知值也回单栏。
    columns: prefs.columns === 2 ? 2 : 1,
    pageMargin: readEnum(prefs.pageMargin, WEB_READING_PAGE_MARGINS, DEFAULT_WEB_READING_PREFS.pageMargin),
  }
}

const BROWSE_FAVORITES_LIMIT = 40
const BROWSE_FAVORITE_TITLE_LIMIT = 60

/**
 * 常用网站：只收 http(s) 绝对地址，按地址去重，最多 40 条。
 * 标题缺失或为空时退回域名，免得书签条上出现一条没有名字的空条。
 */
export function normalizeBrowseFavorites(value: unknown): BrowseFavorite[] {
  if (!Array.isArray(value)) return []
  const items: BrowseFavorite[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    const record = readRecord(entry)
    const rawUrl = typeof record.url === 'string' ? record.url.trim() : ''
    if (!rawUrl) continue
    let url: URL
    try {
      url = new URL(rawUrl)
    } catch {
      continue
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    // toString() 会补上末尾斜杠并规范化大小写，同一地址不会再存成两条。
    const normalizedUrl = url.toString()
    if (seen.has(normalizedUrl)) continue
    seen.add(normalizedUrl)
    const title = typeof record.title === 'string' && record.title.trim()
      ? record.title.trim().slice(0, BROWSE_FAVORITE_TITLE_LIMIT)
      : url.hostname.replace(/^www\./i, '')
    items.push({
      url: normalizedUrl,
      title: title || url.hostname,
      addedAt: typeof record.addedAt === 'string' ? record.addedAt : '',
    })
    if (items.length >= BROWSE_FAVORITES_LIMIT) break
  }
  return items
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

let cache: Record<string, unknown> | null = null
let loadingRaw: Promise<Record<string, unknown>> | null = null
let cacheGeneration = 0

/** 仅供隔离的设置契约测试模拟应用重启。 */
export function resetSettingsCacheForTests(): void {
  cache = null
  loadingRaw = null
  cacheGeneration++
}

/**
 * 读代理配置。`passwordConfigured` 只由密文实际可解与否决定——
 * 让渲染层提交的布尔值直接落盘，等于允许伪造「已配密码」。
 * `subscriptionUrl` 由调用方解密后注入：落盘的 proxy 对象里永远留空，
 * 明文只经 getSettings 回到可信的渲染端 UI（agent 脱敏与云同步都不带它）。
 */
function readProxyPrefs(value: unknown, passwordStored: boolean, subscriptionUrl: string): ProxyPrefs {
  return { ...normalizeProxyPrefs(value), passwordConfigured: passwordStored, subscriptionUrl }
}

/** 取已保存的代理密码明文，供 session 的认证回调使用；没有则空串。 */
export async function getProxyPassword(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.proxyPasswordEnc !== 'string' || !raw.proxyPasswordEnc) return ''
  return decryptCipher(raw.proxyPasswordEnc)
}

async function loadRaw(): Promise<Record<string, unknown>> {
  if (cache) return cache
  // 单飞：并发读只读一次盘、只跑一次迁移；generation 防旧快照
  // 在新保存落盘后回头覆盖缓存。
  if (loadingRaw) return loadingRaw
  const generation = cacheGeneration
  const promise = (async () => {
    let raw: Record<string, unknown>
    try {
      // 损坏的 settings.json 先隔离改名保留，再按空设置运行；
      // 否则下一次保存会把原文件（含密文 Key）永久覆盖掉。
      const result = await readJsonWithQuarantine(settingsPath(), '设置')
      if (result.status === 'ok' && (typeof result.value !== 'object' || result.value === null || Array.isArray(result.value))) {
        // JSON 能解析但形状不对（如 [] / "x"）同样是损坏：隔离保留并提示，
        // 别按空设置运行后被下一次保存覆盖掉原文件（含密文 Key）。
        await quarantineCorruptFile(settingsPath(), undefined, {}, '设置')
        raw = {}
      } else {
        raw = result.status === 'ok' ? readRecord(result.value) : {}
      }
    } catch {
      raw = {}
    }
    if (generation === cacheGeneration) cache = raw
    await migrateLegacySubscriptionUrl(raw)
    return raw
  })()
  loadingRaw = promise
  try {
    return await promise
  } finally {
    if (loadingRaw === promise) loadingRaw = null
  }
}

/**
 * 旧版订阅地址明文存在 proxy.subscriptionUrl 里（含节点凭据 token）。
 * 读到就加密成顶层 proxySubscriptionUrlEnc 并回写，proxy 对象里清掉明文。
 * 密钥库不可用或写盘失败时保留明文、下次启动再迁——迁移失败不许让设置读不出来，
 * 也不许把用户填的地址弄丢。
 */
async function migrateLegacySubscriptionUrl(raw: Record<string, unknown>): Promise<void> {
  const proxy = readRecord(raw.proxy)
  if (typeof proxy.subscriptionUrl !== 'string' || !proxy.subscriptionUrl) return
  const legacy = normalizeProxyPrefs(proxy).subscriptionUrl
  const stripPlaintext = (): void => {
    const { subscriptionUrl: _dropped, ...rest } = proxy
    raw.proxy = rest
  }
  try {
    if (!legacy) {
      // 非法地址本来就会被规范化丢弃，直接清掉。
      stripPlaintext()
      await saveRaw(raw, true)
      return
    }
    if (hasEncryptedKey(raw.proxySubscriptionUrlEnc)) {
      // 已有密文先试解密：解得开明文只是残留，清掉；解不开（换机/密钥库
      // 重置后旧密文作废）绝不能把唯一可用的明文一起清掉——用明文重新
      // 加密覆盖坏密文，加密不可用时保留明文等下次启动。
      const decrypted = await decryptCipher(raw.proxySubscriptionUrlEnc as string)
      if (!decrypted && !(await encryptionAvailable())) return
      if (!decrypted) {
        raw.proxySubscriptionUrlEnc = (await safeStorage.encryptStringAsync(legacy)).toString('base64')
      }
      stripPlaintext()
      await saveRaw(raw, true)
      return
    }
    if (!(await encryptionAvailable())) return
    raw.proxySubscriptionUrlEnc = (await safeStorage.encryptStringAsync(legacy)).toString('base64')
    stripPlaintext()
    await saveRaw(raw, true)
  } catch {
    // 加密或写盘失败：内存里保持可读状态，下次启动重试迁移。
  }
}

let saveChain: Promise<unknown> = Promise.resolve()

/**
 * 所有整份写回（updateSettings 与读路径上的订阅迁移）走同一条写串行链，
 * 不并发写同一文件。迁移回写不能排进 updateChain 等待：排在它前面的
 * update 正等这次读完成，互等死锁；改走写链 + 过期跳过——迁移期间已有
 * 新保存落盘（cache 已换成新对象）时，旧快照直接放弃，不覆盖新字段，
 * 明文留待下次启动再迁。
 */
function saveRaw(raw: Record<string, unknown>, onlyIfCurrent = false): Promise<void> {
  const run = saveChain.then(async () => {
    if (onlyIfCurrent && cache !== raw) return
    await mkdir(join(settingsPath(), '..'), { recursive: true }).catch(() => {})
    await atomicWriteText(settingsPath(), JSON.stringify(raw, null, 2))
    cache = raw
    // 新保存使在途旧读的快照失效，它完成时不许覆盖这份新缓存。
    cacheGeneration++
  })
  saveChain = run.catch(() => {})
  return run
}

async function encryptionAvailable(): Promise<boolean> {
  try {
    return await safeStorage.isAsyncEncryptionAvailable()
  } catch {
    return false
  }
}

/** 密钥库不可用时 Electron 只给一句英文内部错误，这里换成能照做的提示。 */
async function requireEncryptionAvailable(): Promise<void> {
  if (!(await encryptionAvailable())) {
    throw new Error('无法加密保存 API Key：系统密钥库不可用。Windows 请确认已登录当前账户且凭据管理器可用；Linux 请先安装并解锁 libsecret 钥匙串。')
  }
}

/**
 * 解开一条密文。换机或密钥库重置后解密会失败，返回空串。
 * 密钥轮换时 Electron 要求再解一次才算拿到轮换后的明文，只重试一次。
 */
async function decryptCipher(ciphertext: string): Promise<string> {
  try {
    let decrypted = await safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64'))
    if (decrypted.shouldReEncrypt) decrypted = await safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64'))
    return decrypted.result
  } catch {
    return ''
  }
}

/** 「有密文」不等于「能用」：换机或密钥库重置后解密会失败，此时应显示为未配置。 */
async function hasUsableEncryptedKey(ciphertext: unknown): Promise<boolean> {
  if (typeof ciphertext !== 'string' || !ciphertext) return false
  return (await decryptCipher(ciphertext)).length > 0
}

/** 存过密文没有（不代表解不开）。用来把「从没填过」和「填过但本机解不开」分开告诉用户。 */
function hasEncryptedKey(ciphertext: unknown): boolean {
  return typeof ciphertext === 'string' && ciphertext.length > 0
}

export async function getApiKey(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.apiKeyEnc !== 'string' || !raw.apiKeyEnc) return ''
  return decryptCipher(raw.apiKeyEnc)
}

export async function getEmbeddingApiKey(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.embeddingApiKeyEnc !== 'string' || !raw.embeddingApiKeyEnc) return ''
  return decryptCipher(raw.embeddingApiKeyEnc)
}

export async function getSettings(): Promise<Settings> {
  const raw = await loadRaw()
  const tts = (raw.tts as Partial<TtsPrefs>) || {}
  const appearance = (raw.appearance as Partial<AppearancePrefs>) || {}
  const backup = readRecord(raw.autoBackup)
  // 每把 Key 只解一次：getSettings 在主进程里被高频调用，重复解密会把 DPAPI 往返翻倍。
  const [apiKeyUsable, embeddingKeyUsable, tierSenseKeyUsable, ttsKeyUsable, tencentMapKeyUsable, coverGenKeyUsable, craftMcpUrlUsable, imaClientUsable, imaKeyUsable, subscriptionUrl] =
    await Promise.all([
      hasUsableEncryptedKey(raw.apiKeyEnc),
      hasUsableEncryptedKey(raw.embeddingApiKeyEnc),
      hasUsableEncryptedKey(raw.tierSenseApiKeyEnc),
      hasUsableEncryptedKey(raw.ttsApiKeyEnc),
      hasUsableEncryptedKey(raw.tencentMapKeyEnc),
      hasUsableEncryptedKey(raw.coverGenApiKeyEnc),
      hasUsableEncryptedKey(raw.craftMcpUrlEnc),
      hasUsableEncryptedKey(raw.imaClientIdEnc),
      hasUsableEncryptedKey(raw.imaApiKeyEnc),
      // 订阅地址解密回明文只给渲染端 UI 看自己填的地址；旧明文尚未迁移
      // （密钥库不可用）时兜底读明文，功能不中断。
      hasEncryptedKey(raw.proxySubscriptionUrlEnc)
        ? decryptCipher(raw.proxySubscriptionUrlEnc as string).then(
            // 密文解不开但明文还在（迁移因密钥库不可用未做成）：兜底读明文，
            // 功能不中断，也不能让用户以为地址被清了。
            (decrypted) => decrypted || normalizeProxyPrefs(raw.proxy).subscriptionUrl,
          )
        : Promise.resolve(normalizeProxyPrefs(raw.proxy).subscriptionUrl),
    ])
  return {
    libraryPath:
      typeof raw.libraryPath === 'string' && raw.libraryPath.trim()
        ? raw.libraryPath.trim()
        : defaultLibraryPath(),
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : DEFAULT_AI_PLACEHOLDER.baseUrl,
    model: typeof raw.model === 'string' ? raw.model : DEFAULT_AI_PLACEHOLDER.model,
    apiKeyConfigured: apiKeyUsable,
    apiKeyUnreadable: hasEncryptedKey(raw.apiKeyEnc) && !apiKeyUsable,
    embedding: {
      baseUrl: typeof readRecord(raw.embedding).baseUrl === 'string' ? String(readRecord(raw.embedding).baseUrl).trim() : '',
      model: typeof readRecord(raw.embedding).model === 'string' ? String(readRecord(raw.embedding).model).trim() : '',
      keyConfigured: embeddingKeyUsable,
    },
    tierSenseKeyConfigured: tierSenseKeyUsable,
    tencentMapKeyConfigured: tencentMapKeyUsable,
    tencentMapKeyUnreadable: hasEncryptedKey(raw.tencentMapKeyEnc) && !tencentMapKeyUsable,
    reader: normalizeReaderPrefs(raw.reader),
    tts: {
      rate: readFiniteClamped(tts.rate, 0.5, 2, DEFAULT_TTS_PREFS.rate),
      autoNextChapter:
        typeof tts.autoNextChapter === 'boolean' ? tts.autoNextChapter : DEFAULT_TTS_PREFS.autoNextChapter,
      source: tts.source === 'online' ? 'online' : 'system',
      systemVoiceURI: typeof tts.systemVoiceURI === 'string' ? tts.systemVoiceURI : '',
      onlineEndpoint: typeof tts.onlineEndpoint === 'string' ? tts.onlineEndpoint : '',
      onlineModel: typeof tts.onlineModel === 'string' ? tts.onlineModel : '',
      onlineVoice: typeof tts.onlineVoice === 'string' ? tts.onlineVoice : '',
      roleVoices: normalizeRoleVoices(tts.roleVoices),
      onlineKeyConfigured: ttsKeyUsable,
    },
    appearance: {
      skin: normalizeSkin(appearance.skin),
    },
    webReading: normalizeWebReadingPrefs(raw.webReading),
    browseFavorites: normalizeBrowseFavorites(raw.browseFavorites),    ai: normalizeAiPrefs(raw.ai),
    sync: normalizeSyncScopePrefs(raw.sync),
    downloadPace: readDownloadPace(raw.downloadPace),
    proxy: readProxyPrefs(raw.proxy, hasEncryptedKey(raw.proxyPasswordEnc), subscriptionUrl),
    autoBackup: {
      destDir: typeof backup.destDir === 'string' ? backup.destDir.trim() : '',
      lastSuccessAt: typeof backup.lastSuccessAt === 'string' ? backup.lastSuccessAt : '',
      lastError: typeof backup.lastError === 'string' ? backup.lastError : '',
    },
    autoUpdateCheck: normalizeAutoUpdateCheckPrefs(raw.autoUpdateCheck),
    coverGen: normalizeCoverGenPrefs(raw.coverGen),
    atlasVision: normalizeAtlasVisionPrefs(raw.atlasVision),
    coverGenKeyConfigured: coverGenKeyUsable,
    coverGenKeyUnreadable: hasEncryptedKey(raw.coverGenApiKeyEnc) && !coverGenKeyUsable,
    craftMcpUrlConfigured: craftMcpUrlUsable,
    craftMcpUrlUnreadable: hasEncryptedKey(raw.craftMcpUrlEnc) && !craftMcpUrlUsable,
    imaConfigured: imaClientUsable && imaKeyUsable,
    imaUnreadable: (hasEncryptedKey(raw.imaClientIdEnc) || hasEncryptedKey(raw.imaApiKeyEnc)) && !(imaClientUsable && imaKeyUsable),
    imaKnowledgeBaseId: typeof raw.imaKnowledgeBaseId === 'string' ? raw.imaKnowledgeBaseId : '',
  }
}

export async function getTtsApiKey(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.ttsApiKeyEnc !== 'string' || !raw.ttsApiKeyEnc) return ''
  return decryptCipher(raw.ttsApiKeyEnc)
}

export async function getTierSenseApiKey(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.tierSenseApiKeyEnc !== 'string' || !raw.tierSenseApiKeyEnc) return ''
  return decryptCipher(raw.tierSenseApiKeyEnc)
}

/** 腾讯地图 Key 明文只供打开地图页时按需取用；不在 getSettings 里下发。 */
export async function getTencentMapKey(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.tencentMapKeyEnc !== 'string' || !raw.tencentMapKeyEnc) return ''
  return decryptCipher(raw.tencentMapKeyEnc)
}

/** 图片服务独立 Key；未配置时调用方回退 AI 的 Key。明文只在主进程用。 */
export async function getCoverGenApiKey(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.coverGenApiKeyEnc !== 'string' || !raw.coverGenApiKeyEnc) return ''
  return decryptCipher(raw.coverGenApiKeyEnc)
}

/** Craft MCP 端点明文（含 linkid，是凭据）；只供主进程 craft provider 用，绝不进 getSettings。 */
export async function getCraftMcpUrl(): Promise<string> {
  const raw = await loadRaw()
  if (typeof raw.craftMcpUrlEnc !== 'string' || !raw.craftMcpUrlEnc) return ''
  return decryptCipher(raw.craftMcpUrlEnc)
}

/** ima OpenAPI 凭据（Client ID + API Key）；只供主进程 ima 客户端用，绝不进 getSettings。 */
export async function getImaCredentials(): Promise<{ clientId: string; apiKey: string } | null> {
  const raw = await loadRaw()
  if (typeof raw.imaClientIdEnc !== 'string' || !raw.imaClientIdEnc) return null
  if (typeof raw.imaApiKeyEnc !== 'string' || !raw.imaApiKeyEnc) return null
  const clientId = await decryptCipher(raw.imaClientIdEnc)
  const apiKey = await decryptCipher(raw.imaApiKeyEnc)
  if (!clientId || !apiKey) return null
  return { clientId, apiKey }
}

/**
 * Craft MCP 端点校验：只认 https + 白名单 host，且不允许 userinfo（凭据隐藏面）与根路径。
 * 不复用 normalizeCustomOrigin —— 它拒绝含 userinfo 的 URL，但这里要给出明确中文错误。
 */
export function normalizeCraftMcpUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('Craft MCP 端点不是合法 URL')
  }
  if (url.protocol !== 'https:') throw new Error('Craft MCP 端点必须是 https')
  if (url.host !== 'mcp.craft.do') throw new Error('Craft MCP 端点必须来自 mcp.craft.do')
  if (url.username || url.password) throw new Error('Craft MCP 端点不能带账号密码')
  if (url.pathname.length <= 1) throw new Error('Craft MCP 端点不能是根路径')
  return url.toString()
}

export function normalizeSettingsUpdatePayload(value: unknown): SettingsUpdate {
  return readRecord(value) as SettingsUpdate
}

/**
 * 设置更新串行队列：updateSettings 是「读整份 → 合并 → 整份写回」，
 * 并发调用（设置页保存与自动备份记 lastError、同步写回等）会互相覆盖，
 * 后写的把先写的字段抹掉。所有更新排队逐个执行，失败不堵队列。
 */
let updateChain: Promise<unknown> = Promise.resolve()

export function updateSettings(update: SettingsUpdate | null | undefined): Promise<Settings> {
  const run = updateChain.then(() => updateSettingsInner(update))
  updateChain = run.catch(() => {})
  return run
}

async function updateSettingsInner(update: SettingsUpdate | null | undefined): Promise<Settings> {
  const raw = { ...await loadRaw() }
  const patch = normalizeSettingsUpdatePayload(update) as Record<string, unknown>
  if (typeof patch.libraryPath === 'string') {
    const trimmed = patch.libraryPath.trim()
    // 清空时不写死某个系统的默认目录，交给 getSettings 按当前系统解析
    if (trimmed) raw.libraryPath = trimmed
    else delete raw.libraryPath
  }
  if (typeof patch.baseUrl === 'string') raw.baseUrl = patch.baseUrl
  if (typeof patch.model === 'string') raw.model = patch.model
  if (typeof patch.apiKey === 'string') {
    if (patch.apiKey) {
      await requireEncryptionAvailable()
      raw.apiKeyEnc = (await safeStorage.encryptStringAsync(patch.apiKey)).toString('base64')
    } else {
      delete raw.apiKeyEnc
    }
  }
  if (patch.embedding) {
    const next = { ...readRecord(raw.embedding) }
    const incoming = readRecord(patch.embedding)
    if (typeof incoming.baseUrl === 'string') next.baseUrl = incoming.baseUrl.trim()
    if (typeof incoming.model === 'string') next.model = incoming.model.trim()
    raw.embedding = next
  }
  if (typeof patch.embeddingApiKey === 'string') {
    if (patch.embeddingApiKey) {
      await requireEncryptionAvailable()
      raw.embeddingApiKeyEnc = (await safeStorage.encryptStringAsync(patch.embeddingApiKey)).toString('base64')
    } else delete raw.embeddingApiKeyEnc
  }
  if (patch.reader) {
    raw.reader = { ...readRecord(raw.reader), ...readRecord(patch.reader) }
  }
  if (patch.tts) {
    const incoming = readRecord(patch.tts)
    const next = { ...readRecord(raw.tts) }
    if ('rate' in incoming) next.rate = readFiniteClamped(incoming.rate, 0.5, 2, 1)
    if (typeof incoming.autoNextChapter === 'boolean') next.autoNextChapter = incoming.autoNextChapter
    if (incoming.source === 'system' || incoming.source === 'online') next.source = incoming.source
    for (const field of ['systemVoiceURI', 'onlineEndpoint', 'onlineModel', 'onlineVoice'] as const) {
      if (typeof incoming[field] === 'string') next[field] = incoming[field].trim()
    }
    if (incoming.roleVoices !== undefined) next.roleVoices = normalizeRoleVoices(incoming.roleVoices)
    raw.tts = next
  }
  if (typeof patch.ttsApiKey === 'string') {
    if (patch.ttsApiKey) {
      await requireEncryptionAvailable()
      raw.ttsApiKeyEnc = (await safeStorage.encryptStringAsync(patch.ttsApiKey)).toString('base64')
    } else delete raw.ttsApiKeyEnc
  }
  if (typeof patch.tierSenseApiKey === 'string') {
    if (patch.tierSenseApiKey) {
      await requireEncryptionAvailable()
      raw.tierSenseApiKeyEnc = (await safeStorage.encryptStringAsync(patch.tierSenseApiKey)).toString('base64')
    } else delete raw.tierSenseApiKeyEnc
  }
  if (typeof patch.tencentMapKey === 'string') {
    const mapKey = patch.tencentMapKey.trim()
    if (mapKey) {
      await requireEncryptionAvailable()
      raw.tencentMapKeyEnc = (await safeStorage.encryptStringAsync(mapKey)).toString('base64')
    } else delete raw.tencentMapKeyEnc
  }
  if (typeof patch.coverGenApiKey === 'string') {
    const coverKey = patch.coverGenApiKey.trim()
    if (coverKey) {
      await requireEncryptionAvailable()
      raw.coverGenApiKeyEnc = (await safeStorage.encryptStringAsync(coverKey)).toString('base64')
    } else delete raw.coverGenApiKeyEnc
  }
  if (typeof patch.craftMcpUrl === 'string') {
    const craftUrl = patch.craftMcpUrl.trim()
    if (craftUrl) {
      const normalized = normalizeCraftMcpUrl(craftUrl)
      await requireEncryptionAvailable()
      raw.craftMcpUrlEnc = (await safeStorage.encryptStringAsync(normalized)).toString('base64')
    } else delete raw.craftMcpUrlEnc
  }
  if (typeof patch.imaClientId === 'string' || typeof patch.imaApiKey === 'string') {
    const clientId = typeof patch.imaClientId === 'string' ? patch.imaClientId.trim() : undefined
    const apiKey = typeof patch.imaApiKey === 'string' ? patch.imaApiKey.trim() : undefined
    // 两个字段必须成对：只改一个时保留已存的另一个，两边都空才清除。
    if (clientId !== undefined || apiKey !== undefined) {
      if (clientId === '' || apiKey === '') {
        delete raw.imaClientIdEnc
        delete raw.imaApiKeyEnc
      } else {
        if (clientId !== undefined) {
          await requireEncryptionAvailable()
          raw.imaClientIdEnc = (await safeStorage.encryptStringAsync(clientId)).toString('base64')
        }
        if (apiKey !== undefined) {
          await requireEncryptionAvailable()
          raw.imaApiKeyEnc = (await safeStorage.encryptStringAsync(apiKey)).toString('base64')
        }
      }
    }
  }
  if (typeof patch.imaKnowledgeBaseId === 'string') {
    // 非凭据，直接明文存；空串表示只用笔记检索。
    const kb = patch.imaKnowledgeBaseId.trim()
    if (kb) raw.imaKnowledgeBaseId = kb
    else delete raw.imaKnowledgeBaseId
  }
  if (patch.appearance) {
    const next = { ...readRecord(raw.appearance), ...readRecord(patch.appearance) }
    if ('skin' in next) next.skin = normalizeSkin(next.skin)
    raw.appearance = next
  }
  if (patch.ai) raw.ai = mergeAiPrefs(raw.ai, patch.ai)
  if (patch.webReading) {
    raw.webReading = normalizeWebReadingPrefs({ ...readRecord(raw.webReading), ...readRecord(patch.webReading) })
  }
  if (Array.isArray(patch.browseFavorites)) {
    raw.browseFavorites = normalizeBrowseFavorites(patch.browseFavorites)
  }
  if ('downloadPace' in patch) raw.downloadPace = readDownloadPace(patch.downloadPace)
  if (patch.proxy) {
    const incoming = readRecord(patch.proxy)
    const previous = readRecord(raw.proxy)
    const merged = normalizeProxyPrefs({
      ...previous,
      ...incoming,
      // passwordConfigured 由主进程根据密文实际存在与否决定，不接受渲染层伪造
      passwordConfigured: false,
      // 订阅地址只以顶层密文落盘，proxy 对象里永远留空
      subscriptionUrl: '',
    })
    raw.proxy = merged
    if ('subscriptionUrl' in incoming && typeof incoming.subscriptionUrl === 'string') {
      // 显式提交才动订阅地址：只改 nodeIndex 等字段的保存不许把地址清掉。
      // 非法地址规范化为空串，与旧行为一致按清除处理。
      const url = normalizeProxyPrefs({ subscriptionUrl: incoming.subscriptionUrl }).subscriptionUrl
      if (url) {
        await requireEncryptionAvailable()
        raw.proxySubscriptionUrlEnc = (await safeStorage.encryptStringAsync(url)).toString('base64')
      } else {
        delete raw.proxySubscriptionUrlEnc
      }
    } else {
      // 旧明文还没迁走（密钥库当时不可用，或已有密文解不开）：本次保存顺手
      // 用明文（重新）加密，别把地址弄丢；仍加密不了就把明文放回去。
      const legacy = normalizeProxyPrefs(previous).subscriptionUrl
      if (legacy && !(await hasUsableEncryptedKey(raw.proxySubscriptionUrlEnc))) {
        if (await encryptionAvailable()) {
          raw.proxySubscriptionUrlEnc = (await safeStorage.encryptStringAsync(legacy)).toString('base64')
        } else {
          raw.proxy = { ...merged, subscriptionUrl: legacy }
        }
      }
    }
  }
  if (typeof patch.proxyPassword === 'string') {
    if (patch.proxyPassword) {
      await requireEncryptionAvailable()
      raw.proxyPasswordEnc = (await safeStorage.encryptStringAsync(patch.proxyPassword)).toString('base64')
    } else {
      delete raw.proxyPasswordEnc
    }
  }
  if (patch.autoBackup) {
    const previous = readRecord(raw.autoBackup)
    const backupPatch = readRecord(patch.autoBackup)
    raw.autoBackup = {
      destDir: typeof backupPatch.destDir === 'string' ? backupPatch.destDir.trim() : previous.destDir,
      lastSuccessAt: typeof backupPatch.lastSuccessAt === 'string' ? backupPatch.lastSuccessAt
        : typeof backupPatch.destDir === 'string' && backupPatch.destDir.trim() !== previous.destDir ? '' : previous.lastSuccessAt,
      lastError: typeof backupPatch.lastError === 'string' ? backupPatch.lastError : previous.lastError,
    }
  }
  if (patch.autoUpdateCheck) {
    const previous = normalizeAutoUpdateCheckPrefs(raw.autoUpdateCheck)
    const incoming = readRecord(patch.autoUpdateCheck)
    raw.autoUpdateCheck = {
      enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : previous.enabled,
      intervalHours:
        'intervalHours' in incoming
          ? Math.round(readFiniteClamped(incoming.intervalHours, 1, 720, previous.intervalHours))
          : previous.intervalHours,
      lastCheckedAt: typeof incoming.lastCheckedAt === 'string' ? incoming.lastCheckedAt : previous.lastCheckedAt,
      lastSummary: typeof incoming.lastSummary === 'string' ? incoming.lastSummary : previous.lastSummary,
    }
  }
  if (patch.coverGen) {
    // 逐字段合并：只套用本次真正提交的字段，其余保留原值，非法值回退到当前有效值。
    const previous = normalizeCoverGenPrefs(raw.coverGen)
    const incoming = readRecord(patch.coverGen)
    raw.coverGen = {
      enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : previous.enabled,
      autoOnImport:
        typeof incoming.autoOnImport === 'boolean' ? incoming.autoOnImport : previous.autoOnImport,
      // baseUrl 传空串才是「清掉、回退 AI 地址」；非法地址按未提交处理，保留原值。
      baseUrl: 'baseUrl' in incoming ? normalizeCoverGenBaseUrl(incoming.baseUrl) : previous.baseUrl,
      model:
        typeof incoming.model === 'string' && incoming.model.trim()
          ? incoming.model.trim().slice(0, 100)
          : previous.model,
      size: COVER_GEN_SIZES.includes(incoming.size as (typeof COVER_GEN_SIZES)[number])
        ? String(incoming.size)
        : previous.size,
      style:
        typeof incoming.style === 'string' && incoming.style.trim()
          ? incoming.style.trim().slice(0, 200)
          : previous.style,
    }
  }
  if (patch.atlasVision) {
    // 与封面生成同一套规则：显式空串 = 清掉、回退聊天 AI 地址；非法地址也回退。
    const previous = normalizeAtlasVisionPrefs(raw.atlasVision)
    const incoming = readRecord(patch.atlasVision)
    raw.atlasVision = {
      baseUrl: 'baseUrl' in incoming ? normalizeCoverGenBaseUrl(incoming.baseUrl) : previous.baseUrl,
      model:
        typeof incoming.model === 'string' && incoming.model.trim()
          ? incoming.model.trim().slice(0, 100)
          : previous.model,
    }
  }
  if (patch.sync) {
    // 逐项合并：只改提交的开关，非法值保留当前有效值。
    const previous = normalizeSyncScopePrefs(raw.sync)
    const incoming = readRecord(patch.sync)
    raw.sync = {
      progress: typeof incoming.progress === 'boolean' ? incoming.progress : previous.progress,
      bookmarks: typeof incoming.bookmarks === 'boolean' ? incoming.bookmarks : previous.bookmarks,
      annotations: typeof incoming.annotations === 'boolean' ? incoming.annotations : previous.annotations,
    }
  }
  await saveRaw(raw)
  return getSettings()
}
