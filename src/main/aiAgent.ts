/**
 * 阅读器里的「AI 对话」：一个真正能调用工具的 agent，内核是 pi（@mariozechner/pi-agent-core）。
 *
 * 与证据问答（aiEvidenceQa）的分工：
 * - 证据问答是单次流水线：改述 → 检索 → 一次作答，回答里每条结论都强制绑定引用。
 * - 这里是多轮 agent：模型自己决定要不要查章节、检索原文、翻记忆，能追问、能改口、能连续读几章。
 *
 * 两条硬约束仍由代码守住，不交给提示词：
 * 1. 取数工具只读「已读前沿」以内（`readChapter` 调的是主进程夹好的正文），未读正文不进模型。
 * 2. 引用的段落坐标由检索工具算出并回传给界面，模型不能自己编坐标。
 */
import type { AgentTool } from '@mariozechner/pi-agent-core'
import { lazyRequire } from './lazyRequire'

/** agent 内核首次 require 实测 1039ms，只在真的发问时才需要。 */
const piAgent = () => lazyRequire<typeof import('@mariozechner/pi-agent-core')>('@mariozechner/pi-agent-core')
import type { AiCitation, AiMemoryFile, AiSpoilerDecision, ExternalSource } from '../shared/types'
import type { ReadingWindow } from './agentReading'

export type ReaderAgentRecallScope = 'book' | 'progress'

/** 系统提示里的阅读坐标摘要；正文永远由工具按需读取，不塞进提示词。 */
export interface AgentReadingCursor {
  chapterTitle: string
  paragraphIndex?: number
  characterOffset?: number
  selection?: { chapterTitle?: string; excerpt: string }
  spoilerProtected: boolean
}

export function formatReadingCursor(cursor: AgentReadingCursor): string {
  const lines: string[] = []
  const position = cursor.paragraphIndex !== undefined
    ? `第 ${cursor.paragraphIndex + 1} 段${cursor.characterOffset !== undefined ? `第 ${cursor.characterOffset + 1} 字` : ''}`
    : '章首/未定位到具体段落'
  lines.push(`- 读者当前阅读位置：《${cursor.chapterTitle}》${position}`)
  if (cursor.selection?.excerpt) {
    const label = cursor.selection.chapterTitle ? `《${cursor.selection.chapterTitle}》选区` : '本轮选区'
    const excerpt = cursor.selection.excerpt.replace(/\s+/g, ' ').trim()
    lines.push(`- ${label}：「${excerpt.length > 120 ? `${excerpt.slice(0, 120)}…` : excerpt}」`)
  }
  lines.push(cursor.spoilerProtected
    ? '- 当前开启「仅限已读进度」：read_chapter / read_around / search_read_text 只能读取已读边界以内的正文，边界之后的内容不可读，不要编造后文。'
    : '- 当前允许访问全书；仍不要在读者没问时主动透出未读章节的后续。')
  return lines.join('\n')
}

/**
 * 对话型 agent 的系统提示：说清可用工具、检索范围与回答口径。
 * `recallScope` 控制能否聊到未读章节：默认 `progress`（防剧透优先，只到已读边界），
 * 只有读者主动打开「可聊全书」才放开全书。真正的取数边界由 toolkit 夹紧，这里只让模型少走弯路。
 */
export interface ReaderAgentNoteLibraries {
  /** Craft 笔记库是否已连上。 */
  craft: boolean
  /** ima 笔记是否已连上。 */
  imaNotes: boolean
  /** 是否选定了 ima 知识库（没选就只有笔记检索）。 */
  imaKnowledgeBase: boolean
}

