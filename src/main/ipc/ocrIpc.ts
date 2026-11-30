/**
 * OCR 兜底引擎的 IPC 注册。
 *
 * 设置页需要知道本机到底装没装、引擎能不能真的加载语言包，
 * 否则那个开关看起来永远「可以打开」。搬运自 `src/main/index.ts`，行为不变。
 */

import { ocrEngineReady } from '../ocrText'
import type { IpcRegistrar } from './libraryIpc'

export function registerOcrIpc(register: IpcRegistrar): void {
  register('ocr.status', async () => {
    try {
      const status = await ocrEngineReady()
      return status.ok ? { ok: true, ready: true } : { ok: true, ready: false, reason: status.reason }
    } catch (e: unknown) {
      return { ok: true, ready: false, reason: e instanceof Error ? e.message : String(e) }
    }
  })
}
