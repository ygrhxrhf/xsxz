import { ref, watch, computed, type Ref, type ComputedRef } from 'vue'
import { renderQuoteCardPng } from './quoteCard'
import { useReaderMarks } from './readerMarks'
import { useReaderSelection } from './readerSelection'
import { deriveRealBookNotes, type NoteTextMark, type RealBookNote } from './realBookNotes'
import { type RealBookAnchor } from './realBookPager'
import { READER_THEME_COLORS } from '@shared/readerTheme'
import { type ChapterMeta, type ReaderTheme, type Annotation, type ReaderBookView, type Book } from '@shared/types'
import type { useInlineAsk } from './readerInlineAsk'

/**
 * 阅读器的「批注与选区工具条」域：规范化正文坐标、段落批注卡片、选区工具条接线、
 * 钉住动作的拖拽排序、选区菜单里的模型选择、引用卡/标注导出、行内问答卡定位。
 *
 * 从 Reader.vue 整块搬出来；标记存取仍是 readerMarks、选区状态仍是 readerSelection，
 * 依赖由 Reader.vue 注入，模板沿用同名变量，所以搬动不改变任何界面行为。
 * 晚于本模块接线的依赖（真实书籍分批判据、AI 助手动作）以存取器/回调形式注入。
 */
export interface ReaderSelectionPanelDeps {
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  currentChapter: Ref<ChapterMeta | null>
  contentRef: Ref<HTMLElement | null>
  theme: Ref<ReaderTheme>
  bookView: Ref<ReaderBookView>
  pagedView: ComputedRef<boolean>
  showInlineNotes: Ref<boolean>
  paras: ComputedRef<string[]>
  marks: ReturnType<typeof useReaderMarks>
  saveNoteText: (annotation: Annotation, text: string, tags?: string[] | undefined) => Promise<boolean>
  annotations: Ref<Annotation[]>
  deleteAnnotation: (annotation: Annotation) => Promise<void>
  lostHighlightIds: Ref<Set<string>>
  realBookPitch: () => number
  realBookBatchedChapter: () => boolean
  gotoRealBookAnchor: (anchor: RealBookAnchor) => void
  askSelectedText: (kind?: 'backstory' | 'explain' | 'person') => Promise<void>
  openMemoryGraphAt: (name: string) => void
  readSelectionAloud: () => void
  explainSelection: (_kind?: 'word' | 'sentence') => Promise<void>
  getSelectedText: () => string
  askSelectionInAgent: (question?: string | undefined) => Promise<void>
  openInlineAsk: () => void
  translateSelectedText: () => Promise<void>
  inlineAsk: () => ReturnType<typeof useInlineAsk>
}

export interface InlineNoteEditorState {
  id: string
  left: number
  top: number
}

