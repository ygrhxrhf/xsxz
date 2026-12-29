/** AI 能力的共享类型：对话、引用、记忆、时间线、预算与事件。 */

export interface CharacterEntry {
  name: string
  role?: string
  relations?: string
  status?: string
}

export interface ForeshadowEntry {
  desc: string
  where?: string
  open?: boolean
}

/**
 * ai/characters.json 的内容。
 *
 * @deprecated 人物卡生成侧已下线（无 `ai.characterCard` / `ai.getCharacterCard` 频道）。
 * 这个形状只保留给 `readAiMemoryCompat` 读旧书，并作为 `ai.getMemory` 的兼容返回；
 * 新写入路径一律用 `AiMemoryFile`，不要再为它添加生成入口。
 */
export interface CharacterCard {
  version: number
  uptoChapterId?: string
  characters: CharacterEntry[]
  foreshadows: ForeshadowEntry[]
  /** 模型原始返回，JSON 解析失败时兜底展示 */
  raw: string
  updatedAt: string
}

export interface AiCleanResult {
  original: string
  cleaned: string
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
}

/**
 * 读者当前阅读坐标（随 `ai.agentChat` 可选传入）。
 *
 * 段落下标/段内偏移以规范化正文为准；`bodyHash` 与主进程正文不一致时主进程忽略坐标，
 * 退回已读前沿。`selection` 只用于定位当前问题指的是哪段原文，主进程不会把它当正文来源。
 */
export interface AiReadingContext {
  chapterId: string
  paragraphIndex?: number
  characterOffset?: number
  bodyHash?: string
  selection?: {
    chapterId?: string
    start?: number
    end?: number
    excerpt?: string
  }
}

/** 可回跳到本地纯文本正文的来源坐标。 */
export interface AiCitation {
  id: string
  chapterId: string
  chapterTitle: string
  paragraphIndex: number
  excerpt: string
}

/**
 * 外部 MCP 来源引用（Craft 等）。刻意与 AiCitation 分开：后者是纯书籍坐标类型，
 * 没有 url；MCP 来源没有章节坐标，硬塞进 citations 会让 isChatCitation 拒掉整轮消息。
 */
export interface ExternalSource {
  /** 稳定 id：`craft:<文档或块 id>`；同一轮内去重靠它。 */
  id: string
  providerName: string
  /** 页面/文档标题；标题缺失时用 id 兜底。 */
  title: string
  /** 可点击链接；服务端没给就只有标题。 */
  url?: string
  /** 命中的片段，截断到 300 字符。 */
  excerpt: string
}

export interface AiMemoryBase {
  id: string
  summary: string
  sources: AiCitation[]
  accuracy: 'normal' | 'review' | 'uncertain'
  /** 用户直接修正的摘要，后续模型更新不得静默覆盖。 */
  userEditedSummary?: boolean
  updatedAt: string
}

/**
 * 身份揭晓门：`name` 是真名，但在 `source` 那一章之前，读者看到的只是 `alias`（「黑衣人」）。
 *
 * 没有这一层，防剧透会在最容易漏的地方漏——真名本身就是一个大剧透，
 * 而且这类角色在网文里极多（黑袍人、紫衣男子、蒙面人）。
 */
export interface AiMemoryReveal {
  alias: string
  /** 真名被说破的那一章及其原文片段。 */
  source: AiCitation
}

export interface AiMemoryCharacter extends AiMemoryBase {
  name: string
  aliases: string[]
  /** 用户直接修正的别名，后续模型更新不得静默覆盖。 */
  userEditedAliases?: boolean
  role: string
  status: string
  /** 真名揭晓门；缺省表示一开始就叫这个名字。 */
  reveal?: AiMemoryReveal
  /**
   * 所属势力（宗门 / 家族 / 国家 …），带它成立的章节。
   *
   * 人物会换门派，所以它和 reveal 一样带坐标：画到第 N 章时看到的必须是当时的势力。
   */
  faction?: AiMemoryFactionRef
}

export interface AiMemoryFactionRef {
  name: string
  source: AiCitation
}

/** 关系演化的一个阶段：第 N 章时这层关系变成了什么（陌生 → 相识 → 敌对）。 */
export interface AiMemoryRelationStage extends AiCitation {
  /** 该阶段的关系词，如「陌生」「师徒」「反目」。 */
  type: string
}

