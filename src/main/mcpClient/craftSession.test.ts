import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import { createCraftSession } from './craftSession'
import { extractSourcesFromText } from './agentTools'
import { CRAFTY_READ_TOOLS, isCraftyMcpUrl } from './types'

/**
 * 复刻 Crafty `src/app/api/mcp/route.ts` 的线形状：POST 一条 JSON-RPC、直接回 JSON、
 * 不发 SSE、不带 session。这里不用真机，验的是「pin 住的 MCP SDK 能不能说这种话」。
 */
interface StubOptions {
  token?: string
}

interface Stub {
  url: string
  requests: Array<{ method?: string; authorization?: string }>
  close(): Promise<void>
}

const CRAFTY_TOOLS = [
  {
    name: 'documents_list',
    description: '列出本空间的文档（按更新时间倒序），返回 id、标题、更新时间与是否日记。',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'documents_search',
    description: '在文档标题与正文里搜索，返回命中的文档。',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
  },
  {
    name: 'document_read',
    description: '读取一篇文档的正文（纯文本）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    // Crafty 目前没有写入类工具；这一枚只用来证明白名单会挡住将来多出来的破坏性工具。
    name: 'insert_text',
    description: '往文档里插字（本 stub 里不会被放行）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } } },
  },
]

const DOCS = [
  { id: 'doc_1', title: '《长夜行》读书笔记', excerpt: '铜锁在第一幕出现两次。', updatedAt: '2026-11-27T10:00:00.000Z' },
  { id: 'doc_2', title: '人物小传', excerpt: '沈砚：县衙书吏。', updatedAt: '2026-11-26T10:00:00.000Z' },
]

