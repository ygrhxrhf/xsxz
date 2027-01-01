import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appCorsHeaders, isAppOrigin } from './protocolCors'

function req(origin?: string): { headers: Headers } {
  return { headers: new Headers(origin ? { origin } : {}) }
}

describe('protocolCors：spbf-* 只放行应用自身 origin', () => {
  it('生产 file:// 与开发回环 origin 原样回显 ACAO', () => {
    expect(appCorsHeaders(req('file://'))).toEqual({
      'access-control-allow-origin': 'file://',
      vary: 'Origin',
    })
    expect(appCorsHeaders(req('http://127.0.0.1:5173'))['access-control-allow-origin']).toBe('http://127.0.0.1:5173')
    expect(isAppOrigin('http://localhost:5173')).toBe(true)
    expect(isAppOrigin('http://[::1]:5173')).toBe(true)
  })

  it('远程 origin、opaque origin、无 Origin 都不发 ACAO', () => {
    for (const origin of ['https://evil.example.com', 'http://127.0.0.1.evil.com', 'null', undefined]) {
      expect(appCorsHeaders(req(origin))).toEqual({})
      expect(isAppOrigin(origin)).toBe(false)
    }
  })

  it('四个 spbf-* 协议都不再发 ACAO:*，统一走 appCorsHeaders', () => {
    for (const name of ['atlasProtocol', 'fontProtocol', 'imageProtocol', 'mapProtocol']) {
      const source = readFileSync(join(import.meta.dirname, `${name}.ts`), 'utf-8')
      expect(source).not.toContain("'access-control-allow-origin': '*'")
      expect(source).toContain('appCorsHeaders(request)')
    }
  })
})
