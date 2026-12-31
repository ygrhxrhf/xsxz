import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/spbf-sync-test' },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => ({ shouldReEncrypt: false, result: value.toString() }),
  },
}))

import { createSyncTransport, registerRuleMarketIpc, type RuleMarketIpcDeps } from './ruleMarketIpc'
import { buildSyncBundle } from './syncCloud'

function setup(localSettings: { current: Record<string, unknown> }) {
  const applied: unknown[] = []
  const remote = buildSyncBundle({ reader: { fontSize: 18 } }, [])
  const deps: RuleMarketIpcDeps = {
    listLocalRules: async () => [],
    applyLocalRule: async (rule) => rule,
    listSubscriptions: async () => [],
    saveSubscription: async () => {},
    removeSubscription: async () => {},
    fetchText: async () => '',
    readSettings: async () => localSettings.current,
    applyRemoteSettings: async (settings) => {
      applied.push(settings)
    },
    credentials: { get: async () => 'token', set: async () => {}, clear: async () => {} },
    account: {
      read: async () => ({ account: 'a', endpoint: 'https://sync.example' }),
      write: async () => {},
      clear: async () => {},
    },
    transport: async () => ({ bundle: remote, message: '' }),
  }
  const handlers = new Map<string, (...args: never[]) => Promise<never>>()
  registerRuleMarketIpc((channel, fn) => handlers.set(channel, fn as never), deps)
  return { handlers, applied }
}

describe('sync 预览后本地快照比对', () => {
  it('本地未变时正常应用；预览后本地改动则拒绝并要求重新预览', async () => {
    const local = { current: { reader: { fontSize: 16 } } as Record<string, unknown> }
    const { handlers, applied } = setup(local)
    const preview = handlers.get('sync.preview')!
    const apply = handlers.get('sync.apply')!

    const first = (await preview()) as { ok: boolean; preview?: { token: string } }
    expect(first.ok).toBe(true)
    // 预览后用户在设置页改了字号：旧云端包不许覆盖新改动
    local.current = { reader: { fontSize: 20 } }
    const rejected = (await apply(null as never, { token: first.preview!.token } as never)) as {
      ok: boolean
      message?: string
    }
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('重新预览')
    expect(applied).toEqual([])

    // 重新预览后本地未再变，正常应用
    const second = (await preview()) as { ok: boolean; preview?: { token: string } }
    const done = (await apply(null as never, { token: second.preview!.token } as never)) as { ok: boolean }
    expect(done.ok).toBe(true)
    expect(applied).toHaveLength(1)
  })
})

describe('createSyncTransport 超时与响应上限', () => {
  const bundle = buildSyncBundle({}, [])

  it('端点无响应时超时返回中文提示', async () => {
    const hangingFetch = ((_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })) as unknown as typeof fetch
    const transport = createSyncTransport(hangingFetch, 20, 1024)
    const result = await transport({ endpoint: 'https://sync.example', token: 't', bundle })
    expect(result.bundle).toBeNull()
    expect(result.message).toContain('超时')
  })

  it('响应体超过上限拒绝接收', async () => {
    const bigFetch = (async () =>
      new Response(JSON.stringify({ bundle, pad: 'x'.repeat(5000) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch
    const transport = createSyncTransport(bigFetch, 1000, 1024)
    const result = await transport({ endpoint: 'https://sync.example', token: 't', bundle })
    expect(result.bundle).toBeNull()
    expect(result.message).toContain('过大')
  })

  it('响应头快但 body 挂住同样超时', async () => {
    const hangingBodyFetch = (async (_url: string, init: { signal: AbortSignal }) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"bundle":'))
          init.signal.addEventListener('abort', () => controller.error(new Error('aborted')))
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const transport = createSyncTransport(hangingBodyFetch, 20, 1024 * 1024)
    const result = await transport({ endpoint: 'https://sync.example', token: 't', bundle })
    expect(result.bundle).toBeNull()
    expect(result.message).toContain('超时')
  })

  it('正常响应解析同步包', async () => {
    const okFetch = (async () =>
      new Response(JSON.stringify({ bundle }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch
    const transport = createSyncTransport(okFetch, 1000, 1024 * 1024)
    const result = await transport({ endpoint: 'https://sync.example', token: 't', bundle })
    expect(result.bundle).not.toBeNull()
  })
})

describe('sync 部分写回失败重试与令牌认领', () => {
  function setupPartial() {
    const local = { current: { reader: { fontSize: 16 } } as Record<string, unknown> }
    const remote = buildSyncBundle({ reader: { fontSize: 18 } }, [{ host: 'novel.example', enabled: true } as never])
    let ruleAttempts = 0
    const deps: RuleMarketIpcDeps = {
      listLocalRules: async () => [],
      applyLocalRule: async (rule) => {
        ruleAttempts++
        if (ruleAttempts === 1) throw new Error('规则写不进去')
        return rule
      },
      listSubscriptions: async () => [],
      saveSubscription: async () => {},
      removeSubscription: async () => {},
      fetchText: async () => '',
      readSettings: async () => local.current,
      applyRemoteSettings: async (settings) => {
        local.current = { ...local.current, ...(settings as Record<string, unknown>) }
      },
      credentials: { get: async () => 'token', set: async () => {}, clear: async () => {} },
      account: {
        read: async () => ({ account: 'a', endpoint: 'https://sync.example' }),
        write: async () => {},
        clear: async () => {},
      },
      transport: async () => ({ bundle: remote, message: '' }),
    }
    const handlers = new Map<string, (...args: never[]) => Promise<never>>()
    registerRuleMarketIpc((channel, fn) => handlers.set(channel, fn as never), deps)
    return { handlers, local }
  }

  it('部分失败保留令牌且指纹更新为写回后状态，同令牌可重试成功', async () => {
    const { handlers } = setupPartial()
    const preview = handlers.get('sync.preview')!
    const apply = handlers.get('sync.apply')!
    const first = (await preview()) as { preview?: { token: string } }
    const token = first.preview!.token
    const failed = (await apply(null as never, { token } as never)) as { ok: boolean; message?: string }
    expect(failed.ok).toBe(false)
    // 设置已写回（本地指纹已变），重试不许被判成「预览后本地已变化」。
    const retried = (await apply(null as never, { token } as never)) as { ok: boolean; message?: string }
    expect(retried.ok).toBe(true)
  })

  it('同令牌并发 apply 只认领一个', async () => {
    const local = { current: { reader: { fontSize: 16 } } as Record<string, unknown> }
    const { handlers, applied } = setup(local)
    const preview = handlers.get('sync.preview')!
    const apply = handlers.get('sync.apply')!
    const first = (await preview()) as { preview?: { token: string } }
    const token = first.preview!.token
    const [a, b] = await Promise.all([
      apply(null as never, { token } as never) as Promise<{ ok: boolean; message?: string }>,
      apply(null as never, { token } as never) as Promise<{ ok: boolean; message?: string }>,
    ])
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1)
    expect(applied).toHaveLength(1)
  })
})
