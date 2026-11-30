/**
 * 书库备份的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致（`docs/ipc-contract.md`「备份」一节）。
 *
 * 三条频道共用同一道闸门：下载、导入或 AI 保存进行中一律拒绝，
 * 否则会一边写章节一边逐文件读取，把半写的章节和半成品 index.json 压进备份，
 * 产出一个损坏且无法察觉的包。「忙」的判定仍由 `index.ts` 注入，
 * 因为下载单任务锁与导入计数都握在那里。
 */

import { createBackup, restoreBackup, runAutoBackupIfDue } from '../backup'
import { beginLibraryRestore, runAsLibraryRestore } from '../libraryMaintenance'
import type { IpcRegistrar } from './libraryIpc'

export interface BackupIpcDeps {
  /** 下载、导入或 AI 保存是否正在进行。 */
  isBusy(): boolean
}

export function registerBackupIpc(register: IpcRegistrar, deps: BackupIpcDeps): void {
  const { isBusy } = deps

  const busyMessage = (action: 'create' | 'restore' | 'runAuto'): string | null => {
    if (!isBusy()) return null
    if (action === 'restore') return '书库正在下载、导入或保存 AI 内容，请等待完成后再恢复'
    if (action === 'runAuto') return '书库正忙，请稍后再备份'
    return '书库正在下载、导入或保存 AI 内容，请等待完成后再备份'
  }

  register('backup.create', async (_e, args: { destDir: string }) => {
    try {
      const busy = busyMessage('create')
      if (busy) return { ok: false, message: busy }
      const release = beginLibraryRestore()
      try {
        return await runAsLibraryRestore(() => createBackup(args.destDir))
      } finally {
        release()
      }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('backup.restore', async (_e, args: { zipPath: string }) => {
    try {
      const busy = busyMessage('restore')
      if (busy) return { ok: false, message: busy }
      const release = beginLibraryRestore()
      try {
        return await runAsLibraryRestore(() => restoreBackup(args.zipPath))
      } finally {
        release()
      }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('backup.runAuto', async () => {
    try {
      const busy = busyMessage('runAuto')
      if (busy) return { status: 'failed', message: busy }
      const release = beginLibraryRestore()
      try { return await runAsLibraryRestore(() => runAutoBackupIfDue()) }
      finally { release() }
    } catch (error) {
      return { status: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  })
}
