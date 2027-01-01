import { ref } from 'vue'
import type { AiChunkEvent, AiDoneEvent, BookListItem } from '@shared/types'
import { aiSaveRecoveryActive } from '../../aiSaveRecoveryLock'

type LibraryMessage = {
  error: (text: string) => void
}

type LibraryEmit = {
  (e: 'open-book', bookId: string): void
}

/**
 * 书库页的「前情提要」域：提要弹窗的打开/停止/刷新，以及 AI 流式增量与
 * 终态事件的落位（停止后重读已保存的提要）。
 *
 * 从 Library.vue 整块搬出来；消息与打开书的出口由 Library.vue 注入，
 * 模板沿用同名变量。ai.onChunk/onDone 订阅仍在 Library.vue 的挂载接线
 * 里，回调进这里的 onRecapAiChunk/onRecapAiDone。
 */
export interface LibraryRecapDeps {
  message: LibraryMessage
  emit: LibraryEmit
}

export function useLibraryRecap(deps: LibraryRecapDeps) {
  const { message, emit } = deps

  const recapOpen = ref(false)
  const recapBook = ref<BookListItem | null>(null)
  const recapText = ref('')
  const recapJobId = ref('')
  const recapStopping = ref(false)

  /** 前情提要弹窗的取数序号：await 期间又开了另一本时，旧结果不能覆盖新弹窗。 */
  let recapSeq = 0

  async function openRecap(item: BookListItem) {
    recapBook.value = item
    recapOpen.value = true
    if (!item.progress?.chapterId) {
      recapText.value = '还没有阅读进度，打开阅读器读几章再来。'
      return
    }
    const seq = ++recapSeq
    try {
      const res = await window.api.ai.getSummaries(item.id)
      if (seq !== recapSeq) return
      recapText.value = res.ok
        ? res.summaries.storySoFar?.text || '还没有前情提要。请先「生成本章摘要」，再点「刷新看到这里」。'
        : res.message
    } catch {
      if (seq !== recapSeq) return
      recapText.value = '读取前情提要失败，请稍后重试'
    }
  }

  function stopRecap() {
    if (!recapJobId.value) return
    recapStopping.value = true
    void window.api.ai.cancel(recapJobId.value)
  }

  function openRecapBook() {
    if (recapBook.value) emit('open-book', recapBook.value.id)
  }

  async function refreshRecap() {
    const item = recapBook.value
    if (!item?.progress?.chapterId || aiSaveRecoveryActive.value) return
    const res = await window.api.ai.storySoFar(item.id, item.progress.chapterId)
    if (!res.ok) return message.error(res.message)
    recapStopping.value = false
    recapJobId.value = res.jobId
    recapText.value = ''
  }

  function onRecapAiChunk({ jobId, delta }: AiChunkEvent): void {
    if (jobId === recapJobId.value) recapText.value += delta
  }

  function onRecapAiDone(event: AiDoneEvent): void {
    if (event.jobId !== recapJobId.value) return
    recapJobId.value = ''
    if (recapStopping.value) {
      recapStopping.value = false
      if (recapBook.value) void openRecap(recapBook.value)
      return
    }
    recapText.value = event.ok ? event.text : `错误：${event.message}`
  }

  return {
    recapOpen,
    recapBook,
    recapText,
    recapJobId,
    recapStopping,
    openRecap,
    stopRecap,
    openRecapBook,
    refreshRecap,
    onRecapAiChunk,
    onRecapAiDone,
  }
}
