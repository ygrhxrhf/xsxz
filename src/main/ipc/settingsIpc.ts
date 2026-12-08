/**
 * 设置域的 IPC 注册（settings.get / settings.set）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。设置的读写本体在 `../settings`；
 * 「改动之后要跟着动的其它子系统」经 deps 注入——哪些子系统要动只有
 * 主进程接线的人知道（概览队列、阅读跟随、代理、Craft 连接）。
 */

import { clearEvidenceIndexCache } from '../aiEvidenceIndex'
import { resetWebAnnotationsCache } from '../webAnnotations'
import { setLibraryPath } from '../library'
import { getSettings, normalizeSettingsUpdatePayload, updateSettings } from '../settings'
import type { IpcRegistrar } from './libraryIpc'

export interface SettingsIpcDeps {
  /** 书库恢复期间拒写设置，恢复期判定握在主进程。 */
  isLibraryRestoring: () => boolean
  /** 概览队列要不要跑，跟着「自动概览」开关走。 */
  bookOverviewChanged: (autoOverview: boolean) => void
  /** 阅读跟随的提示词等跟着 AI 设置走。 */
  aiFollowSettingsChanged: () => void
  /** 代理改动立即生效：不等重启，也顺手断开旧连接。 */
  applyProxy: () => Promise<void>
  /** Craft MCP 端点变更：断开旧会话，下次访问用新 URL 重建。 */
  disconnectCraft: () => Promise<void>
}

export function registerSettingsIpc(register: IpcRegistrar, deps: SettingsIpcDeps): void {
  register('settings.get', async () => getSettings())
  register('settings.set', async (_e, update: unknown) => {
    if (deps.isLibraryRestoring()) throw new Error('书库正在恢复，请稍后再试')
    const patch = normalizeSettingsUpdatePayload(update)
    const next = await updateSettings(patch)
    if (typeof patch.libraryPath === 'string') {
      await setLibraryPath(next.libraryPath)
      // 换库后旧库的布隆位图留着没用：缓存键含路径不会串库，但白占内存，顺手清掉。
      clearEvidenceIndexCache()
      // 网页标注的内存态还指向旧库的文件，不清会把旧库内容写进新库。
      resetWebAnnotationsCache()
    }
    deps.bookOverviewChanged(next.ai?.autoBookOverview !== false)
    void deps.aiFollowSettingsChanged()
    // 代理改动立即生效：不等重启，也顺手断开旧连接（否则老连接还走原出口）。
    if (patch.proxy || typeof patch.proxyPassword === 'string') {
      await deps.applyProxy()
    }
    // Craft MCP 端点变更：断开旧会话，下次访问用新 URL 重建（否则老连接还指向旧端点）。
    if (typeof patch.craftMcpUrl === 'string') {
      await deps.disconnectCraft()
    }
    return next
  })
}
