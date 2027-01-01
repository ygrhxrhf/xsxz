import { watch, type Ref } from 'vue'
import type { AiChunkEvent, AiDoneEvent, DownloadProgress } from '@shared/types'
import type { useWebReading } from './useWebReading'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}
type WebReading = ReturnType<typeof useWebReading>

/**
 * 网页阅读模式的「选区问 AI + AI 面板」域：翻译/解释的流式 job、解释存回备注、
 * 当前网页书是否已下载的判定，以及面板到下载流程的转交。
 *
 * 从 Browse.vue 整块搬出来；AI 状态来自 useWebReading，下载与打开书的动作由
 * Browse.vue 注入，模板沿用同名变量。流式事件订阅仍在 Browse.vue 的 onMounted，
 * 经 onWebAiChunk / onWebAiDone 进来，只认当前 job。
 */
export interface BrowseWebAiDeps {
  message: BrowseMessage
  selPopup: WebReading['selPopup']
  webMarks: WebReading['webMarks']
  currentMarkUrl: WebReading['currentMarkUrl']
  webAiResult: WebReading['webAiResult']
  webAiTitle: WebReading['webAiTitle']
  webAiLoading: WebReading['webAiLoading']
  webAiPanelOpen: WebReading['webAiPanelOpen']
  webBookDownloadedId: WebReading['webBookDownloadedId']
  webBookDownloadChecked: WebReading['webBookDownloadChecked']
  readingChapter: WebReading['readingChapter']
  readingPage: WebReading['readingPage']
  readingPanel: WebReading['readingPanel']
  downloadProgress: Ref<DownloadProgress | null>
  closeSelectionTools: (clear?: boolean) => void
  startDownload: () => Promise<void>
  emit: (e: 'open-book', bookId: string) => void
}

export function useBrowseWebAi(deps: BrowseWebAiDeps) {
  const {
    message,
    selPopup,
    webMarks,
    currentMarkUrl,
    webAiResult,
    webAiTitle,
    webAiLoading,
    webAiPanelOpen,
    webBookDownloadedId,
    webBookDownloadChecked,
    readingChapter,
    readingPage,
    readingPanel,
    downloadProgress,
    closeSelectionTools,
    startDownload,
    emit,
  } = deps

  let webAiJobId = ''

  // ---------------------------------------------------------------------------
  // 网页阅读模式：选区问 AI（无书库条目，只做翻译与解释）
  // ---------------------------------------------------------------------------

  function stopWebAi() {
    if (webAiJobId) void window.api.ai.cancel()
    webAiJobId = ''
    webAiLoading.value = false
  }

  async function askWebAi(kind: 'translate' | 'explain') {
    const excerpt = selPopup.value?.excerpt
    if (!excerpt) return
    const title = kind === 'translate' ? '翻译选中文字' : '解释这段'
    webAiTitle.value = title
    webAiResult.value = ''
    webAiLoading.value = true
    closeSelectionTools()
    const res =
      kind === 'translate' ? await window.api.ai.translateStream(excerpt) : await window.api.ai.explainText(excerpt)
    if (!res.ok) {
      webAiLoading.value = false
      webAiResult.value = `错误：${res.message}`
      return
    }
    webAiJobId = res.jobId
  }

  /** 把 AI 解释存回读者当初选中的同一区间（noteSource: 'ai'）。 */
  async function saveWebAiAsNote() {
    const sel = selPopup.value?.range
    const text = webAiResult.value.trim()
    if (!sel || !text || !currentMarkUrl.value) {
      message.info('没有可存回的解释')
      return
    }
    const res = await window.api.webAnnotations.add({
      url: currentMarkUrl.value,
      kind: 'highlight',
      start: sel.start,
      end: sel.end,
      excerpt: sel.text,
      note: text,
      noteSource: 'ai',
    })
    if (res.ok) {
      webMarks.value = [...webMarks.value, res.item]
      message.success('已存回备注')
      webAiResult.value = ''
      webAiTitle.value = ''
    } else message.error(res.message || '保存失败')
  }

  // ---------------------------------------------------------------------------
  // 网页阅读模式：AI 面板（跨章 AI 走「下载本书」这条既有路）
  // ---------------------------------------------------------------------------

  /**
   * 判当前网页书有没有下到书库。书不在网页书架时拿不到 `shelfBookId`，按未下载处理——
   * 面板仍给「下载本书」，只是少一句「已下载」的确认。
   */
  async function resolveWebBookDownloaded() {
    const shelfId = readingChapter.value?.shelfBookId
    webBookDownloadChecked.value = false
    webBookDownloadedId.value = null
    if (!shelfId) return
    try {
      const res = await window.api.library.list()
      webBookDownloadedId.value = res.books?.some((book) => book.id === shelfId) ? shelfId : null
    } catch {
      /* 判不出来就按未下载处理，不打扰阅读 */
    }
    webBookDownloadChecked.value = true
  }

  function toggleWebAiPanel() {
    webAiPanelOpen.value = !webAiPanelOpen.value
    if (webAiPanelOpen.value) {
      readingPanel.value = false
      void resolveWebBookDownloaded()
    }
  }

  /** 从阅读模式直接开下载预览：主进程读的是可见网页，阅读层是覆盖层，不冲突。 */
  function downloadFromReadingMode() {
    webAiPanelOpen.value = false
    void startDownload()
  }

  function openDownloadedBook() {
    const id = webBookDownloadedId.value ?? downloadProgress.value?.bookId
    if (!id) return
    webAiPanelOpen.value = false
    emit('open-book', id)
  }

  /** 下载跑完就把「是否已下载」重新判一次，面板当场从「下载本书」翻成「去书库读这本」。 */
  watch(downloadProgress, (progress) => {
    if (!readingPage.value || !progress) return
    if (progress.status === 'done' || progress.status === 'error') void resolveWebBookDownloaded()
  })
  // 网页阅读模式的 AI 流式结果：只认当前 job，避免与书库 AI 串流
  function onWebAiChunk({ jobId, delta }: AiChunkEvent) {
    if (jobId === webAiJobId) webAiResult.value += delta
  }

  function onWebAiDone(event: AiDoneEvent) {
    if (event.jobId !== webAiJobId) return
    webAiJobId = ''
    webAiLoading.value = false
    if (!event.ok) webAiResult.value = webAiResult.value || `错误：${event.message || '生成失败'}`
  }

  return {
    stopWebAi,
    askWebAi,
    saveWebAiAsNote,
    resolveWebBookDownloaded,
    toggleWebAiPanel,
    downloadFromReadingMode,
    openDownloadedBook,
    onWebAiChunk,
    onWebAiDone,
  }
}