export interface AiMemoryRelation extends AiMemoryBase {
  from: string
  to: string
  /** 当前（最后一次）的关系词；`stages` 不缺时由最后一段决定。 */
  relation: string
  status: string
  /** 按章节升序的演化阶段；缺省表示这层关系从出现到最近都没变过说法。 */
  stages?: AiMemoryRelationStage[]
}

export interface AiMemoryForeshadow extends AiMemoryBase {
  desc: string
  status: 'open' | 'resolved' | 'uncertain'
}

export interface AiMemoryEvent extends AiMemoryBase {
  title: string
  participants: string[]
  result: string
}

/** 每书 ai/memory.json v1。 */
export interface AiMemoryFile {
  version: 1
  uptoChapterId?: string
  /**
   * 已经送去分析过的章节 id。
   *
   * uptoChapterId 只是水位：跳读、少读一章、中途失败都会让水位之前的章里有空洞，
   * 而水位只会往后走，空洞永远补不回来。记一份覆盖名单才知道「哪些章真的看过」。
   */
  coveredChapterIds?: string[]
  characters: AiMemoryCharacter[]
  relations: AiMemoryRelation[]
  foreshadows: AiMemoryForeshadow[]
  events: AiMemoryEvent[]
  updatedAt: string
}

export interface AiMemoryUpdateResult {
  memory: AiMemoryFile
  /** 本次实际送模型的章节数。 */
  processedChapters: number
  changedItems: number
  /** 模型返回但被校验丢弃的条目数（缺证据、字段不全）。0 表示这一轮没丢东西。 */
  rejectedItems: number
  /** 受 followMaxChaptersPerRun 截断后仍未处理的已读章节数；重建恒为 0。 */
  remainingChapters: number
}

export interface AiResumeCard {
  generatedAt: string
  sessionEndedAt: string
  sourceHash: string
  chapters: Array<{ id: string; title: string }>
  changes: Array<{ text: string; sources: AiCitation[] }>
  conflicts: Array<{ text: string; sources: AiCitation[] }>
  questions: Array<{ text: string; sources: AiCitation[] }>
}

export interface AiResumeCardView {
  available: boolean
  reason: string
  stale: boolean
  card: AiResumeCard | null
}

export interface AiTimelineEntry {
  id: string
  kind: 'character' | 'foreshadow'
  name: string
  phase: '出现' | '变化' | '当前状态'
  text: string
  uncertain: boolean
  userEdited: boolean
  source: AiCitation
}

export interface AiTimelineView {
  entries: AiTimelineEntry[]
  stale: boolean
  message: string
}

export interface AiUsage {
  inputTokens?: number
  outputTokens?: number
  cacheHitTokens?: number
  cacheMissTokens?: number
}

/** 每书累计用量，只记 token 计数，不估算金额。 */
export interface AiBookUsage {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheHitTokens: number
  cacheMissTokens: number
  updatedAt: string
}

/**
 * 追剧整理的每本书选择：manual 不自动整理；ask 读完只记账、等用户点「现在整理」；
 * auto 读完即排队整理（仍受设置页总开关与单次章数上限约束）。
 */
export type AiFollowMode = 'manual' | 'ask' | 'auto'

/** 自动追剧的运行视图，随 `ai.getMaterialCoverage` 返回，不另开事件通道。 */
export interface AiFollowCoverage {
  mode: AiFollowMode
  /** 主进程当前是否正为这本书跑整理单元。 */
  running: boolean
  /** 因单次章数上限或连续网络失败而停住，等用户点「继续」。 */
  paused: boolean
  pauseReason?: string
  /** 已判定读完、摘要或记忆还没跑完的章节数。 */
  queuedChapters: number
  /** 摘要已落盘的章节数。 */
  organizedChapters: number
  /** 摘要真正落盘到的最后一章；跳过的章（正文没了、超出已读范围）不会推进它。 */
  uptoChapterId?: string
  uptoChapterTitle?: string
  failed?: { message: string; at: string }
  calls: number
  estimatedTokens: number
}

/**
 * `ai.followSet` 的成功与预算确认结果。首次开启 auto 时与 `ai.updateMemory` 用同一套门禁：
 * 没带 `confirmOverBudget` 就只回预算与文案，不落盘、不排队、不花额度。
 * 只带 `message` 的失败（书不存在、模式非法）由 handler 的 catch 追加，见 preload 与契约文档。
 */
