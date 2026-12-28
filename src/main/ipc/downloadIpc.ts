/**
 * 下载域的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。业务全在 `../download`，这里只把频道对上；
 * 唯一的跨域动作是「确认下载成功后请求一次全书概览」，经 deps 注入。
 */

import {
  cancelCheckAll,
  cancelDownload,
  checkAllUpdates,
  checkUpdate,
  confirmDownload,
  openUnblock,
  previewDownload,
  redownloadChapter,
  resumeUnblock,
  retryFailed,
} from '../download'
import type { IpcRegistrar } from './libraryIpc'

export interface DownloadIpcDeps {
  /** 加入书架的那一刻就排队生成概览；只登记这一本，不扫全库。 */
  onBookAdded: (bookId: string) => void
}

export function registerDownloadIpc(register: IpcRegistrar, deps: DownloadIpcDeps): void {
  register('download.preview', async () => {
    try { return await previewDownload() }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('download.confirm', async (_e, args: { token: string }) => {
    const result = await confirmDownload(args.token)
    if (result.ok) deps.onBookAdded(result.bookId)
    return result
  })
  register('download.redownloadChapter', async (_e, args: { bookId: string; chapterId: string; url: string; options?: import('../../shared/types').RepairOptions }) =>
    redownloadChapter(args.bookId, args.chapterId, args.url, args.options))
  register('download.cancel', async (_e, { bookId }: { bookId?: string }) => {
    cancelDownload(bookId)
    return { ok: true }
  })
  register('download.retryFailed', async (_e, { bookId }: { bookId: string }) => retryFailed(bookId))
  register('download.openUnblock', async (_e, { bookId, chapterId }: { bookId: string; chapterId: string }) =>
    openUnblock(bookId, chapterId))
  register('download.resumeUnblock', async (_e, { bookId }: { bookId: string }) => resumeUnblock(bookId))
  register('download.checkUpdate', (_e, { bookId }: { bookId: string }) => checkUpdate(bookId))
  register('download.checkAll', () => checkAllUpdates())
  register('download.cancelCheckAll', () => {
    cancelCheckAll()
    return { ok: true }
  })
}
