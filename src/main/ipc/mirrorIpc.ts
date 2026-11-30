/**
 * 整站镜像的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致（`docs/ipc-contract.md`「整站镜像」一节）。
 *
 * `mirror.start` 省略种子地址时取当前浏览页；书目的预取视图也挂在浏览侧，
 * 所以「当前页地址」和「重置预取」两件事由 `index.ts` 注入。
 */

import { cancelMirror, getMirrorState, startMirror } from '../mirror'
import { isDownloadBusy } from '../download'
import type { IpcRegistrar } from './libraryIpc'

export interface MirrorIpcDeps {
  /** 当前浏览页地址；没有浏览视图时为空串。 */
  currentBrowseUrl(): string
  /** 每次开镜像前重置书目预取视图，避免沿用上一次的领先视图。 */
  resetMirrorPrefetch(): void
}

export function registerMirrorIpc(register: IpcRegistrar, deps: MirrorIpcDeps): void {
  const { currentBrowseUrl, resetMirrorPrefetch } = deps

  register('mirror.start', async (_e, args: { seedUrl?: string; maxBooks?: number; maxPages?: number; resume?: boolean } | undefined) => {
    // 先看镜像自己：isDownloadBusy 现在把「镜像运行中」也算忙，混在一起会给出错的提示。
    if (getMirrorState().running) return { ok: false, message: '已有镜像任务在进行中，请等待完成或取消' }
    if (isDownloadBusy()) return { ok: false, message: '下载任务进行中，等它结束再镜像' }
    const seedUrl = args?.seedUrl?.trim() || currentBrowseUrl()
    resetMirrorPrefetch()
    return startMirror({
      seedUrl,
      maxBooks: args?.maxBooks,
      maxPages: args?.maxPages,
      resume: args?.resume === true,
    })
  })
  register('mirror.cancel', () => {
    cancelMirror()
    return { ok: true }
  })
  register('mirror.state', () => ({ ok: true, state: getMirrorState() }))
}
