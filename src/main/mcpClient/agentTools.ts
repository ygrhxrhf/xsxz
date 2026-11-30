/**
 * MCP 工具 → pi AgentTool 适配：把 craft__ 前缀工具变成模型可调的工具。
 * 参数 schema 用 Type.Unsafe 原样透传（Crafty 的三个工具都只有扁平的字符串/数字参数，没有嵌套 anyOf）。
 */
import type { AgentTool } from '@mariozechner/pi-agent-core'
import type { ExternalSource } from '../../shared/types'
import type { McpToolDescriptor } from './types'
import type { CraftSession } from './craftSession'

export interface AgentToolContext {
  /** 工具调用开始/结束回报，接 ai.stage 的 detail 行。 */
  onToolEvent?: (event: { phase: 'start' | 'end'; toolName: string; label: string; isError?: boolean }) => void
  /** 抽到的外部引用，按轮次累积。 */
  onSources?: (sources: ExternalSource[]) => void
}

/** Crafty 三个工具的结果行（列表项与单篇都在这个形状里取字段）。 */
interface CraftyDocRow {
  id?: unknown
  title?: unknown
  text?: unknown
  excerpt?: unknown
}

function sourceFromRow(row: CraftyDocRow): ExternalSource | null {
  const id = typeof row.id === 'string' ? row.id.trim() : ''
  // 没有 id 的行不能做引用：去重与回链都靠它。
  if (!id) return null
  const title = (typeof row.title === 'string' && row.title.trim() ? row.title.trim() : 'Crafty 文档').slice(0, 80)
  const body = typeof row.excerpt === 'string' ? row.excerpt : typeof row.text === 'string' ? row.text : ''
  return {
    id: `crafty:${id}`,
    providerName: 'Crafty',
    title,
    excerpt: body.replace(/\s+/g, ' ').trim().slice(0, 300),
  }
}

function dedupe(sources: ExternalSource[]): ExternalSource[] {
  const seen = new Set<string>()
  return sources.filter((source) => {
    if (seen.has(source.id)) return false
    seen.add(source.id)
    return true
  })
}

/**
 * 从一次工具调用的文本结果里抽出可回链的文档条目。
 *
 * Crafty 的 `/api/mcp` 一律回 `JSON.stringify(...)` 的纯文本：列表是数组、读正文是对象，
 * 所以先按 JSON 取 id / 标题 / 片段。解析不出来（换了别的 MCP 服务）才回退到行启发式——
 * 那一档只有标题与片段，没有稳定 id，id 就退化成 `crafty:<标题>`。
 */
export function extractSourcesFromText(text: string): ExternalSource[] {
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (parsed && typeof parsed === 'object') {
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as CraftyDocRow[]
    const sources = rows.map(sourceFromRow).filter((source): source is ExternalSource => source !== null)
    if (sources.length) return dedupe(sources)
  }

  const fallback: ExternalSource[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.length < 4) continue
    // 书名号包裹的标题，或 Markdown 链接文本，或形如 /documents/<id> 的内部引用。
    const bookTitle = /《([^》]{1,80})》/.exec(trimmed)
    const mdLink = /\[([^\]]{1,80})\]\(([^)]+)\)/.exec(trimmed)
    const docRef = /(?:documents|blocks)\/([A-Za-z0-9-]{6,})/.exec(trimmed)
    if (bookTitle || mdLink || docRef) {
      const title = (bookTitle?.[1] ?? mdLink?.[1] ?? '').trim().slice(0, 80) || 'Crafty 文档'
      const id = docRef?.[1] ?? `crafty:${title}`
      fallback.push({
        id,
        providerName: 'Crafty',
        title,
        // 只把绝对 http(s) 链接放进 url：持久化解析会过滤非 http(s)，相对路径存进去会丢掉。
        ...(mdLink?.[2] && /^https?:\/\//i.test(mdLink[2]) ? { url: mdLink[2] } : {}),
        excerpt: trimmed.replace(/^[#>*\-\s]+/, '').slice(0, 300),
      })
    }
  }
  return dedupe(fallback)
}

/**
 * 把一条 MCP 只读工具描述转成 pi AgentTool。
 * execute 的返回值压成纯文本给模型；抽到的外部引用经 onSources 回调。
 */
export async function mcpToolToAgentTool(
  descriptor: McpToolDescriptor,
  session: CraftSession,
  context: AgentToolContext,
): Promise<AgentTool<any>> {
  const { Type } = await import('@mariozechner/pi-ai')
  return {
    name: descriptor.toolName,
    label: descriptor.title || descriptor.serverName,
    description: descriptor.description || '调用外部笔记库的只读检索工具。',
    parameters: Type.Unsafe(descriptor.inputSchema as never),
    prepareArguments: (args: unknown) => {
      // 只剔除未声明键，不猜测服务端字段；模型多带字段会被服务端拒，这里先兜住。
      const record = (args ?? {}) as Record<string, unknown>
      const props = (descriptor.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties
      if (!props) return record
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(record)) {
        if (key in props) out[key] = record[key]
      }
      return out
    },
    execute: async (_toolCallId, params, signal, _onUpdate) => {
      // 调用次数与预算由 aiAgent.ts 的 beforeToolCall 统一统计（MAX_AGENT_TOOL_CALLS 对 MCP 工具同样生效），
      // 这里不重复计数；只负责连接与执行。
      context.onToolEvent?.({ phase: 'start', toolName: descriptor.toolName, label: descriptor.title || descriptor.serverName })
      try {
        const result = await session.callTool(descriptor.toolName, params as Record<string, unknown>, signal)
        const text = result.content.map((block) => block.text).join('\n')
        if (result.isError) {
          return {
            content: [{ type: 'text', text: `Crafty 检索失败：${text.slice(0, 300) || '未知错误'}` }],
            details: { isError: true },
          }
        }
        const sources = extractSourcesFromText(text)
        if (sources.length) context.onSources?.(sources)
        return {
          content: [{ type: 'text', text: text.slice(0, 12000) }],
          details: { sources },
        }
      } catch (error) {
        return {
          content: [{ type: 'text', text: `Crafty 检索失败：${error instanceof Error ? error.message : String(error)}` }],
          details: { isError: true },
        }
      } finally {
        context.onToolEvent?.({ phase: 'end', toolName: descriptor.toolName, label: descriptor.title || descriptor.serverName })
      }
    },
  }
}
