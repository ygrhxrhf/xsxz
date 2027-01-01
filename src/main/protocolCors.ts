/**
 * spbf-* 本地协议的 CORS 收紧：只放行应用自身 origin，不再发 ACAO:*。
 *
 * 应用自身 origin 只有两种：生产构建的 file:// 页面（Origin: file://，
 * Electron 实测图片匿名加载/FontFace 都带这个值），以及开发态 Vite 的
 * 回环地址 http://127.0.0.1:<port> / localhost / [::1]。
 * 其它 origin（远程站点、sandbox opaque origin 的 'null'）一律不发
 * ACAO 头，浏览器按 CORS 拒绝其跨源读取（画布污染/字体/图片匿名加载）。
 *
 * 边界：Electron 自定义协议的 fetch 不带 Origin 头、ACAO 对其不生效，
 * 真正的访问控制仍是各协议 handler 的路径白名单 + 协议只注册在默认
 * session（浏览分区 persist:novel 没有这些协议，远程站点够不着）。
 */

const LOOPBACK_ORIGIN = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/

/** Origin 是否应用自身 origin（生产 file:// 或开发回环）。 */
export function isAppOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false
  return origin === 'file://' || LOOPBACK_ORIGIN.test(origin)
}

/**
 * 按请求 Origin 生成 CORS 头：自身 origin 原样回显（带 Vary: Origin），
 * 其它情况不发 ACAO（空对象）。
 */
export function appCorsHeaders(request: { headers: Headers }): Record<string, string> {
  const origin = request.headers.get('origin')
  if (!isAppOrigin(origin)) return {}
  return { 'access-control-allow-origin': origin as string, vary: 'Origin' }
}
