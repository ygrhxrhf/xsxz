import { protocol } from 'electron'
import { appCorsHeaders } from './protocolCors'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/**
 * 字体协议：`spbf-font://f/<file>` 与 `spbf-font://u/<file>`。
 *
 * 构建后页面是 file://，Worker 既不能 fetch 也不能用 FontFace 加载 file:// 字体，
 * 而书页纹理现在要在 Worker 里光栅化，必须让 Worker 能取到字体。
 * - host `f`：构建产物 `out/renderer/`（含 `assets/`）下的 `.woff2`，书页字体。
 * - host `u`：书库 `fonts/` 目录下的用户导入字体（ttf/otf/woff2），
 *   经 `library.pickReaderAsset` 复制进书库后按安全文件名读取，不暴露任意路径。
 */
const FONT_SCHEME = 'spbf-font'

const SAFE_FILE = /^[A-Za-z0-9._-]+\.woff2$/
const SAFE_USER_FONT = /^[A-Za-z0-9._-]+\.(ttf|otf|woff2)$/i

const FONT_MIME: Record<string, string> = {
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
}

/** 必须在 app ready 之前调用。 */
export function registerFontScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: FONT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ])
}

/** 用户导入字体的书库目录名；与 `library.pickReaderAsset` 的落点一致。 */
export const USER_FONT_DIR = 'fonts'

export function installFontProtocol(resolveUserFontDir: () => string): void {
  protocol.handle(FONT_SCHEME, async (request) => {
    const notFound = (): Response => new Response(null, { status: 404 })
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return notFound()
    }
    const file = decodeURIComponent(url.pathname.replace(/^\//, ''))
    // host `f`：构建产物里的书页字体（woff2 白名单）。
    if (url.hostname === 'f') {
      if (!SAFE_FILE.test(file)) return notFound()
      const roots = [join(__dirname, '../renderer'), join(__dirname, '../renderer/assets')]
      for (const root of roots) {
        try {
          const body = await readFile(join(root, file))
          return new Response(body as unknown as BodyInit, {
            headers: {
              'content-type': 'font/woff2',
              // 本地协议，允许 Worker 的 FontFace 与 fetch 读取；字体内容不变，可缓存。
              'cache-control': 'public, max-age=31536000, immutable',
              ...appCorsHeaders(request),
            },
          })
        } catch {
          // 换下一个根目录。
        }
      }
      return notFound()
    }
    // host `u`：用户导入的正文字体。
    if (url.hostname === 'u') {
      if (!SAFE_USER_FONT.test(file)) return notFound()
      const type = FONT_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
      try {
        const body = await readFile(join(resolveUserFontDir(), file))
        return new Response(body as unknown as BodyInit, {
          headers: {
            'content-type': type,
            ...appCorsHeaders(request),
          },
        })
      } catch {
        return notFound()
      }
    }
    return notFound()
  })
}
