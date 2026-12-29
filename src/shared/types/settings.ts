/** 设置与 AI 偏好的共享类型：Settings 聚合各域偏好并给出默认值。 */
import type { BrowseFavorite } from './browse'
import type { DownloadPace } from './download'
import type { ProxyPrefs } from './proxy'
import type { AppearancePrefs, ReaderPrefs, TtsPrefs, WebReadingPrefs } from './reader'

export type AiProvider = 'deepseek' | 'custom'

export type AiPromptKind =
  | 'clean' | 'translate' | 'chapterSummary' | 'chapterNote' | 'recap' | 'memory' | 'evidenceQa'

export type AiPromptMode = 'builtin' | 'custom'

export interface TierSensePrefs {
  enabled: boolean
  baseUrl: string
  difficultyEnabled: boolean
  compressionEnabled: boolean
  memoryDecideEnabled: boolean
  compressionMinTokens: number
  difficultyThreshold: number
}

/** AI 供应商、思考模式、前情长度和用户可编辑提示词偏好。 */
export interface AiPrefs {
  provider: AiProvider
  thinkingEnabled: boolean
  /**
   * 回答后核对原文：每条结论额外发一次小请求，让模型判断原文是否真的支持它。
   * 默认开启——关掉只省一次调用，但回答的可信度就只能如实说「未做支持性判断」。
   * 字段缺失（老设置文件）时必须按开启处理：核验是这功能的安全网，不能因为没写过这个键就静默退化。
   */
  verifyEvidenceAnswers: boolean
  recapLength: 'short' | 'standard' | 'detailed'
  /** 单次预计输入达到此 token 数时，联网前提醒确认。 */
  budgetWarningTokens: number
  /** 已由用户确认信任的规范化 origin；不含路径、query 或 fragment。 */
  trustedCustomOrigins: string[]
  /** 默认开启：书一进书架就在后台生成一次全书概览，之后只读磁盘结果，不再调模型。 */
  autoBookOverview: boolean
  /** 自动追剧：读完一章后自动整理本章摘要与记忆。默认关闭，必须由用户明确开启。 */
  autoReadingFollow: boolean
  /** 单次追剧/记忆更新最多处理的章节数；记忆仍按每 5 章一批送模型。 */
  followMaxChaptersPerRun: number
  /** 每书每自然月的自动任务估算 token 门禁；不代表服务商账单金额。 */
  autoMonthlyTokenLimit: number
  /** 全库每自然月的自动任务估算 token 总额上限；所有书共享。 */
  autoGlobalMonthlyTokenLimit: number
  /** 全库每自然月自动生成封面的图片张数上限；手动单本生成不计入。 */
  autoMonthlyImageLimit: number
  /** 一键暂停所有自动 AI 任务（自动概览、自动整理、语义索引、自动封面）。手动操作不受影响。 */
  autoTasksPaused: boolean
  /** 全书概览专用模型；留空沿用 Settings.model。只影响概览，不影响聊天、证据问答等其他功能。 */
  overviewModel: string
  promptMode: Record<AiPromptKind, AiPromptMode>
  customPrompts: Partial<Record<AiPromptKind, string>>
  tierSense: TierSensePrefs
}

/**
 * AI 生成书籍封面：没有封面的书按梗概画一张竖版封面。
 * 默认沿用聊天用的服务地址与 Key；图片模型与聊天模型常常不是同一个服务，
 * 所以 `baseUrl` 与独立的 Key 都允许单独填，留空才回退到 AI 的配置。
 */
export interface CoverGenPrefs {
  /** 总开关；关掉后不自动生成，界面上也不给单本/批量入口。 */
  enabled: boolean
  /** 导入入架时如果还没有封面，自动生成一张。 */
  autoOnImport: boolean
  /** 图片模型名，走 OpenAI 兼容的 `/images/generations`。 */
  /** 图片服务地址（OpenAI 兼容根，例如 `https://api.example.com/v1`）；空串表示沿用 AI 的 baseUrl。 */
  baseUrl: string
  model: string
  /** 出图尺寸，只接受 COVER_GEN_SIZES 里的值。 */
  size: string
  /** 追加到提示词的风格说明（不含书名等变量）。 */
  style: string
}

/**
 * 书中地图识别用的视觉服务。
 *
 * 与聊天模型分开：识别只需要「看图 + 返回严格 JSON」，用本机 magpie 这类网关既快又不花钱。
 * `baseUrl` 留空表示回退到聊天 AI 的服务地址与 Key（旧行为）。
 */
export interface AtlasVisionPrefs {
  /** OpenAI 兼容根，例如 `http://127.0.0.1:3425/v1`；空串表示回退聊天 AI 配置。 */
  baseUrl: string
  /** 视觉模型名，例如 `auto/glm-5.3-flash`。 */
  model: string
}