export type AiFollowStart =
  | { ok: true; coverage: AiFollowCoverage }
  | { ok: false; confirmationRequired: true; message: string; budget: AiBudgetEstimate }

/** 已读范围内章节摘要覆盖情况；缺摘要的章节仍可被原文检索。 */
export interface AiMaterialCoverage {
  uptoChapterId: string
  uptoChapterTitle: string
  readyChapters: number
  summarizedChapters: number
  missing: Array<{ chapterId: string; title: string }>
  /** 自动追剧的运行状态；主进程按当前 follow.json 与在跑标记填充。 */
  follow: AiFollowCoverage
}

export interface AiBudgetEstimate {
  originalCharacters: number
  sentCharacters: number
  estimatedTokens: number
  chapterCount: number
  paragraphCount: number
  batchCount: number
  range: string
}

/**
 * `queued` / `indexing` / `verifying` 只携带 `detail` 文案，不改变终态：旧监听方按未知阶段忽略即可，
 * 界面拿它们解释「为什么还没开始出字」或「字出完了为什么还没结束」，不拿它们推断成败。
 * `verifying` 在正文流完之后才开始：结论逐条跟原文比对，读者看到它在收尾，而不是卡住。
 */
export type AiRequestStage =
  | 'preparing' | 'queued' | 'indexing' | 'rewriting' | 'searching' | 'requesting' | 'verifying' | 'saving'

export interface AiStageEvent {
  jobId: string
  stage: AiRequestStage
  /** 面向用户的一句话进度（排队位置、索引覆盖度、批次进度）；缺省时界面按阶段名显示。 */
  detail?: string
  /** 证据问答的本地引用已先于回答算出，可提前展示；旧监听方可忽略。 */
  citations?: AiCitation[]
  /** 与 citations 同时推送的已读夹紧截止。 */
  uptoChapterId?: string
  /** 外部 MCP 来源（Craft 等），与 citations 并列。 */
  externalSources?: ExternalSource[]
}

export interface AiBudgetEvent {
  jobId: string
  task: 'recap' | 'chapterSummary' | 'chapterNote' | 'memory' | 'qa'
  budget: AiBudgetEstimate
}

/** 书级防剧透策略：默认 `progress` 只读已读边界，`book` 是读者显式放开全书。 */
export interface AiSpoilerPolicy {
  recallScope: 'book' | 'progress'
}

/** 一次性越界授权的结算结果：允许 / 拒绝 / 超时未回应 / 作业被取消。 */
export type AiSpoilerDecision = 'granted' | 'denied' | 'timeout' | 'cancelled'

/** 模型在 `progress` 模式下请求读已读边界之外的正文，界面据此弹一次性授权卡。 */
export interface AiSpoilerRequestEvent {
  jobId: string
  requestId: string
  /** 模型说明为什么必须看未读内容（展示给读者）。 */
  reason: string
  /** 模型想读的章节标题（可选）。 */
  chapterTitle?: string
  /** 当前已读边界所在的章节标题（可选）。 */
  boundaryChapterTitle?: string
}

/** 授权请求已结算（允许 / 拒绝 / 超时 / 取消）；界面按 requestId 收起卡片。 */
export interface AiSpoilerResolvedEvent {
  jobId: string
  requestId: string
  decision: AiSpoilerDecision
}

/**
 * 一条结论与它引用的原文。
 *
 * `quote` 是「从 citationIds 指向的 excerpt 里逐字抄下来的那一句」：它让界面外的东西
 * （引文校验、批量 judge）能真的核一遍，而不是只听模型说「我引用了第 3 段」。
 * 旧模型可能完全不返回 quote，所以它是可选的——缺省表示这条结论没有逐字引文。
 */
export interface AiEvidenceClaim {
  text: string
  citationIds: string[]
  quote?: string
}

/**
 * 一条回答的可信度结论，只由后端判定，界面不自己推：
 * - `verified`：所有结论都给出了逐字引文，且批量 judge 认为原文支持它们（一条都没删）；
 * - `partial`：judge 跑成了，但有结论被删掉（引文对不上或原文不支持）；
 * - `not_run`：本该核验却没跑成（请求失败、judge 返回非法格式），结论原样留下，但不代表可信；
 * - `disabled`：读者在设置里主动关掉了「回答后核对原文」，这一轮压根没发核验请求。
 *   `not_run` 是「出故障」，`disabled` 是「你自己选的」——两者文案绝不能混，
 *   否则关掉开关的人会以为核验坏了，跑去反复重试。
 * 缺省（旧记录）表示不知道——界面不显示任何「已核验」字样。
 */
