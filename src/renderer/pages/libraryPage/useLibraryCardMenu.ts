import type { Ref } from 'vue'
import type { DropdownOption } from 'naive-ui'
import type { BookListItem, QualityReport } from '@shared/types'
import { libraryFailureLabel, libraryMenuEntries, type LibraryMenuKey } from '../libraryCard'

/**
 * 书库页的「卡片菜单」域：卡片上的运行状态文案、更多操作菜单的条目组装
 * （按在跑任务禁用、质量问题数角标）与菜单动作分发。
 *
 * 从 Library.vue 整块搬出来；各域的任务登记与动作由 Library.vue 注入，
 * 模板沿用同名变量。菜单条目本身的真源仍是 libraryCard.libraryMenuEntries。
 */
export interface LibraryCardMenuDeps {
  checkingIds: Ref<string[]>
  retryingIds: Ref<string[]>
  exportingIds: Ref<string[]>
  craftPushingIds: Ref<string[]>
  activeDownloadIds: Ref<string[]>
  checkMsg: Ref<Record<string, string>>
  coverGenEnabled: Ref<boolean>
  coverGenIds: Ref<string[]>
  qualityCounts: Ref<Record<string, number>>
  qualityLoading: Ref<boolean>
  qualityReport: Ref<QualityReport | null>
  deleteConfirmId: Ref<string | null>
  hasTask: (ids: string[], bookId: string) => boolean
  openEdit: (book: BookListItem) => void
  generateCoverFor: (book: BookListItem) => Promise<boolean>
  openRecap: (book: BookListItem) => Promise<void>
  checkQuality: (bookId: string) => Promise<void>
  handleCheckUpdate: (bookId: string) => Promise<void>
  handleRetry: (bookId: string) => Promise<void>
  openFailedList: (bookId: string, title: string) => Promise<void>
  handleExport: (bookId: string, format: 'txt' | 'epub') => Promise<void>
  handleCraftPush: (bookId: string) => Promise<void>
}

export function useLibraryCardMenu(deps: LibraryCardMenuDeps) {
  const {
    checkingIds,
    retryingIds,
    exportingIds,
    craftPushingIds,
    activeDownloadIds,
    checkMsg,
    coverGenEnabled,
    coverGenIds,
    qualityCounts,
    qualityLoading,
    qualityReport,
    deleteConfirmId,
    hasTask,
    openEdit,
    generateCoverFor,
    openRecap,
    checkQuality,
    handleCheckUpdate,
    handleRetry,
    openFailedList,
    handleExport,
    handleCraftPush,
  } = deps

  function cardTaskLabel(book: BookListItem): string {
    if (hasTask(checkingIds.value, book.id)) return '正在检查更新…'
    if (hasTask(retryingIds.value, book.id)) return '正在重试失败章…'
    if (hasTask(exportingIds.value, book.id)) return '正在导出…'
    if (hasTask(craftPushingIds.value, book.id)) return '正在推送到 Crafty…'
    if (hasTask(activeDownloadIds.value, book.id)) return '正在下载新章节…'
    return checkMsg.value[book.id] || libraryFailureLabel(book)
  }

  function cardMenuOptions(book: BookListItem): DropdownOption[] {
    return libraryMenuEntries(book)
      .filter((entry) => entry !== 'gen-cover' || coverGenEnabled.value)
      .map((entry) => {
        if (entry.startsWith('divider-')) return { type: 'divider', key: entry }
        if (entry === 'gen-cover') {
          const running = hasTask(coverGenIds.value, book.id)
          return { label: running ? '正在生成封面…' : '生成 AI 封面', key: entry, disabled: running }
        }
        if (entry === 'edit') return { label: '编辑信息', key: entry }
        if (entry === 'recap') return { label: '前情提要', key: entry }
        if (entry === 'quality')
          return {
            label: `检查质量${qualityCounts.value[book.id] ? `（${qualityCounts.value[book.id]}）` : ''}`,
            key: entry,
            disabled: qualityLoading.value && qualityReport.value?.bookId === book.id,
          }
        if (entry === 'check-update') {
          const running = hasTask(checkingIds.value, book.id) || hasTask(activeDownloadIds.value, book.id)
          return { label: running ? '正在检查更新…' : '检查更新', key: entry, disabled: running }
        }
        if (entry === 'retry-failed') {
          const running = hasTask(retryingIds.value, book.id) || hasTask(activeDownloadIds.value, book.id)
          return { label: running ? '正在重试失败章…' : '重试失败章', key: entry, disabled: running }
        }
        if (entry === 'view-failed') return { label: '查看失败章', key: entry }
        if (entry === 'craft-push') {
          const running = hasTask(craftPushingIds.value, book.id)
          return { label: running ? '正在推送到 Crafty…' : '推送到 Crafty', key: entry, disabled: running }
        }
        if (entry === 'export-txt' || entry === 'export-epub') {
          const running = hasTask(exportingIds.value, book.id)
          const format = entry === 'export-txt' ? 'txt' : 'epub'
          return { label: running ? `正在导出 ${format}…` : `导出 ${format}`, key: entry, disabled: running }
        }
        return { label: '移入回收站', key: entry }
      })
  }

  function handleCardMenu(book: BookListItem, key: string | number) {
    const action = String(key) as LibraryMenuKey
    if (action === 'edit') openEdit(book)
    else if (action === 'gen-cover') void generateCoverFor(book)
    else if (action === 'recap') void openRecap(book)
    else if (action === 'quality') void checkQuality(book.id)
    else if (action === 'check-update') void handleCheckUpdate(book.id)
    else if (action === 'retry-failed') void handleRetry(book.id)
    else if (action === 'view-failed') void openFailedList(book.id, book.title)
    else if (action === 'export-txt') void handleExport(book.id, 'txt')
    else if (action === 'export-epub') void handleExport(book.id, 'epub')
    else if (action === 'craft-push') void handleCraftPush(book.id)
    else if (action === 'trash') deleteConfirmId.value = book.id
  }

  return {
    cardTaskLabel,
    cardMenuOptions,
    handleCardMenu,
  }
}
