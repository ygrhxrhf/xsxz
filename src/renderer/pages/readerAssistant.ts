import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { AiMindmapGenerateResponse, AiMindmapGetResponse } from '@shared/mindmap'
import type { AiChatContextAnchor, AiReadingContext, Book, ChapterMeta, ReaderReadingMode, AiChatMessage, AiChatThreadSummary, AiResumeCardView, AiBookUsage, AiBudgetEstimate, AiBudgetEvent, AiChapterNote, AiCitation, AiEvidenceChatMessage, AiFollowCoverage, AiFollowMode, AiMaterialCoverage, AiMemoryBase, AiMemoryCharacter, AiMemoryFile, AiTimelineView, AiUsage } from '@shared/types'
import { aiSaveRecoveryActive, runAiSaveRecovery } from '../aiSaveRecoveryLock'
import { clearRetriedAssistantSaveToken, describeAssistantStage, currentAssistantStage as resolveAssistantStage, type AssistantJobKind, type AssistantPanelTab, type AssistantSaveTokenState, type AssistantStageState } from './aiAssistantStatus'
import { normalizeEvidenceChatHistory } from './aiEvidenceUi'
import { appendChatStep, type ChatStep, type ReaderChatMessage } from './readerChatMessage'
import { locateMemorySourceParagraph } from './memorySourceLocator'
import { splitIntoParagraphs } from './useTts'
import { useInlineAsk } from './readerInlineAsk'
import { buildAgentReadingContext } from './readerReadingContext'
import { hasQaContext, qaContextDirective, readQaContextChips, stripQaContextDirective, writeQaContextChips, type QaContextChips } from './readerQaContext'

/**
 * 章节 AI 导图的两个入口：只包 IPC 调用，不持有界面状态。
 *
 * 放在这里而不是 `readerMindmap.ts`：后者是纯函数（构建/折叠/扁平化）且被单测直接导入，
 * 不应依赖 `window.api`。
 */
export async function fetchCachedChapterMindmap(
  bookId: string,
  chapterId: string,
): Promise<AiMindmapGetResponse> {
  if (!bookId || !chapterId || !window.api?.ai?.getMindmap) return { ok: true, result: null }
  return window.api.ai.getMindmap(bookId, chapterId)
}

export async function requestChapterAiMindmap(
  bookId: string,
  chapterId: string,
  force = false,
): Promise<AiMindmapGenerateResponse> {
  if (!bookId || !chapterId || !window.api?.ai?.generateMindmap) {
    return { ok: false, message: 'AI 导图不可用' }
  }
  return window.api.ai.generateMindmap(bookId, chapterId, force)
}

/**
 * 阅读器的「AI 助手面板」域：前情/记忆/问答/笔记/输出五个 tab 的状态与行为。
 *
 * 从 Reader.vue（4000+ 行单体）整块搬出来，只做这一件事，便于单独测试。
 * 依赖（当前书/章、正文、提示、跳章与滚动、若干与模板共用的 ref）由 Reader.vue 注入；
 * 模板沿用同名变量，所以搬动不改变界面行为。事件订阅（ai.chunk/stage/budget/done）
 * 仍在 Reader.vue 的 onMounted 里接线，调用的就是这里导出的函数。
 */
export interface ReaderAssistantDeps {
  book: Ref<Book | null>
  currentChapter: Ref<ChapterMeta | null>
  chapterBody: Ref<string>
  paras: Ref<string[]>
  chapters: Ref<ChapterMeta[]>
  contentRef: Ref<HTMLElement | null>
  fontSize: Ref<number>
  readingMode: Ref<ReaderReadingMode>
  /** naive-ui 的 message API：同形注入，搬来的代码不用改调用姿势 */
  message: { error: (text: string) => void; success: (text: string) => void; warning: (text: string) => void; info: (text: string) => void }
  loadBook: (bookId: string) => Promise<void>
  openChapter: (chapter: ChapterMeta, position?: number) => Promise<void>
  /** 跳章时给滚动逻辑留的段落下标（Reader.vue 里的裸变量，用存取器注入） */
  pendingScrollPara: { get: () => number; set: (value: number) => void }
  /** 以下引用留在 Reader.vue（模板与其它面板共用），以 Ref/回调形式注入 */
  resumeCardView: Ref<AiResumeCardView | null>
  resumeCardLoading: Ref<boolean>
  resumeCardWarning: Ref<string>
  showSelPopup: Ref<boolean>
  selectedExcerpt: Ref<string>
  /** 选区在规范化正文里的区间；划词提问要用它把回答存回原文。 */
  selectedRange: Ref<{ start: number; end: number; text: string } | null>
  /** 当前浏览器选区换算成规范化正文区间（Reader 侧实现）。 */
  selectionOffsets: () => { start: number; end: number; text: string } | null
  restoringChat: Ref<boolean>
  aiResult: Ref<string>
  aiResultTitle: Ref<string>
  closeSelectionTools: (clearBrowserSelection?: boolean) => void
  /** 跳回原文后给目标段落闪一下（Reader.vue 实现）；省略时只保证滚动到段落。 */
  flashParagraph?: (paragraphIndex: number) => void
  /** 此刻的真实阅读坐标（Reader.vue 从当前视口/页表算）；省略时退回 book.progress。 */
  readingContext?: () => AiReadingContext | null
}

