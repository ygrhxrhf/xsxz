import type { CraftDocSummary, CraftPullResult } from '../shared/types'

/**
 * Crafty 拉取的两个频道：`craft.listDocs`（列出可拉的文档）与 `craft.pullDoc`（拉成书）。
 *
 * 与 `craftIpc` 同构：注册器与依赖都注入，单测不碰 electron / 真网络 / 真书库。
 * 分级上分开：`listDocs` 只读，`pullDoc` 会往书库写一本书，按普通写入计。
 */

type Register = (channel: string, listener: (event: unknown, payload?: any) => Promise<unknown>) => void

export interface CraftPullIpcDeps {
  listDocs: () => Promise<CraftDocSummary[]>
  pullDoc: (docId: string) => Promise<CraftPullResult>
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

export function registerCraftPullIpc(register: Register, deps: CraftPullIpcDeps): void {
  register('craft.listDocs', async () => {
    try {
      return { ok: true, docs: await deps.listDocs() }
    } catch (error) {
      return { ok: false, message: messageOf(error) }
    }
  })

  register('craft.pullDoc', async (_event, payload?: { docId?: unknown }) => {
    const docId = typeof payload?.docId === 'string' ? payload.docId.trim() : ''
    if (!docId) return { ok: false, message: '请先选一篇 Crafty 文档' }
    try {
      return { ok: true, result: await deps.pullDoc(docId) }
    } catch (error) {
      return { ok: false, message: messageOf(error) }
    }
  })
}
