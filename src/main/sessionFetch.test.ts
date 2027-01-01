import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { plainHttpCredentialWarning, resetPlainHttpWarningsForTests, sessionFetch } from './sessionFetch'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetPlainHttpWarningsForTests()
})

describe('plainHttpCredentialWarning（明文 HTTP 带凭据警告）', () => {
  it('http + Authorization 头警告，且不回显凭据值', () => {
    const warning = plainHttpCredentialWarning('http://api.example.com/v1/chat', {
      headers: { Authorization: 'Bearer secret-value' },
    })
    expect(warning).toContain('http://api.example.com')
    expect(warning).not.toContain('secret-value')
  })

  it('http + 查询串 token / 内嵌密码警告', () => {
    expect(plainHttpCredentialWarning('http://sub.example.com/feed?token=abc')).toContain('http://sub.example.com')
    expect(plainHttpCredentialWarning('http://user:pass@sync.example.com/v1')).toContain('http://sync.example.com')
  })

  it('api-key 变体/auth 头、路径长 token、查询长 token 也警告', () => {
    for (const name of ['X-Api-Key', 'api_key', 'ApiKey', 'x-auth', 'Auth', 'X-Session-Key']) {
      expect(plainHttpCredentialWarning('http://api.example.com/v1', { headers: { [name]: 'x' } }), name).toContain(
        'http://api.example.com',
      )
    }
    expect(
      plainHttpCredentialWarning('http://api.example.com/hook/0123456789abcdef0123456789abcdef01234567'),
    ).toContain('http://api.example.com')
    expect(plainHttpCredentialWarning('http://api.example.com/v1?t=Ab3dEf6hIjKlMnOpQrStUvWxYz0123456789')).toContain(
      'http://api.example.com',
    )
    expect(plainHttpCredentialWarning('http://api.example.com/v1?client_secret=x')).toContain('http://api.example.com')
    // 普通长 slug（无数字混合）不误报
    expect(plainHttpCredentialWarning('http://api.example.com/some-very-long-article-slug-name-here')).toBeNull()
  })

  it('https、回环、无凭据的 http 不警告', () => {
    expect(
      plainHttpCredentialWarning('https://api.example.com/v1', {
        headers: { Authorization: 'Bearer x' },
      }),
    ).toBeNull()
    expect(
      plainHttpCredentialWarning('http://127.0.0.1:3425/v1/models', {
        headers: { Authorization: 'Bearer x' },
      }),
    ).toBeNull()
    expect(
      plainHttpCredentialWarning('http://localhost:8080/v1', {
        headers: { 'x-api-key': 'x' },
      }),
    ).toBeNull()
    expect(plainHttpCredentialWarning('http://api.example.com/public')).toBeNull()
    expect(plainHttpCredentialWarning('not a url')).toBeNull()
  })

  it('Headers 对象与 Request 对象的凭据头也认', () => {
    expect(
      plainHttpCredentialWarning('http://api.example.com/v1', {
        headers: new Headers({ 'ima-openapi-apikey': 'x' }),
      }),
    ).toContain('http://api.example.com')
    const request = new Request('http://api.example.com/v1', {
      headers: { authorization: 'Bearer x' },
    })
    expect(plainHttpCredentialWarning(request)).toContain('http://api.example.com')
  })
})

describe('sessionFetch（统一走 session 代理）', () => {
  it('单测环境没有 Electron 时退回全局 fetch，流式响应原样透传', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('chunk'))
        controller.close()
      },
    })
    const response = new Response(stream, { status: 200 })
    const fetchMock = vi.fn(async () => response)
    vi.stubGlobal('fetch', fetchMock)
    const result = await sessionFetch('https://example.com/v1/chat', { method: 'POST' })
    expect(result).toBe(response)
    expect(await result.text()).toBe('chunk')
    expect(fetchMock).toHaveBeenCalledWith('https://example.com/v1/chat', { method: 'POST' })
  })

  it('明文 HTTP 带凭据只警告一次（按 origin 去重）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('ok')),
    )
    const init = { headers: { Authorization: 'Bearer x' } }
    await sessionFetch('http://api.example.com/a', init)
    await sessionFetch('http://api.example.com/b', init)
    await sessionFetch('http://other.example.com/a', init)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('Bearer')
  })
})

describe('外部请求统一出口契约', () => {
  it('主进程源码不再裸用全局 fetch（页面内注入脚本与统一出口本身除外）', () => {
    const root = join(__dirname)
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          walk(path)
          continue
        }
        if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
        if (name === 'sessionFetch.ts') continue
        // 剥注释再扫：注释里提到 fetch( 不算出口。
        const source = readFileSync(path, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/^\s*\/\/.*$/gm, '')
        // 裸 fetch 调用 / 默认参数 = fetch / ?? fetch / globalThis.fetch。
        // chapterApi/download/ocrText 里的是注入隐藏视图的页面脚本字符串，
        // 走浏览会话（含代理与登录态），不是主进程出口，单独放行并在下面钉住。
        if (/(?<![\w.])fetch\s*\(|=\s*fetch\b|\?\?\s*fetch\b|globalThis\.fetch/.test(source)) {
          offenders.push(path.slice(root.length + 1))
        }
      }
    }
    walk(root)
    expect(offenders.sort()).toEqual(['chapterApi.ts', 'download.ts', 'ocrText.ts'])
  })
})