async function startStub(options: StubOptions = {}): Promise<Stub> {
  const requests: Stub['requests'] = []

  function send(res: import('node:http').ServerResponse, body: unknown, status = 200): void {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk as Buffer))
    const authorization = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
    requests.push({ method: req.method, authorization })

    // 真实路由的 GET 是给人看的说明页（200 JSON），不是 SSE。
    if (req.method === 'GET') return send(res, { name: 'Crafty Documents MCP', transport: 'streamable-http (stateless)' })

    if (options.token && authorization !== `Bearer ${options.token}`) {
      return send(res, { jsonrpc: '2.0', id: null, error: { code: -32001, message: '令牌无效。' } }, 401)
    }

    const message = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
      id?: unknown
      method?: string
      params?: Record<string, unknown>
    }
    const { id, method, params } = message
    const result = (value: unknown) => send(res, { jsonrpc: '2.0', id, result: value })

    if (method === 'initialize') {
      return result({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Crafty Documents', version: '1.0.0' } })
    }
    if (method === 'notifications/initialized' || method === 'ping') return result({})
    if (method === 'tools/list') return result({ tools: CRAFTY_TOOLS })
    if (method === 'tools/call') {
      const name = String(params?.name ?? '')
      const args = (params?.arguments ?? {}) as Record<string, unknown>
      if (name === 'documents_search') {
        const needle = String(args.query ?? '').toLowerCase()
        const hits = DOCS.filter((doc) => `${doc.title}${doc.excerpt}`.toLowerCase().includes(needle))
        return result({ content: [{ type: 'text', text: JSON.stringify(hits, null, 2) }] })
      }
      if (name === 'document_read') {
        const doc = DOCS.find((row) => row.id === String(args.id ?? ''))
        if (!doc) return send(res, { jsonrpc: '2.0', id, error: { code: -32004, message: '文档不存在' } })
        return result({ content: [{ type: 'text', text: JSON.stringify({ ...doc, text: doc.excerpt + '\n正文第二段。' }, null, 2) }] })
      }
      if (name === 'documents_list') {
        return result({ content: [{ type: 'text', text: JSON.stringify(DOCS, null, 2) }] })
      }
      return send(res, { jsonrpc: '2.0', id, error: { code: -32601, message: `未知工具：${name}` } })
    }
    return send(res, { jsonrpc: '2.0', id, error: { code: -32601, message: `未知方法：${String(method)}` } })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/api/mcp`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

let stub: Stub | null = null

afterEach(async () => {
  await stub?.close()
  stub = null
})

describe('Crafty /api/mcp 的无状态子集', () => {
  it('initialize → tools/list → tools/call 三跳都能走通，且白名单只放只读三枚', async () => {
    stub = await startStub({ token: 'tok_1' })
    const session = createCraftSession({ serverUrl: stub.url, token: 'tok_1' })
    try {
      const tools = await session.listTools()
      expect(tools.map((tool) => tool.toolName).sort()).toEqual([
        'craft__document_read',
        'craft__documents_list',
        'craft__documents_search',
      ])
      expect(tools.every((tool) => tool.readOnly)).toBe(true)
      expect(tools.every((tool) => CRAFTY_READ_TOOLS.has(tool.serverName))).toBe(true)

      const searched = await session.callTool('craft__documents_search', { query: '铜锁' })
      expect(searched.isError).toBe(false)
      expect(searched.content[0]?.text).toContain('《长夜行》读书笔记')

      // 令牌跟着每个 POST 走：读笔记与推笔记同一枚凭据。
      expect(stub.requests.filter((row) => row.method === 'POST').every((row) => row.authorization === 'Bearer tok_1')).toBe(true)
    } finally {
      await session.disconnect()
    }
  })

  it('白名单外的工具调不动', async () => {
    stub = await startStub({ token: 'tok_1' })
    const session = createCraftSession({ serverUrl: stub.url, token: 'tok_1' })
    try {
      await session.listTools()
      await expect(session.callTool('craft__insert_text', { id: 'doc_1', text: 'x' })).rejects.toThrow('只读白名单')
    } finally {
      await session.disconnect()
    }
  })

  it('令牌不对时给出能照着做的中文，不泄露令牌', async () => {
    stub = await startStub({ token: 'tok_right' })
    const session = createCraftSession({ serverUrl: stub.url, token: 'tok_wrong' })
    try {
      await expect(session.listTools()).rejects.toThrow(/Crafty/)
      await expect(session.listTools()).rejects.not.toThrow(/tok_wrong/)
    } finally {
      await session.disconnect()
    }
  })
})

describe('结果里抽外部引用', () => {
  it('Crafty 的 JSON 列表按 id/标题/片段抽', () => {
    const sources = extractSourcesFromText(JSON.stringify(DOCS))
    expect(sources).toHaveLength(2)
    expect(sources[0]).toMatchObject({ id: 'crafty:doc_1', title: '《长夜行》读书笔记', providerName: 'Crafty' })
    expect(sources[0].excerpt).toContain('铜锁')
  })

  it('单篇对象也能抽，正文压成一段', () => {
    const sources = extractSourcesFromText(
      JSON.stringify({ id: 'doc_9', title: '人物小传', text: '沈砚\n\n县衙书吏。' }),
    )
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({ id: 'crafty:doc_9', title: '人物小传' })
    expect(sources[0].excerpt).toBe('沈砚 县衙书吏。')
  })

  it('非 JSON 的纯文本回退到行启发式，没有 id 时用标题兜底', () => {
    const sources = extractSourcesFromText('## 《长夜行》读书笔记\n第二行无关内容')
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({ id: 'crafty:长夜行', title: '长夜行', providerName: 'Crafty' })
  })
})

describe('地址校验', () => {
  it('认 Crafty 的 http/https /api/mcp，拒根路径、别的路径与带账号密码的 URL', () => {
    expect(isCraftyMcpUrl('http://localhost:3000/api/mcp')).toBe(true)
    expect(isCraftyMcpUrl('https://craft.example.com/api/mcp')).toBe(true)
    expect(isCraftyMcpUrl('https://craft.example.com')).toBe(false)
    expect(isCraftyMcpUrl('https://mcp.craft.do/links/abc/mcp')).toBe(false)
    expect(isCraftyMcpUrl('https://u:p@craft.example.com/api/mcp')).toBe(false)
    expect(isCraftyMcpUrl('')).toBe(false)
  })
})
