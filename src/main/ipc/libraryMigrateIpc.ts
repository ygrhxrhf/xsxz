/**
 * 书库搬迁的 IPC 注册（library.migrate）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。搬迁本体在 `../libraryMigration`；
 * 「忙」的判定握在主进程——下载单任务锁、AI 在飞任务与导入计数只有那里看得到。
 */

import { clearEvidenceIndexCache } from '../aiEvidenceIndex'
import { beginLibraryRestore, runAsLibraryRestore } from '../libraryMaintenance'
import { migrateLibrary } from '../libraryMigration'
import type { IpcRegistrar } from './libraryIpc'

export interface LibraryMigrateIpcDeps {
  /** 下载、AI 保存或导入进行中时不允许搬库。 */
  isBusy: () => boolean
}

export function registerLibraryMigrateIpc(register: IpcRegistrar, deps: LibraryMigrateIpcDeps): void {
  register('library.migrate', async (_e, args: { targetPath: string }) => {
    try {
      if (deps.isBusy()) {
        return { ok: false, message: '书库正在下载、导入或保存 AI 内容，请等待完成后再搬迁' }
      }
      const release = beginLibraryRestore()
      try {
        const result = await runAsLibraryRestore(() => migrateLibrary(args.targetPath))
        if (result.ok) clearEvidenceIndexCache()
        return result
      }
      finally { release() }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
}
