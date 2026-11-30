/**
 * 书签 / 划线标注的 IPC 注册（本地标记 + 网页阅读模式标记）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致（`docs/ipc-contract.md`「标记（书签 / 划线）」
 * 「网页阅读模式标注（按 URL）」两节与 `src/preload/ipcContract.test.ts` 双约束）。
 *
 * 两套标记的差别只在归属键：本地用 `bookId` + `annotationId`，
 * 网页阅读模式用规范化章节地址 `url`；坐标空间与漂移校正逻辑完全共用。
 */

import type { Annotation, AnnotationUpdate, WebAnnotation, WebAnnotationUpdate } from '../../shared/types'
import { addAnnotation, listAnnotations, removeAnnotation, updateAnnotation } from '../annotations'
import { addWebAnnotation, exportAllWebAnnotations, listWebAnnotations, removeWebAnnotation, updateWebAnnotation } from '../webAnnotations'
import type { IpcRegistrar } from './libraryIpc'

export function registerAnnotationsIpc(register: IpcRegistrar): void {
  register('annotations.list', async (_e, { bookId }: { bookId: string }) => {
    try {
      return { ok: true, items: await listAnnotations(bookId) }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register(
    'annotations.add',
    async (_e, draft: Annotation) => {
      try {
        const item = await addAnnotation(draft)
        return { ok: true, item }
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
  )
  register(
    'annotations.update',
    async (
      _e,
      args: { bookId: string; annotationId: string; patch: AnnotationUpdate },
    ) => {
      try {
        const item = await updateAnnotation(args.bookId, args.annotationId, args.patch)
        if (!item) return { ok: false, message: '标记不存在' }
        return { ok: true, item }
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
  )
  register('annotations.remove', async (_e, args: { bookId: string; annotationId: string }) => {
    try {
      await removeAnnotation(args.bookId, args.annotationId)
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })

  // 网页阅读模式的标注：归属键是规范化章节地址（见 webAnnotations.ts）
  register('webAnnotations.list', async (_e, args: { url?: string }) => {
    try {
      return { ok: true, items: await listWebAnnotations(args?.url ?? '') }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('webAnnotations.add', async (_e, draft: WebAnnotation) => {
    try {
      return { ok: true, item: await addWebAnnotation(draft) }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register(
    'webAnnotations.update',
    async (_e, args: { url: string; annotationId: string; patch: WebAnnotationUpdate }) => {
      try {
        const item = await updateWebAnnotation(args.url, args.annotationId, args.patch)
        if (!item) return { ok: false, message: '标记不存在' }
        return { ok: true, item }
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
  )
  register('webAnnotations.remove', async (_e, args: { url: string; annotationId: string }) => {
    try {
      return { ok: true, removed: await removeWebAnnotation(args.url, args.annotationId) }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('webAnnotations.exportAll', async (_e, args: { destDir?: string }) => {
    try {
      const dest = args?.destDir
      if (typeof dest !== 'string' || !dest.trim()) return { ok: false, message: '未选择导出目录' }
      const result = await exportAllWebAnnotations(dest)
      return { ok: true, path: result.path, count: result.count }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
}
