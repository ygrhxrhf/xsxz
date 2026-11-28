/**
 * MCP 客户端层：把外部 MCP 服务器（当前 Craft）的只读工具接入阅读 Agent。
 *
 * 与 src/main/agentBridge.ts 方向相反：那套是「MCP 服务端」（供 Claude Desktop 调 spbf），
 * 这里是「MCP 客户端」（把 Craft 的只读检索工具交给 pi agent）。两者命名上严格隔离。
 */

/** 服务端原始工具（tools/list 返回项）归一化后本层要用的形状。 */
export interface McpToolDescriptor {
  /** 服务端原始工具名，如 craft_read。 */
  serverName: string
  /** 暴露给模型的工具名：provider.toolPrefix + serverName 归一化（非 [a-zA-Z0-9_] 换 _）。 */
  toolName: string
  title: string
  description: string
  /** 服务端原始 inputSchema，原样保留；适配时再断言成 TSchema。 */
  inputSchema: unknown
  readOnly: boolean
}

/** tools/call 的结果（只留本层要用的字段）。 */
export interface McpCallResult {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
}

/** 外部来源引用。刻意不复用 AiCitation（后者是纯书籍坐标类型，没有 url）。 */
export interface ExternalSource {
  /** 稳定 id：`craft:<文档或块 id>`；同一轮内去重靠它。 */
  id: string
  providerName: string
  /** 页面/文档标题；标题缺失时用 id 兜底。 */
  title: string
  /** 可点击链接；服务端没给就只有标题。 */
  url?: string
  /** 命中的片段，截断到 300 字符。 */
  excerpt: string
}

export type McpErrorCode =
  | 'not_configured'
  | 'not_connected'
  | 'network'
  | 'unauthorized'
  | 'tool_not_readonly'
  | 'tool_call_failed'

export class McpClientError extends Error {
  constructor(
    readonly code: McpErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'McpClientError'
  }
}

/**
 * Crafty `POST /api/mcp` 暴露的三枚工具，全部只读（`src/app/api/mcp/route.ts` 的 TOOLS）。
 * 写笔记走 `/api/v1/import/markdown`，不在这条链上，所以这里没有破坏性工具可放行。
 */
export const CRAFTY_READ_TOOLS: ReadonlySet<string> = new Set([
  'documents_list',
  'documents_search',
  'document_read',
])

/**
 * Crafty 的 MCP 地址：`<站点>/api/mcp`，与推送笔记共用同一个站点与同一枚令牌。
 *
 * 协议放 http：本机自建的 Crafty 常是 `http://localhost:3000`，强求 https 等于让本地用户没法用。
 * 拒绝带 userinfo 的 URL（凭据会藏进 URL 并进日志），路径必须落在 `/api/mcp`。
 */
export function isCraftyMcpUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const url = new URL(value.trim())
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      /\/api\/mcp$/.test(url.pathname)
    )
  } catch {
    return false
  }
}
