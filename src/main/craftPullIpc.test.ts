import { describe, expect, it, vi } from 'vitest'

import { registerCraftPullIpc, type CraftPullIpcDeps } from './craftPullIpc'
import { CraftError } from './craftPush'
import type { CraftDocSummary, CraftPullResult } from '../shared/types'

type Handler = (event: unknown, payload?: any) => Promise<any>

function wire(overrides: Partial<CraftPullIpcDeps> = {}) {
  const handlers = new Map<string, Handler>()
  const deps: CraftPullIpcDeps = {
    listDocs: vi.fn(async (): Promise<CraftDocSummary[]> => [{ id: 'doc_1', title: '长夜行·第一稿', updatedAt: '2026-11-29T02:00:00.000Z' }]),
    pullDoc: vi.fn(async (docId: string): Promise<CraftPullResult> => ({
      bookId: 'b_1',
      docId,
      title: '长夜行·第一稿',
      chapters: 2,
      chars: 120,
      created: true,
      pulledAt: '2026-11-29T03:00:00.000Z',
    })),
    ...overrides,
  }
  registerCraftPullIpc((channel, listener) => handlers.set(channel, listener), deps)
  return { handlers, deps }
}

describe('craft.listDocs / craft.pullDoc', () => {
  it('列出可拉的文档', async () => {
    const { handlers } = wire()
    const res = await handlers.get('craft.listDocs')!(null)
    expect(res.ok).toBe(true)
    expect(res.docs).toHaveLength(1)
    expect(res.docs[0]).toMatchObject({ id: 'doc_1', title: '长夜行·第一稿' })
  })

  it('列表失败给中文原因，不把异常抛给渲染层', async () => {
    const { handlers } = wire({ listDocs: async () => { throw new CraftError('还没连接 Crafty：先到设置里填地址与写入令牌。') } })
    expect(await handlers.get('craft.listDocs')!(null)).toEqual({
      ok: false,
      message: '还没连接 Crafty：先到设置里填地址与写入令牌。',
    })
  })

  it('没选文档不发请求', async () => {
    const { handlers, deps } = wire()
    expect(await handlers.get('craft.pullDoc')!(null, {})).toEqual({ ok: false, message: '请先选一篇 Crafty 文档' })
    expect(deps.pullDoc).not.toHaveBeenCalled()
  })

  it('拉取成功把结果原样交回', async () => {
    const { handlers, deps } = wire()
    const res = await handlers.get('craft.pullDoc')!(null, { docId: ' doc_9 ' })
    expect(res.ok).toBe(true)
    expect(res.result).toMatchObject({ docId: 'doc_9', chapters: 2, created: true })
    expect(deps.pullDoc).toHaveBeenCalledWith('doc_9')
  })

  it('拉取失败把书库/网络的中文原因带回渲染层', async () => {
    const { handlers } = wire({ pullDoc: async () => { throw new CraftError('Crafty 上找不到这篇文档（可能已删除）') } })
    expect(await handlers.get('craft.pullDoc')!(null, { docId: 'doc_1' })).toEqual({
      ok: false,
      message: 'Crafty 上找不到这篇文档（可能已删除）',
    })
  })
})
