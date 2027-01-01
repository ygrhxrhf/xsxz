import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { BookListItem, ChapterMeta, DownloadBlocked, FailCode } from '@shared/types'
import { FAIL_CODE_ZH } from '@shared/types'
import { userFacingError } from '../../userFacingError'
import {
  applyAddedChapterCount,
  checkUpdateMessage,
  checkUpdateNeedsBrowse,
  groupFailedChaptersByCode,
} from '../libraryCard'

type LibraryMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
}

type LibraryEmit = {
  (e: 'open-book', bookId: string): void
  (e: 'go-browse', url?: string): void
}

/**
 * 书库页的「下载任务」域：每本书的在跑任务登记（重试/检查/导出/Crafty 推送/
 * 下载中/解墙）、追更收件箱、失败章列表、撞墙处理、单本与全部检查更新、
 * 导出与 Crafty 推送。
 *
 * 从 Library.vue 整块搬出来；书库列表、消息与整页刷新由 Library.vue 注入，
 * 模板沿用同名变量。download.onProgress/onBlocked/onCheckAllProgress 订阅
 * 仍在 Library.vue 的挂载接线里，回调进这里的任务登记函数。
 */
export interface LibraryDownloadsDeps {
  books: Ref<BookListItem[]>
  message: LibraryMessage
  emit: LibraryEmit
  refresh: () => Promise<void>
}