export const DEFAULT_ATLAS_VISION_PREFS: AtlasVisionPrefs = {
  // 本机 magpie 网关：不需要 Key，`auto/glm-5.3-flash` 支持图像输入并稳定返回 JSON。
  baseUrl: 'http://127.0.0.1:3425/v1',
  model: 'auto/glm-5.3-flash',
}

export interface AutoUpdateCheckPrefs {
  enabled: boolean
  /** 两次自动检查的最小间隔（小时），1–720。 */
  intervalHours: number
  /** 上次自动检查完成时间（ISO）；空串表示从未检查过。 */
  lastCheckedAt: string
  /** 上次自动检查的中文结果摘要，供书库页展示。 */
  lastSummary: string
}

/**
 * 云同步的额外范围（设置与站点规则始终同步，不由这里控制）。
 *
 * 书签是 `kind: 'bookmark'` 的标注，批注/划线是 `kind: 'highlight'`（含备注），
 * 拆成两个开关让读者可以只同步划线不同步书签。读书内容本身永远不上云。
 * 这是本机隐私选择，不进同步包。
 */
export interface SyncScopePrefs {
  /** 同步本地书阅读进度与网页阅读模式的位置。 */
  progress: boolean
  /** 同步书签。 */
  bookmarks: boolean
  /** 同步划线与批注（含 AI 备注）。 */
  annotations: boolean
}

export const DEFAULT_SYNC_SCOPE_PREFS: SyncScopePrefs = {
  progress: true,
  bookmarks: true,
  annotations: true,
}

export interface Settings {
  libraryPath: string
  baseUrl: string
  model: string
  /** 渲染进程只拿是否已配置，不回传明文 */
  apiKeyConfigured: boolean
  /**
   * 有密文但本机解不开（换了机器、系统密钥库被重置）。此时 apiKeyConfigured 仍是 false，
   * 但界面要提示「重新填写」而不是「未配置」——否则用户会以为自己从没填过。
   */
  apiKeyUnreadable?: boolean
  /** 主进程始终补齐；可选仅为旧调用方与测试兼容。 */
  embedding?: { baseUrl: string; model: string; keyConfigured: boolean }
  /** TierSense API Key 是否已配置；渲染进程只拿布尔值。 */
  tierSenseKeyConfigured: boolean
  /** 腾讯地图 Key 是否已配置；主进程始终补齐，可选仅为旧调用方与测试兼容。 */
  tencentMapKeyConfigured?: boolean
  /** 有密文但本机解不开；界面据此提示「重新填写」而不是「未配置」。 */
  tencentMapKeyUnreadable?: boolean
  reader: ReaderPrefs
  tts: TtsPrefs
  appearance: AppearancePrefs
  /** 网页阅读模式偏好；主进程始终补齐，缺省按 DEFAULT_WEB_READING_PREFS。 */
  webReading?: WebReadingPrefs
  /** 浏览页常用网站；主进程始终补齐，缺省空数组。 */
  browseFavorites?: BrowseFavorite[]
  /** A1.2 起主进程始终补齐；可选用于兼容尚未迁移的旧调用方。 */
  ai?: AiPrefs
  /** 章间间隔档位。getSettings 始终返回；缺省或非法回退 standard。 */
  downloadPace: DownloadPace
  /** 主进程总补齐；可选仅用于兼容旧调用方和测试数据。 */
  autoBackup?: { destDir: string; lastSuccessAt: string; lastError: string }
  /** 到期自动检查追更；主进程始终补齐，缺省按开启、每 24 小时一次。 */
  autoUpdateCheck?: AutoUpdateCheckPrefs
  /** 浏览 / 下载代理；主进程始终补齐，缺省直连。 */
  proxy?: ProxyPrefs
  /** 封面生成偏好；主进程始终补齐，缺省按默认值读取。 */
  coverGen?: CoverGenPrefs
  /** 书中地图识别用的视觉服务；主进程始终补齐，缺省走本机 magpie。 */
  atlasVision?: AtlasVisionPrefs
  /** 图片服务独立 Key 是否已配置；渲染层只拿布尔值。未配置时回退 AI 的 Key。 */
  coverGenKeyConfigured?: boolean
  /** 有密文但本机解不开；界面据此提示「重新填写」。 */
  coverGenKeyUnreadable?: boolean
  /** Craft MCP 端点是否已配置（渲染层只拿布尔值，不回传含 linkid 的 URL）。 */
  craftMcpUrlConfigured?: boolean
  /** 有密文但本机解不开；界面据此提示「重新填写」。 */
  craftMcpUrlUnreadable?: boolean
  /** ima OpenAPI 凭据是否已配置；渲染层只拿布尔值，不回传明文。 */
  imaConfigured?: boolean
  /** 有密文但本机解不开。 */
  imaUnreadable?: boolean
  /** 选定的 ima 知识库（非凭据，可直接下发）；空串表示只用笔记检索。 */
  imaKnowledgeBaseId?: string
  /** 云同步额外范围；主进程始终补齐，缺省按 DEFAULT_SYNC_SCOPE_PREFS（三项都开）。 */
  sync?: SyncScopePrefs
}

