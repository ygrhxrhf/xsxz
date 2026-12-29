/**
 * 原生文件对话框的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。父窗口由调用方注入；无窗口时一律回空数组，
 * 绝不退化成无父窗的对话框（那会跑到任务栏后面去）。
 */

import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dialog } from 'electron'
import type { BrowserWindow } from 'electron'
import type { IpcRegistrar } from './libraryIpc'

export interface DialogIpcDeps {
  /** 当前主窗口；窗口已关时为 null。 */
  getParentWindow(): BrowserWindow | null
}

export function registerDialogIpc(register: IpcRegistrar, deps: DialogIpcDeps): void {
  const { getParentWindow } = deps

  register('dialog.openFile', async (_e, args?: { mode?: 'books' | 'folder' }) => {
    const parent = getParentWindow()
    if (!parent) return { filePaths: [] }
    const result = await dialog.showOpenDialog(parent, {
      title: args?.mode === 'folder' ? '选择小说文件夹（含子目录）' : '选择要导入的文件',
      filters: [{ name: '小说文件', extensions: ['txt', 'epub'] }],
      properties: args?.mode === 'folder' ? ['openDirectory'] : args?.mode === 'books' ? ['openFile', 'multiSelections'] : ['openFile'],
    })
    if (args?.mode !== 'folder' || !result.filePaths[0]) return { filePaths: result.filePaths }
    // 逐层展开所选目录：只收 .txt/.epub。withFileTypes 的 isDirectory/isFile 对符号链接都为 false，
    // 所以目录链接不会被跟进，文件链接也不会被当成本地可导入文件。
    const pending = [result.filePaths[0]]
    const filePaths: string[] = []
    let skipped = 0
    for (let i = 0; i < pending.length; i++) {
      const dir = pending[i]!
      try {
        for (const item of await readdir(dir, { withFileTypes: true })) {
          if (item.isDirectory()) pending.push(join(dir, item.name))
          else if (item.isFile() && /\.(txt|epub)$/i.test(item.name)) filePaths.push(join(dir, item.name))
        }
      } catch {
        skipped++
      }
    }
    filePaths.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    return {
      filePaths,
      message: skipped
        ? `已跳过 ${skipped} 个无法读取的文件夹`
        : filePaths.length
          ? ''
          : '文件夹里没有 TXT 或 EPUB 文件',
    }
  })
  register('dialog.openZip', async () => {
    const parent = getParentWindow()
    if (!parent) return { filePaths: [] }
    const result = await dialog.showOpenDialog(parent, {
      title: '选择书库备份文件',
      filters: [{ name: '书库备份', extensions: ['zip'] }],
      properties: ['openFile'],
    })
    return { filePaths: result.filePaths }
  })
  register('dialog.openDirectory', async (_e, unsafePayload?: unknown) => {
    const parent = getParentWindow()
    if (!parent) return { filePaths: [] }
    // 标题由调用方给（导出/备份/书库各自的用途不同），但必须校验成非空字符串再回退默认值，
    // 免得渲染进程传别的类型进来直接把原生对话框搞崩。
    const raw = unsafePayload && typeof unsafePayload === 'object'
      ? (unsafePayload as { title?: unknown }).title
      : undefined
    const title = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 60) : '选择书库目录'
    const result = await dialog.showOpenDialog(parent, {
      title,
      properties: ['openDirectory', 'createDirectory'],
    })
    return { filePaths: result.filePaths }
  })
  // 金句卡片导出：渲染端画好 PNG（data URL），这里弹保存框并落盘。
  // 只接受 PNG data URL，避免把任意二进制经 IPC 写到用户选的位置。
  register('dialog.saveImage', async (_e, unsafePayload?: unknown) => {
    const parent = getParentWindow()
    if (!parent) return { ok: false, message: '窗口不可用' }
    const payload = unsafePayload && typeof unsafePayload === 'object'
      ? (unsafePayload as { dataUrl?: unknown; defaultName?: unknown })
      : {}
    const dataUrl = typeof payload.dataUrl === 'string' ? payload.dataUrl : ''
    const matched = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!matched) return { ok: false, message: '卡片数据无效' }
    const rawName = typeof payload.defaultName === 'string' ? payload.defaultName.trim() : ''
    const name = (rawName || '金句卡片').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)
    const result = await dialog.showSaveDialog(parent, {
      title: '保存金句卡片',
      defaultPath: `${name}.png`,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    try {
      await writeFile(result.filePath, Buffer.from(matched[1]!, 'base64'))
      return { ok: true, path: result.filePath }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
}
