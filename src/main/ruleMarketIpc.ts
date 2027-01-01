import { app, safeStorage } from 'electron'
import { sessionFetch } from './sessionFetch'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  RuleMarketEntry,
  RuleMarketSource,
  SiteRule,
  SyncAccountState,
  SyncBundle,
  SyncDiff,
  SyncPreview,
  SyncScopePrefs,
} from '../shared/types'
import { atomicWriteText } from './atomicFile'
import { quarantineCorruptFile, readJsonWithQuarantine } from './corruptJson'
import { localRuleToMarketEntry, marketEntryToSiteRule, mergeMarketEntries, parseMarketListing } from './ruleMarket'
import { normalizeSyncScopePrefs } from './settings'
import {
  buildSyncBundle,
  countSyncExtras,
  filterExtrasByScope,
  getSyncExtras,
  parseSyncBundle,
  stripCredentialFields,
  type SyncExtras,
} from './syncCloud'

/**
 * 规则市场与账号同步的 IPC 注册。
 *
 * 频道名与 `src/preload/index.ts` 逐字一致，形状与 `docs/ipc-contract.md` 一致：
 * `ruleMarket.list` / `apply` / `subscribe` / `unsubscribe` 与
 * `sync.status` / `signIn` / `signOut` / `run`。
 *
 * 两条硬约束在这一层兜住：
 * 1. 令牌只在本机（safeStorage 或注入的凭据存储），**绝不进同步包、不回渲染层**。
 * 2. 市场条目与同步包只含 CSS 选择器与白名单设置，凭据形状的字段在纯函数层被剔除。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 与 ipcMain.handle 的 ...args: any[] 对齐
type IpcRegistrar = (channel: string, listener: (...args: any[]) => unknown) => void

/** 一个已订阅的规则清单来源。磁盘格式归 `ruleMarketStore.ts`，这里只当形状用。 */
export interface MarketSubscription {
  /** 清单地址（http(s) 绝对地址）。 */
  url: string
  /** 上次拉回的条目快照。 */
  entries: RuleMarketEntry[]
  /** 上次拉取时间（ISO 字符串）。 */
  updatedAt: string
}

/** 令牌等凭据的本机存储。默认实现走 safeStorage；测试可注入内存实现。 */
export interface CredentialStore {
  get(): Promise<string>
  set(token: string): Promise<void>
  clear(): Promise<void>
}

/** 登录状态（不含令牌）的本机存储。 */
export interface AccountStore {
  read(): Promise<{ account: string; endpoint: string }>
  write(value: { account: string; endpoint: string }): Promise<void>
  clear(): Promise<void>
}

/** 同步传输：把数据包交给云端并拿回云端版本。 */
export interface SyncTransport {
  (input: { endpoint: string; token: string; bundle: SyncBundle }): Promise<{
    bundle: SyncBundle | null
    message?: string
  }>
}

export interface RuleMarketIpcDeps {
  /** 本机已装的站点规则（作为市场的 local 来源）。 */
  listLocalRules(): Promise<SiteRule[]>
  /** 把规则写进本机（整条替换同 host）。 */
  applyLocalRule(rule: SiteRule): Promise<SiteRule>
  /** 已订阅的来源。 */
  listSubscriptions(): Promise<MarketSubscription[]>
  saveSubscription(subscription: MarketSubscription): Promise<void>
  removeSubscription(url: string): Promise<void>
  /** 拉取远端清单正文。 */
  fetchText(url: string): Promise<string>
  /** 设置快照（构造同步包用）。 */
  readSettings(): Promise<unknown>
  /**
   * 把云端拉回的设置写回本机（白名单字段）。必须走与设置页相同的
   * `updateSettings` 与联动路径；写失败要抛错，让同步如实报告失败。
   */
  applyRemoteSettings(settings: Record<string, unknown>): Promise<void>
  /** 凭据存储（令牌）。 */
  credentials: CredentialStore
  /** 登录状态存储。 */
  account: AccountStore
  /** 同步传输；缺省用内置的 HTTP 传输。 */
  transport?: SyncTransport
  /** 书库恢复期间拒绝同步写回（与设置页同一条守卫）。 */
  isLibraryRestoring?(): boolean
  /**
   * 读取本机额外同步数据（阅读进度、书签、批注），按用户开启的范围过滤。
   * 返回的数据会随同步包上传，调用方只需返回本地数据。
   */
  readSyncExtras?(scope: SyncScopePrefs): Promise<SyncExtras>
  /**
   * 把云端拉回的额外同步数据写回本机（已按范围过滤的形状，但仍需过滤）。
   * 返回失败原因列表；空数组表示全部成功。
   */
  applySyncExtras?(remote: SyncExtras, scope: SyncScopePrefs): Promise<string[]>
}

