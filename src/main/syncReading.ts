import type {
  Annotation,
  SyncBookAnnotation,
  SyncProgressEntry,
  SyncScopePrefs,
  SyncWebProgressEntry,
  WebAnnotation,
} from '../shared/types'
import { listAnnotations, mergeAnnotations } from './annotations'
import { listReadingPositions, mergeReadingPositions } from './browseState'
import { listBooks, loadBook, mergeProgress } from './library'
import { filterExtrasByScope, type SyncExtras } from './syncCloud'
import { listAllWebAnnotations, mergeWebAnnotations } from './webAnnotations'

/**
 * 额外同步范围（阅读进度、书签、批注）的本机读写。
 *
 * 纯合并规则在 `syncCloud.ts`；这里只负责从书库 / 网页状态读出来、把云端
 * 拉回的数据写回去。只写本机已有的书与章节，别的设备独有或已删的书/章
 * 静默跳过——云同步不能凭空在本机造书。
 */

/** 读取本机额外同步数据（按用户开启的范围过滤）。 */
export async function collectLocalSyncExtras(scope: SyncScopePrefs): Promise<SyncExtras> {
  if (!scope.progress && !scope.bookmarks && !scope.annotations) return {}
  const all: SyncExtras = {}
  if (scope.progress) {
    const books = await listBooks()
    const progress: SyncProgressEntry[] = []
    for (const book of books) {
      if (book.progress) progress.push({ bookId: book.id, progress: book.progress })
    }
    if (progress.length) all.progress = progress
    const positions = await listReadingPositions()
    if (positions.length) {
      all.webProgress = positions.map<SyncWebProgressEntry>((position) => ({
        url: position.url,
        paragraphIndex: position.paragraphIndex,
        scrollRatio: position.scrollRatio,
        updatedAt: position.updatedAt,
      }))
    }
  }
  if (scope.bookmarks || scope.annotations) {
    const books = await listBooks()
    const annotations: SyncBookAnnotation[] = []
    for (const book of books) {
      const items = await listAnnotations(book.id).catch(() => [] as Annotation[])
      for (const item of items) annotations.push({ bookId: book.id, item })
    }
    if (annotations.length) all.annotations = annotations
    const webAnnotations = await listAllWebAnnotations().catch(() => [] as WebAnnotation[])
    if (webAnnotations.length) all.webAnnotations = webAnnotations
  }
  return filterExtrasByScope(all, scope)
}

/**
 * 把云端拉回的额外数据写回本机（只处理用户开启的范围）。
 * 返回失败原因列表；空数组表示全部成功。单本标注写盘失败不影响其它书。
 */
export async function applyRemoteSyncExtras(remote: SyncExtras, scope: SyncScopePrefs): Promise<string[]> {
  const extras = filterExtrasByScope(remote, scope)
  const failures: string[] = []

  if (extras.progress?.length) {
    for (const entry of extras.progress) {
      try {
        await mergeProgress(entry.bookId, entry.progress)
      } catch (error) {
        // 本机没有这本书（或目录读不到）：跳过而不是把整个同步报失败。
        if (isMissingBookError(error)) continue
        failures.push(`阅读进度（${entry.bookId}）：${errorMessage(error)}`)
      }
    }
  }

  if (extras.webProgress?.length) {
    try {
      await mergeReadingPositions(extras.webProgress)
    } catch (error) {
      failures.push(`网页阅读进度：${errorMessage(error)}`)
    }
  }

  if (extras.annotations?.length) {
    const byBook = new Map<string, Annotation[]>()
    for (const entry of extras.annotations) {
      const bucket = byBook.get(entry.bookId)
      if (bucket) bucket.push(entry.item)
      else byBook.set(entry.bookId, [entry.item])
    }
    for (const [bookId, items] of byBook) {
      try {
        // 只写回本机书里仍存在的章节；别处独有的书/章不能在本机凭空出现。
        const validIds = await existingChapterIds(bookId)
        if (!validIds) continue
        const accepted = items.filter((item) => validIds.has(item.chapterId))
        if (accepted.length === 0) continue
        await mergeAnnotations(bookId, accepted)
      } catch (error) {
        if (isMissingBookError(error)) continue
        failures.push(`标注（${bookId}）：${errorMessage(error)}`)
      }
    }
  }

  if (extras.webAnnotations?.length) {
    try {
      await mergeWebAnnotations(extras.webAnnotations)
    } catch (error) {
      failures.push(`网页标注：${errorMessage(error)}`)
    }
  }

  return failures
}

async function existingChapterIds(bookId: string): Promise<Set<string> | null> {
  const book = await loadBook(bookId)
  return new Set(book.chapters.map((chapter) => chapter.id))
}

function isMissingBookError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT') return true
  const message = errorMessage(error)
  return /找不到这本书|书不存在|not found/i.test(message)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
