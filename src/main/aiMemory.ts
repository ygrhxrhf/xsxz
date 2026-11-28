import type {
  AiCitation,
  AiMemoryFactionRef,
  AiMemoryBase,
  AiMemoryCharacter,
  AiMemoryEvent,
  AiMemoryFile,
  AiMemoryForeshadow,
  AiMemoryRelation,
  AiMemoryRelationStage,
  AiMemoryReveal,
} from '../shared/types'
import { renderedParagraphs } from '../shared/aiText'
import { stableAiMemoryId } from './library'

export interface AiMemoryCandidate extends AiCitation {
  text: string
}

interface ApplyMemoryExtractionOptions {
  uptoChapterId?: string
  updatedAt?: string
  reviewItemIds?: ReadonlySet<string>
  /** 这一轮真正送模型的章节：写进记忆的覆盖名单，下次增量更新才知道哪几章还没补。 */
  coveredChapterIds?: readonly string[]
}

interface ApplyMemoryExtractionResult {
  memory: AiMemoryFile
  changedItems: number
  acceptedItems: number
  rejectedItems: number
  reviewedItemIds: string[]
}

type MemoryCollection = 'characters' | 'relations' | 'foreshadows' | 'events'

function textCharacters(text: string): string[] {
  return Array.from(text)
}

/**
 * 段号必须等于阅读器渲染出来的段号：分段只用共享的 renderedParagraphs，
 * 空白段照样占号（只把文本裁干净），否则记忆引用会整体前移、点引用跳错段。
 */
function memoryParagraphs(body: string): Array<{ index: number; text: string }> {
  return renderedParagraphs(body)
    .map((paragraph, index) => ({ index, text: paragraph.replace(/\r\n?/g, '\n').trim() }))
    .filter((paragraph) => paragraph.text.length > 0)
}

export function buildAiMemoryCandidates(
  chapterId: string,
  chapterTitle: string,
  body: string,
): AiMemoryCandidate[] {
  const units: Array<{ char: string; paragraphIndex: number }> = []
  for (const paragraph of memoryParagraphs(body)) {
    if (units.length) units.push({ char: '\n', paragraphIndex: paragraph.index }, { char: '\n', paragraphIndex: paragraph.index })
    for (const char of textCharacters(paragraph.text)) units.push({ char, paragraphIndex: paragraph.index })
  }
  if (units.length < 80) return []

  const chunkCount = Math.ceil(units.length / 160)
  const baseSize = Math.floor(units.length / chunkCount)
  const remainder = units.length % chunkCount
  const candidates: AiMemoryCandidate[] = []
  let offset = 0
  for (let index = 0; index < chunkCount; index += 1) {
    const size = baseSize + (index < remainder ? 1 : 0)
    const chunk = units.slice(offset, offset + size)
    const paragraphIndex = chunk[0]!.paragraphIndex
    const excerpt = chunk.map((unit) => unit.char).join('')
    const id = `ev-${chapterId}-p${paragraphIndex}-s${index + 1}`
    candidates.push({ id, chapterId, chapterTitle, paragraphIndex, excerpt, text: excerpt })
    offset += size
  }
  return candidates
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return null
  return [...new Set(value.map((item) => item.trim()).filter(Boolean))]
}

function sourcesFromIds(value: unknown, candidates: ReadonlyMap<string, AiMemoryCandidate>): AiCitation[] | null {
  const ids = stringArray(value)
  if (!ids?.length) return null
  const sources: AiCitation[] = []
  for (const id of ids) {
    const candidate = candidates.get(id)
    if (!candidate) return null
    const { text: _text, ...citation } = candidate
    sources.push(citation)
  }
  return sources
}

function normalizedKey(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('zh-CN').replace(/\s+/g, ' ')
}

function itemKey(collection: MemoryCollection, item: Record<string, unknown>): string | null {
  if (collection === 'characters') return stringValue(item.name)
  if (collection === 'relations') {
    const from = stringValue(item.from)
    const to = stringValue(item.to)
    const relation = stringValue(item.relation)
    return from && to && relation ? `${from}\0${to}\0${relation}` : null
  }
  if (collection === 'foreshadows') return stringValue(item.desc)
  return stringValue(item.title)
}

function collectionKind(collection: MemoryCollection): 'character' | 'relation' | 'foreshadow' | 'event' {
  return collection === 'characters' ? 'character'
    : collection === 'relations' ? 'relation'
      : collection === 'foreshadows' ? 'foreshadow'
        : 'event'
}

function sameKey(collection: MemoryCollection, item: Record<string, unknown>, key: string): boolean {
  const existingKey = itemKey(collection, item)
  return existingKey !== null && normalizedKey(existingKey) === normalizedKey(key)
}