/**
 * 旧版本在用户没填端点时写入的占位地址。
 *
 * 本项目没有自营同步服务，继续用占位地址只会在「同步端点不可达」上浪费时间。
 * 现在端点必须由用户显式填写；读到旧占位值时按未配置处理，提示重新登录。
 */
const LEGACY_PLACEHOLDER_ENDPOINT = 'https://sync.spbf.app'

/** 预览过的云端包按 token 暂存，应用时必须原样命中；避免预览与应用之间云端被换掉。 */
const previewCache = new Map<
  string,
  { bundle: SyncBundle; diff: SyncDiff; endpoint: string; localFingerprint: string; claimed?: boolean }
>()

/** 本地同步数据的稳定指纹：预览时记下，应用前重算比对，变了就要求重新预览。 */
export function syncBundleFingerprint(bundle: SyncBundle): string {
  const { updatedAt: _ignored, ...rest } = bundle
  return stableStringify(rest)
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
let previewSequence = 0

function summarizeDiff(remote: SyncBundle, local: SyncBundle): SyncDiff {
  const settings: string[] = []
  for (const key of Object.keys(remote.settings)) {
    if (JSON.stringify(remote.settings[key]) !== JSON.stringify(local.settings[key])) settings.push(key)
  }
  for (const key of Object.keys(local.settings)) {
    if (!(key in remote.settings)) settings.push(`${key}（本地独有）`)
  }
  const localRules = new Map(local.rules.map((rule) => [rule.host, rule]))
  const rules = remote.rules
    .filter((rule) => JSON.stringify(localRules.get(rule.host)) !== JSON.stringify(rule))
    .map((rule) => rule.host)
  for (const host of localRules.keys()) {
    if (!remote.rules.some((rule) => rule.host === host)) rules.push(`${host}（本地独有）`)
  }
  return {
    settings,
    rules,
    progress: remote.progress?.length ?? 0,
    webProgress: remote.webProgress?.length ?? 0,
    annotations: remote.annotations?.length ?? 0,
    webAnnotations: remote.webAnnotations?.length ?? 0,
  }
}

async function readSyncContext(deps: RuleMarketIpcDeps): Promise<
  | {
      ok: true
      target: string
      token: string
      settings: unknown
      scope: SyncScopePrefs
      safeBundle: SyncBundle
      extras: SyncExtras
    }
  | { ok: false; message: string }
> {
  if (deps.isLibraryRestoring?.()) return { ok: false, message: '书库正在恢复，请稍后再试' }
  const token = await deps.credentials.get().catch(() => '')
  if (!token) return { ok: false, message: '未登录，请先登录同步账号' }
  const { endpoint } = await deps.account.read().catch(() => ({ account: '', endpoint: '' }))
  let target: string
  try {
    if (!endpoint || endpoint === LEGACY_PLACEHOLDER_ENDPOINT) {
      throw new Error('同步端点未配置，请退出后重新登录并填写自己的同步服务地址')
    }
    target = normalizeSyncEndpoint(endpoint)
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
  const settings = await deps.readSettings()
  const scope = normalizeSyncScopePrefs((settings as { sync?: unknown } | null)?.sync)
  const rules = await deps.listLocalRules().catch(() => [])
  let extras: SyncExtras = {}
  if (deps.readSyncExtras) {
    try {
      extras = filterExtrasByScope(await deps.readSyncExtras(scope), scope)
    } catch (error) {
      return { ok: false, message: `读取本机同步数据失败：${errorMessage(error)}` }
    }
  }
  const bundle = buildSyncBundle(settings, rules, undefined, extras)
  const safeBundle: SyncBundle = { ...bundle, settings: stripCredentialFields(bundle.settings) }
  return { ok: true, target, token, settings, scope, safeBundle, extras }
}

async function applyRemoteBundle(
  deps: RuleMarketIpcDeps,
  remote: SyncBundle,
  scope: SyncScopePrefs,
  safeBundle: SyncBundle,
): Promise<
  | {
      ok: true
      result: {
        ok: true
        updatedAt: string
        pushed: number
        pulled: number
        message: string
        items: Array<{ label: string; ok: boolean; message?: string }>
      }
    }
  | { ok: false; message: string; items?: Array<{ label: string; ok: boolean; message?: string }> }
> {
  const failures: string[] = []
  const items: Array<{ label: string; ok: boolean; message?: string }> = []
  try {
    await deps.applyRemoteSettings(stripCredentialFields(remote.settings))
    items.push({ label: '设置', ok: true })
  } catch (error) {
    const message = errorMessage(error)
    failures.push(`设置：${message}`)
    items.push({ label: '设置', ok: false, message })
  }
  for (const rule of remote.rules) {
    try {
      await deps.applyLocalRule(rule)
      items.push({ label: `规则 ${rule.host}`, ok: true })
    } catch (error) {
      const message = errorMessage(error)
      failures.push(`规则 ${rule.host}：${message}`)
      items.push({ label: `规则 ${rule.host}`, ok: false, message })
    }
  }
  const remoteExtras = filterExtrasByScope(getSyncExtras(remote), scope)
  if (deps.applySyncExtras && countSyncExtras(remoteExtras) > 0) {
    try {
      const extraFailures = await deps.applySyncExtras(remoteExtras, scope)
      failures.push(...extraFailures)
      items.push({ label: '阅读数据', ok: extraFailures.length === 0, message: extraFailures.join('；') || undefined })
    } catch (error) {
      const message = errorMessage(error)
      failures.push(`阅读数据：${message}`)
      items.push({ label: '阅读数据', ok: false, message })
    }
  }
  if (failures.length > 0) return { ok: false, message: `云端内容没有完全写回本机：${failures.join('；')}`, items }
  const pulled = remote.rules.length + Object.keys(remote.settings).length + countSyncExtras(remoteExtras)
  const pushed =
    safeBundle.rules.length + Object.keys(safeBundle.settings).length + countSyncExtras(getSyncExtras(safeBundle))
  return {
    ok: true,
    result: { ok: true, updatedAt: remote.updatedAt, pushed, pulled, message: '', items },
  }
}

/** 校验并规范化用户自己的同步端点：必须是 http(s) 绝对地址，不带账号密码。 */
function normalizeSyncEndpoint(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new Error('请填写同步端点（你自己的 HTTP 服务地址）')
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new Error('同步端点必须是 http(s) 绝对地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('同步端点必须是 http(s) 绝对地址')
  }
  if (parsed.toString().replace(/\/+$/, '') === LEGACY_PLACEHOLDER_ENDPOINT) {
    throw new Error('不能使用旧的占位同步地址，请填写自己的同步服务地址')
  }
  if (parsed.username || parsed.password) throw new Error('同步端点不能包含账号密码')
  return parsed.toString().replace(/\/+$/, '')
}

const FILE_VERSION = 1

interface AccountFile {
  version: number
  account: string
  endpoint: string
  /** 令牌密文（base64）；只在主进程解，绝不下发。 */
  tokenEnc?: string
}

/** 单测注入目录；null = 用真实的 userData 目录。 */
let overrideDir: string | null = null

function userDataRoot(): string {
  return overrideDir ?? app.getPath('userData')
}

function accountPath(): string {
  return join(userDataRoot(), 'sync-account.json')
}

async function writeJson(path: string, data: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true }).catch(() => {})
  await atomicWriteText(path, JSON.stringify(data, null, 2))
}

