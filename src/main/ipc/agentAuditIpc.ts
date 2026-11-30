/**
 * Agent 调用审计的只读 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。响应按固定字段白名单重建，绝不把磁盘上的任意值铺给渲染层；
 * 也不含参数值、正文、Key、`*Enc` 字段或令牌。
 */

import { readAgentAudit, type AgentAuditEntry } from '../agentAudit'
import type { IpcRegistrar } from './libraryIpc'

export function registerAgentAuditIpc(register: IpcRegistrar): void {
  register('agentAudit.list', async (_e, payload?: { limit?: number }) => {
    const limit = typeof payload?.limit === 'number' ? Math.min(500, Math.max(1, Math.floor(payload.limit))) : 100
    // Rebuild from the narrow audit schema: never spread arbitrary disk values to the renderer.
    const entries = await readAgentAudit(limit)
    return { ok: true, entries: entries.map((entry: AgentAuditEntry) => ({
      ts: entry.ts,
      client: entry.client,
      tool: entry.tool,
      channel: entry.channel,
      tier: entry.tier,
      dryRun: entry.dryRun,
      confirmed: entry.confirmed,
      ok: entry.ok,
      ...(entry.code ? { code: entry.code } : {}),
      ms: entry.ms,
      argsHash: entry.argsHash,
    })) }
  })
}
