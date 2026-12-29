/** 账号云同步 / Crafty 联动 / 规则市场的共享类型。 */
import type { Annotation, WebAnnotation } from './annotations'
import type { SiteRule } from './browse'
import type { ReadingProgress } from './library'

/**
 * 账号与云同步的状态。本机自用优先：没有账号也能用全部功能。
 *
 * 账号用于把设置、站点规则，以及（用户开启时）阅读进度、书签、批注同步到
 * 自己的云端。书库正文、API Key 与令牌始终不上云。
 */
export interface SyncAccountState {
  /** 是否已登录（已保存访问令牌）。 */
  signedIn: boolean
  /** 显示用的账号标识（邮箱或用户名）；未登录为空串。 */
  account: string
  /** 用户自己的同步端点；未登录或只有旧版占位地址时为空串。 */
  endpoint: string
}

/** 一次同步的结果摘要。 */
export interface SyncResult {
  ok: boolean
  /** 同步完成时间（ISO 字符串）。 */
  updatedAt: string
  /** 本次上传的条目数。 */
  pushed: number
  /** 本次拉回的条目数。 */
  pulled: number
  /** 失败原因；成功时为空串。 */
  message: string
  /** 逐项写回结果：成功与失败都列出，供面板报告；旧数据可缺省。 */
  items?: Array<{ label: string; ok: boolean; message?: string }>
}

/** 同步前给读者看的差异摘要：只列条数和简短预览，不把完整正文带进界面。 */
export interface SyncDiff {
  settings: string[]
  rules: string[]
  progress: number
  webProgress: number
  annotations: number
  webAnnotations: number
}

/** `sync.preview` 的结果；应用阶段由用户确认后调用 `sync.apply`。 */
export interface SyncPreview {
  updatedAt: string
  diff: SyncDiff
  /** 本次预览对应的服务端版本；应用时原样回传，防止云端在预览后被改动。 */
  token: string
}

/** 一本本地书的阅读进度（按 bookId 归属，bookId 由文件内容派生，两端一致）。 */
export interface SyncProgressEntry {
  bookId: string
  /** 完整进度，含 `updatedAt` 作为冲突时的新旧依据。 */
  progress: ReadingProgress
}

/** 一条网页阅读模式的位置（按规范化章节地址归属）。 */
export interface SyncWebProgressEntry {
  url: string
  paragraphIndex: number
  scrollRatio: number
  updatedAt: string
}

/** 本地书的一条书签/划线（带所属 bookId）。 */
export interface SyncBookAnnotation {
  bookId: string
  item: Annotation
}

/**
 * 云同步传输的数据包：设置白名单快照 + 站点规则 + 用户开启的额外范围。
 *
 * 额外字段都是可选的：未开启对应范围时不出现，旧版客户端读到也会忽略。
 */
export interface SyncBundle {
  version: 1
  updatedAt: string
  /** 同步的设置字段（只取白名单字段，不含 API Key 与正文）。 */
  settings: Record<string, unknown>
  /** 同步的站点规则（按 host 唯一）。 */
  rules: SiteRule[]
  /** 本地书阅读进度（scope.progress 开启时）。 */
  progress?: SyncProgressEntry[]
  /** 网页阅读位置（scope.progress 开启时）。 */
  webProgress?: SyncWebProgressEntry[]
  /** 书签与划线/批注（scope.bookmarks / annotations 开启时按 kind 过滤）。 */
  annotations?: SyncBookAnnotation[]
  /** 网页阅读模式的书签与划线/批注（同上按 kind 过滤）。 */
  webAnnotations?: WebAnnotation[]
}

/**
 * Crafty 联动（把读书笔记推成文档）的连接状态。
 *
 * 只推读书产物：全书概览、人物与伏笔、章节笔记、划线批注。书库正文不上传。
 * 令牌与云同步的账号令牌分开存，同样走 safeStorage，渲染层只拿布尔位。
 */
export interface CraftState {
  /** 端点可推送：填了 http(s) 地址且令牌已保存。 */
  configured: boolean
  /** Crafty 站点根地址，如 https://craft.example.com；未配置为空串。 */
  endpoint: string
  tokenConfigured: boolean
  /** 有密文但本机解不开：界面提示「重新填写」而不是「未配置」。 */
  tokenUnreadable?: boolean
}

/** 一次推送的结果。 */
export interface CraftPushResult {
  /** Crafty 里的文档 id；下次推同一本书用它做幂等更新。 */
  docId: string
  title: string
  /** true = 新建了一篇；false = 更新了上次推的那篇。 */
  created: boolean
  /** 推送的 Markdown 字节数（UTF-8）。 */
  bytes: number
  pushedAt: string
  endpoint: string
}

/** Crafty 里的一篇文档（拉取时给读者挑的那一列）。 */
export interface CraftDocSummary {
  id: string
  title: string
  /** ISO 8601；Crafty 没给就是空串。 */
  updatedAt: string
}

/** 一次「拉到书库」的结果。 */
export interface CraftPullResult {
  /** 书库里的书 id；同一篇 Crafty 文档反复拉取始终是这一本。 */
  bookId: string
  docId: string
  title: string
  chapters: number
  chars: number
  /** true = 新建了一本；false = 更新了上次拉的那本。 */
  created: boolean
  pulledAt: string
}

/**
 * 站点规则市场里的一条共享规则。
 *
 * 市场的规则是「别人写好的抽取规则」：只含 CSS 选择器，不含任何凭据。
 */
export interface RuleMarketEntry {
  /** 规则的稳定标识（通常是 host）。 */
  id: string
  /** 规范化后的域名。 */
  host: string
  /** 规则适用的站点名，供界面显示。 */
  title: string
  /** 抽取规则本体。 */
  rule: SiteRule
  /** 规则作者的自述说明。 */
  note: string
  /** 更新时间（ISO 字符串）。 */
  updatedAt: string
  /** 订阅该规则的人数；本机不上报，仅作展示。 */
  uses: number
}

/** 市场里某条规则的来源渠道。 */
export type RuleMarketSource = 'builtin' | 'remote' | 'local'

/** 市场列表的一次查询结果。 */
export interface RuleMarketListing {
  /** 规则条目。 */
  entries: RuleMarketEntry[]
  /** 每条规则的来源。 */
  sources: Record<string, RuleMarketSource>
}