function mergeSources(current: AiCitation[], incoming: AiCitation[]): AiCitation[] {
  const map = new Map(current.map((source) => [source.id, source]))
  for (const source of incoming) map.set(source.id, source)
  return [...map.values()]
}

/**
 * 摘要兜底：缺 summary 时用条目自身最有信息量的字段顶上。
 *
 * 这些文本本来就要在界面上单独显示（身份、关系词、伏笔描述），拿它当摘要不会造出新事实，
 * 却能让「模型写了关系忘了写摘要」的条目活下来。
 */
function fallbackSummary(collection: MemoryCollection, raw: Record<string, unknown>): string {
  const join = (...parts: Array<string | null>): string => parts.filter(Boolean).join(' · ')
  if (collection === 'characters') {
    return join(stringValue(raw.role), stringValue(raw.status)) || stringValue(raw.name) || ''
  }
  if (collection === 'relations') {
    return join(stringValue(raw.from), stringValue(raw.to), stringValue(raw.relation)) || ''
  }
  if (collection === 'foreshadows') return stringValue(raw.desc) || ''
  return join(stringValue(raw.title), stringValue(raw.result)) || ''
}


/**
 * 关系阶段：每一段都带自己的证据引用。
 *
 * 只认能落到候选证据上的阶段——阶段是「第 N 章它变成了什么」，没有章节坐标的阶段
 * 在按章重放时无处安放，留着只会让界面显示一个不知何时发生的说法。
 */
function parseStages(value: unknown, candidates: ReadonlyMap<string, AiMemoryCandidate>): AiMemoryRelationStage[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const stages: AiMemoryRelationStage[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const type = stringValue(entry.type)
    const sources = sourcesFromIds([entry.citationId], candidates)
    if (!type || !sources?.length) continue
    const citation = sources[0]!
    const key = `${type}\u0000${citation.chapterId}`
    if (seen.has(key)) continue
    seen.add(key)
    stages.push({ ...citation, type })
  }
  return stages.length ? stages : null
}

/** 身份揭晓门：别名 + 揭晓那一章的出处，两者缺一不可。 */
function parseReveal(value: unknown, candidates: ReadonlyMap<string, AiMemoryCandidate>): AiMemoryReveal | null {
  if (!isRecord(value)) return null
  const alias = stringValue(value.alias)
  const sources = sourcesFromIds([value.citationId], candidates)
  if (!alias || !sources?.length) return null
  return { alias, source: sources[0]! }
}


/** 所属势力：名字 + 它成立的那一章；缺证据就当作没写，不要造一个无出处的门派。 */
function parseFaction(value: unknown, candidates: ReadonlyMap<string, AiMemoryCandidate>): AiMemoryFactionRef | null {
  if (!isRecord(value)) return null
  const name = stringValue(value.name)
  const sources = sourcesFromIds([value.citationId], candidates)
  if (!name || !sources?.length) return null
  return { name, source: sources[0]! }
}

function parseItem(
  collection: MemoryCollection,
  raw: unknown,
  candidates: ReadonlyMap<string, AiMemoryCandidate>,
  updatedAt: string,
): (AiMemoryCharacter | AiMemoryRelation | AiMemoryForeshadow | AiMemoryEvent) | null {
  if (!isRecord(raw)) return null
  const key = itemKey(collection, raw)
  const sources = sourcesFromIds(raw.citationIds, candidates)
  // 证据是硬门槛：没有可回溯的引用，这条记忆在界面上点了跳不回原文，留着只会误导。
  // 摘要不是硬门槛——模型经常只写关系词不写摘要，那是「写得少」，不是「写错了」，
  // 以前这里直接丢条，于是读者看到的关系数远少于模型真正抽出来的。
  if (!key || !sources) return null
  const summary = stringValue(raw.summary) ?? fallbackSummary(collection, raw)
  const base: AiMemoryBase = {
    id: stableAiMemoryId(collectionKind(collection), key, sources[0]!.id),
    summary,
    sources,
    accuracy: 'normal',
    updatedAt,
  }
  if (collection === 'characters') {
    const name = stringValue(raw.name)
    const aliases = stringArray(raw.aliases) ?? []
    const role = stringValue(raw.role) ?? ''
    const status = stringValue(raw.status) ?? ''
    const reveal = parseReveal(raw.reveal, candidates)
    const faction = parseFaction(raw.faction, candidates)
    return name
      ? { ...base, name, aliases, role, status, ...(reveal ? { reveal } : {}), ...(faction ? { faction } : {}) }
      : null
  }
  if (collection === 'relations') {
    const from = stringValue(raw.from)
    const to = stringValue(raw.to)
    const status = stringValue(raw.status) ?? ''
    const stages = parseStages(raw.stages, candidates)
    // 有阶段时当前说法取最后一段：模型写的 relation 常常还是最初那个词，
    // 而 stages 才是按章节演进过的事实。
    const relation = stages?.at(-1)?.type ?? stringValue(raw.relation)
    return from && to && relation ? { ...base, from, to, relation, status, ...(stages ? { stages } : {}) } : null
  }
  if (collection === 'foreshadows') {
    const desc = stringValue(raw.desc)
    const status = raw.status
    return desc && (status === 'open' || status === 'resolved' || status === 'uncertain')
      ? { ...base, desc, status }
      : null
  }
  const title = stringValue(raw.title)
  const participants = stringArray(raw.participants)
  const result = stringValue(raw.result)
  return title && participants && result ? { ...base, title, participants, result } : null
}