export function useReaderAssistant(deps: ReaderAssistantDeps) {
  const {
    book, currentChapter, chapterBody, paras, chapters, contentRef, fontSize, readingMode, message,
    loadBook, openChapter, pendingScrollPara,
    resumeCardView, resumeCardLoading, resumeCardWarning, showSelPopup, selectedExcerpt,
    selectedRange, selectionOffsets,
    restoringChat, aiResult, aiResultTitle, closeSelectionTools, flashParagraph,
  } = deps

const showAiAssistant = ref(false)
const aiAssistantTab = ref<AssistantPanelTab>('recap')
const aiServiceOrigin = ref('')
const aiAssistantTaskLabel = computed(() => ({ recap: '前情', memory: '记忆', qa: '问答', notes: '笔记', output: '输出' })[aiAssistantTab.value])
const assistantBudgets = ref<Partial<Record<AiBudgetEvent['task'], AiBudgetEstimate>>>({})
// 前情 tab 跑的可能是整本前情也可能是本章摘要，按当前这次任务优先显示，另一种兜底。
const currentAssistantBudget = computed(() => {
  const budgets = assistantBudgets.value
  switch (aiAssistantTab.value) {
    case 'recap':
      return (recapJobKind.value === 'chapter'
        ? budgets.chapterSummary ?? budgets.recap
        : budgets.recap ?? budgets.chapterSummary) ?? null
    case 'memory':
      return budgets.memory ?? null
    case 'notes':
      return budgets.chapterNote ?? null
    case 'output':
      return null
    default:
      return budgets.qa ?? null
  }
})
const recapText = ref('')
const recapJobId = ref('')
const recapJobKind = ref<'chapter' | 'story' | ''>('')
const recapStopping = ref(false)
const recapStarting = ref(false)
const recapLength = ref<'short' | 'standard' | 'detailed'>('standard')
const memoryData = ref<AiMemoryFile | null>(null)
const timelineData = ref<AiTimelineView | null>(null)
const memorySourceJumping = ref(false)
const memoryJobId = ref('')
const memoryJobKind = ref<'update' | 'rebuild' | 'fromSource' | ''>('')
const memoryStarting = ref(false)
const memoryStopping = ref(false)
const memoryLoading = computed(() => memoryStarting.value || Boolean(memoryJobId.value))
const assistantStages = ref<Record<string, AssistantStageState>>({})
const lastAssistantUsage = ref<AiUsage | null>(null)
const assistantCompleted = ref(false)
const lastAssistantTruncated = ref(false)
const assistantSaveState = ref<AssistantSaveTokenState>({ token: '', kind: '' })
const assistantSaveRetrying = aiSaveRecoveryActive
const chapterSummaryBudget = ref<AiBudgetEstimate | null>(null)
const chapterSummaryBudgetMessage = ref('')
const showChapterSummaryBudgetConfirm = ref(false)
const memoryBudget = ref<AiBudgetEstimate | null>(null)
const memoryBudgetMessage = ref('')
const showMemoryBudgetConfirm = ref(false)
const memoryBudgetRequest = ref<{ kind: 'update' | 'rebuild' | 'fromSource'; fromChapterId?: string } | null>(null)
const recapBudgetConfirmKind = ref<'chapter' | 'story'>('chapter')
const chapterNotes = ref<AiChapterNote[]>([])
const currentChapterNote = ref<(AiChapterNote & { stale: boolean }) | null>(null)
const chapterNoteJobId = ref('')
const chapterNoteText = ref('')
const chapterNoteDraft = ref('')
const chapterNoteStarting = ref(false)
const chapterNoteStopping = ref(false)
const chapterNoteStopped = ref(false)
const chapterNoteSaving = ref(false)
const chapterNoteLoading = computed(() => Boolean(chapterNoteJobId.value))
const notesBudget = ref<AiBudgetEstimate | null>(null)
const notesBudgetMessage = ref('')
const showNotesBudgetConfirm = ref(false)
const noteOverwritePrompt = ref('')
const chapterNoteView = computed(() => chapterNoteText.value || currentChapterNote.value?.text || '')
const otherChapterNotes = computed(() => chapterNotes.value.filter((note) => note.chapterId !== currentChapter.value?.id))
const recapLoading = computed(() => Boolean(recapJobId.value))
const translateJobId = ref('')
const translateLoading = computed(() => Boolean(translateJobId.value))
const chatMode = ref<'agent' | 'general' | 'evidence'>('agent')
/**
 * 待发送的选区锚点：划词提问时记下这一问基于哪段原文，发送时挂到那条用户消息上，
 * 之后随消息落盘（context 字段）。追问、重开侧栏都能复用同一处出处。
 */
const pendingSelectionAnchor = ref<AiChatContextAnchor | null>(null)

/** 组装发给主进程的阅读坐标：实时视口优先，缺省退回当前书已保存进度。 */
function currentAgentReadingContext(selection: AiChatContextAnchor | null = null): AiReadingContext | null {
  const chapter = currentChapter.value
  if (!chapter) return null
  return buildAgentReadingContext({
    chapter,
    progress: book.value?.progress ?? null,
    readingContext: deps.readingContext?.() ?? null,
    selection,
  })
}
/**
 * 问答检索范围：这本书自己的防剧透策略（主进程 `ai/spoiler-policy.json`），默认 'progress'。
 * 打开书时从主进程读、切换时按书落盘；换书不会把上一本的「可聊全书」带过来。
 */
const chatRecallScope = ref<'book' | 'progress'>('progress')
/** 已经从主进程读回策略的当前书。 */
const spoilerPolicyBookId = ref('')
/** 读者手动切过开关的书：异步读回旧策略时不能把刚切的值盖回去。 */
const spoilerPolicyTouchedFor = ref('')

async function loadSpoilerPolicy(bookId: string): Promise<void> {
  if (!bookId || spoilerPolicyBookId.value === bookId) return
  try {
    const res = await window.api.ai.getSpoilerPolicy(bookId)
    if (bookId !== book.value?.id) return
    const scope = res.ok ? res.policy?.recallScope : undefined
    if ((scope === 'book' || scope === 'progress') && spoilerPolicyTouchedFor.value !== bookId) {
      chatRecallScope.value = scope
    }
    spoilerPolicyBookId.value = bookId
  } catch {
    /* 读不到就按默认 progress，不阻断开书；记下已尝试，避免每次发问都卡在失败调用上 */
    if (bookId === book.value?.id) spoilerPolicyBookId.value = bookId
  }
}
watch(() => book.value?.id, (bookId) => {
  if (!bookId) return
  // 换书先回到安全默认，等主进程读出这本书自己的策略再覆盖。
  if (spoilerPolicyBookId.value !== bookId) chatRecallScope.value = 'progress'
  void loadSpoilerPolicy(bookId)
}, { immediate: true })
function setChatRecallScope(allowBook: boolean) {
  const next: 'book' | 'progress' = allowBook ? 'book' : 'progress'
  chatRecallScope.value = next
  const bookId = book.value?.id
  if (!bookId) return
  spoilerPolicyTouchedFor.value = bookId
  spoilerPolicyBookId.value = bookId
  void window.api.ai.setSpoilerPolicy(bookId, next)
    .then((res) => {
      if (!res.ok) message.warning(`防剧透策略保存失败：${res.message}`)
    })
    .catch(() => message.warning('防剧透策略保存失败：主进程不可用'))
}
/**
 * 参考范围开关（本章 / 记忆 / 批注）：读者显式告诉模型先看什么，省掉每轮靠模型猜。
 * 只影响发送时附上的那一行指令，不新增 IPC、不额外调用模型。
 * 状态存 localStorage：这是读者「我通常想怎么看」的偏好，不该每开一次面板就重设。
 */
const qaContextChips = ref<QaContextChips>(readQaContextChips())
const qaContextActive = computed(() => hasQaContext(qaContextChips.value))
/**
 * 证据模式只吃检索到的已读段落，附这行指令属于误导（读者会以为能改变检索范围），
 * 所以界面把开关禁用掉，这里再兜一层：状态再怎么变都不会拼进去。
 */
function toggleQaContextChip(key: keyof QaContextChips) {
  if (chatMode.value !== 'agent') return
  qaContextChips.value = { ...qaContextChips.value, [key]: !qaContextChips.value[key] }
  writeQaContextChips(qaContextChips.value)
}
const chatMessages = ref<ReaderChatMessage[]>([])
/** 对话模式下模型正在调的本地工具，界面上显示成一行小字而不是空白转圈。 */
const agentToolActivity = ref('')
const chatInput = ref('')
const chatLoading = ref(false)
const chatStarting = ref(false)
const chatJobId = ref('')
const chatAssistantIndex = ref(-1)
/**
 * 会话栏：一本书可以有多条互不污染的问答会话（问人物线 / 问这卷剧情 / 问伏笔各一条）。
 * 消息仍落在主进程的 ai/chats.json，这里只拿列表要用的摘要与当前会话 ID。
 *
 * `chatThreadId` 空串的含义是「这本书还没有会话」：界面据此回到欢迎态，
 * 而不是指向一条已经不存在的会话。
 */
const chatThreadId = ref('')
const chatThreads = ref<AiChatThreadSummary[]>([])
/** 会话栏正在读写：新建/切换/删除会话是一次 IPC + 一次读盘，连点会拿旧 active 覆盖新结果。 */
const chatThreadSaving = ref(false)
/**
 * 从选区发起的那次提问：记住气泡序号与选区区间，回答完成后就能把 AI 的解释
 * 存回读者刚才选中的同一段文字。换章、清空记录或手动提问都会让它失效。
 */
const selectionNoteTarget = ref<{
  messageIndex: number
  start: number
  end: number
  text: string
} | null>(null)
const selectionNoteSaving = ref(false)
/** 追剧的队列、模式、进度和失败原因都在主进程的 follow.json 里，界面只显示与触发。 */
const follow = ref<AiFollowCoverage | null>(null)
const readingAiMode = computed<AiFollowMode>(() => follow.value?.mode ?? 'manual')
const materialCoverage = ref<AiMaterialCoverage | null>(null)
const bookUsage = ref<AiBookUsage | null>(null)
const autoBudget = ref<{ month: string; usedTokens: number; reservedTokens: number; limitTokens: number; remainingTokens: number } | null>(null)
const semanticState = ref<{ enabled: boolean; indexed: number; total: number; message: string } | null>(null)
const sceneQuestion = ref('')
const sceneHits = ref<AiCitation[]>([])
const sceneMessage = ref('')
const sceneSearching = ref(false)
const aliasDrafts = ref<Record<string, string>>({})
const summaryDrafts = ref<Record<string, string>>({})
const memoryQuery = ref('')
const correctingAliasId = ref('')
const correctingSummaryId = ref('')
/** 首次切到 auto 前的预算确认：确认后才把用户点的那个模式写给主进程。 */
const pendingFollowMode = ref<AiFollowMode>('manual')
const followBudget = ref<AiBudgetEstimate | null>(null)
const followBudgetMessage = ref('')
const showFollowBudgetConfirm = ref(false)
/** 设置页的自动追剧总开关：本书选了自动但总开关关着时，界面要说明为什么不会自己跑。 */
const autoFollowEnabled = ref(false)
/** 追剧在跑时的拉取间隔：单元一跑几十秒，3 秒足够让进度跟上，也不会常占磁盘。 */
const FOLLOW_POLL_MS = 3000
/** 后台没任务在跑、或窗口不前台时的低频间隔。 */
const FOLLOW_POLL_IDLE_MS = 15000
let followPollBusy = false
let followPollTimer: ReturnType<typeof setTimeout> | null = null
/**
 * 主进程的车道会排队而不是拒绝，所以界面也只按任务种类记账：
 * 后台在整理记忆或前情时，问答输入框不该跟着变灰。
 */
const assistantBusyByKind = computed<Record<AssistantJobKind, boolean>>(() => ({
  recap: recapStarting.value || recapLoading.value,
  memory: memoryStarting.value || memoryLoading.value,
  qa: chatStarting.value || chatLoading.value,
  notes: chapterNoteStarting.value || chapterNoteLoading.value,
}))
/** 重试保存只该等它自己那一类任务，别的 tab 在跑不该挡住这次补写。 */
const assistantSaveBusy = computed(() => {
  const kind = assistantSaveState.value.kind
  return kind ? assistantBusyByKind.value[kind] : false
})
const assistantJobIds = computed(() => ({
  recap: recapJobId.value,
  memory: memoryJobId.value,
  qa: chatJobId.value,
  notes: chapterNoteJobId.value,
}))
const currentAssistantStage = computed(() => aiAssistantTab.value === 'output'
  ? undefined
  : resolveAssistantStage(assistantStages.value, aiAssistantTab.value, assistantJobIds.value))
const assistantStageText = computed(() => describeAssistantStage(currentAssistantStage.value))
/**
 * 后台 AI 是否在跑：面板关掉之后以前完全看不出来，用户不知道钱正在花。
 * 这里给出常驻入口，点一下就能打开面板看细节。
 */
const backgroundAiLabel = computed(() => {
  if (follow.value?.running) {
    return follow.value.queuedChapters > 0
      ? `AI 整理中 ${follow.value.queuedChapters} 章`
      : 'AI 正在整理'
  }
  if (assistantStageText.value) return assistantStageText.value
  if (follow.value?.paused && follow.value.pauseReason) return 'AI 已暂停，点开看原因'
  return ''
})

async function loadStoredRecap() {
  if (!book.value) return
  if (!book.value.progress?.chapterId) {
    recapText.value = '还没有阅读进度，打开阅读器读几章再来。'
    return
  }
  const res = await window.api.ai.getSummaries(book.value.id)
  recapText.value = res.ok ? (res.summaries.storySoFar?.text || '还没有前情提要。请先「生成本章摘要」，再点「刷新看到这里」。') : res.message
}

function isStructuredMemory(value: unknown): value is AiMemoryFile {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<AiMemoryFile>
  return candidate.version === 1 &&
    Array.isArray(candidate.characters) && Array.isArray(candidate.relations) &&
    Array.isArray(candidate.foreshadows) && Array.isArray(candidate.events)
}

async function loadStoredMemory() {
  if (!book.value) return
  const result = await window.api.ai.getMemory(book.value.id)
  if (!result.ok) {
    message.warning(result.message)
    return
  }
  memoryData.value = isStructuredMemory(result.memory) ? result.memory : null
  for (const character of memoryData.value?.characters ?? []) {
    if (!(character.id in aliasDrafts.value)) aliasDrafts.value[character.id] = character.aliases.join('、')
  }
  for (const item of [
    ...(memoryData.value?.characters ?? []), ...(memoryData.value?.relations ?? []),
    ...(memoryData.value?.foreshadows ?? []), ...(memoryData.value?.events ?? []),
  ]) {
    if (!(item.id in summaryDrafts.value)) summaryDrafts.value[item.id] = item.summary
  }
}

async function loadTimeline() {
  if (!book.value) return
  const result = await window.api.ai.timeline?.(book.value.id)
  if (result?.ok) timelineData.value = result.timeline
}

async function loadAssistantMaterial() {
  if (!book.value) return
  const [coverage, usage] = await Promise.all([
    window.api.ai.getMaterialCoverage(book.value.id),
    window.api.ai.getUsage(book.value.id),
  ])
  if (coverage.ok && coverage.coverage) {
    materialCoverage.value = coverage.coverage
    applyFollow(coverage.coverage.follow)
  }
  if (usage.ok) { bookUsage.value = usage.usage; autoBudget.value = usage.autoBudget }
}

async function loadResumeCard() {
  if (!book.value) return
  const bookId = book.value.id
  const result = await window.api.ai.resumeCard?.(bookId)
  if (book.value?.id === bookId) resumeCardView.value = result?.ok ? result.view : null
}

async function generateResumeCard(confirm = false) {
  if (!book.value || resumeCardLoading.value) return
  resumeCardLoading.value = true
  resumeCardWarning.value = ''
  try {
    const result = await window.api.ai.generateResumeCard(book.value.id, confirm)
    if (result.ok) {
      resumeCardView.value = { available: true, reason: '', stale: false, card: result.card }
      message.success('续读卡已生成')
    } else if (result.confirmationRequired) {
      resumeCardWarning.value = `${result.message} 估算上限不等于服务商账单金额。`
    } else message.error(result.message)
  } finally { resumeCardLoading.value = false }
}

async function refreshSemanticStatus() {
  if (!book.value) return
  const result = await window.api.ai.semanticIndexStatus(book.value.id)
  if (result.ok) semanticState.value = result.status
}

async function toggleSemanticIndex() {
  if (!book.value) return
  const result = await window.api.ai.semanticIndexSet(book.value.id, !semanticState.value?.enabled)
  if (result.ok) semanticState.value = result.status
  else message.error(result.message)
}

async function searchScenes() {
  if (!book.value || !sceneQuestion.value.trim()) return
  sceneSearching.value = true
  try {
    const result = await window.api.ai.findScenes(book.value.id, sceneQuestion.value)
    if (result.ok) { sceneHits.value = result.hits; sceneMessage.value = result.message }
    else { sceneHits.value = []; sceneMessage.value = result.message }
    await refreshSemanticStatus()
  } finally { sceneSearching.value = false }
}

function askFromScene() {
  chatInput.value = sceneQuestion.value
}

/**
 * 「这一章读完了」只有渲染层判得出来（主进程拿不到滚动位置），判出来就把实测比率交出去。
 * 上报只往主进程的 follow.json 排队，失败也不打扰阅读——追剧漏一章可以补，读不下去才是事故。
 */
async function reportFinishedChapter(finished: { bookId: string; chapterId: string; ratio: number }) {
  const result = await window.api.ai.chapterFinished(finished.bookId, finished.chapterId, finished.ratio)
  if (!result.ok) return
  applyFollow(result.coverage)
  if (result.coverage.mode === 'ask') message.info('这一章已读完，可在 AI 助手中整理摘要和小说记忆')
}

function applyFollow(coverage: AiFollowCoverage | null) {
  follow.value = coverage
  if (!coverage || coverage.mode === 'manual') {
    stopFollowPolling()
    return
  }
  startFollowPolling()
}

/** 队列、进度、失败原因都在主进程，界面只能拉：关窗、切书、刷新都不会打断它。 */
function startFollowPolling() {
  if (followPollTimer) return
  const tick = async (): Promise<void> => {
    // 窗口在后台时不必每 3 秒问一次；上一次还没回来也不叠加新请求
    if (document.hidden) {
      followPollTimer = setTimeout(() => void tick(), FOLLOW_POLL_IDLE_MS)
      return
    }
    if (!followPollBusy) {
      followPollBusy = true
      try {
        await pollFollow()
      } catch {
        /* 拉取失败下次再来 */
      } finally {
        followPollBusy = false
      }
    }
    // 后台没任务在跑时改成低频轮询，有任务才恢复 3 秒
    const active = follow.value?.running === true || (follow.value?.queuedChapters ?? 0) > 0
    followPollTimer = setTimeout(() => void tick(), active ? FOLLOW_POLL_MS : FOLLOW_POLL_IDLE_MS)
  }
  followPollTimer = setTimeout(() => void tick(), FOLLOW_POLL_MS)
}

function stopFollowPolling() {
  if (!followPollTimer) return
  clearTimeout(followPollTimer)
  followPollTimer = null
}

async function pollFollow() {
  const bookId = book.value?.id
  if (!bookId) {
    stopFollowPolling()
    return
  }
  const result = await window.api.ai.getMaterialCoverage(bookId).catch(() => null)
  if (!result?.ok || !result.coverage) return
  materialCoverage.value = result.coverage
  applyFollow(result.coverage.follow)
}

/** 模式的真源在主进程：只有拿到成功回执才认这个新模式，被拒绝就退回磁盘上的旧值。 */
async function setReadingAiMode(mode: AiFollowMode) {
  if (!book.value || mode === readingAiMode.value) return
  pendingFollowMode.value = mode
  const result = await window.api.ai.followSet(book.value.id, mode, false)
  if (!result.ok) {
    if ('confirmationRequired' in result && result.confirmationRequired) {
      followBudget.value = result.budget
      followBudgetMessage.value = result.message
      showFollowBudgetConfirm.value = true
      showAiAssistant.value = true
      return
    }
    message.warning(result.message)
    return
  }
  followBudget.value = null
  followBudgetMessage.value = ''
  applyFollow(result.coverage)
}

async function confirmFollowBudget() {
  const mode = pendingFollowMode.value
  showFollowBudgetConfirm.value = false
  followBudget.value = null
  if (!book.value) return
  const result = await window.api.ai.followSet(book.value.id, mode, true)
  if (!result.ok) {
    message.warning(result.message)
    return
  }
  applyFollow(result.coverage)
}

function cancelFollowBudget() {
  showFollowBudgetConfirm.value = false
  followBudget.value = null
  followBudgetMessage.value = ''
  pendingFollowMode.value = 'manual'
}

/** 「现在整理 / 继续」：读者当场授权，主进程清掉失败与暂停标记后跑一轮。 */
async function runFollowNow() {
  if (!book.value) return
  const result = await window.api.ai.followRetry(book.value.id)
  if (!result.ok) {
    message.warning(result.message)
    return
  }
  applyFollow(result.coverage)
}

function stopFollowAuto() {
  void setReadingAiMode('manual')
}

/** 一次性结果（清正文、翻译）不再单开抽屉，切到同一个 AI 壳的「输出」pane。 */
function showAiOutput() {
  aiAssistantTab.value = 'output'
  showAiAssistant.value = true
}

/**
 * 会话下拉里的一行文案：「标题 · N 条」。
 * 没起过标题的会话显示「新会话」：空标题在下拉框里就是一条看不见的空白。
 */
function chatThreadOptionLabel(thread: AiChatThreadSummary): string {
  const title = thread.title.trim() || '新会话'
  return `${title} · ${thread.messageCount} 条`
}

/**
 * n-select 要的 { label, value }。
 * 文案复用 chatThreadOptionLabel：下拉框和别处各写一遍，迟早会漂成两种说法。
 */
const chatThreadOptions = computed(() => chatThreads.value.map((thread) => ({
  label: chatThreadOptionLabel(thread),
  value: thread.id,
})))

/**
 * 拉会话列表，并把当前会话收口到一份真实存在的会话上。
 *
 * 为什么要管 `chatThreadId`：它可能来自上一本书、或指向刚在别处被删掉的会话。
 * 不在这里对齐的话，下一句提问会带着一个不存在的 id 去请求，直接报错。
 */
async function listChatThreads() {
  const target = book.value
  if (!target) return
  try {
    const res = await window.api.ai.listThreads(target.id)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    chatThreads.value = res.threads
    if (!res.threads.some((thread) => thread.id === chatThreadId.value)) {
      chatThreadId.value = res.activeThreadId
    }
    // 历史文件坏掉时主进程会带一句原因：不说清的话，读者只会看到会话栏突然空了。
    if (res.message) message.warning(res.message)
  } catch {
    message.error('读取问答会话失败，请稍后重试')
  }
}

/**
 * 切到另一条会话：用磁盘上的那条历史整段覆盖界面。
 *
 * 生成中一律拒绝（连点击都不该接）：流式回答还在往 `chatAssistantIndex` 追加，
 * 换一条会话就会把后面的句子写进刚切过去的那条，两条记录同时被污染。
 */
async function switchChatThread(id: string) {
  if (assistantSaveRetrying.value || chatThreadSaving.value) return
  // 生成中一律拒绝：流式回答还在往 `chatAssistantIndex` 追加，换一条会话就会把后面的
  // 句子写进刚切过去的那条，两条记录同时被污染。
  if (chatLoading.value || chatJobId.value) return
  chatThreadSaving.value = true
  try {
    await loadChatThread(id)
  } finally {
    chatThreadSaving.value = false
  }
}

/**
 * 读一条会话的历史并整段覆盖界面。
 *
 * 调用方负责串行化（`chatThreadSaving`）与生成中判断：新建、删除会话本来就在持锁状态下
 * 切过去，再让这里判一次锁会把自己的调用挡掉。
 */
async function loadChatThread(id: string) {
  const target = book.value
  if (!target || !id) return
  try {
    const res = await window.api.ai.getChat(target.id, id)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    chatThreadId.value = res.threadId ?? id
    chatMessages.value = normalizeEvidenceChatHistory(res.messages)
    // 草稿、下标与选区目标都是上一条会话的：留着就会把 A 会话的问题发进 B 会话。
    chatInput.value = ''
    chatAssistantIndex.value = -1
    selectionNoteTarget.value = null
    agentToolActivity.value = ''
  } catch {
    message.error('读取会话历史失败，请稍后重试')
  }
}

/** 新建一条空会话并切过去。到上限时主进程直接给可读原因，不必再问一次。 */
async function newChatThread() {
  const target = book.value
  if (!target || chatLoading.value || assistantSaveRetrying.value || chatThreadSaving.value) return
  chatThreadSaving.value = true
  try {
    const res = await window.api.ai.createThread(target.id)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    // 先刷新列表再切：下拉框里得先有这一项，选中态才落得下来。
    await listChatThreads()
    await loadChatThread(res.threadId)
  } catch {
    message.error('新建会话失败，请稍后重试')
  } finally {
    chatThreadSaving.value = false
  }
}

/**
 * 删除一条会话。删的若是当前会话，主进程已经把 active 交给了最近的剩余会话，
 * 这里重新拉一遍列表就能落到它；一条不剩时 `chatThreadId` 为空串，界面回欢迎态。
 */
async function removeChatThread(id: string) {
  const target = book.value
  if (!target || !id || chatLoading.value || assistantSaveRetrying.value || chatThreadSaving.value) return
  // 删之前先记住它是不是当前会话：删完列表已经刷新，那个 id 不会再出现在里面。
  const wasCurrent = id === chatThreadId.value
  chatThreadSaving.value = true
  try {
    const res = await window.api.ai.deleteThread(target.id, id)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    await listChatThreads()
    if (!wasCurrent) return
    // 删的是当前会话：加载剩下的那一条；一条不剩就清空消息，让它自然回到欢迎态。
    if (chatThreadId.value) {
      await loadChatThread(chatThreadId.value)
    } else {
      chatMessages.value = []
      chatInput.value = ''
      chatAssistantIndex.value = -1
      selectionNoteTarget.value = null
      agentToolActivity.value = ''
    }
  } catch {
    message.error('删除会话失败，请稍后重试')
  } finally {
    chatThreadSaving.value = false
  }
}

/**
 * 打开面板时刷新会话栏再读历史。
 *
 * 顺序不能反：`getChat` 省略 threadId 读的是主进程的 active，
 * 会话列表后到的话，下拉框会先显示一条、消息却来自另一条。
 */
async function reloadChatThreads() {
  const target = book.value
  if (!target) return
  await listChatThreads()
  const res = await window.api.ai.getChat(target.id, chatThreadId.value || undefined)
  if (!res.ok) return
  chatThreadId.value = res.threadId ?? chatThreadId.value
  chatMessages.value = normalizeEvidenceChatHistory(res.messages)
}

async function openAiAssistant(tab: AssistantPanelTab = 'recap') {
  if (!book.value) return
  aiAssistantTab.value = tab
  showAiAssistant.value = true
  await Promise.allSettled([
    recapLoading.value ? Promise.resolve() : loadStoredRecap(),
    loadStoredMemory(),
    loadAssistantMaterial(),
    refreshSemanticStatus(),
    // 生成中不碰历史：否则会把流式追加的内容和刚读回来的旧记录混在一起。
    chatLoading.value || restoringChat.value ? Promise.resolve() : reloadChatThreads(),
  ])
}

async function startMemoryJob(kind: 'update' | 'rebuild', confirmOverBudget = false) {
  if (!book.value?.progress?.chapterId || assistantBusyByKind.value.memory || assistantSaveRetrying.value) return
  memoryStarting.value = true
  try {
    const start = kind === 'update' ? window.api.ai.updateMemory : window.api.ai.rebuildMemory
    const result = await start(book.value.id, book.value.progress.chapterId, confirmOverBudget)
    if (!result.ok) {
      if ('confirmationRequired' in result && result.confirmationRequired) {
        memoryBudget.value = result.budget
        memoryBudgetMessage.value = result.message
        memoryBudgetRequest.value = { kind }
        showMemoryBudgetConfirm.value = true
        return
      }
      message.warning(result.message)
      return
    }
    memoryJobId.value = result.jobId
    memoryJobKind.value = kind
  } catch {
    message.error('无法启动小说记忆任务')
  } finally {
    memoryStarting.value = false
  }
}

async function stopMemoryJob() {
  if (!memoryJobId.value || memoryStopping.value) return
  memoryStopping.value = true
  try {
    await window.api.ai.cancel(memoryJobId.value)
  } catch {
    memoryStopping.value = false
    message.error('停止小说记忆任务失败')
  }
}

async function jumpToMemorySource(source: AiCitation) {
  if (!book.value || memorySourceJumping.value) return
  memorySourceJumping.value = true
  try {
    const chapter = chapters.value.find((item) => item.id === source.chapterId)
    if (!chapter) {
      message.warning('来源章节不存在')
      return
    }
    const result = await window.api.library.readChapter(book.value.id, source.chapterId)
    if (!result.chapter || result.chapter.status !== 'ready' || !result.chapter.body) {
      message.warning('来源章节正文不可用')
      return
    }
    const location = locateMemorySourceParagraph(
      splitIntoParagraphs(result.chapter.body),
      source.paragraphIndex,
      source.excerpt,
    )
    pendingScrollPara.set(location.paragraphIndex)
    showAiAssistant.value = false
    try {
      await openChapter(chapter, 0)
    } finally {
      pendingScrollPara.set(-1)
    }
    if (location.mode === 'fallback') {
      message.warning('原段落已变化，已跳到该章开头。')
    } else {
      // 同一章里从引用角标跳过来时页码可能没变，闪一下才知道落在哪一段。
      flashParagraph?.(location.paragraphIndex)
    }
  } catch {
    pendingScrollPara.set(-1)
    message.error('无法打开来源章节')
  } finally {
    memorySourceJumping.value = false
  }
}

function earliestMemorySource(item: AiMemoryBase): string | null {
  if (!book.value) return null
  const positions = new Map(book.value.chapters.map((chapter, index) => [chapter.id, index]))
  return [...item.sources]
    .filter((source) => positions.has(source.chapterId))
    .sort((a, b) => positions.get(a.chapterId)! - positions.get(b.chapterId)!)[0]?.chapterId ?? null
}

async function rebuildMemoryFromSource(item: AiMemoryBase, confirmOverBudget = false, savedFromChapterId?: string) {
  if (!book.value?.progress?.chapterId || assistantBusyByKind.value.memory || assistantSaveRetrying.value) return
  const fromChapterId = savedFromChapterId ?? earliestMemorySource(item)
  if (!fromChapterId) {
    message.warning('来源章节不存在，无法从此处重建')
    return
  }
  memoryStarting.value = true
  try {
    const result = await window.api.ai.rebuildMemoryFrom(book.value.id, fromChapterId, book.value.progress.chapterId, confirmOverBudget)
    if (!result.ok) {
      if ('confirmationRequired' in result && result.confirmationRequired) {
        memoryBudget.value = result.budget
        memoryBudgetMessage.value = result.message
        memoryBudgetRequest.value = { kind: 'fromSource', fromChapterId }
        showMemoryBudgetConfirm.value = true
        return
      }
      message.warning(result.message)
      return
    }
    memoryJobId.value = result.jobId
    memoryJobKind.value = 'fromSource'
    message.info('正在从来源章节重新分析已读记忆')
  } catch {
    message.error('无法启动来源章节重建')
  } finally {
    memoryStarting.value = false
  }
}

async function confirmMemoryBudget() {
  showMemoryBudgetConfirm.value = false
  const request = memoryBudgetRequest.value
  memoryBudgetRequest.value = null
  if (!request) return
  if (request.kind === 'fromSource') {
    if (!book.value?.progress?.chapterId || !request.fromChapterId) return
    memoryStarting.value = true
    try {
      const result = await window.api.ai.rebuildMemoryFrom(book.value.id, request.fromChapterId, book.value.progress.chapterId, true)
      if (result.ok) {
        memoryJobId.value = result.jobId
        memoryJobKind.value = 'fromSource'
      } else message.warning(result.message)
    } finally {
      memoryStarting.value = false
    }
  } else await startMemoryJob(request.kind, true)
}

async function saveCharacterAliases(item: AiMemoryCharacter) {
  if (!book.value || correctingAliasId.value || assistantBusyByKind.value.memory) return
  correctingAliasId.value = item.id
  const aliases = (aliasDrafts.value[item.id] ?? '').split(/[、,，]/).map((alias) => alias.trim()).filter(Boolean)
  try {
    const result = await window.api.ai.correctCharacterAliases(book.value.id, item.id, aliases)
    if (!result.ok) {
      message.warning(result.message)
      return
    }
    item.aliases = result.character.aliases
    item.userEditedAliases = true
    aliasDrafts.value[item.id] = result.character.aliases.join('、')
    message.success('别名已保存；需要重新分析时可从来源章节重建')
  } catch {
    message.error('无法保存人物别名')
  } finally {
    correctingAliasId.value = ''
  }
}

async function saveMemorySummary(kind: 'character' | 'relation' | 'foreshadow' | 'event', item: AiMemoryBase) {
  if (!book.value || correctingSummaryId.value || assistantBusyByKind.value.memory || assistantSaveRetrying.value) return
  correctingSummaryId.value = item.id
  try {
    const result = await window.api.ai.correctMemorySummary(book.value.id, kind, item.id, summaryDrafts.value[item.id] ?? '')
    if (!result.ok) {
      message.warning(result.message)
      return
    }
    item.summary = result.item.summary
    item.accuracy = result.item.accuracy
    item.userEditedSummary = true
    summaryDrafts.value[item.id] = result.item.summary
    message.success('记忆说明已保存；需要重新分析时可从来源章节重建')
  } catch {
    message.error('无法保存记忆修正')
  } finally {
    correctingSummaryId.value = ''
  }
}

async function markMemoryItem(kind: 'character' | 'relation' | 'foreshadow' | 'event', item: AiMemoryBase) {
  if (!book.value || item.accuracy !== 'normal' || assistantSaveRetrying.value) return
  const result = await window.api.ai.markMemoryInaccurate(book.value.id, kind, item.id)
  if (!result.ok) {
    message.warning(result.message)
    return
  }
  item.accuracy = result.item.accuracy
  message.success('已标记，可从来源章节重新分析此条记忆')
}

async function retryAssistantSave() {
  const token = assistantSaveState.value.token
  if (!token || assistantSaveRetrying.value || assistantSaveBusy.value) return
  try {
    await runAiSaveRecovery(async () => {
      const result = await window.api.ai.retrySave(token)
      if (result.ok) {
        assistantSaveState.value = clearRetriedAssistantSaveToken(assistantSaveState.value, token)
        message.success('结果已保存')
      } else {
        message.error(result.message)
      }
    })
  } catch {
    message.error('重试保存失败')
  }
}

async function setRecapLength(value: 'short' | 'standard' | 'detailed') {
  const previous = recapLength.value
  recapLength.value = value
  try {
    await window.api.settings.set({ ai: { recapLength: value } })
  } catch {
    recapLength.value = previous
    message.error('前情长度保存失败，已恢复原设置')
  }
}

async function startRecap(kind: 'chapter' | 'story', confirmOverBudget = false) {
  if (!book.value || !currentChapter.value || assistantBusyByKind.value.recap || assistantSaveRetrying.value) return
  if (kind === 'story' || !confirmOverBudget) chapterSummaryBudget.value = null
  const uptoChapterId = kind === 'chapter' ? currentChapter.value.id : book.value.progress?.chapterId
  if (!uptoChapterId) {
    recapText.value = '还没有阅读进度，打开阅读器读几章再来。'
    return
  }
  recapStarting.value = true
  try {
    const res = kind === 'chapter'
      ? await window.api.ai.summarizeChapter(book.value.id, uptoChapterId, confirmOverBudget)
      : await window.api.ai.storySoFar(book.value.id, uptoChapterId, confirmOverBudget)
    if (!res.ok) {
      if ('confirmationRequired' in res && res.confirmationRequired) {
        recapBudgetConfirmKind.value = kind
        // 前情与本章摘要的确认分支同形，但三目把两个频道并成更窄的交叉类型，这里显式取预算
        chapterSummaryBudget.value = (res as unknown as { budget: AiBudgetEstimate }).budget
        chapterSummaryBudgetMessage.value = res.message
        showChapterSummaryBudgetConfirm.value = true
        return
      }
      message.error(res.message)
      return
    }
    recapStopping.value = false
    recapJobId.value = res.jobId
    recapJobKind.value = kind
    recapText.value = ''
    aiAssistantTab.value = 'recap'
    showAiAssistant.value = true
  } catch {
    message.error('无法启动前情任务')
  } finally {
    recapStarting.value = false
  }
}

async function confirmOverBudgetChapterSummary() {
  showChapterSummaryBudgetConfirm.value = false
  await startRecap(recapBudgetConfirmKind.value, true)
}

function cancelOverBudgetChapterSummary() {
  showChapterSummaryBudgetConfirm.value = false
  chapterSummaryBudget.value = null
}

function stopRecap() {
  if (!recapJobId.value) return
  recapStopping.value = true
  void window.api.ai.cancel(recapJobId.value)
}

/**
 * 笔记的唯一真源是磁盘上的 ai/notes.json：整本列表用于「回看」，
 * 当前章那条额外带回 stale，因为过期要拿正文重算 hash，只有主进程能做。
 */
async function loadChapterNotes() {
  if (!book.value || !currentChapter.value) {
    chapterNotes.value = []
    currentChapterNote.value = null
    return
  }
  try {
    const res = await window.api.ai.chapterNotes(book.value.id, currentChapter.value.id)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    chapterNotes.value = res.notes
    const previous = currentChapterNote.value?.text ?? ''
    if (!chapterNoteDraft.value.trim() || chapterNoteDraft.value === previous) {
      chapterNoteDraft.value = res.current?.text ?? ''
    }
    if (!chapterNoteLoading.value) chapterNoteText.value = ''
    currentChapterNote.value = res.current
  } catch {
    message.error('无法读取本章笔记')
  }
}

async function startChapterNote(confirmOverBudget = false, overwriteUserNote = false) {
  if (!book.value || !currentChapter.value || chapterNoteStarting.value || chapterNoteLoading.value || assistantSaveRetrying.value) return
  if (!confirmOverBudget) notesBudget.value = null
  noteOverwritePrompt.value = ''
  chapterNoteStarting.value = true
  try {
    const res = await window.api.ai.chapterNote(book.value.id, currentChapter.value.id, confirmOverBudget, overwriteUserNote)
    if (!res.ok) {
      if ('confirmationRequired' in res && res.confirmationRequired) {
        notesBudget.value = res.budget
        notesBudgetMessage.value = res.message
        showNotesBudgetConfirm.value = true
        return
      }
      if ('userNoteConfirmedRequired' in res && res.userNoteConfirmedRequired) {
        noteOverwritePrompt.value = res.message
        return
      }
      message.error(res.message)
      return
    }
    chapterNoteStopping.value = false
    chapterNoteJobId.value = res.jobId
    chapterNoteText.value = ''
    currentChapterNote.value = null
    aiAssistantTab.value = 'notes'
    showAiAssistant.value = true
  } catch {
    message.error('无法启动本章笔记任务')
  } finally {
    chapterNoteStarting.value = false
  }
}

function confirmNotesBudget() {
  showNotesBudgetConfirm.value = false
  void startChapterNote(true)
}

function cancelNotesBudget() {
  showNotesBudgetConfirm.value = false
  notesBudget.value = null
}

function stopChapterNote() {
  if (!chapterNoteJobId.value) return
  chapterNoteStopping.value = true
  void window.api.ai.cancel(chapterNoteJobId.value)
}

async function saveChapterNoteEdit() {
  if (!book.value || !currentChapter.value || chapterNoteSaving.value) return
  const text = chapterNoteDraft.value.trim()
  if (!text) {
    message.warning('笔记不能为空')
    return
  }
  chapterNoteSaving.value = true
  try {
    const res = await window.api.ai.saveChapterNote(book.value.id, currentChapter.value.id, text)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    chapterNoteText.value = ''
    noteOverwritePrompt.value = ''
    currentChapterNote.value = { ...res.note, stale: false }
    await loadChapterNotes()
    message.success('笔记已保存')
  } catch {
    message.error('笔记保存失败')
  } finally {
    chapterNoteSaving.value = false
  }
}

async function openChapterFromNote(chapterId: string) {
  if (!book.value) return
  const chapter = chapters.value.find((item) => item.id === chapterId)
  if (!chapter) {
    message.warning('章节不存在')
    return
  }
  await openChapter(chapter)
}

function getSelectedText(): string {
  const sel = window.getSelection()
  return sel ? sel.toString().trim() : ''
}

async function translateSelectedText() {
  const text = selectedExcerpt.value || getSelectedText()
  showSelPopup.value = false
  if (!text) {
    message.warning('请先在正文中选中要翻译的文字')
    return
  }
  if (text.length > 2000) {
    message.warning('选中过长，请缩短后再问')
    return
  }
  if (translateJobId.value) {
    showAiOutput()
    message.warning('请先停止当前生成')
    return
  }
  const res = await window.api.ai.translateStream(text, book.value?.id)
  if (!res.ok) {
    message.error(res.message)
    return
  }
  translateJobId.value = res.jobId
  aiResultTitle.value = '翻译'
  aiResult.value = ''
  showAiOutput()
  closeSelectionTools()
}

function stopTranslate() {
  if (translateJobId.value) void window.api.ai.cancel(translateJobId.value)
}

const QUICK_READING_QUESTIONS = [
  '用三点概括我读到这里的主线进展，并说明当前最重要的冲突。',
  '列出目前最重要的人物关系，以及最近发生了什么变化。',
  '有哪些已经出现但尚未回收的伏笔？请按重要程度排列。',
  '当前主要人物各自想要什么？他们的目标在哪里发生冲突？',
] as const

/** 快捷问题只填入草稿，仍由读者确认发送，避免误触产生模型调用和费用。 */
function prepareQuickQuestion(question: string) {
  aiAssistantTab.value = 'qa'
  chatInput.value = question
}

/**
 * 真正发起一轮问答：发问、重问、编辑重发都走这里。
 *
 * `history` 是本轮问题之前的历史（不含新问题）。先把历史拍成纯快照再往 `chatMessages`
 * 里塞用户消息：两处引用同一个响应式数组时，后塞的那条会被算进历史，问题就发了两遍。
 *
 * 参考范围只在这里拼：三个入口共用这一处，重问/编辑重发就自然带上读者当前的开关状态。
 */
async function startChatFrom(history: readonly AiEvidenceChatMessage[], question: string) {
  const target = book.value
  const chapter = currentChapter.value
  // 旧句子末尾可能已经带着上次那行标记（重问/编辑重发就是拿聊天记录里的句子再发一遍），
  // 先剥掉再按当前开关拼，否则同一行会叠成两行。
  const userMsg = stripQaContextDirective(question.trim())
  if (!target || (!chapter && chatMode.value !== 'general') || !userMsg) return
  if (assistantBusyByKind.value.qa || assistantSaveRetrying.value) {
    message.warning('请先停止当前生成')
    return
  }
  // 立刻发问时策略可能还在读盘：先确保拿到这本书自己的范围，再决定发哪种 agentChat。
  if (spoilerPolicyBookId.value !== target.id) await loadSpoilerPolicy(target.id)
  // 证据模式不拼：它只吃检索结果，附上这行会让读者误以为能改变检索范围。
  const directive = chatMode.value === 'agent' ? qaContextDirective(qaContextChips.value) : ''
  // 拼好的整句同时进 payload 和聊天记录：主进程会原样落盘，两处不一致下次重开就对不上。
  const userContent = directive ? `${userMsg}\n\n${directive}` : userMsg
  // 主进程只读 role/content，且 IPC 走 structured clone：Vue 的响应式数组/对象是 Proxy，
  // 原样传过去会直接抛「An object could not be cloned」，问答永远起不来。这里发一份纯快照。
  const payload: AiChatMessage[] = [...history, { role: 'user' as const, content: userContent }]
    .map((m) => ({ role: m.role, content: m.content }))
  const selectionAnchor = pendingSelectionAnchor.value
  // 发送时重算阅读坐标（不缓存历史坐标）：换字号/重排/跨章后再问，读的永远是此刻这一屏。
  const readingContext = chatMode.value === 'agent' && chapter
    ? currentAgentReadingContext(selectionAnchor)
    : null
  selectionNoteTarget.value = null
  chatMessages.value.push({
    role: 'user',
    content: userContent,
    // 划词提问时把选区锚点挂到这条用户消息上，随后随消息落盘，追问/重开侧栏可复用。
    ...(selectionAnchor ? { context: [selectionAnchor] } : {}),
  })
  pendingSelectionAnchor.value = null
  chatStarting.value = true
  try {
    // 对话模式走 pi agent（模型自己决定查目录/读原文/检索/看记忆），证据模式仍是单轮严格引用。
    // 带上当前会话：没有会话时主进程会按需开一条，并把这一轮写进去。
    const threadId = chatThreadId.value || undefined
    const res = chatMode.value === 'agent'
      ? await window.api.ai.agentChat(target.id, chapter!.id, payload, threadId, chatRecallScope.value, readingContext ?? undefined)
      : chatMode.value === 'general'
        ? await window.api.ai.generalChat(target.id, payload, threadId)
        : await window.api.ai.chatStream(target.id, chapter!.id, payload, threadId)
    if (!res.ok) {
      chatMessages.value.push({ role: 'assistant', content: `错误：${res.message}` })
      return
    }
    agentToolActivity.value = ''
    chatJobId.value = res.jobId
    chatLoading.value = true
    chatMessages.value.push({
      role: 'assistant',
      content: '',
      ...(chatMode.value === 'general' ? { citations: [], scope: 'general' as const } : {}),
    })
    chatAssistantIndex.value = chatMessages.value.length - 1
    // 主进程已经把这条会话设为 active 并补上了标题：刷新列表，下拉框才显示得出。
    // （一本书还没有会话时 chatThreadId 是空串，这次刷新才把它落到新建的那条上。）
    void listChatThreads()
  } catch (error) {
    // 失败要说人话：保留真实原因并给出下一步，别再吞成一句「无法启动」。
    const detail = error instanceof Error ? error.message : String(error)
    chatMessages.value.push({ role: 'assistant', content: `错误：问答没能启动（${detail}）。再点一次「发送问题」可以重试；反复失败请到设置里检查模型服务。` })
  } finally {
    chatStarting.value = false
  }
}

async function sendChat() {
  const question = chatInput.value.trim()
  if (!book.value || (!currentChapter.value && chatMode.value !== 'general') || !question) return
  if (assistantBusyByKind.value.qa || assistantSaveRetrying.value) {
    message.warning('请先停止当前生成')
    return
  }
  chatInput.value = ''
  await startChatFrom(chatMessages.value, question)
}

function stopChat() {
  if (chatJobId.value) void window.api.ai.cancel(chatJobId.value)
}

/**
 * 选区的段落上下文：生僻字词脱离原句没意义，必须带着前后句一起问。
 * 只取命中段的前后各一段并夹住长度，不把整章塞进提示词。
 */
function selectionContext(range: { start: number; end: number } | null, excerpt: string): string {
  const list = paras.value
  if (!list.length) return ''
  let index = -1
  if (range && Number.isSafeInteger(range.start)) {
    // 规范化正文是段落以空行连接，回推段落下标要用同样两字的分隔符。
    let cursor = 0
    for (let i = 0; i < list.length; i += 1) {
      const start = cursor
      const end = start + list[i]!.length
      if (range.start >= start && range.start <= end) { index = i; break }
      cursor = end + 2
    }
  }
  if (index < 0) {
    const probe = excerpt.trim().slice(0, 30)
    if (probe) index = list.findIndex((paragraph) => paragraph.includes(probe))
  }
  if (index < 0) return ''
  return [list[index - 1], list[index], list[index + 1]]
    .filter((paragraph): paragraph is string => Boolean(paragraph))
    .join('\n')
    .slice(0, 600)
}

/**
 * 划词后的「解释字词」：读者单纯询问这一个字或词本身的意思，
 * 与文章内容无关、不需要和书籍联系在一起，直接走纯字词释义卡片。
 */
async function explainSelection(_kind: 'word' | 'sentence' = 'word') {
  await inlineAsk.explainWord()
  if (inlineAsk.open.value) showSelPopup.value = false
}

/** 划词菜单里的「继续追问」：不预设问法，只把选区和出处放进对话，等读者自己写。 */
async function askSelectionInAgent(question?: string) {
  if (!book.value || !currentChapter.value) return
  const excerpt = selectedExcerpt.value || getSelectedText()
  chatMode.value = 'agent'
  aiAssistantTab.value = 'qa'
  showAiAssistant.value = true
  const target = selectedRange.value ?? selectionOffsets()
  // 先落锚点：把这一问基于哪段原文记下来，随消息持久化，追问/重开侧栏都能复用出处。
  const anchorParagraph = selectionParagraphIndex(target, excerpt)
  pendingSelectionAnchor.value =
    excerpt && currentChapter.value
      ? {
          kind: 'selection' as const,
          chapterId: currentChapter.value.id,
          chapterTitle: currentChapter.value.title,
          ...(target ? { start: target.start, end: target.end } : {}),
          excerpt: excerpt.slice(0, 2000),
          label: `《${currentChapter.value.title}》${anchorParagraph >= 0 ? `第 ${anchorParagraph + 1} 段` : ''}`.trim(),
        }
      : null
  if (question) {
    chatInput.value = question
    closeSelectionTools()
    await sendChat()
    return
  }
  const context = [
    currentChapter.value ? `本章：《${currentChapter.value.title}》` : '',
    selectionContext(target, excerpt),
  ].filter(Boolean).join('\n')
  chatInput.value = excerpt ? `关于「${excerpt.slice(0, 200)}」\n${context}\n` : ''
  showSelPopup.value = false
}

/**
 * 选区在规范化正文里的段落下标：给选区锚点算一个「第几段」给人看。
 * 找不到（选区跨章或正文已变）返回 -1，气泡里就不显示段号，只显示章名。
 */
function selectionParagraphIndex(range: { start: number; end: number } | null, excerpt: string): number {
  const list = paras.value
  if (!list.length) return -1
  if (range && Number.isSafeInteger(range.start)) {
    let cursor = 0
    for (let i = 0; i < list.length; i += 1) {
      const start = cursor
      const end = start + list[i]!.length
      if (range.start >= start && range.start <= end) return i
      cursor = end + 2
    }
  }
  const probe = excerpt.trim().slice(0, 30)
  if (!probe) return -1
  return list.findIndex((paragraph) => paragraph.includes(probe))
}

/**
 * 主进程把工具进度搭在 ai.stage 的 detail 上：既更新那行全局小字，也把它存进当前这条
 * 流式助手消息的思考链。`settle` 只在收尾时有意义（ab.done）：失败把还在跑的那步标成 error。
 */
function setAgentToolActivity(label: string, settle: ChatStep['state'] = 'done') {
  agentToolActivity.value = label
  const index = chatAssistantIndex.value
  if (index < 0) return
  const assistant = chatMessages.value[index]
  if (!assistant || assistant.role !== 'assistant') return
  assistant.steps = appendChatStep(assistant.steps, label, settle)
}

/** 生成中或等补写时不动历史：否则会把流式追加和覆盖写进同一个下标。 */
const chatActionsDisabled = computed(() => chatLoading.value || assistantSaveRetrying.value)

/** 界面上的「一轮」= 助手回答 + 紧挨着它前面的用户提问。 */
interface ChatRound {
  questionIndex: number
  answerIndex: number
  question: string
}

function chatRoundAt(answerIndex: number): ChatRound | null {
  const answer = chatMessages.value[answerIndex]
  if (!answer || answer.role !== 'assistant') return null
  const question = chatMessages.value[answerIndex - 1]
  if (!question || question.role !== 'user') return null
  return { questionIndex: answerIndex - 1, answerIndex, question: question.content }
}

/**
 * 结构性修改（删一轮、改历史）后必须整段覆盖磁盘：
 * 主进程的问答只会往后追加，不覆盖的话被删的那一轮会被下一次回答带回来。
 */
async function persistChatSnapshot() {
  const target = book.value
  if (!target) return
  // 传 IPC 的必须是纯对象：Vue 的响应式对象是 Proxy，structured clone 会直接抛。
  // steps（思考链）与 context（选区锚点）现在随消息落盘，重开侧栏后都能回放/复用。
  const snapshot: AiEvidenceChatMessage[] = chatMessages.value.map((message) => ({
    role: message.role,
    content: message.content,
    ...(message.citations ? { citations: message.citations.map((citation) => ({ ...citation })) } : {}),
    ...(message.scope ? { scope: message.scope } : {}),
    // 笔记库来源也要跟着走，否则删一轮之后那组依据就没了。
    ...(message.externalSources?.length ? { externalSources: message.externalSources.map((source) => ({ ...source })) } : {}),
    // quote 也要跟着走：它是引文校验的依据，丢了下次就只能说「没核过」。
    ...(message.claims ? { claims: message.claims.map((claim) => ({ text: claim.text, citationIds: [...claim.citationIds], ...(claim.quote ? { quote: claim.quote } : {}) })) } : {}),
    // 可信度标签不是界面临时算的，重开面板后要能原样复现，所以一起写回。
    ...(message.verification ? { verification: message.verification } : {}),
    ...(message.droppedClaims !== undefined ? { droppedClaims: message.droppedClaims } : {}),
    ...(message.uptoChapterId ? { uptoChapterId: message.uptoChapterId } : {}),
    ...(message.stopped ? { stopped: true } : {}),
    // 思考链随消息落盘：重开侧栏后这一轮「去了哪些工具」还在，不再是重开就丢。
    ...(message.steps?.length ? { steps: message.steps.map((step) => ({ ...step })) } : {}),
    // 选区锚点随消息落盘：追问与重开侧栏都能复用同一处原文出处。
    ...(message.context?.length ? { context: message.context.map((anchor) => ({ ...anchor })) } : {}),
  }))
  try {
    // 只覆盖当前会话：不带 threadId 会盖到主进程的 active 上，删错一条会话。
    const res = await window.api.ai.replaceChat(target.id, snapshot, chatThreadId.value || undefined)
    if (!res.ok) message.error(`已修改本地记录，未能写入书库：${res.message}`)
  } catch {
    message.error('已修改本地记录，未能写入书库：写盘请求没有送达')
  }
}

/** 复制只拿正文：角标与依据列表是界面上的东西，粘到别处只会变成噪声。 */
async function copyChatAnswer(index: number) {
  const content = chatMessages.value[index]?.content ?? ''
  if (!content) return
  try {
    await navigator.clipboard.writeText(content)
    message.success('已复制')
  } catch {
    message.error('复制失败，请手动选中文字')
  }
}

/** 重问：把同一句话用截断后的历史重发一次，避免历史里堆出两轮一样的问答。 */
async function reAskChatAnswer(index: number) {
  const round = chatRoundAt(index)
  if (!round || chatActionsDisabled.value) return
  const history = chatMessages.value.slice(0, round.questionIndex)
  chatMessages.value.splice(round.questionIndex, 2)
  await persistChatSnapshot()
  await startChatFrom(history, round.question)
}

/**
 * 编辑：把上一句放回输入框并删掉这一轮，改完由读者自己发。
 * 先剥掉参考范围那行：读者改的是自己的问题，不是机器标记；发送时再按当时开关拼回去。
 */
async function editChatQuestion(index: number) {
  const round = chatRoundAt(index)
  if (!round || chatActionsDisabled.value) return
  chatMessages.value.splice(round.questionIndex, 2)
  chatInput.value = stripQaContextDirective(round.question)
  await persistChatSnapshot()
}

/** 删除：同样只删这一轮，不调模型、不花钱。 */
async function deleteChatRound(index: number) {
  const round = chatRoundAt(index)
  if (!round || chatActionsDisabled.value) return
  chatMessages.value.splice(round.questionIndex, 2)
  await persistChatSnapshot()
}

async function clearChat() {
  if (!book.value || chatLoading.value || assistantSaveRetrying.value) return
  // 只清当前会话，不删会话本身：其余会话的历史必须留着。
  const res = await window.api.ai.clearChat(book.value.id, chatThreadId.value || undefined)
  if (res.ok) {
    chatMessages.value = []
    chatInput.value = ''
    chatAssistantIndex.value = -1
    selectionNoteTarget.value = null
    // 条数变了，会话栏上的「N 条」要跟着回到 0。
    void listChatThreads()
  } else {
    message.error(res.message)
  }
}

/**
 * 划词行内卡片：
 * - 「询问 AI」必须与书籍联系在一起（附带书名、当前章、所在段落上下文，走书籍 agentChat）；
 * - 「解释字词」只问字词本身的意思（不带任何文章或书籍上下文，走 explainText）。
 */
const inlineAsk = useInlineAsk({
  canAsk: () => Boolean(book.value && currentChapter.value),
  excerpt: () => selectedExcerpt.value || getSelectedText(),
  context: () => {
    const target = selectedRange.value ?? selectionOffsets()
    const excerpt = selectedExcerpt.value || getSelectedText()
    const paragraphContext = selectionContext(target, excerpt)
    return [
      book.value ? `书籍：《${book.value.title}》` : '',
      currentChapter.value ? `本章：《${currentChapter.value.title}》` : '',
      paragraphContext ? `原文段落上下文：\n${paragraphContext}` : '',
    ].filter(Boolean).join('\n')
  },
  ask: async (prompt) => {
    if (!book.value || !currentChapter.value) return { ok: false, message: '还没有可提问的章节' }
    chatMode.value = 'agent'
    if (spoilerPolicyBookId.value !== book.value.id) await loadSpoilerPolicy(book.value.id)
    const target = selectedRange.value ?? selectionOffsets()
    const excerpt = selectedExcerpt.value || getSelectedText()
    const anchorParagraph = selectionParagraphIndex(target, excerpt)
    const readingContext = buildAgentReadingContext({
      chapter: currentChapter.value,
      progress: book.value.progress ?? null,
      readingContext: deps.readingContext?.() ?? null,
      selection: excerpt
        ? {
            kind: 'selection',
            chapterId: currentChapter.value.id,
            chapterTitle: currentChapter.value.title,
            ...(target ? { start: target.start, end: target.end } : {}),
            excerpt: excerpt.slice(0, 2000),
            label: `《${currentChapter.value.title}》${anchorParagraph >= 0 ? `第 ${anchorParagraph + 1} 段` : ''}`.trim(),
          }
        : null,
    })
    return window.api.ai.agentChat(book.value.id, currentChapter.value.id, [{ role: 'user', content: prompt }], undefined, chatRecallScope.value, readingContext)
  },
  explainWord: async (word) => {
    return window.api.ai.explainText(word, book.value?.id)
  },
  handOff: (turns) => {
    // 整段对话原样进侧栏：卡片里的问题与回答变成侧栏的前几轮，之后接着追问。
    const isWordMode = inlineAsk.mode.value === 'word'
    chatMode.value = isWordMode ? 'general' : 'agent'
    aiAssistantTab.value = 'qa'
    // 行内卡片本来就没有引用坐标，但也不能让它落进「旧版回答，无来源」的分支：
    // 空数组是「有来源字段、只是这次没有引用」，与 undefined 的旧记录不是一回事。
    chatMessages.value = [...chatMessages.value, ...turns.flatMap((turn) => [
      { role: 'user' as const, content: turn.question },
      {
        role: 'assistant' as const,
        content: turn.answer,
        citations: [],
        ...(isWordMode ? { scope: 'general' as const } : {}),
      },
    ])]
    showAiAssistant.value = true
  },
  message,
})

  return {
    showAiAssistant,
    aiAssistantTab,
    aiServiceOrigin,
    aiAssistantTaskLabel,
    assistantBudgets,
    currentAssistantBudget,
    recapText,
    recapJobId,
    recapJobKind,
    recapStopping,
    recapStarting,
    recapLength,
    memoryData,
    timelineData,
    memorySourceJumping,
    memoryJobId,
    memoryJobKind,
    memoryStarting,
    memoryStopping,
    memoryLoading,
    assistantStages,
    lastAssistantUsage,
    assistantCompleted,
    lastAssistantTruncated,
    assistantSaveState,
    assistantSaveRetrying,
    chapterSummaryBudget,
    chapterSummaryBudgetMessage,
    showChapterSummaryBudgetConfirm,
    memoryBudget,
    memoryBudgetMessage,
    showMemoryBudgetConfirm,
    memoryBudgetRequest,
    recapBudgetConfirmKind,
    chapterNotes,
    currentChapterNote,
    chapterNoteJobId,
    chapterNoteText,
    chapterNoteDraft,
    chapterNoteStarting,
    chapterNoteStopping,
    chapterNoteStopped,
    chapterNoteSaving,
    chapterNoteLoading,
    notesBudget,
    notesBudgetMessage,
    showNotesBudgetConfirm,
    noteOverwritePrompt,
    chapterNoteView,
    otherChapterNotes,
    recapLoading,
    translateJobId,
    translateLoading,
    chatMessages,
    chatMode,
    chatRecallScope,
    setChatRecallScope,
    qaContextChips,
    qaContextActive,
    toggleQaContextChip,
    agentToolActivity,
    setAgentToolActivity,
    chatInput,
    chatLoading,
    chatStarting,
    chatJobId,
    chatAssistantIndex,
    // 会话栏：模板用 state + 四个动作，全部从这里导出，Reader.vue 不再自己拼一遍。
    chatThreadId,
    chatThreads,
    chatThreadSaving,
    chatThreadOptionLabel,
    chatThreadOptions,
    listChatThreads,
    switchChatThread,
    newChatThread,
    removeChatThread,
    selectionNoteTarget,
    selectionNoteSaving,
    follow,
    readingAiMode,
    materialCoverage,
    bookUsage,
    autoBudget,
    semanticState,
    sceneQuestion,
    sceneHits,
    sceneMessage,
    sceneSearching,
    aliasDrafts,
    summaryDrafts,
    memoryQuery,
    correctingAliasId,
    correctingSummaryId,
    pendingFollowMode,
    followBudget,
    followBudgetMessage,
    showFollowBudgetConfirm,
    autoFollowEnabled,
    FOLLOW_POLL_MS,
    FOLLOW_POLL_IDLE_MS,
    assistantBusyByKind,
    assistantSaveBusy,
    assistantJobIds,
    currentAssistantStage,
    assistantStageText,
    backgroundAiLabel,
    loadStoredRecap,
    isStructuredMemory,
    loadStoredMemory,
    loadTimeline,
    loadAssistantMaterial,
    loadResumeCard,
    generateResumeCard,
    refreshSemanticStatus,
    toggleSemanticIndex,
    searchScenes,
    askFromScene,
    reportFinishedChapter,
    applyFollow,
    startFollowPolling,
    stopFollowPolling,
    pollFollow,
    setReadingAiMode,
    confirmFollowBudget,
    cancelFollowBudget,
    runFollowNow,
    stopFollowAuto,
    showAiOutput,
    openAiAssistant,
    startMemoryJob,
    stopMemoryJob,
    jumpToMemorySource,
    earliestMemorySource,
    rebuildMemoryFromSource,
    confirmMemoryBudget,
    saveCharacterAliases,
    saveMemorySummary,
    markMemoryItem,
    retryAssistantSave,
    setRecapLength,
    startRecap,
    confirmOverBudgetChapterSummary,
    cancelOverBudgetChapterSummary,
    stopRecap,
    loadChapterNotes,
    startChapterNote,
    confirmNotesBudget,
    cancelNotesBudget,
    stopChapterNote,
    saveChapterNoteEdit,
    openChapterFromNote,
    getSelectedText,
    translateSelectedText,
    stopTranslate,
    explainSelection,
    askSelectionInAgent,
    /** 划词工具栏第一个按钮：就地弹卡片问一句（Sider 的「询问AI」）。 */
    openInlineAsk: () => inlineAsk.show(),
    inlineAsk,
    QUICK_READING_QUESTIONS,
    prepareQuickQuestion,
    sendChat,
    stopChat,
    clearChat,
    chatActionsDisabled,
    copyChatAnswer,
    reAskChatAnswer,
    editChatQuestion,
    deleteChatRound,
  }
}
