/**
 * 书架（网页书架）域的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。依赖注入的写法沿用 `ipc/libraryIpc.ts`：
 * 注册器由调用方传入，测试可换假实现。
 */

import {
  addWebShelf,
  getWebShelfChapters,
  listWebShelf,
  refreshAllWebShelf,
  refreshWebShelf,
  removeWebShelf,
  setWebShelfProgress,
} from '../webShelf'
import type { IpcRegistrar } from './libraryIpc'

export function registerShelfIpc(register: IpcRegistrar): void {
  register('shelf.list', async () => ({ ok: true, books: await listWebShelf() }))
  register('shelf.add', async (_e, payload?: { url?: string }) => addWebShelf({ url: payload?.url }))
  register('shelf.remove', async (_e, payload?: { id?: string }) => removeWebShelf(String(payload?.id ?? '')))
  register('shelf.refresh', async (_e, payload?: { id?: string }) => refreshWebShelf(String(payload?.id ?? '')))
  register('shelf.refreshAll', async () => refreshAllWebShelf())
  register('shelf.setProgress', async (_e, payload?: { id?: string; chapter?: { title?: string; url?: string }; paragraphIndex?: number; scrollRatio?: number }) => {
    const id = String(payload?.id ?? '')
    const chapter = payload?.chapter
    if (!id || !chapter || typeof chapter.url !== 'string') return { ok: false }
    return setWebShelfProgress(id, { title: typeof chapter.title === 'string' ? chapter.title : '未命名章节', url: chapter.url }, Number(payload?.paragraphIndex), Number(payload?.scrollRatio))
  })
  register('shelf.chapters', async (_e, payload?: { id?: string }) => getWebShelfChapters(String(payload?.id ?? '')))
}
