/**
 * 听书域的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致（`docs/ipc-contract.md` 与 `src/preload/ipcContract.test.ts` 同时约束）。
 * 依赖注入的写法沿用 `ipc/libraryIpc.ts`：注册器由调用方传入，测试可换假实现。
 */

import { cancelTts, readTtsPosition, synthesizeTts, writeTtsPosition } from '../tts'
import type { IpcRegistrar } from './libraryIpc'

export interface TtsIpcDeps {
  /** 听书要占/还全局媒体键：开播占住，停播还给系统。 */
  setMediaKeys: (enabled: boolean) => void
}

export function registerTtsIpc(register: IpcRegistrar, deps?: TtsIpcDeps): void {
  register('tts.getPosition', async (_e, { bookId }: { bookId: string }) => readTtsPosition(bookId))
  register('tts.setPosition', async (_e, args: { bookId: string; position: unknown }) => {
    await writeTtsPosition(args.bookId, args.position)
    return { ok: true }
  })
  register('tts.synthesize', async (_e, args: { requestId: string; text: string; voice?: string }) => synthesizeTts(args.requestId, args.text, args.voice))
  register('tts.cancel', (_e, { requestId }: { requestId: string }) => { cancelTts(requestId); return { ok: true } })
  register('tts.setMediaKeys', (_e, { enabled }: { enabled: boolean }) => {
    deps?.setMediaKeys(enabled === true)
    return { ok: true }
  })
}