async function readAccountFile(): Promise<AccountFile> {
  try {
    const result = await readJsonWithQuarantine(accountPath(), '同步账号')
    if (result.status !== 'ok') return { version: FILE_VERSION, account: '', endpoint: '' }
    const raw = result.value
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      await quarantineCorruptFile(accountPath(), undefined, {}, '同步账号')
      return { version: FILE_VERSION, account: '', endpoint: '' }
    }
    const source = raw as Record<string, unknown>
    return {
      version: FILE_VERSION,
      account: typeof source.account === 'string' ? source.account : '',
      endpoint: typeof source.endpoint === 'string' ? source.endpoint : '',
      tokenEnc: typeof source.tokenEnc === 'string' ? source.tokenEnc : undefined,
    }
  } catch {
    return { version: FILE_VERSION, account: '', endpoint: '' }
  }
}

/** safeStorage 凭据存储：令牌加密后与登录状态同文件落盘。 */
export function createSafeStorageCredentialStore(): CredentialStore {
  return {
    async get() {
      const file = await readAccountFile()
      if (!file.tokenEnc) return ''
      try {
        const decrypted = await safeStorage.decryptStringAsync(Buffer.from(file.tokenEnc, 'base64'))
        return decrypted.result
      } catch {
        return ''
      }
    },
    async set(token) {
      const available = await safeStorage.isAsyncEncryptionAvailable().catch(() => false)
      if (!available) throw new Error('本机密钥库不可用，无法安全保存令牌')
      const file = await readAccountFile()
      const encrypted = await safeStorage.encryptStringAsync(token)
      await writeJson(accountPath(), { ...file, tokenEnc: encrypted.toString('base64') })
    },
    async clear() {
      const file = await readAccountFile()
      await writeJson(accountPath(), { ...file, tokenEnc: undefined })
    },
  }
}

