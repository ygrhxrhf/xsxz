/**
 * 明文 HTTP 远程端点判定：设置页保存时提示、主进程请求警告共用口径。
 * 回环地址（本机网关）不算——凭据不出本机。
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  )
}

/** 是否为非回环的明文 http:// 端点（带凭据请求会被窃听）。 */
export function isPlainHttpRemoteEndpoint(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' && !isLoopbackHost(url.hostname)
  } catch {
    return false
  }
}

export const PLAIN_HTTP_ENDPOINT_WARNING = '注意：端点是明文 HTTP，API Key / 凭据在传输中可能被窃听，建议改用 HTTPS'