export function useLibraryDownloads(deps: LibraryDownloadsDeps) {
  const { books, message, emit, refresh } = deps

  const retryingIds = ref<string[]>([])
  const checkingIds = ref<string[]>([])
  const exportingIds = ref<string[]>([])
  /** 推送到 Crafty：每本书一次只跑一条。 */
  const craftPushingIds = ref<string[]>([])
  const activeDownloadIds = ref<string[]>([])

  const checkMsg = ref<Record<string, string>>({})
  const checkErr = ref<Record<string, boolean>>({})

  /** 追更收件箱：按书汇总新增待读、异常与暂停；点书名直接打开该书。 */
  const updateInbox = computed(() => {
    const rows = books.value
      .filter((book) => book.importType === 'download')
      .map((book) => ({
        book,
        unread: book.unreadUpdates ?? 0,
        anomaly: Boolean(book.hasUpdateAnomaly),
        paused: Boolean(book.updatePaused),
        ignoredTitles: book.ignoredChapterTitles ?? [],
      }))
      .filter((row) => row.unread > 0 || row.anomaly || row.paused || row.ignoredTitles.length > 0)
    return {
      rows,
      unreadBooks: rows.filter((row) => row.unread > 0).length,
      unreadChapters: rows.reduce((sum, row) => sum + row.unread, 0),
      anomalyBooks: rows.filter((row) => row.anomaly && !row.paused).length,
      pausedBooks: rows.filter((row) => row.paused).length,
    }
  })

  const failedOpen = ref(false)
  const failedTitle = ref('')
  const failedBookId = ref('')
  const failedRows = ref<ChapterMeta[]>([])
  /** 撞墙暂停的那一章：由用户本人在浏览页处理，软件只负责导航和续跑。 */
  const blockedByBook = ref<Record<string, DownloadBlocked>>({})
  const unblockingIds = ref<string[]>([])
  const failedGroups = computed(() => groupFailedChaptersByCode(failedRows.value))

  // 全部检查更新
  const checkAllLoading = ref(false)
  const checkAllStatus = ref('')

  function checkAllSummary(res: import('@shared/types').CheckAllResult): string {
    const updated = res.results.filter((r) => r.ok && r.added > 0)
    const failed = res.results.filter((r) => !r.ok)
    const parts: string[] = []
    parts.push(`共 ${res.total} 本可更新`)
    if (updated.length)
      parts.push(`${updated.length} 本有新章 +${updated.reduce((n, r) => n + (r.ok ? r.added : 0), 0)} 章`)
    else parts.push('暂无新章')
    if (failed.length) parts.push(`${failed.length} 本失败`)
    if (res.checked < res.total) parts.push('已中止')
    return parts.join('，')
  }

  async function handleCheckAll() {
    checkAllLoading.value = true
    try {
      const res = await window.api.download.checkAll()
      checkAllStatus.value = ''
      if (!res.ok) {
        message.warning(res.message || '无法开始批量检查')
        return
      }
      const summary = checkAllSummary(res)
      const hasFail = res.results.some((r) => !r.ok)
      if (hasFail) message.warning(summary)
      else message.success(summary)
      await refresh()
    } finally {
      checkAllLoading.value = false
    }
  }

  function handleCancelCheckAll() {
    void window.api.download.cancelCheckAll()
  }

  function failLabel(ch: ChapterMeta): string {
    const message = ch.failMessage?.trim()
    if (message) return message
    if (ch.failCode && FAIL_CODE_ZH[ch.failCode]) return FAIL_CODE_ZH[ch.failCode]
    return '正文为空或过短'
  }

  async function reloadFailedRows(bookId: string) {
    const res = await window.api.library.get(bookId)
    failedRows.value = (res.book?.chapters || []).filter((c) => c.status === 'failed' || c.status === 'empty')
  }

  async function openFailedList(bookId: string, title: string) {
    failedBookId.value = bookId
    failedTitle.value = title
    failedOpen.value = true
    await reloadFailedRows(bookId)
  }

  function hasTask(ids: string[], bookId: string): boolean {
    return ids.includes(bookId)
  }

  function startTask(
    ids:
      | typeof retryingIds
      | typeof checkingIds
      | typeof exportingIds
      | typeof craftPushingIds
      | typeof activeDownloadIds
      | typeof unblockingIds,
    bookId: string,
  ) {
    if (!ids.value.includes(bookId)) ids.value = [...ids.value, bookId]
  }

  function endTask(
    ids:
      | typeof retryingIds
      | typeof checkingIds
      | typeof exportingIds
      | typeof craftPushingIds
      | typeof activeDownloadIds
      | typeof unblockingIds,
    bookId: string,
  ) {
    ids.value = ids.value.filter((id) => id !== bookId)
  }

  function clearBlocked(bookId: string): void {
    if (!blockedByBook.value[bookId]) return
    const next = { ...blockedByBook.value }
    delete next[bookId]
    blockedByBook.value = next
  }

  /** 只把卡住的那一章打开给用户在浏览页里亲自处理：软件不代登录、不代付费、不代点验证。 */
  async function handleOpenUnblock(bookId: string) {
    const blocked = blockedByBook.value[bookId]
    if (!blocked) return
    startTask(unblockingIds, bookId)
    try {
      const res = await window.api.download.openUnblock(bookId, blocked.chapterId)
      if (res.ok) emit('go-browse', res.url)
      else message.error(res.message)
    } finally {
      endTask(unblockingIds, bookId)
    }
  }

  async function handleResumeUnblock(bookId: string) {
    const res = await window.api.download.resumeUnblock(bookId)
    if (res.ok) message.success('已继续下载')
    else message.error(res.message || '无法继续下载')
  }

  /** 卡在墙上的任务以前只能等，现在可以直接收工（已下好的章不受影响）。 */
  async function handleCancelDownload(bookId: string) {
    await window.api.download.cancel(bookId)
    message.success('已取消本次下载，已下好的章节保留')
  }

  async function handleRetry(bookId: string) {
    if (hasTask(retryingIds.value, bookId) || hasTask(activeDownloadIds.value, bookId)) return
    startTask(retryingIds, bookId)
    try {
      const res = await window.api.download.retryFailed(bookId)
      if (!res.ok) message.error(res.message || '重试失败')
    } catch {
      message.error('重试失败，请稍后再试')
    } finally {
      // IPC reject 也要收尾，否则 id 永久留在 retryingIds，卡片卡在「正在重试」且菜单永久禁用。
      endTask(retryingIds, bookId)
    }
  }

  async function handleCheckUpdate(bookId: string) {
    if (hasTask(checkingIds.value, bookId) || hasTask(activeDownloadIds.value, bookId)) return
    startTask(checkingIds, bookId)
    try {
      const res = await window.api.download.checkUpdate(bookId)
      endTask(checkingIds, bookId)
      if (res.ok && (res.added > 0 || (res.changed ?? 0) > 0)) {
        startTask(activeDownloadIds, bookId)
        const i = books.value.findIndex((b) => b.id === bookId)
        if (i >= 0) {
          const cur = books.value[i]
          books.value[i] = {
            ...cur,
            chapterCount: applyAddedChapterCount(cur.chapterCount, res.added),
          }
        }
      }
      checkMsg.value = { ...checkMsg.value, [bookId]: checkUpdateMessage(res) }
      checkErr.value = { ...checkErr.value, [bookId]: !res.ok }
      if (!res.ok && checkUpdateNeedsBrowse((res as { code?: FailCode }).code)) {
        message.warning(res.message)
        const detail = await window.api.library.get(bookId)
        emit('go-browse', detail.book?.sourceUrl)
      }
      if (res.ok && res.added > 0) await refresh()
    } catch (e: unknown) {
      const text = e instanceof Error ? e.message : String(e)
      checkMsg.value = { ...checkMsg.value, [bookId]: text || '检查更新失败' }
      checkErr.value = { ...checkErr.value, [bookId]: true }
    } finally {
      endTask(checkingIds, bookId)
    }
  }

  function openInboxRow(bookId: string): void {
    emit('open-book', bookId)
  }

  async function toggleUpdatePaused(bookId: string): Promise<void> {
    const book = books.value.find((item) => item.id === bookId)
    if (!book) return
    const paused = !book.updatePaused
    const res = await window.api.library.setUpdatePaused(bookId, paused)
    if (!res.ok) {
      message.error(res.message || '保存追更状态失败')
      return
    }
    await refresh()
  }

  async function restoreIgnoredTitles(bookId: string): Promise<void> {
    const book = books.value.find((item) => item.id === bookId)
    if (!book) return
    for (const title of book.ignoredChapterTitles ?? []) {
      const res = await window.api.library.setUpdatePaused(bookId, false, title, false)
      if (!res.ok) {
        message.error(res.message || '恢复番外失败')
        return
      }
    }
    await refresh()
    message.success('已恢复被忽略的番外标题')
  }

  async function handleExport(bookId: string, format: 'txt' | 'epub') {
    if (hasTask(exportingIds.value, bookId)) return
    const { filePaths } = await window.api.dialog.openDirectory('选择导出目录')
    const dest = filePaths?.[0]
    if (!dest) return
    startTask(exportingIds, bookId)
    try {
      const res = await window.api.library.export(bookId, format, dest)
      if (res.ok) {
        if (res.skippedChapters > 0) {
          message.warning(
            `已导出到 ${res.path}（导出 ${res.exportedChapters} 章，跳过 ${res.skippedChapters} 章未下载/为空）`,
          )
        } else message.success(`已导出到 ${res.path}`)
      }
      else message.error(res.message || '导出失败')
    } finally {
      endTask(exportingIds, bookId)
    }
  }

  /**
   * 把一本书的读书产物推到 Crafty（概览、人物与伏笔、章节笔记、划线批注）。
   * 第二次推同一本会更新上次那篇；正文不出本机，这里也不碰目录选择。
   */
  async function handleCraftPush(bookId: string) {
    if (hasTask(craftPushingIds.value, bookId)) return
    startTask(craftPushingIds, bookId)
    try {
      const res = await window.api.craft.push(bookId)
      if (res.ok) {
        message.success(res.result.created ? '已推送到 Crafty（新建一篇）' : '已推送到 Crafty（更新上次那篇）')
      } else {
        message.error(res.message || '推送失败')
      }
    } catch (e) {
      message.error(userFacingError(e, '推送失败，请稍后重试'))
    } finally {
      endTask(craftPushingIds, bookId)
    }
  }

  return {
    retryingIds,
    checkingIds,
    exportingIds,
    craftPushingIds,
    activeDownloadIds,
    checkMsg,
    checkErr,
    updateInbox,
    failedOpen,
    failedTitle,
    failedBookId,
    failedRows,
    blockedByBook,
    unblockingIds,
    failedGroups,
    checkAllLoading,
    checkAllStatus,
    handleCheckAll,
    handleCancelCheckAll,
    failLabel,
    reloadFailedRows,
    openFailedList,
    hasTask,
    startTask,
    endTask,
    clearBlocked,
    handleOpenUnblock,
    handleResumeUnblock,
    handleCancelDownload,
    handleRetry,
    handleCheckUpdate,
    openInboxRow,
    toggleUpdatePaused,
    restoreIgnoredTitles,
    handleExport,
    handleCraftPush,
  }
}