/** 登录状态存储：只存账号标识与端点，不含令牌。 */
export function createAccountStore(): AccountStore {
  return {
    async read() {
      const file = await readAccountFile()
      return { account: file.account, endpoint: file.endpoint }
    },
    async write(value) {
      const file = await readAccountFile()
      await writeJson(accountPath(), {
        ...file,
        account: value.account,
        endpoint: value.endpoint,
      })
    },
    async clear() {
      const file = await readAccountFile()
      await writeJson(accountPath(), { ...file, account: '', endpoint: '' })
    },
  }
}

/** 同步请求超时与响应大小上限：端点是用户自备服务，不能无限等/无限读。 */
export const SYNC_TIMEOUT_MS = 30_000
export const SYNC_MAX_RESPONSE_BYTES = 16 * 1024 * 1024

/**
 * 内置 HTTP 传输：POST 数据包，拿回云端版本。
 * fetchFn/timeout/maxBytes 可注入供测试；默认 sessionFetch（走 session 代理）+ 30 秒 + 16MB。
 */
export function createSyncTransport(
  fetchFn: typeof fetch = sessionFetch,
  timeoutMs: number = SYNC_TIMEOUT_MS,
  maxResponseBytes: number = SYNC_MAX_RESPONSE_BYTES,
): SyncTransport {
  return async ({ endpoint, token, bundle }) => {
    const base = endpoint.replace(/\/+$/, '')
    const controller = new AbortController()
    // 定时器保留到响应体读完并解析完：头快体挂的端点同样算超时，
    // 不能只等到响应头就撤掉超时、让 body 无限挂住。
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const timeoutMessage = `同步超时（${Math.round(timeoutMs / 1000)} 秒无响应），请检查同步服务后重试`
    try {
      let response: Response
      try {
        response = await fetchFn(`${base}/v1/sync`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(bundle),
          signal: controller.signal,
        })
      } catch (error) {
        if (controller.signal.aborted) return { bundle: null, message: timeoutMessage }
        return { bundle: null, message: `同步端点不可达：${error instanceof Error ? error.message : String(error)}` }
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        return { bundle: null, message: `同步端点返回 ${response.status}` }
      }
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > maxResponseBytes) {
        await response.body?.cancel().catch(() => {})
        return { bundle: null, message: '同步端点返回的数据过大，已拒绝接收' }
      }
      try {
        const text = await readResponseTextCapped(response, maxResponseBytes)
        if (text === null) return { bundle: null, message: '同步端点返回的数据过大，已拒绝接收' }
        const raw = JSON.parse(text) as unknown
        const candidate =
          raw && typeof raw === 'object' && 'bundle' in (raw as Record<string, unknown>)
            ? (raw as Record<string, unknown>).bundle
            : raw
        return { bundle: parseSyncBundle(candidate), message: '' }
      } catch (error) {
        if (controller.signal.aborted) return { bundle: null, message: timeoutMessage }
        return {
          bundle: null,
          message: `同步端点返回的不是合法数据包：${error instanceof Error ? error.message : String(error)}`,
        }
      }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** 流式读响应体并封顶字节数；超限返回 null，不把超大响应整份读进内存。 */
async function readResponseTextCapped(response: Response, maxBytes: number): Promise<string | null> {
  if (!response.body) {
    const text = await response.text()
    return new TextEncoder().encode(text).length > maxBytes ? null : text
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return new TextDecoder().decode(merged)
}

const defaultSyncTransport: SyncTransport = createSyncTransport()

/** 清单地址必须是 http(s) 绝对地址。 */
export function assertMarketUrl(url: unknown): string {
  const text = typeof url === 'string' ? url.trim() : ''
  if (!text) throw new Error('清单地址不能为空')
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new Error('清单地址必须是 http(s) 绝对地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('清单地址必须是 http(s) 绝对地址')
  }
  return parsed.toString()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 账号状态：登录态由「有令牌」决定，端点与账号来自账号文件。 */
async function readAccountState(deps: RuleMarketIpcDeps): Promise<SyncAccountState> {
  const token = await deps.credentials.get().catch(() => '')
  const { account, endpoint } = await deps.account.read().catch(() => ({ account: '', endpoint: '' }))
  return {
    signedIn: Boolean(token),
    account,
    // 旧版占位地址不算已配置：界面按空端点显示，提示用户重新登录填写。
    endpoint: endpoint === LEGACY_PLACEHOLDER_ENDPOINT ? '' : endpoint,
  }
}

/**
 * 注册规则市场与账号同步的 8 个 handler。
 *
 * 依赖全部注入：磁盘、磁盘路径、网络与凭据存储都不在模块里硬连，
 * 单测与主进程接线都走同一条路。
 */
export function registerRuleMarketIpc(register: IpcRegistrar, deps: RuleMarketIpcDeps): void {
  const transport = deps.transport ?? defaultSyncTransport

  /** 汇总市场条目：远端订阅 + 本机自建。 */
  async function buildListing(): Promise<{ entries: RuleMarketEntry[]; sources: Record<string, RuleMarketSource> }> {
    const subscriptions = await deps.listSubscriptions()
    const remoteEntries = subscriptions.flatMap((subscription) => subscription.entries)
    const localRules = await deps.listLocalRules().catch(() => [])
    const localEntries = localRules
      .map((rule) => localRuleToMarketEntry(rule))
      .filter((entry): entry is RuleMarketEntry => entry !== null)
    const listing = mergeMarketEntries([
      { source: 'remote', entries: remoteEntries },
      { source: 'local', entries: localEntries },
    ])
    return { entries: listing.entries, sources: listing.sources }
  }

  register('ruleMarket.list', async () => {
    try {
      return await buildListing()
    } catch {
      // 列表频道没有失败分支（见契约）：读不到来源时给空列表，界面据此显示「暂无条目」。
      return { entries: [], sources: {} }
    }
  })

  register('ruleMarket.apply', async (_e, payload: { id?: string }) => {
    try {
      const id = typeof payload?.id === 'string' ? payload.id.trim() : ''
      if (!id) return { ok: false, message: '市场条目 ID 不能为空' }
      const listing = await buildListing()
      const entry = listing.entries.find((item) => item.id === id || item.host === id)
      if (!entry) return { ok: false, message: `市场里没有这条规则：${id}` }
      const rule = await deps.applyLocalRule(marketEntryToSiteRule(entry))
      return { ok: true, rule }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })

  register('ruleMarket.subscribe', async (_e, payload: { url?: string }) => {
    try {
      const url = assertMarketUrl(payload?.url)
      const text = await deps.fetchText(url)
      const entries = parseMarketListing(parseJsonMaybe(text))
      const subscription: MarketSubscription = {
        url,
        entries,
        updatedAt: new Date().toISOString(),
      }
      await deps.saveSubscription(subscription)
      return { ok: true, entries }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })

  register('ruleMarket.unsubscribe', async (_e, payload: { url?: string }) => {
    try {
      const url = assertMarketUrl(payload?.url)
      await deps.removeSubscription(url)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })

  register('sync.status', async () => {
    // 契约里这条频道没有失败分支：读不到就报未登录，不抛错。
    return { ok: true, state: await readAccountState(deps) }
  })

  register('sync.signIn', async (_e, payload: { token?: string; endpoint?: string; account?: string }) => {
    try {
      const token = typeof payload?.token === 'string' ? payload.token.trim() : ''
      if (!token) return { ok: false, message: '令牌不能为空' }
      // 没有自营同步服务：端点必须由用户指定，绝不再回落到占位域名。
      let endpoint: string
      try {
        endpoint = normalizeSyncEndpoint(payload?.endpoint)
      } catch (error) {
        return { ok: false, message: errorMessage(error) }
      }
      const account = typeof payload?.account === 'string' ? payload.account.trim() : ''
      // 先落账号与端点，再存令牌：令牌存不下时状态仍是未登录，不会留下「已登录但没有端点」。
      await deps.account.write({ account, endpoint })
      await deps.credentials.set(token)
      return { ok: true, state: await readAccountState(deps) }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })

  register('sync.signOut', async () => {
    // 契约里这条频道也没有失败分支：只清本机令牌，返回清完之后的状态。
    // 云端已存的数据不动。
    await deps.credentials.clear().catch(() => {})
    await deps.account.clear().catch(() => {})
    return { ok: true, state: await readAccountState(deps) }
  })

  register('sync.preview', async () => {
    try {
      const context = await readSyncContext(deps)
      if (!context.ok) return context
      const response = await transport({ endpoint: context.target, token: context.token, bundle: context.safeBundle })
      if (!response.bundle) return { ok: false, message: response.message || '同步失败' }
      const diff = summarizeDiff(response.bundle, context.safeBundle)
      const token = `${Date.now()}-${++previewSequence}`
      previewCache.set(token, {
        bundle: response.bundle,
        diff,
        endpoint: context.target,
        localFingerprint: syncBundleFingerprint(context.safeBundle),
      })
      if (previewCache.size > 8) {
        const oldest = previewCache.keys().next().value
        if (oldest) previewCache.delete(oldest)
      }
      return { ok: true, preview: { updatedAt: response.bundle.updatedAt, diff, token } }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })

  /**
   * 应用一份已预览的云端包。令牌同步认领：并发同令牌 apply 只有一个
   * 能进写回，另一个直接拒绝，不双写。部分写回失败时把指纹更新为
   * 写回后的本地状态并保留令牌——否则重试会被自己的写回判成
   * 「预览后本地已变化」而删令牌，用户只能重新预览。
   */
  async function applyPreviewToken(token: string) {
    const entry = previewCache.get(token)
    if (!entry) return { ok: false as const, message: '预览已过期，请重新预览后再应用' }
    if (entry.claimed) return { ok: false as const, message: '这份预览正在应用中，请等待完成' }
    entry.claimed = true
    try {
      const context = await readSyncContext(deps)
      if (!context.ok) return context
      if (context.target !== entry.endpoint) return { ok: false as const, message: '同步端点已变化，请重新预览' }
      if (syncBundleFingerprint(context.safeBundle) !== entry.localFingerprint) {
        previewCache.delete(token)
        return { ok: false as const, message: '本地设置或规则在预览后已变化，请重新预览后再应用，避免旧云端包覆盖新改动' }
      }
      const result = await applyRemoteBundle(deps, entry.bundle, context.scope, context.safeBundle)
      if (result.ok) {
        previewCache.delete(token)
      } else {
        const after = await readSyncContext(deps).catch(() => null)
        if (after?.ok) entry.localFingerprint = syncBundleFingerprint(after.safeBundle)
      }
      return result
    } finally {
      entry.claimed = false
    }
  }

  register('sync.apply', async (_e, payload: { token?: string; apply?: boolean }) => {
    try {
      if (deps.isLibraryRestoring?.()) return { ok: false, message: '书库正在恢复，请稍后再试' }
      if (payload?.apply === false) return { ok: true, result: null }
      if (typeof payload?.token !== 'string') return { ok: false, message: '预览已过期，请重新预览后再应用' }
      return await applyPreviewToken(payload.token)
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })

  // 兼容旧调用方：未显式预览时直接走一次传输并应用，但不假装有差异预览。
  register('sync.run', async (_e, payload?: { token?: string }) => {
    try {
      if (payload?.token) return await applyPreviewToken(payload.token)
      const context = await readSyncContext(deps)
      if (!context.ok) return context
      const response = await transport({ endpoint: context.target, token: context.token, bundle: context.safeBundle })
      if (!response.bundle) return { ok: false, message: response.message || '同步失败' }
      return await applyRemoteBundle(deps, response.bundle, context.scope, context.safeBundle)
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  })
}

/** 清单正文可能是 JSON，也可能是一段 HTML 里的 JSON 片段；只认 JSON。 */
function parseJsonMaybe(text: string): unknown {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return null
    }
  }
  return null
}
