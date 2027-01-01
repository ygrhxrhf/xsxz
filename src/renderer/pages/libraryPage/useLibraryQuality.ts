import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { BookListItem, QualityIssue, QualityReport } from '@shared/types'

type LibraryMessage = {
  error: (text: string) => void
  success: (text: string) => void
  info: (text: string) => void
}

/**
 * 书库页的「质量检查 + 正文修复」域：单本审计报告、补缺章、单章修复面板
 * （改址重提取、AI 清理预览、恢复原文）与忽略番外标题。
 *
 * 从 Library.vue 整块搬出来；书库列表、消息与整页刷新由 Library.vue 注入，
 * 模板沿用同名变量。下载完成后的静默复检由 Library.vue 的进度接线回调
 * checkQuality。
 */
export interface LibraryQualityDeps {
  books: Ref<BookListItem[]>
  message: LibraryMessage
  refresh: () => Promise<void>
}

export function useLibraryQuality(deps: LibraryQualityDeps) {
  const { books, message, refresh } = deps

  const qualityOpen = ref(false)
  const qualityLoading = ref(false)
  const qualityReport = ref<QualityReport | null>(null)
  const qualityBookTitle = ref('')
  const qualityCounts = ref<Record<string, number>>({})
  const repairOpen = ref(false)
  const repairIssue = ref<QualityIssue | null>(null)
  const repairBody = ref('')
  const repairUrl = ref('')
  const originalUrl = ref('')
  const repairPreview = ref<{ body: string; version: string } | null>(null)
  const missingBusy = ref(false)
  const repairable = computed(() =>
    (qualityReport.value?.issues || []).filter((i) => i.kind === 'missingFile' || i.kind === 'failedDownload'),
  )
  const qualityDownload = computed(
    () => books.value.find((b) => b.id === qualityReport.value?.bookId)?.importType === 'download',
  )
  const qualityIgnored = computed(() => {
    const book = books.value.find((b) => b.id === qualityReport.value?.bookId)
    return book?.ignoredChapterTitles ?? []
  })
  watch(repairUrl, () => {
    repairPreview.value = null
  })
  const repairCanUndo = ref(false)
  const repairSaving = ref(false)
  const qualityCleanPreview = ref('')
  const qualityCleanLoading = ref(false)
  const qualityCleanConfirmation = ref('')

  let qualityEpoch = 0
  async function checkQuality(bookId: string, show = true, compareCatalog = false) {
    if (!show && qualityReport.value?.bookId !== bookId) return
    const epoch = ++qualityEpoch
    qualityLoading.value = true
    try {
      const res = await window.api.library.audit(bookId, compareCatalog)
      if (epoch !== qualityEpoch) return
      if (!res.ok) {
        message.error(res.message)
        return
      }
      qualityReport.value = res.report
      qualityBookTitle.value = books.value.find((book) => book.id === bookId)?.title || ''
      qualityCounts.value = { ...qualityCounts.value, [bookId]: res.report.issues.length }
      if (show) qualityOpen.value = true
    } catch {
      message.error('质量检查失败，请稍后重试')
    } finally {
      if (epoch === qualityEpoch) qualityLoading.value = false
    }
  }

  // 只补空缺；正常正文、疑似短章和改址候选不参与批处理。
  async function fillMissing() {
    const bookId = qualityReport.value?.bookId
    if (!bookId || missingBusy.value) return
    const items = [...repairable.value]
    missingBusy.value = true
    try {
      const { book } = await window.api.library.get(bookId)
      const urls = new Map(book?.chapters.map((ch) => [ch.id, ch.url]))
      let count = 0
      for (const issue of items) {
        if (!qualityOpen.value || qualityReport.value?.bookId !== bookId) break
        const url = urls.get(issue.chapterId)
        if (!url) continue
        const result = await window.api.download.redownloadChapter(bookId, issue.chapterId, url, { missingOnly: true })
        if (result.ok) count++
      }
      message.info(`已补回 ${count} 章，未补回 ${items.length - count} 章`)
    } catch {
      message.error('补章中断，请重新检查')
    } finally {
      missingBusy.value = false
      await checkQuality(bookId, false)
      await refresh()
    }
  }

  async function openRepair(issue: QualityIssue) {
    const bookId = qualityReport.value?.bookId
    if (!bookId) return
    let chapter: Awaited<ReturnType<typeof window.api.library.readChapter>>
    let book: Awaited<ReturnType<typeof window.api.library.get>>
    try {
      ;[chapter, book] = await Promise.all([
        window.api.library.readChapter(bookId, issue.chapterId),
        window.api.library.get(bookId),
      ])
    } catch {
      // 任一 IPC reject 都要给反馈，否则弹窗永不打开，用户点了「修复」像没反应。
      message.error('打开修复面板失败，请稍后重试')
      return
    }
    repairIssue.value = issue
    repairBody.value = chapter.chapter?.body || ''
    qualityCleanPreview.value = ''
    qualityCleanConfirmation.value = ''
    repairCanUndo.value = Boolean(chapter.chapter?.bodyRaw && chapter.chapter.bodyRaw !== chapter.chapter.body)
    originalUrl.value = book.book?.chapters.find((item) => item.id === issue.chapterId)?.url || ''
    repairUrl.value = issue.suggestedUrl || originalUrl.value
    repairPreview.value = null
    repairOpen.value = true
  }

  async function previewQualityClean(confirm = false) {
    const bookId = qualityReport.value?.bookId
    const issue = repairIssue.value
    if (!bookId || !issue || issue.kind !== 'suspectedAd' || repairBody.value.replace(/\s+/g, '').length < 500) return
    // 已在跑就别再进：连点「确认生成」会并发两次 AI 调用，白花额度。
    if (qualityCleanLoading.value) return
    qualityCleanLoading.value = true
    try {
      const result = await window.api.ai.clean(bookId, issue.chapterId, confirm)
      if (result.ok) {
        qualityCleanPreview.value = result.result.cleaned
        qualityCleanConfirmation.value = ''
      } else if ('confirmationRequired' in result && result.confirmationRequired) {
        qualityCleanConfirmation.value = `${result.message} 约 ${result.budget.estimatedTokens} tokens（估算）。`
      } else {
        message.error(result.message)
      }
    } catch {
      message.error('生成清理预览失败，请稍后重试')
    } finally {
      qualityCleanLoading.value = false
    }
  }

  async function applyQualityClean() {
    const bookId = qualityReport.value?.bookId
    const issue = repairIssue.value
    if (!bookId || !issue || !qualityCleanPreview.value.trim()) return
    repairSaving.value = true
    try {
      const result = await window.api.library.updateChapterBody(bookId, issue.chapterId, qualityCleanPreview.value)
      if (result?.ok === false) {
        message.error(result.message || '应用失败')
        return
      }
      repairBody.value = qualityCleanPreview.value
      qualityCleanPreview.value = ''
      repairCanUndo.value = true
      await checkQuality(bookId, false)
      message.success('已应用清理结果；可恢复原始正文')
    } finally {
      repairSaving.value = false
    }
  }

  async function saveRepairBody() {
    const bookId = qualityReport.value?.bookId
    const issue = repairIssue.value
    if (!bookId || !issue || !repairBody.value.trim()) return
    repairSaving.value = true
    try {
      const res = await window.api.library.repairChapterBody(bookId, issue.chapterId, repairBody.value)
      if (!res.ok) {
        message.error(res.message || '保存失败')
        return
      }
      message.success('正文已保存；原有标记会在打开章节时重新定位')
      repairOpen.value = false
      await checkQuality(bookId, false)
      await refresh()
    } finally {
      repairSaving.value = false
    }
  }

  async function redownloadRepairChapter(apply = false) {
    const bookId = qualityReport.value?.bookId
    const issue = repairIssue.value
    if (!bookId || !issue) return
    repairSaving.value = true
    try {
      const res = await window.api.download.redownloadChapter(
        bookId,
        issue.chapterId,
        repairUrl.value,
        apply && repairPreview.value ? { expectedVersion: repairPreview.value.version } : { previewOnly: true },
      )
      if (res.ok && res.preview) {
        repairPreview.value = res.preview
        return
      }
      if (!res.ok) {
        message.error(res.message || '重新提取失败；旧正文已保留')
        return
      }
      const updated = await window.api.library.readChapter(bookId, issue.chapterId)
      repairBody.value = updated.chapter?.body || ''
      repairCanUndo.value = Boolean(updated.chapter?.bodyRaw && updated.chapter.bodyRaw !== repairBody.value)
      originalUrl.value = repairUrl.value
      repairPreview.value = null
      message.success(repairCanUndo.value ? '本章已重新提取，可恢复原有正文' : '本章已重新提取')
      await checkQuality(bookId, false)
      await refresh()
    } catch {
      message.error('重新提取失败，请重新检查正文')
    } finally {
      repairSaving.value = false
    }
  }

  async function undoRepairBody() {
    const bookId = qualityReport.value?.bookId
    const issue = repairIssue.value
    if (!bookId || !issue || !repairCanUndo.value) return
    repairSaving.value = true
    try {
      const res = await window.api.library.updateChapterBody(bookId, issue.chapterId, '', true)
      if (res?.ok === false) {
        message.error(res.message || '撤销失败')
        return
      }
      const chapter = await window.api.library.readChapter(bookId, issue.chapterId)
      repairBody.value = chapter.chapter?.body || ''
      repairCanUndo.value = false
      await checkQuality(bookId, false)
      message.success('已恢复原始正文')
    } finally {
      repairSaving.value = false
    }
  }

  async function ignoreCatalogTitle(title: string): Promise<void> {
    const bookId = qualityReport.value?.bookId
    if (!bookId) return
    const res = await window.api.library.setUpdatePaused(bookId, false, title, true)
    if (!res.ok) {
      message.error(res.message || '忽略番外失败')
      return
    }
    await refresh()
    message.success(`已忽略《${title}》，后续追更不再提示`)
  }

  return {
    qualityOpen,
    qualityLoading,
    qualityReport,
    qualityBookTitle,
    qualityCounts,
    repairOpen,
    repairIssue,
    repairBody,
    repairUrl,
    originalUrl,
    repairPreview,
    missingBusy,
    repairable,
    qualityDownload,
    qualityIgnored,
    repairCanUndo,
    repairSaving,
    qualityCleanPreview,
    qualityCleanLoading,
    qualityCleanConfirmation,
    checkQuality,
    fillMissing,
    openRepair,
    previewQualityClean,
    applyQualityClean,
    saveRepairBody,
    redownloadRepairChapter,
    undoRepairBody,
    ignoreCatalogTitle,
  }
}