export function buildReaderAgentSystemPrompt(
  bookTitle: string,
  currentChapterTitle: string,
  recallScope: ReaderAgentRecallScope = 'progress',
  noteLibraries?: ReaderAgentNoteLibraries,
  readingCursor?: AgentReadingCursor,
): string {
  const scopeRule = recallScope === 'progress'
    ? '- 已读范围之外的内容不要编：读者还没读到就直说“你还没读到那里”。'
    : '- 读者主动追问后续剧情或结局时可以直接回答：read_chapter 与 search_read_text 此时可以访问全书，不要因为某章标着「未读」就拒答；但没人问的时候不要主动把未读章节的后续透出来。'
  const spoilerToolLine = recallScope === 'progress'
    ? '\n- request_spoiler_access：读者明确追问已读范围以外的剧情、而你判断必须看到后文才能回答时调用它（说明原因），等读者当场同意后本轮才可继续读取；读者拒绝就不要展开后文。没有明确追问时不要主动请求。'
    : ''
  const noteTools = [
    noteLibraries?.imaNotes ? '- ima_search_notes：在读者自己的 ima 笔记里按标题搜索并读出正文。' : '',
    noteLibraries?.imaKnowledgeBase ? '- ima_search_knowledge：在读者选定的 ima 知识库里搜内容，结果带高亮片段。' : '',
    noteLibraries?.craft ? '- craft__documents_search：在读者的 Crafty 文档里按关键词搜（还可用 craft__documents_list 列最近文档、craft__document_read 读一篇全文）。' : '',
  ].filter(Boolean).join('\n')
  const noteRule = noteTools ? `

读者还连着笔记库，额外可用这些只读工具：
${noteTools}

笔记库使用规则（不要跳过）：
- 只在读者自己提到「我的笔记」「我之前记过」「查一下我写的」「知识库里有没有」这类指向他个人记录的说法时才查；本书剧情问题一律用上面的书内工具。
- 不要把书里读到的内容拿到笔记库反查，也不要把笔记库里的内容当成小说原文引用。
- 问题确实横跨多个笔记库时（例如读者问「我笔记里关于 X 的记录」，而 ima 与 Crafty 都连着），在同一次回复里同时发起多个检索调用，让它们并行跑完再综合；只有一个来源够用时不要为了凑齐而全都调。
- 引用笔记时必须写明来源标题（哪份笔记、哪个知识库），并说明它来自读者的笔记库而不是本书正文。` : ''
  const cursorBlock = readingCursor ? `\n\n【阅读坐标（每轮更新，正文由工具读取）】\n${formatReadingCursor(readingCursor)}` : ''
  return `你是《${bookTitle}》这本书的阅读搭子，读者正读到这里：${currentChapterTitle}。${cursorBlock}

你可以调用工具：
- list_chapters：看书名、章节与读者读到哪。
- read_around：按当前阅读位置/指定段落读前后若干段（有界窗口，优先用它看上下文）。
- read_chapter：分页读一章正文（可用 offset 续读；只返回已读边界以内的部分）。
- search_read_text：按关键词找原文，结果带段落坐标。
- get_memory：人物、关系、伏笔、关键事件（已整理好的记忆）。
- get_chapter_notes：AI 或读者写过的章节笔记。${spoilerToolLine}${noteRule}

工作方式（先按问题性质分流，再决定是否调用工具）：
- 【情况 A：字词释义 / 现实百科 / 通用文化常识（与本书具体剧情无关）】
  - 识别标准：读者询问某个字词的读音与本义、成语典故、现实历史地理常识或通用概念本义，且未点名《${bookTitle}》的角色/情节（也没有附带「选中原文」「【参考：…】」等书中上下文）。
  - 动作：**0 工具调用**，直接用自身通用知识简明作答；严禁去调 search_read_text 或 get_memory 空跑一圈，更不能拿“你还没读到那里”来拒绝回答常识。若某个词在小说里可能有专属设定，回答完通用本义后顺带补半句“（以上为通用释义；想看本书里的具体设定可以继续问我）”。
- 【情况 B：本书剧情 / 人物关系 / 设定伏笔 / 原文上下文（需结合书籍）】
  - 先用 memory / 章节笔记这类便宜材料；不够再 search_read_text 找原文；需要上下文与语气时优先 read_around 读当前段前后，确需整章细节再用 read_chapter 分页读。
  - 读者划词「询问 AI」时，必须将选中原文与《${bookTitle}》的已读剧情、人物设定、伏笔和当前章节上下文联系起来回答，不要脱离本书只给泛泛的词典式解释。
  ${scopeRule}
  - 工具结果出现截断或「可续读」提示时，按提示的 offset / paragraphIndex 继续查，不要把截断片段当成完整原文。
  - 不确定就说不确定，并指出需要查哪个工具。
- 回答用简洁中文，直接说结论；需要引原文时给出处（章名与段号）。`
}

