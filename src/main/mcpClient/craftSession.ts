/**
 * Crafty 的 MCP 会话：懒连接、tools/list 缓存、tools/call、断开。
 * 传输是 MCP 的 Streamable HTTP 无状态子集（`POST /api/mcp` 一次一条 JSON-RPC，直接回 JSON），
 * 鉴权是自证令牌的 `Authorization: Bearer`，与推送笔记共用同一枚。
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { StreamableHTTPClientTransport as StreamableHTTPClientTransportType } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { lazyRequire } from '../lazyRequire'
import { sessionFetch } from '../sessionFetch'

/**
 * MCP SDK 首次 require 实测 3120ms，只在真的连 Crafty / ima 时才需要：
 * 开机、看书、书库都用不到，所以推迟到第一次建立连接时再加载。
 */
const mcpSdk = () => ({
  Client: lazyRequire<typeof import('@modelcontextprotocol/sdk/client/index.js')>('@modelcontextprotocol/sdk/client/index.js').Client,
  StreamableHTTPClientTransport:
    lazyRequire<typeof import('@modelcontextprotocol/sdk/client/streamableHttp.js')>('@modelcontextprotocol/sdk/client/streamableHttp.js').StreamableHTTPClientTransport,
})
import {
  McpClientError,
  type McpCallResult,
  type McpToolDescriptor,
} from './types'
import { CRAFTY_READ_TOOLS } from './types'

export interface CraftSessionOptions {
  /** `<站点>/api/mcp`；站点与令牌都来自「推送到 Crafty」那一份配置。 */
  serverUrl: string
  /** Crafty 的写入令牌（该路由不校验档位，写令牌同样能读）。 */
  token: string
}

export interface CraftSession {
  /** 已缓存则直接返回；未连接时先懒连接。只返回白名单内的只读工具。 */
  listTools(): Promise<McpToolDescriptor[]>
  /** 调一个已通过白名单的工具；未命中白名单直接抛 tool_not_readonly。 */
  callTool(toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult>
  disconnect(): Promise<void>
}

/** 归一化：非 [a-zA-Z0-9_] 一律换成 _，避免暴露名里有非法字符。 */
function normalizeToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_]/g, '_')
}

function toDescriptor(serverName: string, tool: { title?: string; description?: string; inputSchema?: unknown }): McpToolDescriptor {
  const readOnly = CRAFTY_READ_TOOLS.has(serverName)
  return {
    serverName,
    toolName: `craft__${normalizeToolName(serverName)}`,
    title: tool.title ?? '',
    description: tool.description ?? '',
    inputSchema: tool.inputSchema ?? {},
    readOnly,
  }
}

export function createCraftSession(options: CraftSessionOptions): CraftSession {
  let client: Client | null = null
  let transport: StreamableHTTPClientTransportType | null = null
  let toolCache: McpToolDescriptor[] | null = null
  let connecting: Promise<Client> | null = null

  async function ensureConnected(): Promise<Client> {
    if (client) return client
    if (!connecting) {
      connecting = (async (): Promise<Client> => {
        const sdk = mcpSdk()
        const t = new sdk.StreamableHTTPClientTransport(new URL(options.serverUrl), {
          requestInit: { headers: { authorization: `Bearer ${options.token}` } },
          // 无状态子集没有服务端主动推送：SDK 建连后会再开一条 GET SSE 流，
          // Crafty 的 GET 是给人看的说明页（200 JSON），照收会被当成坏掉的 SSE。
          // 规范允许服务端不提供该流（405），这里在客户端直接回掉，省一次请求。
          fetch: (input, init) =>
            init?.method === 'GET' ? Promise.resolve(new Response(null, { status: 405 })) : sessionFetch(input, init),
        })
        const c = new sdk.Client({ name: 'spbf-craft', version: '0.1.0' })
        try {
          await c.connect(t)
          transport = t
          client = c
          return c
        } catch (error) {
          await c.close().catch(() => {})
          throw new McpClientError(
            'network',
            `无法连接 Crafty：${error instanceof Error ? error.message.split('\n')[0]?.slice(0, 120) : String(error).slice(0, 120)}`,
          )
        }
      })()
    }
    try {
      return await connecting
    } finally {
      connecting = null
    }
  }

  return {
    async listTools(): Promise<McpToolDescriptor[]> {
      if (toolCache) return toolCache
      const c = await ensureConnected()
      try {
        const listed = await c.listTools()
        const tools = (listed.tools ?? [])
          .map((tool) => toDescriptor(tool.name, tool))
          .filter((tool) => tool.readOnly)
        toolCache = tools
        return tools
      } catch (error) {
        if (error instanceof McpClientError) throw error
        throw new McpClientError(
          'network',
          `拉取 Crafty 工具列表失败：${error instanceof Error ? error.message.split('\n')[0]?.slice(0, 120) : String(error).slice(0, 120)}`,
        )
      }
    },

    async callTool(toolName, args, signal) {
      const tools = await this.listTools()
      const descriptor = tools.find((tool) => tool.toolName === toolName)
      if (!descriptor) throw new McpClientError('tool_not_readonly', '该工具不在只读白名单内，模型不可调用。')
      const c = await ensureConnected()
      try {
        const result = await c.callTool(
          { name: descriptor.serverName, arguments: args },
          undefined,
          signal ? { signal } : undefined,
        )
        const blocks = Array.isArray(result.content) ? result.content : []
        return {
          content: blocks
            .filter((block): block is { type: 'text'; text: string } => block.type === 'text' && typeof block.text === 'string')
            .map((block) => ({ type: block.type, text: block.text })),
          isError: result.isError === true,
        }
      } catch (error) {
        if (error instanceof McpClientError) throw error
        throw new McpClientError(
          'network',
          `调用 Crafty 工具失败：${error instanceof Error ? error.message.split('\n')[0]?.slice(0, 120) : String(error).slice(0, 120)}`,
        )
      }
    },

    async disconnect() {
      const c = client
      client = null
      transport = null
      toolCache = null
      if (c) await c.close().catch(() => {})
    },
  }
}
