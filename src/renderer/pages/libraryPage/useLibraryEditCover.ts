import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { BookListItem } from '@shared/types'
import { mapLibraryCoverError, normalizeEditTags } from '../libraryCard'

type LibraryMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}

/**
 * 书库页的「编辑信息 + AI 封面」域：编辑弹窗（书名/作者/标签/手动封面）与
 * AI 生成封面（单本与批量补齐队列）。
 *
 * 从 Library.vue 整块搬出来；书库列表、消息、整页刷新与任务查询由
 * Library.vue 注入，模板沿用同名变量。coverGenEnabled 由整页刷新按设置
 * 写入，卡片菜单据此决定是否给生成入口。
 */
export interface LibraryEditCoverDeps {
  books: Ref<BookListItem[]>
  message: LibraryMessage
  refresh: () => Promise<void>
  hasTask: (ids: string[], bookId: string) => boolean
}

export function useLibraryEditCover(deps: LibraryEditCoverDeps) {
  const { books, message, refresh, hasTask } = deps

  /** AI 生成封面：设置里开启才给入口。 */
  const coverGenEnabled = ref(false)
  const coverGenIds = ref<string[]>([])
  const coverBatchRunning = ref(false)
  const coverBatchTotal = ref(0)
  const coverBatchDone = ref(0)
  const coverBatchFailed = ref(0)
  let coverBatchCancelled = false
  /** 一次批量最多跑多少本：1048 本书全跑一遍是几百块钱，先给个谨慎的上限。 */
  const COVER_BATCH_LIMIT = 200

  const editOpen = ref(false)
  const editSaving = ref(false)
  const editCoverSaving = ref(false)
  const editBookId = ref('')
  const editTitle = ref('')
  const editAuthor = ref('')
  const editTags = ref<string[]>([])

  function openEdit(book: BookListItem) {
    if (editSaving.value || editCoverSaving.value) return
    editBookId.value = book.id
    editTitle.value = book.title
    editAuthor.value = book.author || ''
    editTags.value = normalizeEditTags(book.tags || [])
    editOpen.value = true
  }

  function closeEdit() {
    if (editSaving.value || editCoverSaving.value) return
    editOpen.value = false
    editBookId.value = ''
  }

  function onEditShow(show: boolean) {
    if (show) return
    if (editSaving.value || editCoverSaving.value) {
      editOpen.value = true
      return
    }
    closeEdit()
  }

  function onEditTagsUpdate(next: string[]) {
    editTags.value = normalizeEditTags(next)
  }

  function onTagInputKeydown(e: KeyboardEvent) {
    if (e.key !== ',' && e.key !== '，') return
    e.preventDefault()
    const target = e.target as HTMLInputElement | null
    const draft = target?.value || ''
    editTags.value = normalizeEditTags([...editTags.value, draft])
    if (target) target.value = ''
  }

  async function pickCover() {
    if (editSaving.value || editCoverSaving.value || !editBookId.value) return
    let sourcePath: string | null
    try {
      sourcePath = await window.api.library.pickCoverFile()
    } catch {
      message.error('保存失败，已保留原来的信息')
      return
    }
    if (sourcePath == null) return
    editCoverSaving.value = true
    try {
      const res = await window.api.library.setCover({
        bookId: editBookId.value,
        sourcePath,
      })
      if (res && 'ok' in res && res.ok) {
        message.success('已保存')
        await refresh()
      } else {
        message.error(mapLibraryCoverError(res && 'message' in res ? res.message : ''))
      }
    } catch {
      message.error('保存失败，已保留原来的信息')
    } finally {
      editCoverSaving.value = false
    }
  }

  async function saveEdit() {
    if (editSaving.value || editCoverSaving.value || !editBookId.value) return
    const title = editTitle.value.trim()
    if (!title) {
      message.error('书名不能为空')
      return
    }
    editSaving.value = true
    try {
      const res = await window.api.library.updateMeta({
        bookId: editBookId.value,
        title,
        author: editAuthor.value.trim(),
        tags: normalizeEditTags(editTags.value),
      })
      if (res && 'ok' in res && res.ok) {
        message.success('已保存')
        editOpen.value = false
        editBookId.value = ''
        await refresh()
      } else {
        message.error('保存失败，已保留原来的信息')
      }
    } catch {
      message.error('保存失败，已保留原来的信息')
    } finally {
      editSaving.value = false
    }
  }

  /** 没有封面的书：批量补齐只跑这些，已有的书不重复花额度。 */
  const missingCoverBooks = computed(() => books.value.filter((book) => !book.coverPath))

  async function generateCoverFor(book: BookListItem, opts: { silent?: boolean } = {}): Promise<boolean> {
    if (hasTask(coverGenIds.value, book.id)) return false
    coverGenIds.value = [...coverGenIds.value, book.id]
    try {
      const res = await window.api.library.generateCover(book.id)
      if ('ok' in res && res.ok) {
        const target = books.value.find((item) => item.id === book.id)
        if (target) target.coverPath = res.coverPath
        return true
      }
      if (!opts.silent) message.error(('message' in res && res.message) || '生成封面失败')
      return false
    } catch {
      if (!opts.silent) message.error('生成封面失败')
      return false
    } finally {
      coverGenIds.value = coverGenIds.value.filter((id) => id !== book.id)
    }
  }

  /** 批量补齐：渲染层自己排队（并发 2），随时可停；不加主进程任务队列，关页即结束。 */
  async function startCoverBatch(): Promise<void> {
    if (coverBatchRunning.value) {
      coverBatchCancelled = true
      return
    }
    const targets = missingCoverBooks.value.filter((book) => book.status !== 'downloading').slice(0, COVER_BATCH_LIMIT)
    if (!targets.length) return
    coverBatchRunning.value = true
    coverBatchCancelled = false
    coverBatchTotal.value = targets.length
    coverBatchDone.value = 0
    coverBatchFailed.value = 0
    let cursor = 0
    const worker = async () => {
      while (!coverBatchCancelled && cursor < targets.length) {
        const book = targets[cursor]
        cursor += 1
        const ok = await generateCoverFor(book, { silent: true })
        if (ok) coverBatchDone.value += 1
        else coverBatchFailed.value += 1
      }
    }
    try {
      await Promise.all([worker(), worker()])
    } finally {
      const cancelled = coverBatchCancelled
      coverBatchRunning.value = false
      const done = coverBatchDone.value
      const failed = coverBatchFailed.value
      if (cancelled) message.info(`已停止：生成 ${done} 张，失败 ${failed} 张`)
      else if (failed) message.warning(`已生成 ${done} 张封面，${failed} 张失败（多为模型不支持或额度问题）`)
      else message.success(`已生成 ${done} 张封面`)
    }
  }

  return {
    coverGenEnabled,
    coverGenIds,
    coverBatchRunning,
    coverBatchTotal,
    coverBatchDone,
    coverBatchFailed,
    COVER_BATCH_LIMIT,
    editOpen,
    editSaving,
    editCoverSaving,
    editBookId,
    editTitle,
    editAuthor,
    editTags,
    openEdit,
    closeEdit,
    onEditShow,
    onEditTagsUpdate,
    onTagInputKeydown,
    pickCover,
    saveEdit,
    missingCoverBooks,
    generateCoverFor,
    startCoverBatch,
  }
}