/**
 * 侧边栏「字词 / 百科」（general 模式）的系统提示词：
 * 完全脱离当前书籍、不挂载查书工具、不校验阅读进度，支持多轮追问字词释义与通识百科。
 */
export function buildGeneralChatSystemPrompt(): string {
  return `你是一个博学、简明的汉语词典与通识百科助手。
当前处于「字词 / 百科（通用问答）」模式，回答与正在阅读的具体小说剧情、人物无关：
- 若读者询问字词、成语、诗词或短语，请直接给出读音/拼音、本义、常见释义、语境用法或典故出处；
- 若读者询问历史、地理、文化、科学等通用常识或百科问题，请直接用准确、简明的中文作答；
- 支持多轮追问；不要编造或关联任何小说剧情，也不要以“还没读到某章”为由拒绝回答；只输出有价值的回答，不加寒暄。`
}

/** 记忆按条压缩成可读摘要；工具输出会进模型上下文，所以只留对回答有用的字段。 */
export function formatMemoryDigest(memory: AiMemoryFile, limit = 40): string {
  const sections: string[] = []
  const push = (title: string, lines: string[]): void => {
    if (lines.length) sections.push(`${title}\n${lines.slice(0, limit).join('\n')}`)
  }
  push('人物', memory.characters.map((item) =>
    `- ${item.name}${item.aliases.length ? `（${item.aliases.join('、')}）` : ''}：${item.role} · ${item.status}。${item.summary}`))
  push('关系', memory.relations.map((item) => `- ${item.from} — ${item.to}：${item.relation}。${item.summary}`))
  push('伏笔', memory.foreshadows.map((item) => `- ${item.desc}（${item.status}）：${item.summary}`))
  push('关键事件', memory.events.map((item) => `- ${item.title}：${item.result}。${item.summary}`))
  return sections.join('\n\n')
}

/** 单轮里最多允许的工具调用次数：防止模型在小范围里反复检索停不下来。 */
export const MAX_AGENT_TOOL_CALLS = 12
/** 单条工具结果进入模型上下文的字符上限；超出明确提示续读，不静默丢字。 */
export const MAX_AGENT_TOOL_RESULT_CHARS = 16000
/** 发给模型的历史消息上限：条数与总字符双重约束，避免多轮后上下文越滚越大。 */
export const MAX_AGENT_HISTORY_MESSAGES = 12
export const MAX_AGENT_HISTORY_CHARS = 12000
export const MAX_AGENT_HISTORY_MESSAGE_CHARS = 4000

