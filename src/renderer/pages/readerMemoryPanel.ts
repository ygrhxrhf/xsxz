import { nextTick, computed, ref, type Ref, type ComputedRef } from 'vue'
import { type AssistantPanelTab } from './aiAssistantStatus'
import { normalizeEvidenceChatHistory } from './aiEvidenceUi'
import { sliceMemoryGraph, buildMemoryGraph } from './memoryGraph'
import { useReaderMarks } from './readerMarks'
import { type RealBookAnchor } from './realBookPager'
import {
  type AiEvidenceChatMessage,
  type Annotation,
  type AiMemoryCharacter,
  type AiMemoryFile,
  type ChapterMeta,
  type Book,
  type ReadingProgress,
} from '@shared/types'
import type { ReaderChatMessage } from './readerChatMessage'

/**
 * 阅读器的「选区提问与记忆」域：解释这段/人物/背景提问、回答存回批注、记忆条目筛选、
 * 人物关系图入口与中心人物、从标记抽屉跳到划线。
 *
 * 从 Reader.vue 整块搬出来；依赖（当前书/章、选区、AI 助手状态、跳章与滚动）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderMemoryPanelDeps {
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  chapters: Ref<ChapterMeta[]>
  currentChapter: Ref<ChapterMeta | null>
  pagedView: ComputedRef<boolean>
  paras: ComputedRef<string[]>
  pendingScrollPara: { get: () => number; set: (value: number) => void }
  marks: ReturnType<typeof useReaderMarks>
  restoringChat: Ref<boolean>
  selectionOffsets: () => { start: number; end: number; text: string } | null
  selectedRange: Ref<{ start: number; end: number; text: string } | null>
  showSelPopup: Ref<boolean>
  closeSelectionTools: (clearBrowserSelection?: boolean) => void
  paraNormStarts: ComputedRef<number[]>
  selectedExcerpt: Ref<string>
  pendingRealBookAnchor: Ref<RealBookAnchor | null>
  openChapter: (
    ch: ChapterMeta,
    scrollRatio?: number,
    progress?: ReadingProgress | undefined,
    continueListening?: boolean,
    continueScrolling?: boolean,
  ) => Promise<void>
  scrollToRatio: (ratio: number) => void
  aiAssistantTab: () => Ref<AssistantPanelTab>
  sendChat: () => Promise<void>
  memoryData: () => Ref<AiMemoryFile | null>
  chatAssistantIndex: () => Ref<number>
  showAiAssistant: () => Ref<boolean>
  selectionNoteSaving: () => Ref<boolean>
  selectionNoteTarget: () => Ref<{ messageIndex: number; start: number; end: number; text: string } | null>
  chatInput: () => Ref<string>
  getSelectedText: () => string
  chatJobId: () => Ref<string>
  chatMessages: () => Ref<ReaderChatMessage[]>
  memoryQuery: () => Ref<string>
  chatLoading: () => Ref<boolean>
}

export function useReaderMemoryPanel(deps: ReaderMemoryPanelDeps) {
  const {
    message,
    book,
    chapters,
    currentChapter,
    pagedView,
    paras,
    pendingScrollPara,
    marks,
    restoringChat,
    selectionOffsets,
    selectedRange,
    showSelPopup,
    closeSelectionTools,
    paraNormStarts,
    selectedExcerpt,
    pendingRealBookAnchor,
    openChapter,
    scrollToRatio,
    aiAssistantTab,
    sendChat,
    memoryData,
    chatAssistantIndex,
    showAiAssistant,
    selectionNoteSaving,
    selectionNoteTarget,
    chatInput,
    getSelectedText,
    chatJobId,
    chatMessages,
    memoryQuery,
    chatLoading,
  } = deps

  /** 把渲染层选区换算成规范化正文里的字符区间 */

  async function askSelectedText(kind: 'explain' | 'person' | 'backstory' = 'explain') {
    const excerpt = selectedExcerpt.value || getSelectedText()
    showSelPopup.value = false
    if (!excerpt) {
      message.warning('请先在正文中选中要提问的文字')
      return
    }
    if (excerpt.length > 2000) {
      message.warning('选中过长，请缩短后再问')
      return
    }
    if (chatLoading().value) {
      message.warning('请先停止当前生成')
      return
    }
    if (!book.value) return
    restoringChat.value = true
    aiAssistantTab().value = 'qa'
    showAiAssistant().value = true
    try {
      const history = await window.api.ai.getChat(book.value.id)
      if (history.ok) chatMessages().value = normalizeEvidenceChatHistory(history.messages)
      else message.warning(history.message)
    } catch {
      message.warning('读取本地问答记录失败，将继续发送当前问题')
    } finally {
      restoringChat.value = false
    }
    const question =
      kind === 'person'
        ? '这段话提到的人物是谁？只根据已读内容说明其身份、别名和与当前情节的关系。'
        : kind === 'backstory'
          ? '这件事之前发生了什么？按已读时间线简要追溯相关事件。'
          : '这段话是什么意思？结合已读剧情解释一下。'
    chatInput().value = `${question}\n\n「${excerpt}」`
    // closeSelectionTools() 会清空 selectedRange，必须先取好区间，回答才能存回原文。
    const target = selectedRange.value ?? selectionOffsets()
    closeSelectionTools()
    await sendChat()
    selectionNoteTarget().value =
      target && chatJobId().value && chatAssistantIndex().value >= 0
        ? { messageIndex: chatAssistantIndex().value, start: target.start, end: target.end, text: target.text }
        : null
  }

  /** 把「解释这段」的回答存回读者选中的那个区间，出处标 ai，读者随后可以改写或删掉。 */
  async function saveAnswerAsSelectionNote(reply: AiEvidenceChatMessage) {
    const target = selectionNoteTarget().value
    const note = reply.content.trim()
    if (!target || !book.value || !currentChapter.value) return
    if (!note || note.startsWith('错误：')) {
      message.warning('这条回答还不能保存为批注')
      return
    }
    selectionNoteSaving().value = true
    try {
      const saved = await marks.addNote(target, note, {
        source: 'ai',
        successText: '解释已存为这段的批注',
        failureText: '保存批注失败',
      })
      if (saved) selectionNoteTarget().value = null
    } finally {
      selectionNoteSaving().value = false
    }
  }

  /** 只有「这次提问来自选区」的那条回答才给存回出口，且必须已经生成结束。 */
  function canSaveSelectionNote(reply: AiEvidenceChatMessage, index: number): boolean {
    if (chatLoading().value || selectionNoteTarget().value?.messageIndex !== index) return false
    const note = reply.content.trim()
    return note.length > 0 && !note.startsWith('错误：')
  }

  /**
   * 生词本是纯视图：读者划过的词句（含他自己的批注）加上记忆里已核实的人物，
   * 全部来自已有数据，不另建存储、不加 IPC，删不掉也改不坏原始标记。
   */
  const normalizedMemoryQuery = computed(() => memoryQuery().value.trim().toLocaleLowerCase())
  function memoryMatches(parts: Array<string | undefined>): boolean {
    const query = normalizedMemoryQuery.value
    return !query || parts.some((part) => part?.toLocaleLowerCase().includes(query))
  }
  const visibleMemoryCharacters = computed(() =>
    (memoryData().value?.characters ?? []).filter((item) =>
      memoryMatches([item.name, item.aliases.join(' '), item.role, item.status, item.summary]),
    ),
  )
  const visibleMemoryRelations = computed(() =>
    (memoryData().value?.relations ?? []).filter((item) =>
      memoryMatches([item.from, item.to, item.relation, item.status, item.summary]),
    ),
  )
  const visibleMemoryForeshadows = computed(() =>
    (memoryData().value?.foreshadows ?? []).filter((item) => memoryMatches([item.desc, item.status, item.summary])),
  )
  const visibleMemoryEvents = computed(() =>
    (memoryData().value?.events ?? []).filter((item) =>
      memoryMatches([item.title, item.participants.join(' '), item.result, item.summary]),
    ),
  )
  const visibleMemoryCount = computed(
    () =>
      visibleMemoryCharacters.value.length +
      visibleMemoryRelations.value.length +
      visibleMemoryForeshadows.value.length +
      visibleMemoryEvents.value.length,
  )
  /**
   * 关系图切片上限：默认停在「当前读到的章」。
   *
   * 不默认全量的理由：全量图里有一半关系是读者还没读到的地方才成立的，
   * 对小说读者来说那就是剧透。滑块只在当前章以内取值，读者也不能往前拉。
   */
  const memoryGraphUpto = ref(1)
  /**
   * 当前章在 book.chapters 里的 index（滑块上界与默认值）。
   *
   * 用 find 找而不是拿 chapters 的下标：章节表不保证按 index 排序（补章、重导都会打乱），
   * 下标当章节号会在那些书上直接错位，连带把切片切错。
   */
  const memoryGraphCurrentIndex = computed(() => {
    const current = currentChapter.value
    if (!current) return 1
    const found = book.value?.chapters?.find((chapter) => chapter.id === current.id)
    return found?.index ?? current.index
  })
  /**
   * 关系图折叠标题上的数字和图里真正画出来的规模保持一致（都经过 24 人 / 80 条上限截断，
   * 以及当前的进度切片），否则读者会以为图漏了人；没有关系时返回 0/0，由 v-if 决定整块不渲染。
   */
  const memoryGraphCounts = computed(() => {
    if (!memoryData().value?.relations?.length) return { people: 0, edges: 0 }
    const graph = buildMemoryGraph(memoryData().value)
    // 标题跟着画面走：别出现「20 人」的标题配 3 个点的图。
    const shown = sliceMemoryGraph(graph, book.value?.chapters, memoryGraphUpto.value)
    return { people: shown.nodes.length, edges: shown.edges.length }
  })

  /**
   * 关系图的展开状态与「看谁」。
   *
   * 入口有三个（人物条目、关系行、正文划词），最后都要落到同一个人身上，
   * 所以只留一份 focus：谁最近点了谁，图就以谁为中心。
   */
  const memoryGraphOpen = ref(true)
  const memoryGraphFocus = ref<string | null>(null)
  const memoryGraphPanel = ref<HTMLDetailsElement | null>(null)

  /** 选区里出现的最长人名/别名；一个都没命中就取前 12 个字，图会退回默认中心。 */
  function graphNameFromText(text: string): string {
    const hay = text.trim()
    if (!hay) return ''
    let best = ''
    for (const item of memoryData().value?.characters ?? []) {
      for (const candidate of [item.name, ...item.aliases]) {
        const name = candidate.trim()
        if (name && name.length > best.length && hay.includes(name)) best = name
      }
    }
    return best || Array.from(hay).slice(0, 12).join('')
  }

  /** 打开记忆页，并让关系图以某人为中心。 */
  function openMemoryGraphAt(name: string): void {
    aiAssistantTab().value = 'memory'
    showAiAssistant().value = true
    memoryGraphFocus.value = graphNameFromText(name) || null
    memoryGraphOpen.value = true
    void nextTick(() => memoryGraphPanel.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }

  /**
   * 记忆列表里的显示名：真名揭晓门在列表上同样生效。
   *
   * 图在「读到第 N 章」处用代称，列表却写真名的话，同一页会出现两个名字，
   * 而且列表是最容易被顺手截图外传的地方——它必须和图用同一个口径。
   */
  const memoryRevealNames = computed(() => {
    const names = new Map<string, string>()
    for (const item of memoryData().value?.characters ?? []) {
      if (!item.reveal) continue
      const revealIndex = book.value?.chapters?.find((chapter) => chapter.id === item.reveal!.source.chapterId)?.index
      // 认不出揭晓章 = 证明不了可以显示真名，和图上口径一致。
      if (revealIndex === undefined || revealIndex > memoryGraphUpto.value) names.set(item.name, item.reveal.alias)
    }
    return names
  })

  function memoryName(name: string): string {
    return memoryRevealNames.value.get(name) ?? name
  }

  function memoryCharacterLabel(item: AiMemoryCharacter): string {
    return memoryName(item.name)
  }

  async function jumpToAnnotation(a: Annotation) {
    if (!book.value) return
    const ch = chapters.value.find((c) => c.id === a.chapterId)
    if (!ch) return
    if (a.kind === 'highlight') {
      const i = paraNormStarts.value.findIndex(
        (s, idx) => s <= a.start && a.start < s + (paras.value[idx]?.length ?? 0) + 2,
      )
      pendingScrollPara.set(i >= 0 ? i : 0)
      if (pagedView.value) {
        // 分页渲染层按锚点落位：段落下标 + 段内偏移，与经典模式同一坐标系。
        const base = paraNormStarts.value[pendingScrollPara.get()] ?? 0
        pendingRealBookAnchor.value = { paragraph: pendingScrollPara.get(), offset: Math.max(0, a.start - base) }
      }
    } else {
      pendingScrollPara.set(-1)
      pendingRealBookAnchor.value = null
    }
    await openChapter(ch, a.kind === 'highlight' ? 0 : 0)
    if (pendingScrollPara.get() === -1) scrollToRatio(0)
  }

  return {
    askSelectedText,
    saveAnswerAsSelectionNote,
    canSaveSelectionNote,
    visibleMemoryCharacters,
    visibleMemoryRelations,
    visibleMemoryForeshadows,
    visibleMemoryEvents,
    visibleMemoryCount,
    memoryGraphUpto,
    memoryGraphCurrentIndex,
    memoryGraphCounts,
    memoryGraphOpen,
    memoryGraphFocus,
    memoryGraphPanel,
    openMemoryGraphAt,
    memoryRevealNames,
    memoryName,
    memoryCharacterLabel,
    jumpToAnnotation,
  }
}
