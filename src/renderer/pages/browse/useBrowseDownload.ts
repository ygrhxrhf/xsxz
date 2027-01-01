import { computed, ref, type Ref } from 'vue'
import type {
  BrowseState,
  DownloadPreview,
  DownloadProgress,
  FailCode,
  MirrorProgress,
  PreviewPageKind,
} from '@shared/types'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}

/**
 * 浏览页的「下载本书 + 整站镜像」域：预览/确认/取消、失败重试、镜像任务与进度状态。
 *
 * 从 Browse.vue 整块搬出来；网页状态与打开书的动作由 Browse.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。进度事件订阅仍在 Browse.vue
 * 的 onMounted 里，直接写这里返回的 downloadProgress / mirrorProgress。
 */
export interface BrowseDownloadDeps {
  message: BrowseMessage
  address: Ref<string>
  state: Ref<BrowseState>
  emit: (e: 'open-book', bookId: string) => void
}

export function useBrowseDownload(deps: BrowseDownloadDeps) {
  const { message, address, state, emit } = deps

  // Download state
  const downloading = ref(false)
  const retryingFailed = ref(false)
  const downloadProgress = ref<DownloadProgress | null>(null)
  const showProgress = ref(false)
  const showPreview = ref(false)
  const previewing = ref(false)
  const downloadPreview = ref<DownloadPreview | null>(null)
  const previewFailure = ref<{ message: string; pageKind: PreviewPageKind; code?: FailCode } | null>(null)

  // Mirror state（整站镜像：从分类 / 作者页批量入书库）
  const showMirror = ref(false)
  const mirrorProgress = ref<MirrorProgress | null>(null)
  const mirrorBusy = ref(false)
  const mirrorMaxBooks = ref(10)
  const mirrorMaxPages = ref(3)
  const mirrorError = ref('')
  const mirrorRunning = computed(() => mirrorBusy.value || mirrorProgress.value?.status === 'running')
  const mirrorRecentResults = computed(() => (mirrorProgress.value?.results ?? []).slice(-10))
  const mirrorStatusText = computed(() => {
    const status = mirrorProgress.value?.status
    if (status === 'running') return '镜像中'
    if (status === 'done') return '已完成'
    if (status === 'cancelled') return '已取消'
    if (status === 'error') return '出错'
    return ''
  })
  const mirrorCanResume = computed(() => {
    const p = mirrorProgress.value
    if (!p || p.status === 'running') return false
    const planned = p.plan?.length ?? 0
    if (planned === 0) return false
    // 还有没跑完的书目，或上次有失败要重试；页面上停在哪一页不影响继续。
    return p.failed > 0 || p.results.length < planned
  })

  const canOpenDownloadedBook = computed(() => {
    const p = downloadProgress.value
    return Boolean(p?.bookId) && (p!.status === 'done' || p!.status === 'error')
  })

  const progressEnded = computed(() => {
    const status = downloadProgress.value?.status
    return status === 'done' || status === 'error' || status === 'cancelled'
  })

  const failedChapterRows = computed(() => downloadProgress.value?.failedChapters ?? [])

  function openThisBook() {
    const p = downloadProgress.value
    if (!p?.bookId || !canOpenDownloadedBook.value) return
    emit('open-book', p.bookId)
    showProgress.value = false
  }

  function restoreProgressDrawer() {
    if (downloadProgress.value) showProgress.value = true
  }

  /**
   * 加书架即下载：目录已经识别出来，预览通过就直接确认，不再弹预览浮层。
   * 镜像与下载共用同一个隐藏视图，镜像跑着时不抢；预览失败提示手动重试。
   */
  async function autoDownloadCurrent() {
    if (previewing.value || downloading.value) return
    if (mirrorRunning.value) {
      message.info('整站镜像进行中，等它结束再下载这本')
      return
    }
    previewing.value = true
    previewFailure.value = null
    try {
      const res = await window.api.download.preview()
      if (!res.ok) {
        message.warning(res.message || '自动下载未开始，可点「下载本书」手动下载')
        return
      }
      // confirmDownload 读的是 downloadPreview state：先把预览放进去，它才拿得到 token。
      downloadPreview.value = res.preview
      await confirmDownload()
    } catch {
      message.error('自动下载失败，可点「下载本书」手动重试')
    } finally {
      previewing.value = false
    }
  }

  async function startDownload() {
    if (previewing.value || downloading.value) return
    // 镜像与下载共用同一个隐藏视图：两边同时跑会互相踩导航。
    if (mirrorRunning.value) {
      message.warning('整站镜像进行中，等它结束再下载单本')
      return
    }
    previewing.value = true
    previewFailure.value = null
    try {
      const res = await window.api.download.preview()
      if (!res.ok) {
        // 目录页和章节页的失败要留在页面上，附下一步；其余仍用浮层提示。
        const pageKind = res.pageKind ?? 'unknown'
        const code = res.code
        if (pageKind === 'catalog' || pageKind === 'chapter' || code === 'BodyGarbled') {
          const messageText =
            code === 'BodyGarbled'
              ? '页面编码可能不正确，正文疑似乱码，未开始下载。请先刷新页面；如果仍异常，请检查站点规则或使用浏览器确认页面显示正常。'
              : res.message
          previewFailure.value = { message: messageText, pageKind, code }
        } else {
          message.error(res.message)
        }
        return
      }
      downloadPreview.value = res.preview
      showPreview.value = true
    } catch (error) {
      message.error(error instanceof Error ? error.message : '预览失败')
    } finally {
      previewing.value = false
    }
  }

  async function confirmDownload() {
    const token = downloadPreview.value?.token
    if (!token) return
    downloading.value = true
    downloadProgress.value = null
    let res: Awaited<ReturnType<typeof window.api.download.confirm>>
    try {
      res = await window.api.download.confirm(token)
    } catch {
      // IPC reject 也要复位，否则按钮永久 loading、「下载本书」永久禁用。
      downloading.value = false
      message.error('下载失败，请重新预览')
      return
    }
    if (!res.ok) {
      downloading.value = false
      message.error(res.message || '下载失败，请重新预览')
      showPreview.value = false
      downloadPreview.value = null
      return
    }
    showPreview.value = false
    downloadPreview.value = null
    showProgress.value = true
  }

  async function cancelDownload() {
    await window.api.download.cancel()
  }

  async function openMirror() {
    if (!state.value.url || state.value.url === 'about:blank') return
    mirrorError.value = ''
    showMirror.value = true
    try {
      const res = await window.api.mirror.state()
      if (res.ok && res.state.last) mirrorProgress.value = res.state.last
    } catch {
      /* 读不到上次状态不影响开始 */
    }
  }

  async function startMirrorJob(resume = false) {
    if (mirrorRunning.value) return
    if (downloading.value) {
      message.warning('下载任务进行中，等它结束再镜像')
      return
    }
    mirrorError.value = ''
    // 续跑用上次保存的种子地址：用户可能已经翻到别的页，任务仍属于原列表页。
    const seedUrl =
      resume && mirrorProgress.value?.seedUrl ? mirrorProgress.value.seedUrl : state.value.url || address.value
    if (!seedUrl || seedUrl === 'about:blank') {
      mirrorError.value = '请先打开分类页、作者页或搜索结果页'
      return
    }
    mirrorBusy.value = true
    try {
      const res = await window.api.mirror.start({
        seedUrl,
        maxBooks: mirrorMaxBooks.value ?? 10,
        maxPages: mirrorMaxPages.value ?? 3,
        ...(resume ? { resume: true } : {}),
      })
      if (!res.ok) {
        mirrorError.value = res.message
        return
      }
      if (!resume) {
        mirrorProgress.value = {
          jobId: res.jobId,
          seedUrl,
          status: 'running',
          total: 0,
          done: 0,
          failed: 0,
          skipped: 0,
          pagesScanned: 0,
          results: [],
          plan: [],
        }
      } else if (mirrorProgress.value) {
        mirrorProgress.value = { ...mirrorProgress.value, jobId: res.jobId, status: 'running', message: undefined }
      }
    } catch (error) {
      mirrorError.value = error instanceof Error ? error.message : '镜像启动失败'
    } finally {
      mirrorBusy.value = false
    }
  }

  async function cancelMirrorJob() {
    try {
      await window.api.mirror.cancel()
    } catch {
      /* 取消失败时等进度事件收口 */
    }
  }

  async function retryFailedChapters() {
    const bookId = downloadProgress.value?.bookId
    if (!bookId || retryingFailed.value || downloading.value) return
    retryingFailed.value = true
    downloading.value = true
    try {
      const res = await window.api.download.retryFailed(bookId)
      if (!res.ok) {
        message.error(res.message || '重试失败')
        retryingFailed.value = false
        downloading.value = false
      }
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : '重试失败')
      retryingFailed.value = false
      downloading.value = false
    }
  }
  return {
    downloading,
    retryingFailed,
    downloadProgress,
    showProgress,
    showPreview,
    previewing,
    downloadPreview,
    previewFailure,
    showMirror,
    mirrorProgress,
    mirrorBusy,
    mirrorMaxBooks,
    mirrorMaxPages,
    mirrorError,
    mirrorRunning,
    mirrorRecentResults,
    mirrorStatusText,
    mirrorCanResume,
    canOpenDownloadedBook,
    progressEnded,
    failedChapterRows,
    openThisBook,
    restoreProgressDrawer,
    autoDownloadCurrent,
    startDownload,
    confirmDownload,
    cancelDownload,
    openMirror,
    startMirrorJob,
    cancelMirrorJob,
    retryFailedChapters,
  }
}