export type AiEvidenceVerification = 'verified' | 'partial' | 'not_run' | 'disabled'

/** 问答回答的知识范围：book 为结合本书已读内容，general 为脱离书籍的字词释义/通识百科。 */
export type AiChatScope = 'book' | 'general'

/**
 * 思考链的一步：这一轮「正在怎么干」的工具进度。
 *
 * 以前它只活在界面的扩展类型里、不落盘，重开侧栏就没了。现在随消息持久化，
 * 让读者重开侧栏还能看到这轮回答去了哪些工具（查目录 / 读原文 / 检索 / 看记忆）。
 * `state` 只有 running/done/error 三种，落盘前都已被收尾成终态。
 */
export interface AiChatStep {
  label: string
  state: 'running' | 'done' | 'error'
}

/**
 * 消息附带的选区锚点：把「这一问基于哪段原文」结构化存下来。
 *
 * 以前划词提问只把前后文拼成一次性 prompt 文本，追问时锚点就丢了。现在随消息落盘，
 * 追问、重开侧栏都能复用同一处原文出处。`start`/`end` 是规范化正文里的字符区间；
 * `excerpt` 是所选原文摘录，`label` 是气泡里给人看的出处（章节 + 段号）。
 * 旧记录没有这个字段时照常加载，不崩。
 */
export interface AiChatContextAnchor {
  kind: 'selection'
  chapterId: string
  chapterTitle: string
  start?: number
  end?: number
  excerpt: string
  label: string
}

export interface AiEvidenceChatMessage {
  role: 'user' | 'assistant'
  content: string
  citations?: AiCitation[]
  claims?: AiEvidenceClaim[]
  verification?: AiEvidenceVerification
  /** 本轮因引文对不上或 judge 判不支持而删掉的结论条数；界面用它解释 partial。 */
  droppedClaims?: number
  uptoChapterId?: string
  stopped?: boolean
  /** 回答所属范围：general 表示纯字词/通识百科回答（未引用本书内容）。 */
  scope?: AiChatScope
  /**
   * 外部 MCP 来源（Craft 等）。与 citations 并列、互不污染：MCP 来源没有章节坐标，
   * 塞进 citations 会被 isChatCitation 拒掉整轮消息。缺省（旧记录）表示没有。
   */
  externalSources?: ExternalSource[]
  /** 这一轮的工具进度（思考链），随消息落盘，重开侧栏后可回放。缺省（旧记录）表示没有。 */
  steps?: AiChatStep[]
  /** 这条消息附带的选区锚点，追问可复用原文出处。缺省（旧记录）表示没有。 */
  context?: AiChatContextAnchor[]
}

/**
 * ai.getChat 的兼容响应：旧 handler 可暂不返回 version，消息字段保持可读。
 * `threadId` 是主进程实际解析到的会话线程；省略 threadId 时它告诉渲染层「当前 active 是哪条」，
 * 一本书还没有任何会话时为空串（欢迎态，首次发送再建）。
 */
export type AiGetChatResult =
  | { ok: true; version?: 1 | 2; messages: AiEvidenceChatMessage[]; threadId?: string }
  | { ok: false; message: string }

/**
 * ai.listModels 的响应：从已配置端点读到的可选模型名，供侧边栏快速切换。
 * 读不到时 ok 为 false，界面退回内置候选，不弹错误。
 */
export type AiModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; message: string }

/** 一条问答线程：同一本书里互不污染的独立会话（问人物线 / 问这卷剧情 / 问伏笔各一条）。 */
export interface AiChatThread {
  id: string
  /** 空串表示「还没起过标题」：界面显示「新会话」，首次提问后由主进程按问题补上。 */
  title: string
  createdAt: string
  updatedAt: string
  messages: AiEvidenceChatMessage[]
}

/** 每书 ai/chats.json v1：把原先唯一的 chat.json 变成多条线程的容器。 */
export interface AiChatThreadsFile {
  version: 1
  /** 当前会话；一本书还没有线程时为空串。 */
  activeThreadId: string
  threads: AiChatThread[]
}

/** ai.listThreads 的线程摘要：只带列表要用的字段，不搬消息正文。 */
export interface AiChatThreadSummary {
  id: string
  title: string
  messageCount: number
  updatedAt: string
}

