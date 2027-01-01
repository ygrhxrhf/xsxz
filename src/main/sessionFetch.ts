import { isLoopbackHost } from '../shared/plainHttpEndpoint'

/**
 * 主进程外部请求的统一出口：走 Electron `net.fetch`（defaultSession 的代理栈）。
 *
 * 主进程的 Node `fetch` 不认 Chromium 的代理设置：应用里配了订阅或手填代理，
 * 浏览与下载能走，AI/同步/Craft/ima/MCP/地图/内核下载却直连失败或绕过代理。
 * 这里在真实 Electron 进程改用 `net.fetch`，单测环境没有 Electron 时退回全局
 * fetch（测试注入的 mock 不受影响）。流式响应原样透传，不缓冲 body。
 *
 * 明文 HTTP 端点携带凭据时警告一次（按 origin 去重）：只报 origin，不回显
 * token/Authorization 的值。回环地址（本机网关）不警告——凭据不出本机。
 */

// 凭据类名字：api-key 的各种拼法（api_key/apikey/x-api-key/ima-openapi-apikey）、
// auth 系（authorization/x-auth-token/auth）、token/secret/password/cookie 等。
const CREDENTIAL_NAME =
  /(auth|token|api[-_]?key|apikey|secret|passw|credential|cookie|private[-_]?key|access[-_]?key|session[-_]?key|bearer|signature)/i
const CREDENTIAL_QUERY =
  /^(access_token|refresh_token|id_token|token|api[-_]?key|apikey|key|secret|client_secret|password|passwd|auth|authorization|session|sessionid|jwt|bearer|sig|signature|credential)$/i

/** 路径/查询值里的长 token：JWT、32+ 位十六进制、字母数字混合长串。 */
function looksLikeLongToken(value: string): boolean {
  const v = decodeURIComponent(value)
  if (/^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(v)) return true
  if (/^[0-9a-fA-F]{32,}$/.test(v)) return true
  return v.length >= 32 && /^[A-Za-z0-9_-]+$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v)
}

function headerNames(headers: HeadersInit | undefined): string[] {
  if (!headers) return []
  if (headers instanceof Headers) return [...headers.keys()]
  if (Array.isArray(headers)) return headers.map(([name]) => name)
  return Object.keys(headers)
}

/**
 * 明文 HTTP + 凭据的警告文案；不需要警告时返回 null。
 * 凭据判定：Authorization/Cookie 及含 token/api-key 的请求头，或 URL 查询串里
 * 的 token/key 类参数，或 URL 内嵌密码。文案只带 origin，绝不带凭据值。
 */
export function plainHttpCredentialWarning(input: RequestInfo | URL, init?: RequestInit): string | null {
  const urlText = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  let url: URL
  try {
    url = new URL(urlText)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || isLoopbackHost(url.hostname)) return null

  const names = [
    ...headerNames(init?.headers),
    ...(typeof input === 'object' && !(input instanceof URL) ? [...input.headers.keys()] : []),
  ]
  const hasCredentialHeader = names.some((name) => CREDENTIAL_NAME.test(name.trim()))
  const hasCredentialQuery = [...url.searchParams.entries()].some(
    ([name, value]) => CREDENTIAL_QUERY.test(name) || CREDENTIAL_NAME.test(name) || looksLikeLongToken(value),
  )
  const hasPathToken = url.pathname.split('/').some((segment) => segment && looksLikeLongToken(segment))
  if (!hasCredentialHeader && !hasCredentialQuery && !hasPathToken && !url.password) return null
  return `[spbf] 警告：明文 HTTP 端点 ${url.origin} 的请求携带凭据，凭据可能被窃听，请改用 HTTPS`
}

const warnedOrigins = new Set<string>()

/** 仅测试用：清掉警告去重记录。 */
export function resetPlainHttpWarningsForTests(): void {
  warnedOrigins.clear()
}

function warnPlainHttpCredential(input: RequestInfo | URL, init?: RequestInit): void {
  const warning = plainHttpCredentialWarning(input, init)
  if (!warning || warnedOrigins.has(warning)) return
  warnedOrigins.add(warning)
  console.warn(warning)
}

export async function sessionFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  warnPlainHttpCredential(input, init)
  if (process.versions.electron) {
    const { net } = await import('electron')
    return net.fetch(input as string, init)
  }
  return fetch(input, init)
}
