import { computed, ref } from 'vue'
import type { ReadingStatsView, TrashItem } from '@shared/types'

type LibraryMessage = {
  error: (text: string) => void
  success: (text: string) => void
}

/**
 * 书库页的「回收站 + 阅读统计」域：移入回收站、回收站列表/还原/彻底清除，
 * 以及最近 30 天阅读统计的读取与时长/字数/字节格式化。
 *
 * 从 Library.vue 整块搬出来；消息与整页刷新由 Library.vue 注入，
 * 模板沿用同名变量。
 */
export interface LibraryTrashStatsDeps {
  message: LibraryMessage
  refresh: () => Promise<void>
}

export function useLibraryTrashStats(deps: LibraryTrashStatsDeps) {
  const { message, refresh } = deps

  async function handleDelete(bookId: string) {
    try {
      const res = await window.api.library.delete(bookId)
      if (res && 'ok' in res && res.ok === false) {
        message.error(res.message || '删除失败')
        return
      }
      message.success('已移入回收站')
      await refresh()
    } catch {
      message.error('删除失败，请稍后重试')
    }
  }

  // 回收站
  const trashOpen = ref(false)
  const trashLoading = ref(false)
  const trashItems = ref<TrashItem[]>([])

  async function openTrash() {
    trashOpen.value = true
    await reloadTrash()
  }

  // 阅读统计
  const statsOpen = ref(false)
  const statsLoading = ref(false)
  const statsView = ref<ReadingStatsView | null>(null)

  async function openStats() {
    statsOpen.value = true
    statsLoading.value = true
    try {
      const res = await window.api.library.getReadingStats(30)
      statsView.value = res.ok ? res.stats : null
      if (!res.ok) message.error(res.message || '读取阅读统计失败')
    } catch {
      statsView.value = null
      message.error('读取阅读统计失败，请稍后重试')
    } finally {
      statsLoading.value = false
    }
  }

  /** 秒 → 「X 小时 Y 分钟」/「Y 分钟」/「Z 秒」。 */
  function fmtDuration(seconds: number): string {
    const total = Math.max(0, Math.round(seconds))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    if (h > 0) return `${h} 小时 ${m} 分钟`
    if (m > 0) return `${m} 分钟`
    return `${total} 秒`
  }

  function fmtChars(chars: number): string {
    const n = Math.max(0, Math.round(chars))
    return n >= 10_000 ? `${(n / 10_000).toFixed(1)} 万字` : `${n} 字`
  }

  /** 最近 30 天里最大的一天时长：热力条按它取相对高度。 */
  const statsMaxSeconds = computed(() => {
    const days = statsView.value?.days ?? []
    return Math.max(1, ...days.map((d) => d.seconds))
  })

  async function reloadTrash() {
    trashLoading.value = true
    try {
      const res = await window.api.library.listTrash()
      if (res.ok) trashItems.value = res.items
      else message.error(res.message || '读取回收站失败')
    } catch {
      message.error('读取回收站失败，请稍后重试')
    } finally {
      trashLoading.value = false
    }
  }

  function fmtTrashedAt(iso: string): string {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN')
  }

  /** 回收站占用：删掉的书还占着同一块盘，界面得让人看得见。 */
  const trashTotalBytes = computed(() => trashItems.value.reduce((sum, item) => sum + (item.sizeBytes || 0), 0))

  function fmtBytes(n: number): string {
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
  }

  async function handleRestore(name: string) {
    try {
      const res = await window.api.library.restoreTrash(name)
      if (res.ok) {
        message.success('已还原到书库')
        await Promise.all([reloadTrash(), refresh()])
      } else {
        message.error(res.message || '还原失败')
      }
    } catch {
      message.error('还原失败，请稍后重试')
    }
  }

  async function handlePurge(name?: string) {
    try {
      const res = await window.api.library.purgeTrash(name)
      if (res.ok) {
        message.success(name ? '已彻底清除' : `已清空回收站（${res.purged} 项）`)
        await reloadTrash()
      } else {
        message.error(res.message || '清除失败')
      }
    } catch {
      message.error('清除失败，请稍后重试')
    }
  }

  return {
    handleDelete,
    trashOpen,
    trashLoading,
    trashItems,
    openTrash,
    statsOpen,
    statsLoading,
    statsView,
    openStats,
    fmtDuration,
    fmtChars,
    statsMaxSeconds,
    reloadTrash,
    fmtTrashedAt,
    trashTotalBytes,
    fmtBytes,
    handleRestore,
    handlePurge,
  }
}