export type AiListThreadsResult =
  | {
    ok: true
    threads: AiChatThreadSummary[]
    activeThreadId: string
    /** 历史文件坏掉时的可读提示：仍然返回空列表，侧栏照旧能打开。 */
    message?: string
  }
  | { ok: false; message: string }

export type AiCreateThreadResult =
  | { ok: true; threadId: string }
  | { ok: false; message: string }

export interface AiStorySoFar {
  /** 合成前情的已读截止章节 */
  uptoChapterId: string
  /** 仅根据该截止范围内已保存的本章摘要合成 */
  text: string
  updatedAt: string
}

/** 每书 ai/summaries.json v2；byChapter 只保存单章摘要。 */
export interface AiSummaries {
  version: number
  /** chapterId → 本章摘要；只含已读章，不能存合成前情 */
  byChapter: Record<string, string>
  storySoFar?: AiStorySoFar
  updatedAt: string
}

/**
 * 「一键本章笔记」的落盘条目：正文一改，bodyHash 就对不上，界面提示重新生成，
 * 但绝不悄悄改写读者已经认可的内容（userEdited 为真时更是只提示不覆盖）。
 */
export interface AiChapterNote {
  chapterId: string
  /** 生成时正文的 sha256，用来判断这条笔记是否已经过期 */
  bodyHash: string
  text: string
  updatedAt: string
  /** 读者亲手编辑过：AI 只提示过期，不再覆盖 */
  userEdited?: boolean
}

/**
 * ai.chapterNotes 的响应：notes 按章节顺序返回这本书已有的本章笔记；
 * current 是调用方指定 chapterId 的那条笔记并带 stale 判定，未指定或该章无笔记则为 null。
 * 过期要拿正文重算 hash，因此只对请求的这一章算，其余章节不谎报新鲜度。
 */
export type AiChapterNotesResult =
  | { ok: true; notes: AiChapterNote[]; current: (AiChapterNote & { stale: boolean }) | null }
  | { ok: false; message: string }

/**
 * 异步 AI 任务的启动响应。队列只排队不拒绝，因此成功分支可携带排队信息：
 * `position` 是该任务在等待队列里的位次（从 1 开始），已经在跑则为 0。旧调用方忽略这两个字段即可。
 */
export type AiJobStart =
  | { ok: true; jobId: string; queued?: boolean; position?: number }
  | { ok: false; message: string }

/** 主进程发送的流式文本增量。 */
export interface AiChunkEvent {
  jobId: string
  delta: string
}

/** 主进程发送的流式任务终态；新增字段均为可选，旧监听方可继续只读 text。 */
export type AiDoneEvent =
  | {
      jobId: string
      ok: true
      text: string
      usage?: AiUsage
      truncated?: boolean
      stopped?: boolean
      /** 证据问答终态的白名单引用；保存失败时也必须保留。 */
      citations?: AiCitation[]
      claims?: AiEvidenceClaim[]
      /** 结论的可信度结论（验证/部分/未校验），与 claims 同时下发。 */
      verification?: AiEvidenceVerification
      /** 已删除的结论条数；旧监听方忽略即可。 */
      droppedClaims?: number
      /** 本次回答严格夹紧的已读截止。 */
      uptoChapterId?: string
      /** 回答所属范围：general 表示纯字词/通识百科回答（未引用本书内容）。 */
      scope?: AiChatScope
      /** 记忆更新/重建的结构化结果与处理统计。 */
      memoryUpdate?: AiMemoryUpdateResult
      /** 写盘失败后仅当前主进程有效的重试令牌。 */
      saveToken?: string
      /** 外部 MCP 来源（Craft 等），与 citations 并列。 */
      externalSources?: ExternalSource[]
    }
  | { jobId: string; ok: false; message: string }

/**
 * 旧 ai/chat.json v1；只读兼容，不含来源。
 * 问答分成多条线程后新数据写 `ai/chats.json`，这份文件不再被写入：
 * 留着它，旧版本回退时还能看到最后一份状态。
 */
export interface AiChatFile {
  version: 1
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  updatedAt: string
}

/** 旧 ai/chat.json v2；同样只读兼容，新数据见 `AiChatThreadsFile`。 */
export interface AiChatFileV2 {
  version: 2
  messages: AiEvidenceChatMessage[]
  updatedAt: string
}