function emptyMemory(updatedAt: string): AiMemoryFile {
  return { version: 1, characters: [], relations: [], foreshadows: [], events: [], updatedAt }
}

function cloneMemory(memory: AiMemoryFile): AiMemoryFile {
  return structuredClone(memory)
}

function itemSignature(item: Record<string, unknown> & AiMemoryBase): string {
  const { updatedAt: _updatedAt, ...semantic } = item
  return JSON.stringify(semantic)
}

/**
 * 阶段合并：同一段（说法 + 章节）只留一条，先出现的排前面。
 *
 * 阶段是「某章它变成了什么」，同一个说法在不同章重复出现各算一段——
 * 这正是读者要的演化线（第 5 章相识、第 40 章反目）。
 */
function mergeStages(
  current: AiMemoryRelationStage[] | undefined,
  incoming: AiMemoryRelationStage[] | undefined,
): AiMemoryRelationStage[] | undefined {
  if (!current?.length && !incoming?.length) return undefined
  const seen = new Set<string>()
  const merged: AiMemoryRelationStage[] = []
  for (const stage of [...(current ?? []), ...(incoming ?? [])]) {
    const key = `${stage.type}\u0000${stage.chapterId}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(stage)
  }
  return merged
}

/** 一条关系的「哪两个人」键：无向，排序后归一。 */
function relationPairKey(item: Record<string, unknown>): string | null {
  const from = stringValue(item.from)
  const to = stringValue(item.to)
  if (!from || !to) return null
  return [from, to].map(normalizedKey).sort().join('')
}

function mergeItem(
  memory: AiMemoryFile,
  collection: MemoryCollection,
  incoming: AiMemoryCharacter | AiMemoryRelation | AiMemoryForeshadow | AiMemoryEvent,
  updatedAt: string,
): { id: string; changed: boolean } {
  const target = memory[collection] as unknown as Array<Record<string, unknown> & AiMemoryBase>
  const key = itemKey(collection, incoming as unknown as Record<string, unknown>)!
  let existing = target.find((item) => sameKey(collection, item, key))
  if (collection === 'relations') {
    // 关系的身份是「哪两个人」，不是「当前这个词」：说法会随章节演进，
    // 按词匹配会让同一对人物每变一次说法就长出一条新关系。
    // 顺带清掉旧数据里按「人 + 词」存下的同一对重复条（原记忆就是这么存的）。
    const pair = relationPairKey(incoming as unknown as Record<string, unknown>)
    const siblings = pair ? target.filter((item) => relationPairKey(item) === pair) : []
    if (siblings.length) {
      const primary = siblings[0]!
      for (const duplicate of siblings.slice(1)) {
        const merged = mergeStages(
          (primary as unknown as AiMemoryRelation).stages,
          (duplicate as unknown as AiMemoryRelation).stages,
        )
        if (merged) (primary as unknown as AiMemoryRelation).stages = merged
        primary.sources = mergeSources(primary.sources, duplicate.sources)
        target.splice(target.indexOf(duplicate), 1)
      }
      existing = primary
    }
  }
  if (!existing) {
    target.push(incoming as unknown as Record<string, unknown> & AiMemoryBase)
    return { id: incoming.id, changed: true }
  }
  const before = itemSignature(existing)
  const previousUpdatedAt = existing.updatedAt
  const conservativeAccuracy = existing.accuracy === 'normal' ? incoming.accuracy : existing.accuracy
  const id = existing.id
  const sources = mergeSources(existing.sources, incoming.sources)
  const extra: Record<string, unknown> = collection === 'characters'
    ? { aliases: [...new Set([...(existing.aliases as string[]), ...(incoming as AiMemoryCharacter).aliases])] }
    : collection === 'events'
      ? { participants: [...new Set([...(existing.participants as string[]), ...(incoming as AiMemoryEvent).participants])] }
      : {}
  if (collection === 'relations') {
    const stages = mergeStages(
      (existing as unknown as AiMemoryRelation).stages,
      (incoming as AiMemoryRelation).stages,
    )
    if (stages) extra.stages = stages
  }
  // 模型这一轮没再提「真名揭晓」时，别把上一轮已经确定的揭晓门抹掉。
  if (collection === 'characters') {
    // 模型这一轮没再提「真名揭晓 / 所属势力」时，别把上一轮已经确定的事实抹掉。
    const previous = existing as unknown as AiMemoryCharacter
    const next = incoming as AiMemoryCharacter
    if (previous.reveal && !next.reveal) extra.reveal = previous.reveal
    if (previous.faction && !next.faction) extra.faction = previous.faction
  }
  Object.assign(existing, incoming, extra, { id, sources, accuracy: conservativeAccuracy })
  const changed = itemSignature(existing) !== before
  existing.updatedAt = changed ? updatedAt : previousUpdatedAt
  return { id, changed }
}

export function applyAiMemoryExtraction(
  existingMemory: AiMemoryFile | null,
  raw: unknown,
  candidates: readonly AiMemoryCandidate[],
  options: ApplyMemoryExtractionOptions = {},
): ApplyMemoryExtractionResult {
  if (!isRecord(raw)) throw new Error('模型返回的记忆 JSON 无法识别，原有记忆未改变')
  const collections: MemoryCollection[] = ['characters', 'relations', 'foreshadows', 'events']
  if (collections.some((collection) => !Array.isArray(raw[collection])) || !Array.isArray(raw.reviewDecisions)) {
    throw new Error('模型返回的记忆 JSON 无法识别，原有记忆未改变')
  }
  const updatedAt = options.updatedAt ?? new Date().toISOString()
  const memory = existingMemory ? cloneMemory(existingMemory) : emptyMemory(updatedAt)
  const candidateMap = new Map<string, AiMemoryCandidate>()
  for (const candidate of candidates) {
    if (candidateMap.has(candidate.id)) throw new Error('记忆候选来源 ID 重复，原有记忆未改变')
    candidateMap.set(candidate.id, candidate)
  }
  const changed = new Set<string>()
  let acceptedItems = 0
  let rejectedItems = 0
  let rawItemCount = 0

  for (const collection of collections) {
    for (const rawItem of raw[collection] as unknown[]) {
      rawItemCount += 1
      const parsed = parseItem(collection, rawItem, candidateMap, updatedAt)
      if (!parsed) {
        rejectedItems += 1
        continue
      }
      const merged = mergeItem(memory, collection, parsed, updatedAt)
      if (merged.changed) changed.add(merged.id)
      acceptedItems += 1
    }
  }

  const reviewedItemIds: string[] = []
  const decidedItemIds = new Set<string>()
  for (const decision of raw.reviewDecisions as unknown[]) {
    rawItemCount += 1
    if (!isRecord(decision) || typeof decision.confirmed !== 'boolean') {
      rejectedItems += 1
      continue
    }
    const itemId = stringValue(decision.itemId)
    if (!itemId || !options.reviewItemIds?.has(itemId) || decidedItemIds.has(itemId)) {
      rejectedItems += 1
      continue
    }
    decidedItemIds.add(itemId)
    const item = [...memory.characters, ...memory.relations, ...memory.foreshadows, ...memory.events]
      .find((candidate) => candidate.id === itemId)
    if (!item || item.accuracy !== 'review') {
      rejectedItems += 1
      continue
    }
    item.accuracy = decision.confirmed ? 'normal' : 'uncertain'
    item.updatedAt = updatedAt
    changed.add(item.id)
    reviewedItemIds.push(item.id)
    acceptedItems += 1
  }

  if (rawItemCount > 0 && acceptedItems === 0) {
    throw new Error('模型返回的记忆来源均无效，原有记忆未改变')
  }
  if (options.uptoChapterId) memory.uptoChapterId = options.uptoChapterId
  const covered = options.coveredChapterIds?.filter((id) => typeof id === 'string' && id)
  if (covered?.length) {
    const union = new Set(memory.coveredChapterIds ?? [])
    for (const chapterId of covered) union.add(chapterId)
    memory.coveredChapterIds = [...union]
  }
  if (changed.size > 0 || options.uptoChapterId || covered?.length) memory.updatedAt = updatedAt
  return { memory, changedItems: changed.size, acceptedItems, rejectedItems, reviewedItemIds }
}