export interface SettingsUpdate {
  libraryPath?: string
  baseUrl?: string
  model?: string
  /** 空字符串表示清除 */
  apiKey?: string
  embedding?: { baseUrl?: string; model?: string }
  /** 空字符串清除独立的向量服务密钥。 */
  embeddingApiKey?: string
  reader?: Partial<ReaderPrefs>
  tts?: Partial<TtsPrefs>
  /** 空字符串清除在线语音密钥。 */
  ttsApiKey?: string
  /** 空字符串清除 TierSense 密钥。 */
  tierSenseApiKey?: string
  /** 空字符串清除腾讯地图 Key。 */
  tencentMapKey?: string
  appearance?: Partial<AppearancePrefs>
  webReading?: Partial<WebReadingPrefs>
  /** 整份替换常用网站列表；主进程按地址去重并夹紧上限。 */
  browseFavorites?: BrowseFavorite[]
  ai?: Partial<AiPrefs>
  /** 省略则不改已保存档位。 */
  downloadPace?: DownloadPace
  autoBackup?: { destDir?: string; lastSuccessAt?: string; lastError?: string }
  /** 只合并提交的字段；`lastCheckedAt` / `lastSummary` 由主进程写。 */
  autoUpdateCheck?: Partial<AutoUpdateCheckPrefs>
  /** 代理配置；`password` 单独走明文提交，落盘前加密。 */
  proxy?: Partial<Omit<ProxyPrefs, 'passwordConfigured'>>
  /** 空字符串清除已保存的代理密码。 */
  proxyPassword?: string
  /** 只合并提交的字段，非法值逐项回退默认。 */
  coverGen?: Partial<CoverGenPrefs>
  /** 书中地图识别用的视觉服务；`baseUrl` 空串表示回退聊天 AI 配置。 */
  atlasVision?: Partial<AtlasVisionPrefs>
  /** 图片服务独立的 Key；空字符串清除（清除后回退 AI 的 Key）。 */
  coverGenApiKey?: string
  /** Craft MCP 端点 URL（含 linkid，是凭据）；空字符串清除。 */
  craftMcpUrl?: string
  /** ima OpenAPI 的 Client ID；空字符串清除。 */
  imaClientId?: string
  /** ima OpenAPI 的 API Key；空字符串清除。 */
  imaApiKey?: string
  /** 选定的 ima 知识库 ID；空字符串表示只用笔记检索。 */
  imaKnowledgeBaseId?: string
  /** 只合并提交的字段；非法值逐项回退当前有效值。 */
  sync?: Partial<SyncScopePrefs>
}

export const AI_PROMPT_KINDS: readonly AiPromptKind[] = [
  'clean',
  'translate',
  'chapterSummary',
  'chapterNote',
  'recap',
  'memory',
  'evidenceQa',
]

export const DEFAULT_TIER_SENSE_PREFS: TierSensePrefs = {
  enabled: false,
  baseUrl: '',
  difficultyEnabled: true,
  compressionEnabled: true,
  memoryDecideEnabled: true,
  compressionMinTokens: 6000,
  difficultyThreshold: 0.6,
}

export const DEFAULT_AI_PREFS: AiPrefs = {
  provider: 'deepseek',
  thinkingEnabled: true,
  // 核验默认开启：多花一次小请求换「结论有没有被原文支持」，这是证据问答可信度的下限。
  verifyEvidenceAnswers: true,
  recapLength: 'standard',
  budgetWarningTokens: 8000,
  trustedCustomOrigins: [],
  autoBookOverview: true,
  autoReadingFollow: false,
  followMaxChaptersPerRun: 12,
  autoMonthlyTokenLimit: 100_000,
  autoGlobalMonthlyTokenLimit: 1_000_000,
  autoMonthlyImageLimit: 50,
  autoTasksPaused: false,
  overviewModel: '',
  promptMode: {
    clean: 'builtin',
    translate: 'builtin',
    chapterSummary: 'builtin',
    chapterNote: 'builtin',
    recap: 'builtin',
    memory: 'builtin',
    evidenceQa: 'builtin',
  },
  customPrompts: {},
  tierSense: DEFAULT_TIER_SENSE_PREFS,
}

export const DEFAULT_AI_PLACEHOLDER = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-v4-flash',
}

/** 封面出图尺寸白名单：竖版优先，兼容只支持方图的服务。 */
export const COVER_GEN_SIZES = ['1024x1536', '1024x1024', '768x1024'] as const

export const DEFAULT_COVER_GEN_PREFS: CoverGenPrefs = {
  enabled: true,
  autoOnImport: true,
  baseUrl: '',
  model: 'gpt-image-1',
  size: '1024x1536',
  style: '中式网文封面，竖版构图，主体居中，光影饱满，画面里不要出现任何文字',
}