export function useReaderSelectionPanel(deps: ReaderSelectionPanelDeps) {
  const {
    message,
    book,
    currentChapter,
    contentRef,
    theme,
    bookView,
    pagedView,
    showInlineNotes,
    paras,
    marks,
    saveNoteText,
    annotations,
    deleteAnnotation,
    lostHighlightIds,
    realBookPitch,
    realBookBatchedChapter,
    gotoRealBookAnchor,
    askSelectedText,
    openMemoryGraphAt,
    readSelectionAloud,
    explainSelection,
    getSelectedText,
    askSelectionInAgent,
    openInlineAsk,
    translateSelectedText,
    inlineAsk,
  } = deps

  /** 规范化正文（段落用 \n\n 连接）——笔记坐标的空间 */
  const normalizedBody = computed(() => paras.value.join('\n\n'))
  const paraNormStarts = computed(() => {
    const starts: number[] = []
    let offset = 0
    for (const p of paras.value) {
      starts.push(offset)
      offset += p.length + 2
    }
    return starts
  })

  /** 当前章的段落批注：只取有 note、未丢失、锚在本章的划线。 */
  const realBookInlineNotes = computed(() =>
    deriveRealBookNotes(
      annotations.value,
      currentChapter.value?.id ?? '',
      lostHighlightIds.value,
      paraNormStarts.value,
    ),
  )
  /** 经典模式按段落下标分组：卡片插在该段下面，不参与正文分段与选区坐标。 */
  const classicInlineNotes = computed(() => {
    if (bookView.value !== 'classic' || !showInlineNotes.value) return new Map<number, RealBookNote[]>()
    const groups = new Map<number, RealBookNote[]>()
    for (const note of realBookInlineNotes.value) {
      const list = groups.get(note.paragraph)
      if (list) list.push(note)
      else groups.set(note.paragraph, [note])
    }
    return groups
  })
  /** 段内「注」标记：与卡片共用同一个开关；关闭后正文回到纯划线。 */
  const inlineNoteMarks = computed(() => {
    const groups = new Map<number, NoteTextMark[]>()
    if (!showInlineNotes.value) return groups
    for (const note of realBookInlineNotes.value) {
      const list = groups.get(note.paragraph)
      if (list) list.push({ id: note.id, offset: note.offset })
      else groups.set(note.paragraph, [{ id: note.id, offset: note.offset }])
    }
    return groups
  })

  /** 新写/编辑批注后让舞台跳到卡片所在页；token 递增用于强制重查。 */
  const inlineNoteRevealId = ref('')
  const inlineNoteRevealToken = ref(0)
  function revealRealBookNote(id: string) {
    if (!id) return
    showInlineNotes.value = true
    // 分批窗口里批注卡片只在本批内排得出来：先把批次迁到它所在的段，再让舞台定位。
    const note = realBookBatchedChapter() ? realBookInlineNotes.value.find((item) => item.id === id) : undefined
    if (note) gotoRealBookAnchor({ paragraph: note.paragraph, offset: note.offset })
    inlineNoteRevealId.value = id
    inlineNoteRevealToken.value += 1
  }

  /**
   * 页内批注编辑浮层：固定定位在 3D 舞台外。
   * 浮层不能放进书页：俯仰/翻页把输入框和点击区域一起做透视变形，编辑几乎无法命中。
   */
  const inlineNoteEditor = ref<InlineNoteEditorState | null>(null)
  const inlineNoteDraft = ref('')
  const inlineNoteTagsDraft = ref('')
  const inlineNoteSaving = ref(false)
  const inlineNoteDeleteArmed = ref(false)
  const inlineNoteError = ref('')
  const inlineNoteExcerpt = computed(() => {
    const id = inlineNoteEditor.value?.id
    return id ? (annotations.value.find((item) => item.id === id)?.excerpt ?? '') : ''
  })

  function openInlineNoteEditor(id: string) {
    const annotation = annotations.value.find((item) => item.id === id)
    if (!annotation?.note) return
    // 卡片可能同时出现在左右页或翻动页；取第一个可见实例的几何作为浮层落点。
    const card = document.querySelector<HTMLElement>(`.real-book-note[data-note-id="${id}"]`)
    const width = Math.min(360, Math.max(240, window.innerWidth - 24))
    let left = Math.max(12, (window.innerWidth - width) / 2)
    let top = Math.max(12, (window.innerHeight - 260) / 2)
    if (card) {
      const rect = card.getBoundingClientRect()
      left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12))
      top = rect.bottom + 8
      if (top > window.innerHeight - 260) top = Math.max(12, rect.top - 250)
    }
    inlineNoteDraft.value = annotation.note
    inlineNoteTagsDraft.value = annotation.tags?.join(' ') ?? ''
    inlineNoteError.value = ''
    inlineNoteDeleteArmed.value = false
    inlineNoteEditor.value = { id, left, top }
  }

  function closeInlineNoteEditor() {
    if (inlineNoteSaving.value) return
    inlineNoteEditor.value = null
    inlineNoteDraft.value = ''
    inlineNoteTagsDraft.value = ''
    inlineNoteDeleteArmed.value = false
    inlineNoteError.value = ''
  }

  async function saveInlineNote() {
    const editor = inlineNoteEditor.value
    if (!editor || inlineNoteSaving.value) return
    const annotation = annotations.value.find((item) => item.id === editor.id)
    if (!annotation) {
      closeInlineNoteEditor()
      return
    }
    const text = inlineNoteDraft.value.trim()
    // 空内容不能保存：删除必须是读者显式动作，避免误清空后批注无声消失。
    if (!text) {
      inlineNoteError.value = '批注不能为空；要移除请点「删除」。'
      return
    }
    inlineNoteSaving.value = true
    try {
      const tags = inlineNoteTagsDraft.value
        .split(/[\s,，]+/)
        .map((tag) => tag.replace(/^#+/, ''))
        .filter(Boolean)
      const saved = await saveNoteText(annotation, text, tags)
      if (!saved) {
        inlineNoteError.value = '批注保存失败，请重试。'
        return
      }
      inlineNoteEditor.value = null
      inlineNoteDraft.value = ''
      inlineNoteTagsDraft.value = ''
      inlineNoteDeleteArmed.value = false
      inlineNoteError.value = ''
      revealRealBookNote(annotation.id)
    } finally {
      inlineNoteSaving.value = false
    }
  }

  async function deleteInlineNote() {
    const editor = inlineNoteEditor.value
    if (!editor || inlineNoteSaving.value) return
    if (!inlineNoteDeleteArmed.value) {
      inlineNoteDeleteArmed.value = true
      return
    }
    const annotation = annotations.value.find((item) => item.id === editor.id)
    if (!annotation) {
      closeInlineNoteEditor()
      return
    }
    inlineNoteSaving.value = true
    try {
      await deleteAnnotation(annotation)
      if (annotations.value.some((item) => item.id === editor.id)) {
        inlineNoteDeleteArmed.value = false
        inlineNoteError.value = '删除失败，请重试。'
        return
      }
      inlineNoteEditor.value = null
      inlineNoteDraft.value = ''
      inlineNoteTagsDraft.value = ''
      inlineNoteDeleteArmed.value = false
      inlineNoteError.value = ''
    } finally {
      inlineNoteSaving.value = false
    }
  }

  // 选区工具条：状态与动作在 readerSelection.ts，这里只接线（名字保持原样，模板不用改）。
  // 落点有讲究：必须在 paragraphStarts/normalizedBody 之后（实参不能 TDZ），
  // 又在引用选区状态的那些 watch 之前（watch 源是立即求值的）。
  const selection = useReaderSelection({
    paragraphStarts: () => paraNormStarts.value,
    normalizedBody: () => normalizedBody.value,
    // 真实书籍模式下正文不在滚动容器里，但选区照样有效：判据是「有没有正文可读」。
    hasContent: () => Boolean(contentRef.value) || pagedView.value,
    // 俯仰后选区矩形会随透视偏移，几何不可信 → 工具条改贴视口底部居中。
    fixedAnchor: () => realBookPitch() > 0,
    message,
    marks,
  })
  const {
    selPopupX,
    selPopupY,
    lastSelRect,
    applySelPopupPosition,
    showSelPopup,
    selectedExcerpt,
    selectedRange,
    showDirectNote,
    directNoteDraft,
    selectionOffsets,
    onContentMouseup,
    presentSelectionRange,
    closeSelectionTools,
    copySelectedText,
    openDirectNote,
    saveDirectNote,
    addHighlight,
    SELECTION_ACTIONS,
    pinnedActions,
    isPinned,
    togglePinned,
    reorderPinned,
  } = selection

  /** 需要品牌色标记的 AI 动作；文档类动作保持单色。 */
  const SEL_AI_ACTIONS = new Set<import('./readerSelection').SelectionActionId>([
    'ask',
    'explainWord',
    'explain-text',
    'translate',
    'who',
    'backstory',
    'chat',
  ])

  /** 工具栏只渲染钉住的动作，顺序按钉住顺序（就是用户点图钉的先后）。 */
  const pinnedBarActions = computed(() => {
    const byId = new Map(SELECTION_ACTIONS.map((action) => [action.id, action]))
    return pinnedActions.value
      .map((id) => byId.get(id))
      .filter((action): action is (typeof SELECTION_ACTIONS)[number] => Boolean(action))
  })

  /** 菜单里从第几项开始插分隔线：文稿类在前，AI 类在后。 */
  const SEL_MENU_DIVIDER_AT = 5

  /**
   * 划词菜单底部的模型选择器。
   * 真源是 Settings.model（与设置页同一个字段），这里只做快捷切换，
   * 提示词、端点、Key 仍由设置页负责。
   *
   * 候选来源（优先级从高到低）：当前模型 → 端点 `/models` 拉回来的全部模型 → 内置兜底候选。
   * 端点拉不到（离线、非兼容接口）时只丢候选，不打断面板。
   */
  const showModelMenu = ref(false)
  const modelMenuQuery = ref('')
  const aiModelValue = ref('')
  const aiModelOptions = ref<Array<{ label: string; value: string }>>([])
  const aiModelLabel = computed(() => aiModelValue.value || '未配置模型')
  /** 内置兜底：端点不可用，或者用户用的是官方 DeepSeek 且没开 /models 时也能选到东西。 */
  const BUILTIN_AI_MODELS = ['deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner']
  const modelMenuOptions = computed(() => {
    const keyword = modelMenuQuery.value.trim().toLowerCase()
    if (!keyword) return aiModelOptions.value
    return aiModelOptions.value.filter((option) => option.value.toLowerCase().includes(keyword))
  })
  function toggleModelMenu() {
    showModelMenu.value = !showModelMenu.value
    if (showModelMenu.value) modelMenuQuery.value = ''
  }

  async function loadAiModelOptions() {
    let currentModel = ''
    try {
      const current = await window.api.settings.get()
      currentModel = current.model || ''
      aiModelValue.value = currentModel
    } catch {
      aiModelValue.value = currentModel
    }
    let remoteModels: string[] = []
    try {
      const remote = await window.api.ai.listModels()
      if (remote.ok) remoteModels = remote.models
    } catch {
      remoteModels = []
    }
    const values = [...new Set([currentModel, ...remoteModels, ...BUILTIN_AI_MODELS].filter((value) => Boolean(value)))]
    aiModelOptions.value = values.map((value) => ({ value, label: value }))
  }

  async function applyAiModel(value: string) {
    showModelMenu.value = false
    if (value === aiModelValue.value) return
    const previous = aiModelValue.value
    aiModelValue.value = value
    try {
      const saved = await window.api.settings.set({ model: value })
      aiModelValue.value = saved.model || value
      message.success(`已切换到 ${aiModelValue.value}`)
    } catch {
      aiModelValue.value = previous
      message.error('切换模型失败，已恢复原模型')
    }
  }

  function onTogglePin(id: import('./readerSelection').SelectionActionId) {
    if (!togglePinned(id)) {
      message.warning('至少保留一个工具栏按钮；可以先把别的项钉上再取消这一项')
    }
  }

  /**
   * 菜单里拖动已钉住的项调整工具栏顺序。菜单按 SELECTION_ACTIONS（固定动作表）排列，
   * 拖拽下标必须映射回 pinnedActions，才能调 reorderPinned；未钉住的项（-1）既不拖也不收。
   */
  const pinDragFrom = ref<number | null>(null)
  const pinDragOver = ref<number | null>(null)

  function pinnedIndexOf(id: import('./readerSelection').SelectionActionId): number {
    return pinnedActions.value.indexOf(id)
  }

  function onPinDragStart(id: import('./readerSelection').SelectionActionId, event: DragEvent) {
    const from = pinnedIndexOf(id)
    if (from < 0) {
      event.preventDefault()
      return
    }
    pinDragFrom.value = from
    pinDragOver.value = from
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      // Firefox 只有 setData 之后才真正开始拖拽，内容本身用不到。
      event.dataTransfer.setData('text/plain', id)
    }
  }

  function onPinDragOver(id: import('./readerSelection').SelectionActionId, event: DragEvent) {
    const over = pinnedIndexOf(id)
    if (pinDragFrom.value === null || over < 0) return
    // 只有钉住项才接受放置：不 preventDefault 时浏览器显示禁止光标，也不会派发 drop。
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    pinDragOver.value = over
  }

  function onPinDragLeave(id: import('./readerSelection').SelectionActionId) {
    const over = pinnedIndexOf(id)
    if (over >= 0 && pinDragOver.value === over) pinDragOver.value = pinDragFrom.value
  }

  function onPinDragEnd() {
    pinDragFrom.value = null
    pinDragOver.value = null
  }

  function onPinDrop(id: import('./readerSelection').SelectionActionId, event: DragEvent) {
    event.preventDefault()
    const from = pinDragFrom.value
    const to = pinnedIndexOf(id)
    onPinDragEnd()
    if (from === null || to < 0) return
    reorderPinned(from, to)
  }

  /** 手柄的键盘等价操作：上下箭头在工具栏里挪一格，越界由 reorderPinned 拒绝。 */
  function movePinnedByOne(id: import('./readerSelection').SelectionActionId, delta: number) {
    const index = pinnedIndexOf(id)
    if (index >= 0) reorderPinned(index, index + delta)
  }

  /** 菜单与工具栏共用同一个入口：点图钉只切钉住，点项体才执行动作。 */
  function runSelectionAction(id: import('./readerSelection').SelectionActionId) {
    showSelMenu.value = false
    switch (id) {
      case 'ask':
        openInlineAsk()
        return
      case 'copy':
        copySelectedText()
        return
      case 'highlight':
        void addHighlight()
        return
      case 'note':
        openDirectNote()
        return
      case 'read':
        readSelectionAloud()
        return
      case 'explainWord':
        void explainSelection('word')
        return
      case 'explain-text':
        void askSelectedText('explain')
        return
      case 'translate':
        void translateSelectedText()
        return
      case 'who':
        void askSelectedText('person')
        return
      case 'backstory':
        void askSelectedText('backstory')
        return
      case 'relations':
        openMemoryGraphAt(selectedExcerpt.value)
        return
      case 'card':
        void exportQuoteCard()
        return
      case 'chat':
        void askSelectionInAgent()
        return
    }
  }

  /**
   * 金句卡片：把选中句画成 PNG 再弹保存框。配色跟随当前阅读主题，
   * 所以夜间主题导出的也是深色卡片；画布拿不到 2d 上下文时提示而不是静默失败。
   */
  async function exportQuoteCard() {
    const quote = (selectedExcerpt.value || getSelectedText()).trim()
    if (!quote) {
      message.warning('先选中要成卡的句子')
      return
    }
    const colors = READER_THEME_COLORS[theme.value]
    const dataUrl = renderQuoteCardPng({
      quote,
      bookTitle: book.value?.title ?? '',
      author: book.value?.author,
      chapterTitle: currentChapter.value?.title,
      colors: { paper: colors.paper, text: colors.text },
    })
    if (!dataUrl) {
      message.error('当前环境无法生成卡片')
      return
    }
    const res = await window.api.dialog.saveImage(dataUrl, `${book.value?.title || '金句'}卡片`)
    if (res.ok) {
      showSelPopup.value = false
      message.success('金句卡片已保存')
    } else if (!('canceled' in res) || !res.canceled) {
      message.error(('message' in res && res.message) || '卡片保存失败')
    }
  }

  /** 标记抽屉的「导出标注」：选目录后由主进程按章节分组落成 Markdown。 */
  async function exportMarksMarkdown() {
    const bookId = book.value?.id
    if (!bookId) return
    const { filePaths } = await window.api.dialog.openDirectory('选择标注导出目录')
    const dest = filePaths?.[0]
    if (!dest) return
    const res = await window.api.annotations.exportMarkdown(bookId, dest)
    if (res.ok) message.success(`已导出 ${res.count} 条标注到 ${res.path}`)
    else message.error(res.message || '导出失败')
  }

  /**
   * 划词工具栏默认是紧凑图标条（复制/翻译/朗读/更多/关闭），点「⋯」才展开竖向菜单。
   * 菜单向下挂在工具条下沿，容器底边不够时翻到上方，避免被窗口裁掉。
   */
  const showSelMenu = ref(false)
  const SEL_MENU_HEIGHT = 372
  const SEL_MENU_WIDTH = 268

  /**
   * 划词行内问答卡的尺寸与位置：挂在所选文字下方，下方放不下就翻到上方。
   * 卡片比工具条宽，所以要按自己的尺寸单独算，不能复用它那套 191×30。
   */
  const INLINE_ASK_SIZE = { width: 380, height: 420 }

  const inlineAskStyle = computed(() => {
    const { width, height } = INLINE_ASK_SIZE
    const gap = 8
    const margin = 8
    const rect = selection.lastSelRect?.value ?? { top: 0, bottom: 0, left: 0, width: 0 }
    const below = rect.bottom + gap + height + margin <= window.innerHeight
    let top = below ? rect.bottom + gap : Math.max(margin, rect.top - gap - height)
    // 卡片会随回答长高（CSS 上限 60vh）：再夹一次底边，别让「在侧边栏中继续」掉出屏幕。
    const maxHeight = Math.min(window.innerHeight * 0.6, 520)
    top = Math.min(top, Math.max(margin, window.innerHeight - margin - maxHeight))
    const centered = rect.left + rect.width / 2 - width / 2
    const left = Math.min(Math.max(margin, centered), Math.max(margin, window.innerWidth - width - margin))
    return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${width}px` }
  })

  async function copyInlineAnswer() {
    const text = inlineAsk().answer.value
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      message.success('已复制回答')
    } catch {
      message.error('复制失败，请重试')
    }
  }

  function stopInlineAsk() {
    if (inlineAsk().jobId.value) void window.api.ai.cancel(inlineAsk().jobId.value)
  }

  const selMenuStyle = computed(() => {
    const gap = 6
    // 翻到上方时以「选区顶边」为锚，不是以工具条顶边：工具条只有 30px 高，
    // 用它当锚会让整张菜单盖住刚选中的那段话。
    const rect = selection.lastSelRect?.value
    const anchorTop = rect?.top ?? selPopupY.value
    const anchorBottom = Math.max(selPopupY.value, rect?.bottom ?? 0)
    const below = anchorBottom + gap
    const roomBelow = window.innerHeight - below
    const top = roomBelow >= SEL_MENU_HEIGHT ? below : Math.max(8, anchorTop - SEL_MENU_HEIGHT - gap)
    const left = Math.min(selPopupX.value, Math.max(8, window.innerWidth - SEL_MENU_WIDTH - 8))
    return { left: `${left}px`, top: `${top}px` }
  })

  watch(showSelPopup, (open) => {
    if (!open) {
      showSelMenu.value = false
      showModelMenu.value = false
      return
    }
    // 只在工具条真正出现时读一次设置，不在每次渲染时读盘。
    void loadAiModelOptions()
  })

  // 菜单展开时它可能盖住工具条，所以把模型选择器也一并刷新。
  watch(showSelMenu, (open) => {
    if (open) void loadAiModelOptions()
  })

  return {
    normalizedBody,
    paraNormStarts,
    realBookInlineNotes,
    classicInlineNotes,
    inlineNoteMarks,
    inlineNoteRevealId,
    inlineNoteRevealToken,
    revealRealBookNote,
    inlineNoteEditor,
    inlineNoteDraft,
    inlineNoteTagsDraft,
    inlineNoteSaving,
    inlineNoteDeleteArmed,
    inlineNoteError,
    inlineNoteExcerpt,
    openInlineNoteEditor,
    closeInlineNoteEditor,
    saveInlineNote,
    deleteInlineNote,
    selection,
    lastSelRect,
    applySelPopupPosition,
    selPopupX,
    selPopupY,
    showSelPopup,
    selectedExcerpt,
    selectedRange,
    showDirectNote,
    directNoteDraft,
    selectionOffsets,
    onContentMouseup,
    presentSelectionRange,
    closeSelectionTools,
    saveDirectNote,
    SELECTION_ACTIONS,
    isPinned,
    SEL_AI_ACTIONS,
    pinnedBarActions,
    SEL_MENU_DIVIDER_AT,
    showModelMenu,
    modelMenuQuery,
    aiModelValue,
    aiModelOptions,
    aiModelLabel,
    modelMenuOptions,
    toggleModelMenu,
    loadAiModelOptions,
    applyAiModel,
    onTogglePin,
    pinDragFrom,
    pinDragOver,
    pinnedIndexOf,
    onPinDragStart,
    onPinDragOver,
    onPinDragLeave,
    onPinDragEnd,
    onPinDrop,
    movePinnedByOne,
    runSelectionAction,
    exportMarksMarkdown,
    showSelMenu,
    inlineAskStyle,
    copyInlineAnswer,
    stopInlineAsk,
    selMenuStyle,
  }
}
