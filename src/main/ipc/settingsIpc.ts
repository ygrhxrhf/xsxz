/**
 * 设置域的 IPC 注册（settings.get / settings.set）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。设置的读写本体在 `../settings`；
 * 「改动之后要跟着动的其它子系统」经 deps 注入——哪些子系统要动只有
 * 主进程接线的人知道（概览队列、阅读跟随、代理、Craft 连接）。
 */

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { clearEvidenceIndexCache } from '../aiEvidenceIndex'
import { resetWebAnnotationsCache } from '../webAnnotations'
import { setLibraryPath } from '../library'
import { withLibraryPathSwitch } from '../libraryMaintenance'
import { defaultLibraryPath } from '../libraryPath'
import { getSettings, normalizeSettingsUpdatePayload, updateSettings } from '../settings'
import type { IpcRegistrar } from './libraryIpc'

export interface SettingsIpcDeps {
  /** 书库恢复期间拒写设置，恢复期判定握在主进程。 */
  isLibraryRestoring: () => boolean
  /**
   * 改书库路径时的在途任务判定（下载/导入/AI/备份）：有任务在飞时
   * 换路径会把一本书拆到两个库。返回中文拒绝原因，空闲返回 null。
   */
  libraryBusyReason?: () => string | null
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
  register('settings.set', (_e, update: unknown) => {
    const patch = normalizeSettingsUpdatePayload(update)
    // 带 libraryPath 的保存先同步占位再做任何 await：占位与「新任务还能
    // 不能启动」的判定在同一同步段完成，查忙与切换之间不再有空窗；
    // 并发两次改路径在占位队列里整体串行。
    if (typeof patch.libraryPath === 'string') {
      return withLibraryPathSwitch(() => applySettingsUpdate(deps, patch))
    }
    return applySettingsUpdate(deps, patch)
  })
}

async function applySettingsUpdate(
  deps: SettingsIpcDeps,
  patch: ReturnType<typeof normalizeSettingsUpdatePayload>,
) {
  if (deps.isLibraryRestoring()) throw new Error('书库正在恢复，请稍后再试')
  let libraryPathChanged = false
  if (typeof patch.libraryPath === 'string') {
    const current = (await getSettings()).libraryPath
    // 空串 = 回到默认书库：先解析成默认路径再判定是否真的换库，
    // 否则清空时绕过忙判定与可写探针、运行时却切了目录。
    const target = patch.libraryPath.trim() || defaultLibraryPath()
    libraryPathChanged = normalizeLibraryPath(target) !== normalizeLibraryPath(current)
    if (libraryPathChanged) {
      const busy = deps.libraryBusyReason?.()
      if (busy) throw new Error(`书库路径暂不能更换：${busy}。请等待任务完成后再改，避免一本书被拆到两个书库`)
      // 先验证目标可写再持久化：路径写进设置后才发现不可写，书库就指着一个用不了的目录。
      await assertLibraryPathWritable(target)
    }
  }
  const next = await updateSettings(patch)
  if (libraryPathChanged) {
    await setLibraryPath(next.libraryPath)
    // 换库后旧库的布隆位图留着没用：缓存键含路径不会串库，但白占内存，顺手清掉。
    clearEvidenceIndexCache()
    // 网页标注的内存态还指向旧库的文件：排空在途保存后重置，
    // 同路径保存不重置（reset 内部按路径判定）。
    await resetWebAnnotationsCache()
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
}

/** 路径规范化比较：相对/尾斜杠/`.` 段不算换库；Windows 大小写不敏感。 */
function normalizeLibraryPath(value: string): string {
  const resolved = resolve(value.trim())
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** 目标目录可写探针：建目录 + 写删一个临时文件，失败给中文原因。 */
async function assertLibraryPathWritable(target: string): Promise<void> {
  const probe = join(target, `.spbf-write-probe-${randomUUID()}`)
  try {
    await mkdir(target, { recursive: true })
    await writeFile(probe, 'probe')
    await rm(probe, { force: true })
  } catch {
    await rm(probe, { force: true }).catch(() => {})
    throw new Error(`书库路径不可写：${target}。请确认目录存在且有写入权限，或换一个目录`)
  }
}