function boundToolText(text: string, maxChars = MAX_AGENT_TOOL_RESULT_CHARS): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n（工具结果超过 ${maxChars} 字已截断；请缩小范围或用分页/段落参数继续读取，不要把截断内容当成完整原文）`
}

/** 只保留最近几轮历史；最旧一条若是被截断的 assistant 回复，与它成对的 user 一起丢掉。 */
export function trimAgentHistory(
  history: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const kept: Array<{ role: 'user' | 'assistant'; content: string }> = []
  let used = 0
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (kept.length >= MAX_AGENT_HISTORY_MESSAGES) break
    const item = history[index]!
    const content = item.content.length > MAX_AGENT_HISTORY_MESSAGE_CHARS
      ? `${item.content.slice(0, MAX_AGENT_HISTORY_MESSAGE_CHARS)}…（历史过长已截断）`
      : item.content
    if (kept.length > 0 && used + content.length > MAX_AGENT_HISTORY_CHARS) break
    kept.push({ role: item.role, content })
    used += content.length
  }
  kept.reverse()
  while (kept.length > 1 && kept[0]!.role === 'assistant') kept.shift()
  return kept
}

export interface AgentChapterRef {
  id: string
  index: number
  title: string
  /** 已读比例 0..1；0 表示还没读到。没有精确比例时可以是 0，由 readLabel 说明。 */
  readRatio: number
  /** 更准确的已读状态文案（如「读到第 3 段」「未读（不在已读范围）」）；缺省时回退到 readRatio。 */
  readLabel?: string
}

export interface AgentReadChapterResult {
  title: string
  body: string
  /** true = 返回了本章全部可读范围（未被已读边界裁剪，也不是分页中间页）。 */
  full: boolean
  offset?: number
  totalChars?: number
  nextOffset?: number
}

export interface AgentReadAroundRequest {
  chapterId?: string
  paragraphIndex?: number
  centerOffset?: number
  before?: number
  after?: number
  maxChars?: number
}

export interface AgentReadAroundResult {
  title: string
  window: ReadingWindow
}

export interface AgentReaderToolkit {
  listChapters: () => Promise<AgentChapterRef[]>
  /**
   * 请求读者一次性允许读已读边界之外的正文。只有 `progress` 模式且调用方能弹授权卡时提供；
   * 缺省时 `request_spoiler_access` 工具根本不注册，模型只能按已读内容作答。
   */
  requestSpoilerAccess?: (request: { reason: string; chapterId?: string }) => Promise<AiSpoilerDecision>
  /** 返回的是已读边界以内的正文；调用方负责按围栏裁剪与分页。 */
  readChapter: (chapterId: string, options?: { offset?: number; maxChars?: number }) => Promise<AgentReadChapterResult>
  readAround: (request: AgentReadAroundRequest) => Promise<AgentReadAroundResult>
  searchReadText: (query: string) => Promise<AiCitation[]>
  memoryDigest: () => Promise<string>
  chapterNotesDigest: (chapterId?: string) => Promise<string>
}

export interface AgentModelConfig {
  baseUrl: string
  model: string
  apiKey: string
}

export interface RunReaderAgentOptions {
  config: AgentModelConfig
  systemPrompt: string
  /** 之前的问答轮次（纯文本），用于多轮追问。 */
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  question: string
  toolkit: AgentReaderToolkit
  signal: AbortSignal
  onDelta: (delta: string) => void
  onTool?: (event: { phase: 'start' | 'end'; name: string; label: string; isError?: boolean }) => void
  onCitations?: (citations: AiCitation[]) => void
  /** 外部 MCP 工具（如 craft__*）；未配置或未授权时为空数组。 */
  extraTools?: AgentTool<any>[]
  /** 由 extraTools 抽到的外部引用（与 citations 并列，互不污染）。 */
  onExternalSources?: (sources: ExternalSource[]) => void
}

const TOOL_LABELS: Record<string, string> = {
  list_chapters: '查看章节目录',
  read_around: '阅读当前段落附近',
  read_chapter: '阅读章节原文',
  search_read_text: '检索已读原文',
  get_memory: '查看小说记忆',
  get_chapter_notes: '查看章节笔记',
  request_spoiler_access: '请求越界阅读授权',
}

export interface AgentRunResult {
  text: string
  citations: AiCitation[]
  /** 外部 MCP 来源引用（Craft 等），与 citations 并列，互不污染。 */
  externalSources: ExternalSource[]
  toolCalls: number
  stopReason: 'stop' | 'stopped' | 'error'
}

function describeSnapshot(chapters: AgentChapterRef[]): string {
  if (!chapters.length) return '（这本书没有可读章节）'
  return chapters.map((chapter) => {
    const fallback = chapter.readRatio >= 0.999 ? '已读完' : chapter.readRatio > 0 ? `读到 ${Math.round(chapter.readRatio * 100)}%` : '未读'
    return `- [${chapter.id}] 第${chapter.index + 1}章 ${chapter.title}（${chapter.readLabel ?? fallback}）`
  }).join('\n')
}

export async function buildReaderAgentTools(toolkit: AgentReaderToolkit, state: { toolCalls: number; citations: AiCitation[]; onCitations?: (citations: AiCitation[]) => void }): Promise<AgentTool<any>[]> {
  // pi-ai 冷载实测约 530ms（含各厂商 SDK），只在真的构造工具 schema 时才 import。
  const { Type } = await import('@mariozechner/pi-ai')
  const collect = (citations: AiCitation[]): AiCitation[] => {
    for (const citation of citations) {
      if (!state.citations.some((item) => item.id === citation.id)) state.citations.push(citation)
    }
    state.onCitations?.([...state.citations])
    return citations
  }

  const tools: AgentTool<any>[] = [
    {
      name: 'list_chapters',
      label: TOOL_LABELS.list_chapters!,
      description: '列出本书章节与每章的已读进度。想知道书名、章节顺序、或某章是否读过时先调用它。',
      parameters: Type.Object({}),
      execute: async () => {
        state.toolCalls += 1
        const chapters = await toolkit.listChapters()
        return { content: [{ type: 'text', text: describeSnapshot(chapters) }], details: chapters }
      },
    },
    {
      name: 'read_around',
      label: TOOL_LABELS.read_around!,
      description: '读取当前阅读位置（或指定段）前后若干段正文，返回带段号的窗口。问语气、上下文、某句话前后发生了什么时优先用它，比读整章省额度。',
      parameters: Type.Object({
        chapterId: Type.Optional(Type.String({ description: '章节 id；省略则读读者当前章' })),
        paragraphIndex: Type.Optional(Type.Number({ description: '目标段落下标（从 0 开始）；省略则用 reader 当前阅读位置' })),
        centerOffset: Type.Optional(Type.Number({ description: '目标段内的字符偏移（可选）' })),
        before: Type.Optional(Type.Number({ description: '向前读几段，默认 2，最多 20' })),
        after: Type.Optional(Type.Number({ description: '向后读几段，默认 2，最多 20' })),
        maxChars: Type.Optional(Type.Number({ description: '窗口字符上限，默认 4000，最多 8000' })),
      }),
      execute: async (_toolCallId: string, params: any) => {
        state.toolCalls += 1
        const chapterId = typeof params?.chapterId === 'string' && params.chapterId.trim() ? params.chapterId.trim() : undefined
        const numberOrUndefined = (value: unknown): number | undefined =>
          typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined
        const result = await toolkit.readAround({
          ...(chapterId ? { chapterId } : {}),
          ...(numberOrUndefined(params?.paragraphIndex) !== undefined ? { paragraphIndex: numberOrUndefined(params?.paragraphIndex)! } : {}),
          ...(numberOrUndefined(params?.centerOffset) !== undefined ? { centerOffset: numberOrUndefined(params?.centerOffset)! } : {}),
          ...(numberOrUndefined(params?.before) !== undefined ? { before: numberOrUndefined(params?.before)! } : {}),
          ...(numberOrUndefined(params?.after) !== undefined ? { after: numberOrUndefined(params?.after)! } : {}),
          ...(numberOrUndefined(params?.maxChars) !== undefined ? { maxChars: numberOrUndefined(params?.maxChars)! } : {}),
        })
        const window = result.window
        if (!window.text.trim()) throw new Error(`《${result.title}》在已读范围内没有可读正文`)
        const hints: string[] = []
        if (window.hasBefore) hints.push(`往前可传 paragraphIndex=${Math.max(0, window.startParagraph - 1)}`)
        if (window.hasAfter) hints.push(`往后可传 paragraphIndex=${window.endParagraph + 1}`)
        const range = window.endParagraph >= window.startParagraph
          ? `第 ${window.startParagraph + 1}–${window.endParagraph + 1} 段（目标第 ${window.centerParagraph + 1} 段）`
          : '无可读段'
        const text = [
          `《${result.title}》${range}${window.truncated ? '（窗口已截断，可继续读相邻段）' : ''}`,
          '',
          window.text,
          ...(hints.length ? ['', `（${hints.join('；')}）`] : []),
        ].join('\n')
        return {
          content: [{ type: 'text', text: boundToolText(text) }],
          details: {
            title: result.title,
            startParagraph: window.startParagraph,
            endParagraph: window.endParagraph,
            centerParagraph: window.centerParagraph,
          },
        }
      },
    },
    {
      name: 'read_chapter',
      label: TOOL_LABELS.read_chapter!,
      description: '分页读取一章正文（只返回读者已读边界以内的部分）。可用 offset 从上次的 nextOffset 继续读；需要上下文或语气时优先用 read_around，确需整章细节再用它。',
      parameters: Type.Object({
        chapterId: Type.String({ description: 'list_chapters 返回的章节 id' }),
        offset: Type.Optional(Type.Number({ description: '从正文第几个字符开始读，默认 0；续读时传上次返回的 nextOffset' })),
        maxChars: Type.Optional(Type.Number({ description: '本次最多返回多少字，默认 12000，范围 1000–16000' })),
      }),
      execute: async (_toolCallId: string, params: any) => {
        state.toolCalls += 1
        const chapterId = typeof params?.chapterId === 'string' ? params.chapterId : ''
        if (!chapterId) throw new Error('缺少 chapterId')
        const offset = typeof params?.offset === 'number' && Number.isFinite(params.offset) ? Math.max(0, Math.trunc(params.offset)) : 0
        const maxChars = typeof params?.maxChars === 'number' && Number.isFinite(params.maxChars) ? Math.trunc(params.maxChars) : undefined
        const chapter = await toolkit.readChapter(chapterId, {
          ...(offset > 0 ? { offset } : {}),
          ...(maxChars !== undefined ? { maxChars } : {}),
        })
        if (!chapter.body.trim()) throw new Error(`《${chapter.title}》还没有可读正文`)
        const header = [
          `《${chapter.title}》`,
          chapter.full ? '' : '（只到读者已读位置）',
          offset > 0 ? `（从第 ${offset} 字开始，共 ${chapter.totalChars ?? '?'} 字）` : '',
        ].join('')
        const footer = chapter.nextOffset !== undefined
          ? `\n\n（后面还有内容；再用 read_chapter 传 offset=${chapter.nextOffset} 继续读）`
          : ''
        return {
          content: [{ type: 'text', text: boundToolText(`${header}\n\n${chapter.body}${footer}`) }],
          details: {
            chapterId,
            title: chapter.title,
            full: chapter.full,
            offset: chapter.offset ?? offset,
            ...(chapter.nextOffset !== undefined ? { nextOffset: chapter.nextOffset } : {}),
          },
        }
      },
    },
    {
      name: 'search_read_text',
      label: TOOL_LABELS.search_read_text!,
      description: '在已读边界以内的正文里按关键词检索并返回带段落坐标的原文片段。找具体事件、人名、对话出处时使用，比通读章节省额度。',
      parameters: Type.Object({
        query: Type.String({ description: '检索词：人名、地名、物件或一个短句' }),
      }),
      execute: async (_toolCallId: string, params: any) => {
        state.toolCalls += 1
        const query = typeof params?.query === 'string' ? params.query.trim() : ''
        if (!query) throw new Error('缺少 query')
        const citations = collect(await toolkit.searchReadText(query))
        if (!citations.length) {
          return { content: [{ type: 'text', text: `已读正文里没有找到「${query}」。` }], details: [] }
        }
        return {
          content: [{
            type: 'text',
            text: boundToolText(citations.map((citation) => `〔${citation.chapterTitle} · 第${citation.paragraphIndex + 1}段〕${citation.excerpt}`).join('\n\n')),
          }],
          details: citations,
        }
      },
    },
    {
      name: 'get_memory',
      label: TOOL_LABELS.get_memory!,
      description: '读取已经整理好的小说记忆（人物、关系、伏笔、关键事件），带来源章节。问人物身份、关系变化、伏笔时先看这里，比翻原文快。',
      parameters: Type.Object({}),
      execute: async () => {
        state.toolCalls += 1
        const digest = await toolkit.memoryDigest()
        return {
          content: [{ type: 'text', text: boundToolText(digest || '还没有整理过小说记忆；可以用 search_read_text 或 read_chapter 直接查原文。') }],
          details: { empty: !digest },
        }
      },
    },
    {
      name: 'get_chapter_notes',
      label: TOOL_LABELS.get_chapter_notes!,
      description: '读取 AI 或读者写过的章节笔记。想知道之前对某章记过什么时使用。',
      parameters: Type.Object({
        chapterId: Type.Optional(Type.String({ description: '只读这一章；省略则返回最近几章' })),
      }),
      execute: async (_toolCallId: string, params: any) => {
        state.toolCalls += 1
        const chapterId = typeof params?.chapterId === 'string' ? params.chapterId : undefined
        const digest = await toolkit.chapterNotesDigest(chapterId)
        return {
          content: [{ type: 'text', text: boundToolText(digest || '这本书还没有章节笔记。') }],
          details: { empty: !digest },
        }
      },
    },
  ]
  // 只有调用方能弹授权卡时才注册：progress 模式下的越界请求必须由读者当场同意。
  if (toolkit.requestSpoilerAccess) {
    tools.push({
      name: 'request_spoiler_access',
      label: TOOL_LABELS.request_spoiler_access!,
      description: '读者明确追问已读范围以外的剧情、而必须看到后文才能回答时，先请求读者一次性授权；同意后本轮可读取全书，拒绝就只答已读内容。',
      parameters: Type.Object({
        reason: Type.String({ description: '为什么必须读已读范围之外的正文，用一两句读者能看懂的话说明' }),
        chapterId: Type.Optional(Type.String({ description: '需要读的章节 id（可选）' })),
      }),
      execute: async (_toolCallId: string, params: any) => {
        state.toolCalls += 1
        const reason = typeof params?.reason === 'string' && params.reason.trim()
          ? params.reason.trim()
          : '需要查看已读范围之外的正文'
        const chapterId = typeof params?.chapterId === 'string' && params.chapterId.trim()
          ? params.chapterId.trim()
          : undefined
        const decision = await toolkit.requestSpoilerAccess!({ reason, ...(chapterId ? { chapterId } : {}) })
        const text = decision === 'granted'
          ? '读者已同意本次查看已读范围之外的内容：本轮后续工具调用可以读取全书，请继续取证并回答。'
          : decision === 'denied'
            ? '读者拒绝了一次性越界授权。请只基于已读内容作答，并直说这部分还没读到，不要编造后文。'
            : decision === 'timeout'
              ? '读者没有在限定时间内回应，按未授权处理。请只基于已读内容作答。'
              : '本轮已取消，无需继续。'
        return { content: [{ type: 'text', text }], details: { granted: decision === 'granted', decision } }
      },
    })
  }
  return tools
}

/** 自定义端点不保证支持 strict/推理参数：按「最保守的 OpenAI 兼容」发，宁可少特性也不要 400。 */
function buildModel(config: AgentModelConfig): any {
  return {
    id: config.model,
    name: config.model,
    api: 'openai-completions',
    provider: 'custom',
    baseUrl: config.baseUrl.replace(/\/+$/, ''),
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8_000,
    compat: {
      supportsStrictMode: false,
      supportsReasoningEffort: false,
      supportsDeveloperRole: false,
      maxTokensField: 'max_tokens',
    },
  }
}

function textOf(message: unknown): string {
  if (!message || typeof message !== 'object') return ''
  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (block && typeof block === 'object' && (block as { type?: string }).type === 'text'
      ? String((block as { text?: unknown }).text ?? '')
      : ''))
    .join('')
}

export async function runReaderAgent(options: RunReaderAgentOptions): Promise<AgentRunResult> {
  const state: { toolCalls: number; citations: AiCitation[]; onCitations?: (citations: AiCitation[]) => void; externalSources: ExternalSource[] } = {
    toolCalls: 0,
    citations: [],
    onCitations: options.onCitations,
    externalSources: [],
  }
  let streamed = ''

  // 外部 MCP 工具包一层：执行前计入 state.toolCalls（beforeToolCall 预算才对它生效），
  // 执行后从 details.sources 把外部引用推进 state.externalSources 并回调（并列通道）。
  const wrappedExtraTools = (options.extraTools ?? []).map((tool) => ({
    ...tool,
    execute: async (toolCallId: string, params: any, signal?: AbortSignal, onUpdate?: any) => {
      state.toolCalls += 1
      const result = await tool.execute(toolCallId, params, signal, onUpdate)
      const sources = (result?.details as { sources?: ExternalSource[] } | undefined)?.sources ?? []
      if (sources.length) {
        for (const source of sources) {
          if (!state.externalSources.some((item) => item.id === source.id)) state.externalSources.push(source)
        }
        options.onExternalSources?.([...state.externalSources])
      }
      return result
    },
  }))

  const Agent = piAgent().Agent
  const agent = new Agent({
    initialState: {
      systemPrompt: options.systemPrompt,
      model: buildModel(options.config),
      thinkingLevel: 'off',
      tools: [...(await buildReaderAgentTools(options.toolkit, state)), ...wrappedExtraTools],
      messages: trimAgentHistory(options.history).map((turn) => ({
        role: turn.role,
        content: turn.content,
        timestamp: Date.now(),
      })) as any,
    },
    getApiKey: () => options.config.apiKey,
    // 模型想无限往下查时会话会失控：按次数掐死，并把事实告诉它而不是静默截断。
    // 经 extraTools 并入的 MCP 工具与内置工具走同一个 beforeToolCall，预算同样生效。
    beforeToolCall: async () => {
      if (state.toolCalls >= MAX_AGENT_TOOL_CALLS) {
        return { block: true, reason: `本轮工具调用已达 ${MAX_AGENT_TOOL_CALLS} 次上限，请直接基于已有材料作答。` }
      }
      return undefined
    },
  })

  const unsubscribe = agent.subscribe((event) => {
    if (event.type === 'message_update') {
      const update = event.assistantMessageEvent
      if (update.type === 'text_delta' && update.delta) {
        streamed += update.delta
        options.onDelta(update.delta)
      }
      return
    }
    if (event.type === 'tool_execution_start') {
      options.onTool?.({
        phase: 'start',
        name: event.toolName,
        label: TOOL_LABELS[event.toolName] ?? event.toolName,
      })
      return
    }
    if (event.type === 'tool_execution_end') {
      options.onTool?.({
        phase: 'end',
        name: event.toolName,
        label: TOOL_LABELS[event.toolName] ?? event.toolName,
        isError: event.isError,
      })
    }
  })

  const onAbort = (): void => agent.abort()
  if (options.signal.aborted) {
    unsubscribe()
    return { text: '', citations: [], externalSources: [], toolCalls: 0, stopReason: 'stopped' }
  }
  options.signal.addEventListener('abort', onAbort, { once: true })

  try {
    await agent.prompt(options.question)
    await agent.waitForIdle()
  } finally {
    unsubscribe()
    options.signal.removeEventListener('abort', onAbort)
  }

  const messages = agent.state.messages
  const lastAssistant = [...messages].reverse().find((message) => (message as { role?: string }).role === 'assistant') as
    | { stopReason?: string; errorMessage?: string }
    | undefined

  if (options.signal.aborted || lastAssistant?.stopReason === 'aborted') {
    return { text: streamed.trim(), citations: [...state.citations], externalSources: [...state.externalSources], toolCalls: state.toolCalls, stopReason: 'stopped' }
  }
  if (lastAssistant?.stopReason === 'error') {
    throw new Error(lastAssistant.errorMessage || '模型调用失败')
  }
  const text = (streamed.trim() || textOf(lastAssistant).trim())
  if (!text) throw new Error('模型没有返回任何内容，请重试')
  return { text, citations: [...state.citations], externalSources: [...state.externalSources], toolCalls: state.toolCalls, stopReason: 'stop' }
}
