import { computed, nextTick, ref } from 'vue'
import type { WebAnnotation } from '@shared/types'
import { selectionPopupPosition } from '../readerHelpers'
import { selectionRangeOffsets } from '../selectionOffsets'
import {
  SELECTION_ACTIONS,
  WEB_SELECTION_ACTION_IDS,
  readPinned,
  webSelectionActionIds,
  type SelectionActionId,
} from '../readerSelection'
import type { useWebReading } from './useWebReading'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}
type WebReading = ReturnType<typeof useWebReading>

/**
 * 网页阅读模式的「标注与选区」域：选区工具条（顺序/动作分发）、划线/书签/备注、
 * 丢失标注归位、标注导出，以及书内搜索的开关与跳转。
 *
 * 从 Browse.vue 整块搬出来；标注状态来自 useWebReading，选区问 AI 由 Browse.vue
 * 注入，模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface BrowseWebMarksDeps {
  message: BrowseMessage
  readingPage: WebReading['readingPage']
  webMarks: WebReading['webMarks']
  webMarkLostIds: WebReading['webMarkLostIds']
  marksOpen: WebReading['marksOpen']
  markNoteEditingId: WebReading['markNoteEditingId']
  markNoteDraft: WebReading['markNoteDraft']
  relocatingMarkId: WebReading['relocatingMarkId']
  selPopup: WebReading['selPopup']
  noteEditorOpen: WebReading['noteEditorOpen']
  noteEditorDraft: WebReading['noteEditorDraft']
  inBookFindOpen: WebReading['inBookFindOpen']
  inBookFindQuery: WebReading['inBookFindQuery']
  inBookFindIndex: WebReading['inBookFindIndex']
  inBookFindHits: WebReading['inBookFindHits']
  currentMarkUrl: WebReading['currentMarkUrl']
  currentWebHighlights: WebReading['currentWebHighlights']
  readingParagraphs: WebReading['readingParagraphs']
  readingNormalizedBody: WebReading['readingNormalizedBody']
  readingParagraphStarts: WebReading['readingParagraphStarts']
  activeSectionEl: () => HTMLElement | null
  getReadingParagraphIndex: () => number
  askWebAi: (kind: 'translate' | 'explain') => Promise<void>
}

export function useBrowseWebMarks(deps: BrowseWebMarksDeps) {
  const {
    message,
    readingPage,
    webMarks,
    webMarkLostIds,
    marksOpen,
    markNoteEditingId,
    markNoteDraft,
    relocatingMarkId,
    selPopup,
    noteEditorOpen,
    noteEditorDraft,
    inBookFindOpen,
    inBookFindQuery,
    inBookFindIndex,
    inBookFindHits,
    currentMarkUrl,
    currentWebHighlights,
    readingParagraphs,
    readingNormalizedBody,
    readingParagraphStarts,
    activeSectionEl,
    getReadingParagraphIndex,
    askWebAi,
  } = deps

  /** 网页里这五个动作各有自己的执行分支（id 与阅读器同名，图标同一套）。 */
  const WEB_SEL_LABELS: Record<string, string> = {
    copy: '复制',
    highlight: '划线',
    note: '备注',
    translate: '翻译',
    'explain-text': '解释这段',
  }
  const WEB_SEL_ORDER = ref<SelectionActionId[]>(webSelectionActionIds(WEB_SELECTION_ACTION_IDS, readPinned()))

  /**
   * 网页工具条的实测尺寸：五个图标 + 分隔线 + 归位 + 关闭，与阅读器同一种胶囊（26px 按钮、4px 间距、2px 内边距）。
   * 不能复用 SEL_BAR_SIZE（191 是阅读器带钉住项与划线样式按钮时的宽度），否则弹条会让出多余的空白。
   */
  const WEB_SEL_BAR_SIZE = { width: 187, height: 30 }

  function refreshWebSelOrder() {
    WEB_SEL_ORDER.value = webSelectionActionIds(WEB_SELECTION_ACTION_IDS, readPinned())
  }

  /** 工具栏要的 label/aria 取自同一定义表，未命中的只在网页里出现，用自己的文案。 */
  const webSelActions = computed(() =>
    WEB_SEL_ORDER.value.map((id) => {
      const known = SELECTION_ACTIONS.find((action) => action.id === id)
      const label = WEB_SEL_LABELS[id] ?? known?.label ?? id
      return { id, label, aria: WEB_SEL_LABELS[id] ?? known?.aria ?? label }
    }),
  )

  const webSelHandlers: Record<string, () => void> = {
    copy: () => void copySelectedText(),
    highlight: () => void addWebHighlight(),
    note: openWebNoteEditor,
    translate: () => void askWebAi('translate'),
    'explain-text': () => void askWebAi('explain'),
  }

  function runWebSelectionAction(id: string) {
    webSelHandlers[id]?.()
  }

  // ---------------------------------------------------------------------------
  // 网页阅读模式：标注（划线 / 书签 / 备注）
  // ---------------------------------------------------------------------------

  async function reloadWebMarks() {
    const url = currentMarkUrl.value
    webMarkLostIds.value = new Set()
    if (!url) {
      webMarks.value = []
      return
    }
    const res = await window.api.webAnnotations.list(url)
    webMarks.value = res.ok ? res.items : []
    // 触发一次重算，把找不到的划线标为丢失
    void currentWebHighlights.value
  }

  function selectionOffsets(): { start: number; end: number; text: string } | null {
    return selectionRangeOffsets(window.getSelection(), readingParagraphStarts.value, readingNormalizedBody.value)
  }

  function onReadingMouseup(event: MouseEvent) {
    if (!readingPage.value) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, input, textarea')) return
    setTimeout(() => {
      const range = selectionOffsets()
      const selection = window.getSelection()
      if (!range || !selection?.rangeCount) {
        closeSelectionTools()
        return
      }
      const rect = selection.getRangeAt(0).getBoundingClientRect()
      refreshWebSelOrder()
      const pos = selectionPopupPosition({
        range: {
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        popup: WEB_SEL_BAR_SIZE,
      })
      selPopup.value = { x: pos.x, y: pos.y, excerpt: range.text.trim(), range }
    }, 0)
  }

  function closeSelectionTools(clear = true) {
    selPopup.value = null
    noteEditorOpen.value = false
    noteEditorDraft.value = ''
    if (clear) window.getSelection()?.removeAllRanges()
  }

  async function copySelectedText() {
    const excerpt = selPopup.value?.excerpt
    if (!excerpt) return
    try {
      await navigator.clipboard.writeText(excerpt)
      message.success('已复制')
      closeSelectionTools()
    } catch {
      message.error('复制失败，请重试')
    }
  }

  async function addWebHighlight() {
    const sel = selPopup.value?.range ?? selectionOffsets()
    if (!sel || !currentMarkUrl.value) return
    const res = await window.api.webAnnotations.add({
      url: currentMarkUrl.value,
      kind: 'highlight',
      start: sel.start,
      end: sel.end,
      excerpt: sel.text,
    })
    if (res.ok) {
      webMarks.value = [...webMarks.value, res.item]
      message.success('已划线')
    } else message.error(res.message || '划线失败')
    closeSelectionTools()
  }

  function openWebNoteEditor() {
    if (!selPopup.value) return
    noteEditorOpen.value = true
    noteEditorDraft.value = ''
  }

  async function saveWebNote() {
    const sel = selPopup.value?.range
    if (!sel || !currentMarkUrl.value) return
    const text = noteEditorDraft.value.trim()
    if (!text) return
    const res = await window.api.webAnnotations.add({
      url: currentMarkUrl.value,
      kind: 'highlight',
      start: sel.start,
      end: sel.end,
      excerpt: sel.text,
      note: text,
      noteSource: 'user',
    })
    if (res.ok) {
      webMarks.value = [...webMarks.value, res.item]
      message.success('已保存备注')
    } else message.error(res.message || '保存失败')
    closeSelectionTools()
  }

  async function toggleWebBookmark() {
    if (!currentMarkUrl.value) return
    const existing = webMarks.value.find((item) => item.kind === 'bookmark')
    if (existing) {
      const res = await window.api.webAnnotations.remove(currentMarkUrl.value, existing.id)
      if (res.ok) {
        webMarks.value = webMarks.value.filter((item) => item.id !== existing.id)
        message.success('已取消书签')
      } else message.error(res.message || '操作失败')
      return
    }
    const anchor = getReadingParagraphIndex()
    const res = await window.api.webAnnotations.add({
      url: currentMarkUrl.value,
      kind: 'bookmark',
      start: readingParagraphStarts.value[anchor] ?? 0,
      end: readingParagraphStarts.value[anchor] ?? 0,
      excerpt: '',
    })
    if (res.ok) {
      webMarks.value = [...webMarks.value, res.item]
      message.success('已加书签')
    } else message.error(res.message || '操作失败')
  }

  async function saveMarkNote(item: WebAnnotation) {
    const text = markNoteDraft.value.trim()
    const res = await window.api.webAnnotations.update(currentMarkUrl.value, item.id, {
      note: text,
      noteSource: 'user',
    })
    if (res.ok) {
      webMarks.value = webMarks.value.map((mark) => (mark.id === item.id ? res.item : mark))
      markNoteEditingId.value = ''
      markNoteDraft.value = ''
      message.success('备注已更新')
    } else message.error(res.message || '更新失败')
  }

  async function removeWebMark(item: WebAnnotation) {
    const res = await window.api.webAnnotations.remove(currentMarkUrl.value, item.id)
    if (res.ok) {
      webMarks.value = webMarks.value.filter((mark) => mark.id !== item.id)
      message.success('已删除')
    } else message.error(res.message || '删除失败')
  }

  /** 把选中的区间归到丢失标注：坐标已经在选区工具条的 range 里。 */
  function relocateLostMarkToSelection(): void {
    const markId = relocatingMarkId.value
    const sel = selPopup.value
    if (!markId || !sel) return
    relocatingMarkId.value = ''
    void window.api.webAnnotations
      .update(currentMarkUrl.value, markId, { start: sel.range.start, end: sel.range.end, excerpt: sel.range.text })
      .then(async (res) => {
        if (!res.ok) {
          message.error(res.message || '归位失败')
          return
        }
        await reloadWebMarks()
        message.success('已归位到新位置')
      })
  }

  function jumpToWebMark(item: WebAnnotation) {
    const index = readingParagraphStarts.value.findIndex((start, i) => {
      const end = start + (readingParagraphs.value[i]?.length ?? 0)
      return item.start >= start && item.start <= end
    })
    if (index < 0) {
      message.info('这一段在当前章里找不到了')
      return
    }
    const el = activeSectionEl()?.querySelectorAll('p')[index] as HTMLElement | undefined
    if (el) el.scrollIntoView({ block: 'center' })
    marksOpen.value = false
  }

  /** 导出全部网页标注：先选目录，再由主进程落 Markdown（跨页面全量，不只是本章）。 */
  async function exportAllWebMarks() {
    const { filePaths } = await window.api.dialog.openDirectory('选择标注导出目录')
    const dest = filePaths?.[0]
    if (!dest) return
    const res = await window.api.webAnnotations.exportAll(dest)
    if (res.ok) message.success(`已导出 ${res.count} 条标注到 ${res.path}`)
    else message.error(res.message || '导出失败')
  }

  // ---------------------------------------------------------------------------
  // 网页阅读模式：书内搜索
  // ---------------------------------------------------------------------------

  function openInBookFind() {
    inBookFindOpen.value = true
    void nextTick(() => {
      const input = document.querySelector<HTMLInputElement>('.web-find-input')
      input?.focus()
    })
  }

  function closeInBookFind() {
    inBookFindOpen.value = false
    inBookFindQuery.value = ''
    inBookFindIndex.value = 0
  }

  function jumpInBookFind(delta: number) {
    const hits = inBookFindHits.value
    if (!hits.length) return
    inBookFindIndex.value = (inBookFindIndex.value + delta + hits.length) % hits.length
    const el = activeSectionEl()?.querySelectorAll('p')[hits[inBookFindIndex.value]!] as HTMLElement | undefined
    if (el) el.scrollIntoView({ block: 'center' })
  }
  return {
    refreshWebSelOrder,
    webSelActions,
    runWebSelectionAction,
    reloadWebMarks,
    onReadingMouseup,
    closeSelectionTools,
    copySelectedText,
    addWebHighlight,
    openWebNoteEditor,
    saveWebNote,
    toggleWebBookmark,
    saveMarkNote,
    removeWebMark,
    relocateLostMarkToSelection,
    jumpToWebMark,
    exportAllWebMarks,
    openInBookFind,
    closeInBookFind,
    jumpInBookFind,
  }
}
